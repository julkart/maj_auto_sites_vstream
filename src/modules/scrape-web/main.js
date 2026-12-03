#!/usr/bin/env node
/**
 * scrapeWeb — CLI entry point of the `scrape-web` module.
 *
 * Thin CLI layer: parses the arguments, then delegates to `./index.js`
 * (pure logic). Run it directly with:
 * `node src/modules/scrape-web/main.js [options]`.
 */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { EXIT, resolveUrl } from "./index.js";

/** Module metadata, consumed by the main program. */
export const meta = {
  name: "scrapeWeb",
  description:
    "Resolve a URL-like string against the app.oustreamer.com site " +
    "directory: extracts the domain label (basename) and prints the " +
    "matching site's resolved URL.",
  options: {
    url: "URL-like string to resolve against the site directory.",
    help: "Show this help.",
  },
};

/**
 * Help text (English).
 */
const HELP = `Usage: scrapeWeb [options]

Resolve a URL-like string against the app.oustreamer.com site directory
and print the matching site's resolved URL on stdout.

The input is reduced to its "basename": the domain label without the
scheme, "www.", TLD, or path (e.g. "https://www.wawacity.rentals/xxx"
becomes "wawacity"). The basename is then matched against the site
directory, by domain label first, then by diacritic-insensitive text
search.

Options:
  --url <value>  URL-like string to resolve. Exit 0 when a site is
                 found (URL on stdout), 1 when no site matches, 2 on
                 usage or network error.
  -h, --help     Show this help.

Environment:
  SCRAPE_BASE_URL   Directory API base URL
                   (default: https://app.oustreamer.com).
  SCRAPE_DELAY_MS   Delay in milliseconds between paginated requests
                   (default: 1000).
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
      url: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });

  if (values.help === true) {
    printHelp();
    return EXIT.OK;
  }

  const url = values.url;
  if (url === undefined) {
    printHelp();
    return EXIT.OK;
  }

  return resolveUrl(url);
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
