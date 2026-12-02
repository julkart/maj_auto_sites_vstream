import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  dataDir,
  ensureDataDir,
  ensureSavedDir,
  removeDataFile,
  removeSavedFile,
  savedDir,
} from "#shared/tmp.js";
import {
  actionsForFlags,
  EXIT,
  getOldSitesJson,
  hasChangedSitesJson,
  pullSitesJson,
  runActions,
  saveSitesJson,
} from "../index.js";
import { run } from "../main.js";

// `getOldSitesJson` resolves owner/repo from the environment.
process.env.GITHUB_OWNER ??= "julkart";
process.env.GITHUB_REPO ??= "vstream2";

/**
 * Run `fn` while capturing `console.log` and `console.error` output.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ code: T, logs: string[] }>} Returned value and captured logs.
 */
async function captureLogs(fn) {
  /** @type {string[]} */ const logs = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => {
    logs.push(args.join(" "));
  };
  console.error = (...args) => {
    logs.push(args.join(" "));
  };
  try {
    const code = await fn();
    return { code, logs };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

/**
 * Build a GitHub-style 404 error (matches `isNotFound`).
 *
 * @param {string} message
 * @returns {Error & { status: number }}
 */
function notFound(message) {
  return Object.assign(new Error(message), { status: 404 });
}

/**
 * Build a fake Octokit-like client for the handlers (no real network).
 *
 * @param {object} options
 * @param {Record<string, import("../index.js").ContentEntry | import("../index.js").ContentEntry[]>} [options.contents]
 *   Map of repo path to the `data` payload returned by `repos.getContent`.
 *   A missing path throws 404.
 * @param {{ truncated: boolean, tree: Array<{ type: string, path: string }> }} [options.tree]
 *   Payload returned by `git.getTree`. Omit to throw 404.
 * @returns {import("../index.js").GithubClient & {
 *   getContentCalls: string[],
 *   getTreeCalls: number,
 *   saveCalls: Array<{
 *     owner: string,
 *     repo: string,
 *     path: string,
 *     message: string,
 *     content: string,
 *     sha?: string,
 *   }>,
 * }}
 */
function makeFakeClient(options) {
  /** @type {Record<string, import("../index.js").ContentEntry | import("../index.js").ContentEntry[]>} */
  const contents = options.contents ?? {};
  /** @type {string[]} */
  const getContentCalls = [];
  /** @type {Array<{ owner: string, repo: string, path: string, message: string, content: string, sha?: string }>} */
  const saveCalls = [];
  let getTreeCalls = 0;
  return {
    getContentCalls,
    saveCalls,
    get getTreeCalls() {
      return getTreeCalls;
    },
    repos: {
      getContent: async (params) => {
        getContentCalls.push(params.path);
        const payload = contents[params.path];
        if (payload === undefined) {
          throw notFound(`Not Found - ${params.path}`);
        }
        return { data: payload };
      },
      createOrUpdateFileContents: async (params) => {
        saveCalls.push(params);
        return { data: { commit: { sha: "fake-commit-sha" } } };
      },
    },
    git: {
      getTree: async () => {
        getTreeCalls++;
        if (options.tree === undefined) {
          throw notFound("Not Found - tree");
        }
        return { data: options.tree };
      },
    },
  };
}

/**
 * Base64 payload describing a `sites.json` file.
 *
 * @param {string} content
 * @returns {{ type: "file", encoding: "base64", sha: string, content: string }}
 */
function filePayload(content) {
  const raw = Buffer.from(content, "utf8");
  return {
    type: "file",
    encoding: "base64",
    sha: `fake-sha-${raw.toString("hex").slice(0, 12)}`,
    content: raw.toString("base64"),
  };
}

/**
 * Ensure the working directory exists and write staged files into it.
 *
 * @param {Record<string, string>} files File name to content.
 * @returns {Promise<string>} Working directory path.
 */
async function writeStagedFiles(files) {
  const dir = await ensureDataDir();
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

/**
 * Ensure the saved/ directory exists and write backup files into it.
 *
 * @param {Record<string, string>} files File name to content.
 * @returns {Promise<string>} Saved directory path.
 */
async function writeSavedFiles(files) {
  const dir = await ensureSavedDir();
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

test("run() with --help exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run(["--help"]));
  assert.equal(code, 0);
  const output = logs.join("\n");
  for (const option of ["--pull", "--getOld", "--hasChanged", "--save", "--all"]) {
    assert.ok(output.includes(option), `help mentions ${option}`);
  }
});

test("run() with -h exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run(["-h"]));
  assert.equal(code, 0);
  assert.ok(logs.join("\n").includes("Usage:"));
});

test("run() with no action exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run([]));
  assert.equal(code, 0);
  assert.ok(logs.join("\n").includes("Usage:"));
});

test("run() dispatches --hasChanged to the staged-file comparison", async () => {
  await writeStagedFiles({ "sites.json": '{"sites":[]}\n' });
  await writeSavedFiles({ "sites-old.json": '{"sites":[]}\n' });
  assert.equal(await run(["--hasChanged"]), EXIT.IDENTICAL, "--hasChanged");
});

test("run() rejects on an unknown option", async () => {
  await assert.rejects(() => run(["--unknown"]), TypeError);
});

test("actionsForFlags resolves --all to the canonical order", () => {
  assert.deepEqual(
    actionsForFlags({
      all: true,
      pull: false,
      getOld: false,
      hasChanged: false,
      save: false,
      help: false,
    }),
    ["pull", "getOld", "hasChanged", "save"],
  );
});

test("actionsForFlags keeps only the requested actions, in order", () => {
  assert.deepEqual(
    actionsForFlags({
      all: false,
      pull: true,
      getOld: false,
      hasChanged: true,
      save: false,
      help: false,
    }),
    ["pull", "hasChanged"],
  );
});

test("runActions stops at the first error", async () => {
  const failing = async () => EXIT.ERROR;
  const ok = async () => EXIT.OK;
  assert.equal(
    await runActions(["pull", "getOld"], { pull: failing, getOld: ok, hasChanged: ok, save: ok }),
    EXIT.ERROR,
  );
  assert.equal(
    await runActions(["pull", "getOld"], { pull: ok, getOld: failing, hasChanged: ok, save: ok }),
    EXIT.ERROR,
  );
});

test("pullSitesJson saves the file from the default path", async () => {
  const content = '{"sites":[]}\n';
  const client = makeFakeClient({
    contents: { "plugin.video.vstream/resources/sites.json": filePayload(content) },
  });
  const code = await pullSitesJson(client);
  assert.equal(code, EXIT.OK);
  assert.deepEqual(client.getContentCalls, ["plugin.video.vstream/resources/sites.json"]);
  assert.equal(client.getTreeCalls, 0, "no tree search when the default path exists");
  const staged = await fs.readFile(path.join(dataDir(), "sites.json"), "utf8");
  assert.equal(staged, content);
});

test("pullSitesJson falls back to a tree search when the file moved", async () => {
  const content = '{"sites":[1]}\n';
  const movedPath = "plugin.video.vstream/data/sites.json";
  const client = makeFakeClient({
    contents: { [movedPath]: filePayload(content) },
    tree: {
      truncated: false,
      tree: [
        { type: "tree", path: "plugin.video.vstream" },
        { type: "blob", path: "unrelated/README.md" },
        { type: "blob", path: movedPath },
      ],
    },
  });
  const code = await pullSitesJson(client);
  assert.equal(code, EXIT.OK);
  assert.equal(client.getTreeCalls, 1, "tree searched after a 404 on the default path");
  const staged = await fs.readFile(path.join(dataDir(), "sites.json"), "utf8");
  assert.equal(staged, content);
});

test("pullSitesJson exits 2 when the file cannot be found", async () => {
  const client = makeFakeClient({
    tree: { truncated: false, tree: [{ type: "blob", path: "other/file.json" }] },
  });
  const { code, logs } = await captureLogs(() => pullSitesJson(client));
  assert.equal(code, EXIT.ERROR);
  assert.ok(
    logs.some((line) => line.includes("pullSitesJson")),
    "logs the failure",
  );
});

test("pullSitesJson exits 2 when the default path is a directory", async () => {
  const client = makeFakeClient({
    contents: {
      "plugin.video.vstream/resources/sites.json": [
        {
          type: "file",
          name: "sites.json",
          path: "plugin.video.vstream/resources/sites.json/sites.json",
        },
      ],
    },
  });
  const code = await pullSitesJson(client);
  assert.equal(code, EXIT.ERROR);
});

test("getOldSitesJson stages the file from the vstream2 repo and prints it", async () => {
  const content = '{"sites":[]}\n';
  const client = makeFakeClient({ contents: { "sites.json": filePayload(content) } });
  const { code, logs } = await captureLogs(() => getOldSitesJson(client));
  assert.equal(code, EXIT.OK);
  assert.deepEqual(client.getContentCalls, ["sites.json"]);
  const staged = await fs.readFile(path.join(savedDir(), "sites-old.json"), "utf8");
  assert.equal(staged, content);
  assert.equal(logs.at(-1), content, "prints the content to stdout");
});

test("getOldSitesJson treats a missing file as a first run and clears the stale copy", async () => {
  const client = makeFakeClient({});
  const dir = await ensureSavedDir();
  const staged = path.join(dir, "sites-old.json");
  await fs.writeFile(staged, "stale");
  const { code, logs } = await captureLogs(() => getOldSitesJson(client));
  assert.equal(code, EXIT.OK);
  assert.ok(
    logs.some((line) => line.includes("first run")),
    "logs the first run",
  );
  await assert.rejects(() => fs.access(staged), { code: "ENOENT" });
});

test("getOldSitesJson exits 2 on an unexpected response", async () => {
  const client = makeFakeClient({ contents: { "sites.json": { type: "dir" } } });
  const code = await getOldSitesJson(client);
  assert.equal(code, EXIT.ERROR);
});

test("hasChangedSitesJson exits 2 when sites.json is not staged", async () => {
  await removeDataFile("sites.json");
  const { code, logs } = await captureLogs(() => hasChangedSitesJson());
  assert.equal(code, EXIT.ERROR);
  assert.ok(
    logs.some((line) => line.includes("run --pull first")),
    "logs the hint",
  );
});

test("hasChangedSitesJson exits 0 on a first run (no sites-old.json)", async () => {
  await writeStagedFiles({ "sites.json": '{"sites":[]}\n' });
  await removeSavedFile("sites-old.json");
  assert.equal(await hasChangedSitesJson(), EXIT.OK);
});

test("hasChangedSitesJson exits 1 when the staged files are identical", async () => {
  await writeStagedFiles({ "sites.json": '{"sites":[]}\n' });
  await writeSavedFiles({ "sites-old.json": '{"sites":[]}\n' });
  assert.equal(await hasChangedSitesJson(), EXIT.IDENTICAL);
});

test("hasChangedSitesJson exits 0 when the staged files differ", async () => {
  await writeStagedFiles({ "sites.json": '{"sites":[1]}\n' });
  await writeSavedFiles({ "sites-old.json": '{"sites":[]}\n' });
  assert.equal(await hasChangedSitesJson(), EXIT.OK);
});

test("saveSitesJson exits 2 when GITHUB_TOKEN is missing", async () => {
  const original = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  try {
    await writeStagedFiles({ "sites.json": '{"sites":[]}\n' });
    const client = makeFakeClient({});
    const { code, logs } = await captureLogs(() => saveSitesJson(client));
    assert.equal(code, EXIT.ERROR);
    assert.ok(
      logs.some((line) => line.includes("GITHUB_TOKEN")),
      "logs the cause",
    );
    assert.equal(client.saveCalls.length, 0, "no commit without a token");
  } finally {
    if (original !== undefined) {
      process.env.GITHUB_TOKEN = original;
    }
  }
});

test("saveSitesJson exits 2 when sites.json is not staged", async () => {
  await removeDataFile("sites.json");
  const client = makeFakeClient({});
  const { code, logs } = await captureLogs(() => saveSitesJson(client));
  assert.equal(code, EXIT.ERROR);
  assert.ok(
    logs.some((line) => line.includes("run --pull first")),
    "logs the hint",
  );
  assert.equal(client.saveCalls.length, 0);
});

test("saveSitesJson creates the file on a first run without a sha", async () => {
  const content = '{"sites":[]}\n';
  await writeStagedFiles({ "sites.json": content });
  const client = makeFakeClient({});
  const { code, logs } = await captureLogs(() => saveSitesJson(client));
  assert.equal(code, EXIT.OK);
  assert.deepEqual(client.getContentCalls, ["sites.json"], "checks the repo first");
  assert.equal(client.saveCalls.length, 1);
  const call = client.saveCalls[0];
  assert.ok(call);
  assert.equal(call.owner, "julkart");
  assert.equal(call.repo, "vstream2");
  assert.equal(call.path, "sites.json");
  assert.equal(call.message, "Add sites.json");
  assert.equal(call.content, Buffer.from(content, "utf8").toString("base64"));
  assert.equal(call.sha, undefined, "no sha when the file is created");
  assert.ok(
    logs.some((line) => line.includes("fake-commit-sha")),
    "logs the commit",
  );
});

test("saveSitesJson updates the file with its blob sha when it differs", async () => {
  const staged = '{"sites":[1]}\n';
  const payload = filePayload('{"sites":[]}\n');
  await writeStagedFiles({ "sites.json": staged });
  const client = makeFakeClient({ contents: { "sites.json": payload } });
  const { code, logs } = await captureLogs(() => saveSitesJson(client));
  assert.equal(code, EXIT.OK);
  assert.deepEqual(client.getContentCalls, ["sites.json"]);
  assert.equal(client.saveCalls.length, 1);
  const call = client.saveCalls[0];
  assert.ok(call);
  assert.equal(call.message, "Update sites.json");
  assert.equal(call.sha, payload.sha, "passes the blob sha of the replaced file");
  assert.equal(call.content, Buffer.from(staged, "utf8").toString("base64"));
  assert.ok(
    logs.some((line) => line.includes("fake-commit-sha")),
    "logs the commit",
  );
});

test("saveSitesJson skips the commit when the repository is up to date", async () => {
  const content = '{"sites":[]}\n';
  await writeStagedFiles({ "sites.json": content });
  const client = makeFakeClient({ contents: { "sites.json": filePayload(content) } });
  const { code, logs } = await captureLogs(() => saveSitesJson(client));
  assert.equal(code, EXIT.OK);
  assert.equal(client.saveCalls.length, 0, "no commit when the content matches");
  assert.ok(
    logs.some((line) => line.includes("up to date")),
    "logs the result",
  );
});
