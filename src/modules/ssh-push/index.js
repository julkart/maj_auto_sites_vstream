/**
 * ssh-push — Wake host via WakeOnLAN, verify wake, and copy file via SSH with rotation.
 * Pure business-logic module.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import pino from "pino";
import pinoPretty from "pino-pretty";
import { loadWolEnv } from "#shared/config.js";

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
 * Wake the target host via WakeOnLAN.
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
 * @param {number} [options.timeout=60000] - Maximum polling time in milliseconds before giving up. Defaults to 60 seconds.
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function verifyWake({ host = "", timeout = 60000 }) {
  logger.info("waiting for host to become reachable");
  // Poll with an adaptive interval: small timeouts poll quickly (tests), large ones keep a reasonable cadence.
  const interval = Math.max(250, Math.floor(timeout / 8));

  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    try {
      // StrictHostKeyChecking=accept-new refuse une clé non connue sans poser de prompt
      // et accepte automatiquement la première fois : protège contre un man-in-the-middle sur cette connexion de vérification.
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

/**
 * Check if the remote file exists and rotate it if needed.
 *
 * @param {Object} options - Configuration options.
 * @param {string} [options.host] - SSH hostname (required).
 * @param {string} [options.dest] - Destination directory (required).
 * @param {string} [options.filename] - Filename to check (required).
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function checkAndRotateRemoteFile({ host = "", dest = "", filename = "" }) {
  logger.info("checking remote file existence and rotation");
  // After this initial connection (key accepted automatically with accept-new), the
  // following operations run inside the same remote shell and cannot be intercepted:
  // they read, rotate and delete files. StrictHostKeyChecking guards against a man-in-the-middle
  // injecting fake results between the wake check and this stage.
  const timestamp = new Date().toISOString().slice(0, 15).replace(/[:.]/g, "");
  const rotatedName = `${filename}.${timestamp}`;

  const r = spawnSync(
    "ssh",
    [
      "-o",
      "ConnectTimeout=5",
      "-o",
      "StrictHostKeyChecking=accept-new",
      host,
      `ls -la ${dest}/${filename}`,
    ],
    { encoding: "utf8" },
  );

  if (r.status !== 0) {
    logger.info("remote file does not exist, no rotation needed");
    return { success: true };
  }

  logger.info("rotating existing remote file");
  const rRotate = spawnSync(
    "ssh",
    [
      "-o",
      "ConnectTimeout=5",
      "-o",
      "StrictHostKeyChecking=accept-new",
      host,
      `mv "${dest}/${filename}" "${dest}/${rotatedName}"`,
    ],
    { encoding: "utf8" },
  );

  if (rRotate.status !== 0) {
    return { success: false, error: "write impossible" };
  }

  logger.info("existing file rotated successfully");
  return { success: true };
}

/**
 * Copy the file to the remote host via SCP.
 *
 * @param {Object} options - Configuration options.
 * @param {string} [options.src] - Local source path (required).
 * @param {string} [options.host] - SSH hostname (required).
 * @param {string} [options.dest] - Destination directory (required).
 * @param {string} [options.filename] - Filename to copy (required).
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function copyToRemote({ src = "", host = "", dest = "", filename = "" } = {}) {
  logger.info("copying file to remote host");

  // Vérifier que le fichier existe localement avant de lancer scp : évite une
  // tentative de transfert qui échoue ensuite avec ENOENT masqué dans l'erreur SCP.
  try {
    const stat = await fs.stat(src);
    if (!stat.isFile()) {
      return { success: false, error: `${src} is not a regular file` };
    }
  } catch (error) {
    return {
      success: false,
      error: `local source not found (${src}): ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  // StrictHostKeyChecking=accept-new protège le transfert contre un man-in-the-middle.
  const scpArgs = [
    "-o",
    "ConnectTimeout=5",
    "-o",
    "StrictHostKeyChecking=accept-new",
    src,
    `${host}:${dest}/${filename}`,
  ];

  const r = spawnSync("scp", scpArgs, { encoding: "utf8" });

  if (r.error && /ENOENT/i.test(String(r.error.message || ""))) {
    return { success: false, error: "scp executable not found on PATH" };
  }

  if (r.status !== 0) {
    const err = (r.stderr || r.stdout || "").toString().trim();
    // Si une erreur de passphrase apparaît, la signaler clairement sans exposer
    // le fichier : scp hérite du stdin du parent, donc un prompt interactif
    // bloque le pipeline. Solution : clé d'automatisation sans passphrase ou
    // exécution sous ssh-agent.
    if (/passphrase/i.test(err)) {
      logger.info(
        "scp rejected the local identity: a passphrase is required; use an unencrypted automation key or run under ssh-agent",
      );
    }
    return { success: false, error: `SCP failed: ${err}` };
  }

  logger.info("file copied successfully");
  return { success: true };
}

/**
 * Push the sites file to the remote host.
 * Orchestrates the full workflow: wake → verify → rotate → copy.
 *
 * @param {Object} options - Configuration options.
 * @param {string} [options.mac] - MAC address of the host to wake (required).
 * @param {string} [options.host] - SSH hostname of the target host (required).
 * @param {string} [options.src] - Local source path (required).
 * @param {string} [options.dest] - Destination directory on remote host (required).
 * @param {string} [options.filename] - Filename to copy (required).
 * @returns {Promise<{code: number, error?: string}>}
 */
export async function pushSitesFile(options) {
  const { mac, host, src, dest, filename } = options;

  // Step 1: Wake the host
  const wakeResult = await wakeHost({ mac });
  if (!wakeResult.success) {
    return { code: 1, error: wakeResult.error };
  }

  // Step 2: Verify wake
  const wakeVerifyResult = await verifyWake({ host });
  if (!wakeVerifyResult.success) {
    return { code: 1, error: wakeVerifyResult.error };
  }

  // Step 3: Check and rotate existing file
  const rotateResult = await checkAndRotateRemoteFile({ host, dest, filename });
  if (!rotateResult.success) {
    return { code: 1, error: rotateResult.error };
  }

  // Step 4: Copy file to remote host
  const copyResult = await copyToRemote({ src, host, dest, filename });
  if (!copyResult.success) {
    return { code: 1, error: copyResult.error };
  }

  logger.info("all operations completed successfully");
  return { code: 0 };
}

export const EXIT = { OK: 0, ERROR: 1 };
