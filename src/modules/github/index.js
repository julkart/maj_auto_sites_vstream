/**
 * github module — pure logic for the `manageVstreamCode` CLI.
 *
 * The `sites.json` file is synced between two repositories:
 *
 * - Upstream: `Kodi-vStream/venom-xbmc-addons` (branch `Beta`),
 *   `plugin.video.vstream/resources/sites.json`.
 * - Local: `julkart/vstream2`, `sites.json` (repo root).
 *
 * Staging files:
 *
 * - `sites.json` — copy pulled from the upstream repository, kept in the
 *   working directory resolved by `#shared/tmp.js` (system temporary
 *   directory, `.data`).
 * - `sites-old.json` — copy fetched from the `vstream2` repository, kept
 *   in the persistent `saved/` directory at the project root (it survives
 *   reboots and tmp cleanup).
 */

/** @import { GithubEnv } from "../../shared/config.js"; */

import fs from "node:fs/promises";
import path from "node:path";

import { Octokit } from "@octokit/rest";

import { loadGithubEnv } from "#shared/config.js";
import {
  dataDir,
  ensureDataDir,
  ensureSavedDir,
  ensureSavedFile,
  removeSavedFile,
  savedDir,
} from "#shared/tmp.js";

/**
 * Process exit codes.
 *
 * @constant {Readonly<{ OK: 0, IDENTICAL: 1, ERROR: 2 }>}
 */
export const EXIT = {
  OK: 0,
  /** The two sites.json files are identical (`--hasChanged` only). */
  IDENTICAL: 1,
  /** An error occurred. */
  ERROR: 2,
};

/**
 * @typedef {"pull" | "getOld" | "hasChanged" | "save"} Action
 */

/**
 * Actions in canonical execution order (also the `--all` sequence).
 *
 * @type {readonly Action[]}
 */
const ACTIONS = ["pull", "getOld", "hasChanged", "save"];

/**
 * @typedef {Readonly<{
 *   pull: boolean,
 *   getOld: boolean,
 *   hasChanged: boolean,
 *   save: boolean,
 *   all: boolean,
 *   help: boolean,
 * }>} Flags
 */

/**
 * Upstream project hosting `sites.json` (public repository).
 *
 * @constant {Readonly<{ owner: string, repo: string, branch: string }>}
 */
const UPSTREAM = {
  owner: "Kodi-vStream",
  repo: "venom-xbmc-addons",
  branch: "Beta",
};

/**
 * Default location of `sites.json` in the upstream repository.
 *
 * @constant
 */
const UPSTREAM_SITES_PATH = "plugin.video.vstream/resources/sites.json";

/**
 * Staged file name for the copy pulled from the upstream repository.
 *
 * @constant
 */
const STAGED_SITES_FILE = "sites.json";

/**
 * Staged file name for the copy fetched from the `vstream2` repository.
 *
 * @constant
 */
const STAGED_OLD_SITES_FILE = "sites-old.json";

/**
 * Path of `sites.json` in the `vstream2` repository (repo root).
 *
 * @constant
 */
const LOCAL_SITES_PATH = "sites.json";

/**
 * @typedef {Readonly<{
 *   owner: string,
 *   repo: string,
 *   path: string,
 *   sha?: string,
 *   raw: Buffer,
 * }>} FileRef
 */

/**
 * Location of a file in a repository (content not yet downloaded).
 *
 * @typedef {Readonly<{
 *   owner: string,
 *   repo: string,
 *   path: string,
 * }>} FileLocation
 */

/**
 * Shape of the payload returned by the contents API for a single entry.
 *
 * @typedef {Readonly<{
 *   type: string,
 *   name?: string,
 *   path?: string,
 *   sha?: string,
 *   encoding?: string,
 *   content?: string,
 * }>} ContentEntry
 */

/**
 * Minimal GitHub API surface used by this module.
 *
 * Both a real `Octokit` instance and the test fakes satisfy this interface.
 *
 * @typedef {Readonly<{
 *   repos: Readonly<{
 *     getContent: (params: { owner: string, repo: string, path: string }) => Promise<{
 *       data: ContentEntry | ContentEntry[],
 *     }>,
 *     createOrUpdateFileContents: (params: {
 *       owner: string,
 *       repo: string,
 *       path: string,
 *       message: string,
 *       content: string,
 *       sha?: string,
 *     }) => Promise<{
 *       data: { commit: { sha?: string } },
 *     }>,
 *   }>,
 *   git: Readonly<{
 *     getTree: (params: {
 *       owner: string,
 *       repo: string,
 *       tree_sha: string,
 *       recursive?: string,
 *     }) => Promise<{
 *       data: { truncated: boolean, tree: Array<{ type: string, path: string }> },
 *     }>,
 *   }>,
 * }>} GithubClient
 */

/**
 * Create an Octokit client from the GitHub environment.
 *
 * Public repositories can be read without a token (60 requests/hour per
 * IP); providing `GITHUB_TOKEN` raises the limit to 5000/hour.
 *
 * @param {GithubEnv} env
 * @returns {GithubClient}
 */
function createGithubClient(env) {
  return env.GITHUB_TOKEN ? new Octokit({ auth: env.GITHUB_TOKEN }) : new Octokit();
}

/**
 * @param {unknown} error
 * @returns {boolean} `true` when the error is a GitHub 404 response.
 */
function isNotFound(error) {
  return typeof error === "object" && error !== null && "status" in error && error.status === 404;
}

/**
 * Download a file from a repository through the contents API.
 *
 * @param {GithubClient} client
 * @param {string} owner
 * @param {string} repo
 * @param {string} filePath
 * @returns {Promise<FileRef>} File location and raw content.
 * @throws {Error} On a GitHub 404 or an unexpected response shape
 *   (directory listing, symlink, submodule, missing base64 content).
 */
async function fetchFile(client, owner, repo, filePath) {
  const { data } = await client.repos.getContent({ owner, repo, path: filePath });
  if (
    Array.isArray(data) ||
    data.type !== "file" ||
    data.encoding !== "base64" ||
    typeof data.content !== "string"
  ) {
    throw new Error(`unexpected response for ${filePath}`);
  }
  return {
    owner,
    repo,
    path: filePath,
    ...(typeof data.sha === "string" ? { sha: data.sha } : {}),
    raw: Buffer.from(data.content, "base64"),
  };
}

/**
 * Locate `sites.json` in the upstream repository tree, without cloning it.
 *
 * Uses `GET /repos/{owner}/{repo}/git/trees/{ref}?recursive=1` and filters
 * the entries by file name.
 *
 * @param {GithubClient} client
 * @returns {Promise<FileLocation>} Location of the found file.
 * @throws {Error} When the tree is truncated, the file is missing, or the
 *   API fails.
 */
async function searchSitesJsonInTree(client) {
  const { owner, repo, branch } = UPSTREAM;
  const { data } = await client.git.getTree({
    owner,
    repo,
    tree_sha: branch,
    recursive: "1",
  });
  if (data.truncated) {
    throw new Error(
      `tree of ${owner}/${repo}@${branch} is truncated, cannot search for ${STAGED_SITES_FILE}`,
    );
  }
  const matches = data.tree.filter(
    (entry) => entry.type === "blob" && path.basename(entry.path) === STAGED_SITES_FILE,
  );
  if (matches.length === 0) {
    throw new Error(`no ${STAGED_SITES_FILE} found in ${owner}/${repo}@${branch}`);
  }
  // Prefer the plugin.video.vstream path when several candidates exist.
  const match =
    matches.find((entry) => entry.path.startsWith("plugin.video.vstream")) ?? matches[0];
  if (match === undefined) {
    throw new Error(`no ${STAGED_SITES_FILE} found in ${owner}/${repo}@${branch}`);
  }
  return { owner, repo, path: match.path };
}

/**
 * Fetch `sites.json` from the upstream repository, without cloning it.
 *
 * The known default path is tried first (single request). When the file
 * has been moved, a recursive tree search locates it by file name
 * (2 additional requests).
 *
 * @param {GithubClient} client
 * @returns {Promise<FileRef>} File location and raw content.
 * @throws {Error} When the file cannot be found or the API fails.
 */
async function fetchUpstreamSitesJson(client) {
  const { owner, repo } = UPSTREAM;
  try {
    return await fetchFile(client, owner, repo, UPSTREAM_SITES_PATH);
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }
  const found = await searchSitesJsonInTree(client);
  return await fetchFile(client, found.owner, found.repo, found.path);
}

/**
 * Read a staged file from a directory.
 *
 * @param {string} dir Directory containing the staged file.
 * @param {string} fileName File name inside the directory.
 * @returns {Promise<Buffer | null>} The raw bytes, or `null` when the
 *   file does not exist.
 * @throws {NodeJS.ErrnoException} On any read error other than ENOENT.
 */
async function readStagedFile(dir, fileName) {
  try {
    return await fs.readFile(path.join(dir, fileName));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/**
 * Pull `sites.json` from the upstream repository
 * (`Kodi-vStream/venom-xbmc-addons`, branch `Beta`) and copy it into the
 * working directory as `sites.json`.
 *
 * Works without `GITHUB_TOKEN` (public repository, 60 requests/hour);
 * the token is used when present.
 *
 * @param {GithubClient} [client] Optional client (injected for tests).
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function pullSitesJson(client) {
  try {
    const github = client ?? createGithubClient(loadGithubEnv());
    const dir = await ensureDataDir();
    const file = await fetchUpstreamSitesJson(github);
    await fs.writeFile(path.join(dir, STAGED_SITES_FILE), file.raw);
    return EXIT.OK;
  } catch (error) {
    console.error(`pullSitesJson: ${error instanceof Error ? error.message : error}`);
    return EXIT.ERROR;
  }
}

/**
 * Fetch `sites.json` from the `vstream2` repository (owner and name taken
 * from `GITHUB_OWNER`/`GITHUB_REPO`), save it into the `saved/` directory
 * as `sites-old.json` and print its content to stdout.
 *
 * The repository is private, so `GITHUB_TOKEN` is required.
 *
 * When the file does not exist in the repository yet (first run), a message
 * is logged, any stale copy is removed, and `EXIT.OK` is returned so the
 * `--all` chain can continue to `--save`.
 *
 * @param {GithubClient} [client] Optional client (injected for tests).
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function getOldSitesJson(client) {
  try {
    const env = loadGithubEnv();
    const github = client ?? createGithubClient(env);
    /** @type {FileRef | undefined} */
    let file;
    try {
      file = await fetchFile(github, env.GITHUB_OWNER, env.GITHUB_REPO, LOCAL_SITES_PATH);
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
      console.log(
        `getOldSitesJson: no ${STAGED_OLD_SITES_FILE} in ${env.GITHUB_OWNER}/${env.GITHUB_REPO}, first run`,
      );
      await removeSavedFile(STAGED_OLD_SITES_FILE);
      return EXIT.OK;
    }
    const dir = await ensureSavedDir();
    await fs.writeFile(path.join(dir, STAGED_OLD_SITES_FILE), file.raw);
    console.log(file.raw.toString("utf8"));
    return EXIT.OK;
  } catch (error) {
    console.error(`getOldSitesJson: ${error instanceof Error ? error.message : error}`);
    return EXIT.ERROR;
  }
}

/**
 * Compare the two staged files: `sites.json` (pulled from upstream) and
 * `sites-old.json` (fetched from the `vstream2` repository).
 *
 * A missing `sites-old.json` means the repository has no `sites.json`
 * yet (first run): the files are considered different.
 *
 * @returns {Promise<number>} `EXIT.OK` when the files differ,
 *   `EXIT.IDENTICAL` when they are identical, `EXIT.ERROR` on failure
 *   (missing `sites.json`, read error).
 */
export async function hasChangedSitesJson() {
  try {
    const current = await readStagedFile(dataDir(), STAGED_SITES_FILE);
    if (current === null) {
      throw new Error(`no ${STAGED_SITES_FILE} staged in ${dataDir()}, run --pull first`);
    }
    const previous = await readStagedFile(savedDir(), STAGED_OLD_SITES_FILE);
    if (previous === null) {
      return EXIT.OK;
    }
    return current.equals(previous) ? EXIT.IDENTICAL : EXIT.OK;
  } catch (error) {
    console.error(`hasChangedSitesJson: ${error instanceof Error ? error.message : error}`);
    return EXIT.ERROR;
  }
}

/**
 * Ensure the staging layout is ready before running any action:
 *
 * - the `saved/` directory exists (persistent backup, project root);
 * - `sites-old.json` exists in `saved/`, created empty when missing so
 *   `--hasChanged` compares against an empty file on a first run.
 *
 * @returns {Promise<void>}
 * @throws {NodeJS.ErrnoException} When the directory or file cannot be
 *   created or accessed.
 */
export async function ensureStaging() {
  await ensureSavedDir();
  await ensureSavedFile(STAGED_OLD_SITES_FILE);
}

/**
 * Save the staged `sites.json` into the `vstream2` repository
 * (`GITHUB_OWNER`/`GITHUB_REPO`, file at the repository root).
 *
 * The repository is private, so `GITHUB_TOKEN` is required. The current
 * repository content is fetched first: when it already matches the staged
 * file, no commit is made. On a first run (file missing in the repository)
 * the file is created; otherwise it is updated with its blob SHA.
 *
 * @param {GithubClient} [client] Optional client (injected for tests).
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function saveSitesJson(client) {
  try {
    const env = loadGithubEnv();
    const github = client ?? createGithubClient(env);
    if (!env.GITHUB_TOKEN) {
      throw new Error("GITHUB_TOKEN is required to save to a private repository");
    }
    const staged = await readStagedFile(dataDir(), STAGED_SITES_FILE);
    if (staged === null) {
      throw new Error(`no ${STAGED_SITES_FILE} staged in ${dataDir()}, run --pull first`);
    }
    /** @type {string | undefined} */
    let sha;
    try {
      const current = await fetchFile(github, env.GITHUB_OWNER, env.GITHUB_REPO, LOCAL_SITES_PATH);
      if (current.raw.equals(staged)) {
        console.log(
          `saveSitesJson: ${LOCAL_SITES_PATH} is up to date in ${env.GITHUB_OWNER}/${env.GITHUB_REPO}, nothing to commit`,
        );
        return EXIT.OK;
      }
      sha = current.sha;
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
      // First run: the file does not exist in the repository yet.
    }
    const { data } = await github.repos.createOrUpdateFileContents({
      owner: env.GITHUB_OWNER,
      repo: env.GITHUB_REPO,
      path: LOCAL_SITES_PATH,
      message: sha === undefined ? `Add ${LOCAL_SITES_PATH}` : `Update ${LOCAL_SITES_PATH}`,
      content: staged.toString("base64"),
      ...(sha === undefined ? {} : { sha }),
    });
    console.log(
      `saveSitesJson: ${LOCAL_SITES_PATH} saved to ${env.GITHUB_OWNER}/${env.GITHUB_REPO} (commit ${data.commit.sha})`,
    );
    return EXIT.OK;
  } catch (error) {
    console.error(`saveSitesJson: ${error instanceof Error ? error.message : error}`);
    return EXIT.ERROR;
  }
}

/**
 * @param {Action} action
 * @returns {() => Promise<number>} Handler for the given action.
 */
function handlerFor(action) {
  switch (action) {
    case "pull":
      return pullSitesJson;
    case "getOld":
      return getOldSitesJson;
    case "hasChanged":
      return hasChangedSitesJson;
    case "save":
      return saveSitesJson;
  }
}

/**
 * Resolve the actions to run from the parsed flags, in canonical order.
 *
 * @param {Flags} flags
 * @returns {Action[]} Actions to run, in execution order.
 */
export function actionsForFlags(flags) {
  if (flags.all) {
    return [...ACTIONS];
  }
  return ACTIONS.filter((action) => flags[action]);
}

/**
 * Run the given actions in order. Stop at the first error (`EXIT.ERROR`);
 * the returned code is that of the last action executed.
 *
 * @param {Action[]} actions
 * @param {Partial<Record<Action, () => Promise<number>>>} [handlers] Optional
 *   handlers overriding the defaults (injected for tests).
 * @returns {Promise<number>} Exit code of the last action executed.
 */
export async function runActions(actions, handlers) {
  let code = EXIT.OK;
  for (const action of actions) {
    code = await (handlers?.[action] ?? handlerFor(action))();
    if (code === EXIT.ERROR) {
      break;
    }
  }
  return code;
}
