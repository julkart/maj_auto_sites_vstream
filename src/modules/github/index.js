/**
 * github module — pure logic for the `manageVstreamCode` CLI.
 *
 * The `sites.json` file is synced between two repositories:
 *
 * - Upstream: `Kodi-vStream/venom-xbmc-addons` (branch `Beta`),
 *   `plugin.video.vstream/resources/sites.json`.
 * - Local: `julkart/vstream2`, `sites.json` (repo root).
 *
 * Staging files are stored in the working directory resolved by
 * `#shared/tmp.js` (system temporary directory, `.data`):
 *
 * - `sites.json` — copy pulled from the upstream repository.
 * - `sites-old.json` — copy fetched from the `vstream2` repository.
 */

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
 * Pull `sites.json` from the upstream repository
 * (`Kodi-vStream/venom-xbmc-addons`, branch `Beta`) and copy it into the
 * working directory as `sites.json`.
 *
 * TODO: fetch the file through `@octokit/rest` using `GITHUB_TOKEN`, then
 *   write it to `path.join(dataDir(), "sites.json")` after `ensureDataDir()`.
 *
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function pullSitesJson() {
  return EXIT.OK;
}

/**
 * Fetch `sites.json` from the `vstream2` repository (`julkart/vstream2`),
 * save it into the working directory as `sites-old.json` and print its
 * content to stdout.
 *
 * TODO: fetch the file through `@octokit/rest` using `GITHUB_TOKEN`, write it
 *   to `path.join(dataDir(), "sites-old.json")`, then print it.
 *
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function getOldSitesJson() {
  return EXIT.OK;
}

/**
 * Compare the two staged files: `sites.json` (pulled from upstream) and
 * `sites-old.json` (fetched from `vstream2`).
 *
 * TODO: read both files from `dataDir()` and compare their content.
 *
 * @returns {Promise<number>} `EXIT.OK` when the files differ,
 *   `EXIT.IDENTICAL` when they are identical, `EXIT.ERROR` on failure
 *   (missing file, read error).
 */
export async function hasChangedSitesJson() {
  return EXIT.OK;
}

/**
 * Save the current `sites.json` (the copy staged in the working directory)
 * into the `vstream2` repository (`julkart/vstream2`).
 *
 * TODO: read `path.join(dataDir(), "sites.json")` and commit it to
 *   `julkart/vstream2` through `@octokit/rest` using `GITHUB_TOKEN`.
 *
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function saveSitesJson() {
  return EXIT.OK;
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
 * @returns {Promise<number>} Exit code of the last action executed.
 */
export async function runActions(actions) {
  let code = EXIT.OK;
  for (const action of actions) {
    code = await handlerFor(action)();
    if (code === EXIT.ERROR) {
      break;
    }
  }
  return code;
}
