#!/usr/bin/env node
/**
 * manageVstreamCode — manage the `sites.json` file of the `plugin.video.vstream`
 * project.
 *
 * The file is synced between two repositories:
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

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Module metadata, consumed by the main program. */
export const meta = {
  name: "manageVstreamCode",
  description:
    "Manage the sites.json file of the plugin.video.vstream project " +
    "(upstream Kodi-vStream/venom-xbmc-addons vs local julkart/vstream2).",
  options: {
    pull: "Pull sites.json from the upstream repository into the working directory.",
    getOld: "Fetch and print sites.json from the vstream2 repository.",
    hasChanged: "Compare the upstream copy with the vstream2 copy.",
    save: "Save the current sites.json into the vstream2 repository.",
    all: "Run pull, getOld, hasChanged and save, in this order.",
  },
};

/**
 * Process exit codes.
 *
 * @constant {Readonly<{ OK: 0, IDENTICAL: 1, ERROR: 2 }>}
 */
const EXIT = {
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
 * Help text (English).
 */
const HELP = `Usage: manageVstreamCode [options]

Manage the sites.json file of the plugin.video.vstream project.

Sites live in two places:
  upstream  Kodi-vStream/venom-xbmc-addons (branch Beta),
            plugin.video.vstream/resources/sites.json
  local     julkart/vstream2, sites.json

Staging files are kept in the working directory (<system temp>/.data):
  sites.json       copy pulled from the upstream repository
  sites-old.json   copy fetched from the vstream2 repository

Options:
  --pull       Fetch sites.json from the upstream repository and copy it
               into the working directory. Exit 0 on success, 2 on error.
  --getOld     Fetch sites.json from the vstream2 repository, save it as
               sites-old.json and print it to stdout.
  --hasChanged Compare sites.json (upstream) with sites-old.json
               (vstream2). Exit 0 when they differ, 1 when they are
               identical, 2 on error.
  --save       Save the current sites.json into the vstream2 repository.
  --all        Run --pull, --getOld, --hasChanged and --save in this order.
               Stop at the first error.
  -h, --help   Show this help.
`;

/**
 * Print the help text.
 *
 * @param {string} [text] Optional help text to print instead of the default.
 * @returns {void}
 */
function printHelp(text = HELP) {
  console.log(text);
}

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
function actionsForFlags(flags) {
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
async function runActions(actions) {
  let code = EXIT.OK;
  for (const action of actions) {
    code = await handlerFor(action)();
    if (code === EXIT.ERROR) {
      break;
    }
  }
  return code;
}

/**
 * CLI entry point.
 *
 * @param {string[]} argv Arguments, without the Node and script prefixes
 *   (i.e. `process.argv.slice(2)`).
 * @returns {Promise<number>} Process exit code.
 */
export async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      pull: { type: "boolean" },
      getOld: { type: "boolean" },
      hasChanged: { type: "boolean" },
      save: { type: "boolean" },
      all: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });

  /** @type {Flags} */
  const flags = {
    pull: values.pull === true,
    getOld: values.getOld === true,
    hasChanged: values.hasChanged === true,
    save: values.save === true,
    all: values.all === true,
    help: values.help === true,
  };

  if (flags.help) {
    printHelp();
    return EXIT.OK;
  }

  const actions = actionsForFlags(flags);
  if (actions.length === 0) {
    printHelp();
    return EXIT.OK;
  }

  return runActions(actions);
}

/**
 * Execute when run directly: `node manageVstreamCode.js [options]`.
 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      if (error instanceof TypeError) {
        // Invalid CLI usage (parseArgs strict mode).
        console.error(`error: ${error.message}`);
        console.error("Run with --help for usage.");
        process.exitCode = EXIT.ERROR;
        return;
      }
      throw error;
    });
}
