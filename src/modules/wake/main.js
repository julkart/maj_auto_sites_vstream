#!/usr/bin/env node
/**
 * wake — CLI entry point of the `wake` module.
 *
 * Thin CLI layer: parses the arguments, validates them, then delegates to
 * `./index.js` (pure logic). Run it directly with:
 * `node src/modules/wake/main.js [options]`.
 */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { EXIT, verifyWake, wakeHost } from "./index.js";

/** Module metadata, consumed by the main program. */
export const meta = {
  name: "wake",
  description:
    "Send a Wake-on-LAN magic packet to a host, and optionally wait for " +
    "it to answer over SSH.",
  options: {
    mac:
      "MAC address of the target, AA:BB:CC:DD:EE:FF. Required. The " +
      "WOL broadcast address comes from WOL_BROADCAST (.env).",
    host:
      "SSH host to verify (e.g. julien@192.168.1.12). Optional: when " +
      "given, wait up to 90 s for the host to answer over SSH after the " +
      "wake; without it, the packet is sent and the process exits. " +
      "Exit 0 when the packet was sent (and, if host is given, the host " +
      "answered), 1 otherwise.",
  },
};

/**
 * @typedef {Readonly<{
 *   mac: string | undefined,
 *   host: string | undefined,
 *   help: boolean,
 * }>} Flags
 */

/**
 * CLI entry point.
 *
 * @param {string[]} argv Arguments, without the Node and script prefixes
 *   (i.e. `process.argv.slice(2)`).
 * @returns {Promise<number>} Exit code (0 success, 1 error, 2 usage).
 */
export async function run(argv) {
  let flags;
  try {
    const parsed = parseArgs({
      args: argv,
      options: {
        mac: { type: "string" },
        host: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    });
    flags = {
      mac: parsed.values.mac,
      host: parsed.values.host,
      help: parsed.values.help === true,
    };
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("usage: node src/modules/wake/main.js --mac <mac> [--host <host>]");
    return EXIT.USAGE;
  }

  if (flags.help) {
    printHelp();
    return EXIT.OK;
  }

  if (flags.mac === undefined) {
    console.error("error: --mac is required");
    console.error("usage: node src/modules/wake/main.js --mac <mac> [--host <host>]");
    return EXIT.USAGE;
  }

  const wakeResult = await wakeHost({ mac: flags.mac });
  if (wakeResult.success !== true) {
    console.error(wakeResult.error ?? "wake failed");
    return EXIT.ERROR;
  }

  if (flags.host === undefined) {
    return EXIT.OK;
  }

  const verifyResult = await verifyWake({ host: flags.host });
  if (verifyResult.success !== true) {
    console.error(verifyResult.error ?? "host unreachable");
    return EXIT.ERROR;
  }

  return EXIT.OK;
}

/**
 * Print the CLI help to stdout.
 *
 * @returns {void}
 */
function printHelp() {
  const help = [
    "wake — Wake-on-LAN",
    "",
    "Usage: node src/modules/wake/main.js --mac <mac> [--host <host>]",
    "",
    "Options:",
    `  -m, --mac <mac>    ${meta.options.mac}`,
    `  -h, --help         Show this help`,
    "",
    "The broadcast address is read from WOL_BROADCAST (.env).",
    "When --host is given, the CLI waits up to 90 s for the host to",
    "answer over SSH (polling every second) and exits 1 if it does not.",
  ];
  console.log(help.join("\n"));
}

/**
 * Execute when run directly: `node main.js [options]`.
 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
