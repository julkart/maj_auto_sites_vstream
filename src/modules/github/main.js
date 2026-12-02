#!/usr/bin/env node
/**
 * manageVstreamCode — CLI entry point of the `github` module.
 *
 * Thin CLI layer: parses the arguments, then delegates to `./index.js`
 * (pure logic). Run it directly with:
 * `node src/modules/github/main.js [options]`.
 */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { actionsForFlags, EXIT, ensureStaging, runActions } from "./index.js";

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

Staging files:
  sites.json       copy pulled from the upstream repository, kept in the
                   working directory (<system temp>/.data)
  sites-old.json   copy fetched from the vstream2 repository, kept in the
                   persistent saved/ directory at the project root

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
 * CLI entry point.
 *
 * First ensures the staging layout exists (the `saved/` directory and an
 * empty `sites-old.json`), then dispatches the requested actions.
 *
 * @param {string[]} argv Arguments, without the Node and script prefixes
 *   (i.e. `process.argv.slice(2)`).
 * @returns {Promise<number>} Process exit code.
 * @throws {NodeJS.ErrnoException} When the staging layout cannot be
 *   created or accessed.
 */
export async function run(argv) {
  // Prepare the staging layout (saved/ directory, empty sites-old.json).
  await ensureStaging();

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
 * Execute when run directly: `node main.js [options]`.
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
