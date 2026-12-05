/**
 * wake — Wake-on-LAN module (pure logic).
 *
 * Wakes a target host with a WOL magic packet sent through the `wakeonlan`
 * binary (installed via mise, `pipx:` backend), then polls it over SSH until
 * it answers.
 *
 * Thin pure-logic layer: `main.js` parses the CLI and delegates to the
 * exported functions here. The module shells out to the `wakeonlan` and `ssh`
 * binaries (`spawnSync`); tests fake both via `mock.method` +
 * `syncBuiltinESMExports`, so no real network call is ever made.
 */

import { spawnSync } from "node:child_process";
import pino from "pino";
import pinoPretty from "pino-pretty";

import { loadWolEnv } from "#shared/config.js";

// Pino logger with pino-pretty for human-readable output.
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
 * Exit codes shared by the CLI and the tests.
 *
 * @constant {Readonly<{ OK: 0, ERROR: 1, USAGE: 2 }>}
 */
export const EXIT = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
};

/**
 * Wake the target host via WakeOnLAN.
 *
 * Sends the WOL magic packet through the `wakeonlan` binary (installed via
 * mise, `pipx:` backend). The broadcast address falls back to the
 * `WOL_BROADCAST` environment variable (default: `192.168.0.255`).
 *
 * @param {Object} options - Configuration options.
 * @param {string} [options.mac] - MAC address of the target host (required).
 * @param {string} [options.broadcast] - Broadcast address for the WOL magic packet. Falls back to the `WOL_BROADCAST` environment variable (default: 192.168.0.255).
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function wakeHost({ mac = "", broadcast } = {}) {
  logger.info("waking host via WakeOnLAN");
  const wolBroadcast = broadcast ?? loadWolEnv().WOL_BROADCAST;
  const r = spawnSync("wakeonlan", ["-o", wolBroadcast, mac], {
    encoding: "utf8",
  });
  if (r.error && /ENOENT/i.test(String(r.error.message || ""))) {
    return { success: false, error: "wakeonlan not found on PATH" };
  }
  if (r.status !== 0) {
    const err = (r.stderr || r.stdout || "").toString().trim();
    return {
      success: false,
      error: `wakeonlan failed (exit ${r.status ?? "unknown"}): ${err}`,
    };
  }
  logger.info("magic packet sent successfully");
  return { success: true };
}

/**
 * Verify that the target host is reachable via SSH.
 *
 * @param {Object} options - Configuration options.
 * @param {string} [options.host] - SSH hostname (required).
 * @param {number} [options.timeout=90000] - Maximum polling time in milliseconds before giving up. Defaults to 90 seconds.
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function verifyWake({ host = "", timeout = 90000 }) {
  logger.info("waiting for host to become reachable");
  // Poll with an adaptive interval: small timeouts poll quickly (tests), large
  // ones keep a reasonable cadence.
  const interval = Math.max(250, Math.floor(timeout / 8));

  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    try {
      // StrictHostKeyChecking=accept-new refuse une clé non connue sans poser de
      // prompt et accepte automatiquement la première fois : protège contre un
      // man-in-the-middle sur cette connexion de vérification.
      const r = spawnSync(
        "ssh",
        ["-o", "ConnectTimeout=5", "-o", "StrictHostKeyChecking=accept-new", host, "echo"],
        { encoding: "utf8" },
      );
      if (r.status === 0) {
        logger.info("host is reachable via SSH");
        return { success: true };
      }
    } catch (_error) {
      // Continue polling
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }

  return { success: false, error: "host unreachable" };
}
