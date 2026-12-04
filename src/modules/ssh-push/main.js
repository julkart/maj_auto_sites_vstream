#!/usr/bin/env node

/**
 * ssh-push — CLI entry point for the ssh-push module.
 * Parses arguments and orchestrates the workflow.
 */

import { parseArgs } from "node:util";
import { pushSitesFile } from "./index.js";

const helpText = `Usage: node src/modules/ssh-push/main.js [options] <filename>

Options:
  -h, --help           Show this help message and exit.
  --mac <MAC>          MAC address of the target host to wake (required).
  --host <HOST>        SSH hostname of the target host (required).
  --src <SRC>          Local source path of the file to copy (required).
  --dest <DEST>        Destination directory on the remote host (required).

Examples:
  node src/modules/ssh-push/main.js \
    --mac AA:BB:CC:DD:EE:FF \
    --host remote-host \
    --src /tmp/sites.json \
    --dest /var/home/user/.var/app/tv.kodi.Kodi/data/userdata/addon_data/plugin.video.vstream \
    sites.json
`;

/** @param {string[]} argv */
async function main(argv) {
  /** @type {import("node:util").ParseArgsOptionsConfig} */
  const options = {
    mac: { type: "string" },
    host: { type: "string" },
    src: { type: "string" },
    dest: { type: "string" },
    help: { type: "boolean", default: false },
  };

  /** @type {{ values: Record<string, unknown>; positionals: string[] }} */
  const values = parseArgs({
    args: argv.slice(2),
    options,
    strict: true,
    allowPositionals: true,
  });

  if (values.values.help) {
    console.log(helpText);
    process.exit(0);
  }

  if (values.positionals.length === 0) {
    console.error("error: missing filename argument");
    console.error("usage: --help for usage info");
    process.exit(1);
  }

  const [filename] = values.positionals;

  const errors = [];
  if (!values.values.mac) errors.push("--mac is required");
  if (!values.values.host) errors.push("--host is required");
  if (!values.values.src) errors.push("--src is required");
  if (!values.values.dest) errors.push("--dest is required");
  if (!filename) errors.push("<FILENAME> is required");

  if (errors.length > 0) {
    console.error(errors.join(", "));
    console.error("usage: --help for usage info");
    process.exit(1);
  }

  const result = await pushSitesFile({
    mac: /** @type {string} */ (values.values.mac),
    host: /** @type {string} */ (values.values.host),
    src: /** @type {string} */ (values.values.src),
    dest: /** @type {string} */ (values.values.dest),
    filename,
  });

  if (result.code !== 0) {
    console.error(`error: ${result.error}`);
    process.exit(1);
  }

  console.log("ssh-push: all operations completed successfully");
  process.exit(0);
}

main(process.argv);
