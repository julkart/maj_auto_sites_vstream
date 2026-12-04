/**
 * github module — pure logic for the `manageVstreamCode` CLI.
 *
 * The `sites.json` file is pulled from the upstream repository:
 *
 * - Upstream: `Kodi-vStream/venom-xbmc-addons` (branch `Beta`),
 *   `plugin.video.vstream/resources/sites.json`.
 *
 * Destination:
 *
 * - `--to <dir>` — copy into an explicit directory. If omitted, the file
 *   is written into the working directory (`os.tmpdir()/.vstream`, e.g.
 *   `/tmp/.vstream`), which is created when missing.
 */

/** @import { GithubEnv } from "../../shared/config.js"; */

import fs from "node:fs/promises";
import path from "node:path";
import { Octokit } from "@octokit/rest";
import pino from "pino";
import pinoPretty from "pino-pretty";

import { loadGithubEnv } from "#shared/config.js";
import { dataDir, ensureDataDir } from "#shared/tmp.js";

// Pino logger with pino-pretty for human-readable output
const logger = pino(
  pinoPretty({
    colorize: true,
    singleLine: false,
    translateTime: "HH:MM:ss Z",
    ignore: "hostname,pid",
    destination: 1, // stdout
  }),
);

/**
 * Process exit codes.
 *
 * @constant {Readonly<{ OK: 0, ERROR: 2 }>}
 */
export const EXIT = {
  OK: 0,
  /** An error occurred. */
  ERROR: 2,
};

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
 * Logging surface used by {@link pullSitesJson}: the pino `Logger`
 * created at module scope satisfies it, and tests can inject a fake.
 *
 * @typedef {Readonly<{
 *   info: (message: string) => void,
 *   error: (message: string) => void,
 * }>} Logger
 */

/**
 * Options for {@link pullSitesJson}.
 *
 * @typedef {Readonly<{
 *   client?: GithubClient,
 *   destDir?: string,
 *   logger?: Logger,
 * }>} PullOptions
 */

/**
 * Pull `sites.json` from the upstream repository
 * (`Kodi-vStream/venom-xbmc-addons`, branch `Beta`) and copy it into the
 * destination directory as `sites.json`.
 *
 * When no `--to` directory is provided, the file is written into the
 * working directory (`os.tmpdir()/.vstream`, e.g. `/tmp/.vstream`), which
 * is created when missing (see `#shared/tmp.js`).
 *
 * Works without `GITHUB_TOKEN` (public repository, 60 requests/hour);
 * the token is used when present.
 *
 * @param {PullOptions} [options] Pull options.
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function pullSitesJson(options = {}) {
  const usesDefaultDest = options.destDir === undefined;
  const destDir = (options.destDir ?? dataDir()).replace(/\/+$/, "");
  const log = options.logger ?? logger;
  const { owner, repo, branch } = UPSTREAM;
  log.info(`fetching ${STAGED_SITES_FILE} from ${owner}/${repo}@${branch}`);
  try {
    const github = options.client ?? createGithubClient(loadGithubEnv());
    const file = await fetchUpstreamSitesJson(github);
    if (usesDefaultDest) {
      await ensureDataDir();
    }
    const dest = path.join(destDir, STAGED_SITES_FILE);
    await fs.writeFile(dest, file.raw);
    log.info(`${STAGED_SITES_FILE} written to ${dest}`);
    return EXIT.OK;
  } catch (error) {
    log.error(`pullSitesJson: ${error instanceof Error ? error.message : error}`);
    return EXIT.ERROR;
  }
}
