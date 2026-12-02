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

import { EXIT, pullSitesJson } from "./index.js";

/** Module metadata, consumed by the main program. */
export const meta = {
  name: "manageVstreamCode",
  description:
    "Pull the sites.json file of the plugin.video.vstream project " +
    "(upstream Kodi-vStream/venom-xbmc-addons) into the working directory.",
  options: {
    pull: "Pull sites.json from the upstream repository into the working directory.",
  },
};

/**
 * @typedef {Readonly<{
 *   pull: boolean,
 *   help: boolean,
 * }>} Flags
 */

/**
 * Help text (English).
 */
const HELP = `Usage: manageVstreamCode [options]

Pull the sites.json file of the plugin.video.vstream project from the
upstream repository (Kodi-vStream/venom-xbmc-addons, branch Beta).

Staging file:
  sites.json   copy pulled from the upstream repository, kept in the
               working directory (<system temp>/.data)

Options:
  --pull       Fetch sites.json from the upstream repository and copy it
               into the working directory. Exit 0 on success, 2 on error.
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
 * @param {string[]} argv Arguments, without the Node and script prefixes
 *   (i.e. `process.argv.slice(2)`).
 * @returns {Promise<number>} Process exit code.
 */
export async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      pull: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });

  /** @type {Flags} */
  const flags = {
    pull: values.pull === true,
    help: values.help === true,
  };

  if (flags.help) {
    printHelp();
    return EXIT.OK;
  }

  if (!flags.pull) {
    printHelp();
    return EXIT.OK;
  }

  return pullSitesJson();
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
