#!/usr/bin/env node
/**
 * maj_auto_sites_vstream — top-level CLI entry point.
 *
 * Thin CLI layer built on commander: parses the arguments, validates them,
 * then delegates to `./index.js` (pure logic). Run it directly with:
 * `node src/main.js [options]`.
 *
 * Four exclusive action modes:
 *
 * - `--pull` (with optional `--to <dir>`): pull `sites.json` from GitHub.
 * - `--url <value>`: resolve a URL against the site directory.
 * - `--mac <MAC> --host <HOST> --src <SRC> --dest <DEST>`: push a file.
 * - `--all` (requires `--mac`, `--host`, `--src`, `--dest`): the full
 *   pipeline (pull, URL update, push).
 */

import { Command, Option } from "commander";
import pino from "pino";
import pinoPretty from "pino-pretty";

import { EXIT, pull, runAll, scrape, sshPush } from "./index.js";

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
 * @typedef {Readonly<{
 *   pull: boolean,
 *   to: string | undefined,
 *   url: string | undefined,
 *   mac: string | undefined,
 *   host: string | undefined,
 *   src: string | undefined,
 *   dest: string | undefined,
 *   all: boolean,
 * }>} CliOptions
 */

/**
 * Print a usage error.
 *
 * @param {string} message Error message.
 * @returns {never} Exits the process with `EXIT.ERROR`.
 */
function usageError(message) {
  console.error(`error: ${message}`);
  console.error('run with "-h, --help" for usage');
  process.exit(EXIT.ERROR);
}

/**
 * Build the commander program.
 *
 * @returns {Command} The configured program.
 */
function buildProgram() {
  const program = new Command();
  program
    .name("maj_auto_sites_vstream")
    .description(
      "Web scraping and file-update pipeline: pull sites.json from GitHub, " +
        "update its URLs, push the file to a remote host over SSH.",
    )
    .addOption(new Option("--pull", "Pull sites.json from the upstream GitHub repository"))
    .addOption(
      new Option(
        "--to <dir>",
        "Directory for sites.json (only with --pull, default: working directory)",
      ),
    )
    .addOption(
      new Option("--url <value>", "Resolve a URL against the site directory (scrape-web module)"),
    )
    .addOption(
      new Option("--mac <MAC>", "MAC address of the host to wake (ssh-push, required with --all)"),
    )
    .addOption(
      new Option(
        "--host <HOST>",
        "SSH hostname of the target host (ssh-push, required with --all)",
      ),
    )
    .addOption(
      new Option("--src <SRC>", "Local source file to push (ssh-push, required with --all)"),
    )
    .addOption(
      new Option(
        "--dest <DEST>",
        "Destination directory on the remote host (ssh-push, required with --all)",
      ),
    )
    .addOption(new Option("--all", "Full pipeline: pull, update URLs, push"));
  // `-h, --help` is provided by commander automatically (display usage, exit 0).
  return program;
}

/**
 * CLI entry point.
 *
 * @returns {Promise<number>} Process exit code.
 */
export async function run() {
  const program = buildProgram();
  program.parse(process.argv);
  /** @type {CliOptions} */
  const opts = program.opts();

  const hasPushOptions =
    opts.mac !== undefined ||
    opts.host !== undefined ||
    opts.src !== undefined ||
    opts.dest !== undefined;
  const modes = {
    all: opts.all === true,
    pull: opts.pull === true,
    url: opts.url !== undefined,
    // With --all, the push options are part of --all, not a push mode.
    push: hasPushOptions && opts.all !== true,
  };
  const activeModes = Object.values(modes).filter(Boolean);
  if (activeModes.length > 1) {
    usageError("--pull, --url, --mac/--host/--src/--dest and --all are exclusive");
  }
  if (opts.to !== undefined && !modes.pull) {
    usageError("--to can only be used with --pull");
  }

  if (activeModes.length === 0) {
    program.outputHelp();
    return EXIT.OK;
  }

  const url = opts.url;
  const mac = opts.mac;
  const host = opts.host;
  const src = opts.src;
  const dest = opts.dest;

  /**
   * Names of the push options that are missing.
   *
   * @returns {string[]} Missing option names.
   */
  const missingPushOptions = () =>
    [
      mac === undefined ? "--mac" : null,
      host === undefined ? "--host" : null,
      src === undefined ? "--src" : null,
      dest === undefined ? "--dest" : null,
    ].filter((name) => name !== null);

  if (modes.all || modes.push) {
    if (mac === undefined || host === undefined || src === undefined || dest === undefined) {
      usageError(
        `${modes.all ? "--all" : "ssh-push mode"} requires: ${missingPushOptions().join(", ")}`,
      );
    }
  }

  if (modes.all) {
    if (mac === undefined || host === undefined || src === undefined || dest === undefined) {
      usageError("unreachable: missing required option");
    }
    logger.info("mode: --all (pull, update URLs, push)");
    return runAll({ mac, host, src, dest });
  }

  if (modes.push) {
    if (mac === undefined || host === undefined || src === undefined || dest === undefined) {
      usageError("unreachable: missing required option");
    }
    logger.info("mode: ssh-push");
    return sshPush({ mac, host, src, dest, filename: "sites.json" });
  }

  if (modes.pull) {
    logger.info("mode: --pull");
    return pull({ to: opts.to });
  }

  if (url === undefined) {
    usageError("unreachable: missing required option");
  }
  logger.info("mode: --url");
  return scrape({ url });
}

/**
 * Execute when run directly: `node main.js [options]`.
 */
if (import.meta.url === `file://${process.argv[1]}`) {
  run()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      logger.error(error instanceof Error ? error.message : String(error));
      process.exitCode = EXIT.ERROR;
    });
}
