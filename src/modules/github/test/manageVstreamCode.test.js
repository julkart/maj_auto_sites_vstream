import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dataDir, tempDir } from "#shared/tmp.js";
import { EXIT, pullSitesJson } from "../index.js";
import { run } from "../main.js";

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
 * }}
 */
function makeFakeClient(options) {
  /** @type {Record<string, import("../index.js").ContentEntry | import("../index.js").ContentEntry[]>} */
  const contents = options.contents ?? {};
  /** @type {string[]} */
  const getContentCalls = [];
  let getTreeCalls = 0;
  return {
    getContentCalls,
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
 * Build a fake pino-like logger that records the messages it receives.
 *
 * @returns {{
 *   records: Array<{ level: string, message: string }>,
 *   info: (message: string) => void,
 *   error: (message: string) => void,
 * }}
 */
function makeFakeLogger() {
  /** @type {Array<{ level: string, message: string }>} */
  const records = [];
  /**
   * @param {string} level
   * @returns {(message: string) => void}
   */
  const record = (level) => (message) => {
    records.push({ level, message });
  };
  return { records, info: record("info"), error: record("error") };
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

test("run() with --help exits 0 and prints the usage", async () => {
  const { code, logs } = await captureLogs(() => run(["--help"]));
  assert.equal(code, 0);
  const output = logs.join("\n");
  assert.ok(output.includes("--pull"), "help mentions --pull");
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

test("run() rejects on an unknown option", async () => {
  await assert.rejects(() => run(["--unknown"]), TypeError);
});

test("run() exits 2 when --to points to a nonexistent path", async () => {
  const { code, logs } = await captureLogs(() =>
    run(["--pull", "--to", path.join(os.tmpdir(), "does-not-exist")]),
  );
  assert.equal(code, EXIT.ERROR);
  assert.ok(
    logs.some((line) => line.includes("cannot resolve directory")),
    "logs the missing-directory error",
  );
});

test("run() exits 2 when --to points to a file", async () => {
  const tmpFile = path.join(tempDir(), `sites-${Date.now()}.json`);
  await fs.writeFile(tmpFile, '{"a":1}\n');
  try {
    const { code, logs } = await captureLogs(() => run(["--pull", "--to", tmpFile]));
    assert.equal(code, EXIT.ERROR);
    assert.ok(
      logs.some((line) => line.includes("must point to a directory")),
      "logs the file-is-not-a-directory error",
    );
  } finally {
    await fs.rm(tmpFile, { force: true });
  }
});

test("pullSitesJson writes into the data directory by default", async () => {
  const content = '{"sites":[]}\n';
  const client = makeFakeClient({
    contents: { "plugin.video.vstream/resources/sites.json": filePayload(content) },
  });
  const stagedFile = path.join(dataDir(), "sites.json");
  try {
    const code = await pullSitesJson({ client });
    assert.equal(code, EXIT.OK);
    assert.deepEqual(client.getContentCalls, ["plugin.video.vstream/resources/sites.json"]);
    assert.equal(client.getTreeCalls, 0, "no tree search when the default path exists");
    const staged = await fs.readFile(stagedFile, "utf8");
    assert.equal(staged, content);
  } finally {
    await fs.rm(stagedFile, { force: true });
  }
});

test("pullSitesJson writes into a custom --to directory", async () => {
  const dest = path.join(os.tmpdir(), `gh-test-${Date.now()}`);
  await fs.mkdir(dest, { recursive: true });
  try {
    const content = '{"sites":[1]}\n';
    const client = makeFakeClient({
      contents: { "plugin.video.vstream/resources/sites.json": filePayload(content) },
    });
    const code = await pullSitesJson({ client, destDir: dest });
    assert.equal(code, EXIT.OK);
    const staged = await fs.readFile(path.join(dest, "sites.json"), "utf8");
    assert.equal(staged, content);
  } finally {
    await fs.rm(dest, { recursive: true, force: true });
  }
});

test("pullSitesJson falls back to a tree search when the file moved", async () => {
  const dest = path.join(os.tmpdir(), `gh-test-${Date.now()}`);
  await fs.mkdir(dest, { recursive: true });
  try {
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
    const code = await pullSitesJson({ client, destDir: dest });
    assert.equal(code, EXIT.OK);
    assert.equal(client.getTreeCalls, 1, "tree searched after a 404 on the default path");
    const staged = await fs.readFile(path.join(dest, "sites.json"), "utf8");
    assert.equal(staged, content);
  } finally {
    await fs.rm(dest, { recursive: true, force: true });
  }
});

test("pullSitesJson exits 2 when the file cannot be found", async () => {
  const dest = path.join(os.tmpdir(), `gh-test-${Date.now()}`);
  await fs.mkdir(dest, { recursive: true });
  try {
    const client = makeFakeClient({
      tree: { truncated: false, tree: [{ type: "blob", path: "other/file.json" }] },
    });
    const logger = makeFakeLogger();
    const code = await pullSitesJson({ client, destDir: dest, logger });
    assert.equal(code, EXIT.ERROR);
    assert.ok(
      logger.records.some((record) => record.message.includes("pullSitesJson")),
      "logs the failure",
    );
    assert.ok(
      logger.records.some((record) => record.level === "error"),
      "logs the failure at error level",
    );
  } finally {
    await fs.rm(dest, { recursive: true, force: true });
  }
});

test("pullSitesJson exits 2 when the default path is a directory", async () => {
  const dest = path.join(os.tmpdir(), `gh-test-${Date.now()}`);
  await fs.mkdir(dest, { recursive: true });
  try {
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
    const code = await pullSitesJson({ client, destDir: dest });
    assert.equal(code, EXIT.ERROR);
  } finally {
    await fs.rm(dest, { recursive: true, force: true });
  }
});
