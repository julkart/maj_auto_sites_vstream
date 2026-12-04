#!/usr/bin/env node
/**
 * manageVstreamCode — CLI entry point of the `github` module.
 *
 * Thin CLI layer: parses the arguments, validates them, then delegates to
 * `./index.js` (pure logic). Run it directly with:
 * `node src/modules/github/main.js [options]`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { EXIT, pullSitesJson } from "./index.js";

/** Module metadata, consumed by the main program. */
export const meta = {
  name: "manageVstreamCode",
  description:
    "Pull the sites.json file of the plugin.video.vstream project " +
    "(upstream Kodi-vStream/venom-xbmc-addons) into a directory.",
  options: {
    pull:
      "Fetch sites.json from the upstream repository and copy it into the " +
      "destination directory. Exit 0 on success, 2 on error.",
    to:
      "Directory to write `sites.json` into. Optional; defaults to the " +
      "working directory (`os.tmpdir()/.vstream`, e.g. `/tmp/.vstream`).",
  },
};

/**
 * @typedef {Readonly<{
 *   pull: boolean,
 *   help: boolean,
 *   to: string | undefined,
 * }>} Flags
 */

/**
 * Help text (English).
 */
const HELP = `Usage: manageVstreamCode [options]

Pull the sites.json file of the plugin.video.vstream project from the
upstream repository (Kodi-vStream/venom-xbmc-addons, branch Beta) and copy
it into a directory.

Destination:
  --to <dir>   Directory to write \`sites.json\` into. If omitted, the
               file is written into the working directory
               (\`os.tmpdir()/.vstream\`, e.g. \`/tmp/.vstream\`), which is
               created when missing.

Options:
  --pull       Fetch sites.json from the upstream repository and copy it
               into the destination directory. Exit 0 on success, 2 on
               error.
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
 * Resolve and validate a `--to` destination directory.
 *
 * Returns an error message on invalid input, or `null` when valid.
 *
 * @param {string | undefined} to Raw option value.
 * @returns {Promise<string | null>} Error message or `null`.
 */
async function validateDestDir(to) {
  if (to === undefined) {
    return null;
  }
  const target = path.resolve(to);
  try {
    const stat = await fs.stat(target);
    if (!stat.isDirectory()) {
      return `error: --to must point to a directory, got file "${target}"`;
    }
    return null;
  } catch (error) {
    // Missing path or permission denied.
    return `error: cannot resolve directory "${target}": ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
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
      to: { type: "string" },
    },
    strict: true,
  });

  /** @type {Flags} */
  const flags = {
    pull: values.pull === true,
    help: values.help === true,
    to: values.to ?? undefined,
  };

  if (flags.help) {
    printHelp();
    return EXIT.OK;
  }

  if (!flags.pull) {
    printHelp();
    return EXIT.OK;
  }

  const destError = await validateDestDir(flags.to);
  if (destError !== null) {
    console.error(destError);
    return EXIT.ERROR;
  }

  return pullSitesJson({ destDir: flags.to });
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
