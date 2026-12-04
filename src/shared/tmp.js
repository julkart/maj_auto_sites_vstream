/**
 * Working directory based on the system temporary directory.
 *
 * The path is resolved programmatically at runtime through `os.tmpdir()`,
 * which is portable across platforms:
 *
 * - Linux: `/tmp/.vstream`
 * - macOS: `/tmp/.vstream` (or `$TMPDIR/.vstream` when set)
 * - Windows: `%TEMP%\.vstream`
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Name of the working directory under the system temporary directory. */
const WORK_DIR_NAME = ".vstream";

/** Absolute path of the system temporary directory (no `.vstream` suffix). */
export function tempDir() {
  return os.tmpdir();
}

/**
 * Compute the absolute path of the working directory.
 *
 * @returns {string} Absolute path, e.g. `/tmp/.vstream`.
 */
export function dataDir() {
  return path.join(os.tmpdir(), WORK_DIR_NAME);
}

/**
 * Ensure the working directory exists and is readable and writable,
 * creating it when missing.
 *
 * @returns {Promise<string>} Absolute path of the working directory.
 * @throws {NodeJS.ErrnoException} When the directory cannot be created
 *   or accessed.
 */
export async function ensureDataDir() {
  const dir = dataDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.access(dir, fs.constants.R_OK | fs.constants.W_OK);
  return dir;
}

/**
 * Remove a staged file from the working directory.
 *
 * The removal is silent when the file does not exist (ENOENT).
 *
 * @param {string} fileName File name inside the working directory.
 * @returns {Promise<void>}
 * @throws {NodeJS.ErrnoException} When the file cannot be removed.
 */
export async function removeDataFile(fileName) {
  await fs.rm(path.join(dataDir(), fileName), { force: true });
}
