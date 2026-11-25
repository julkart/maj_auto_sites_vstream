/**
 * Working directory based on the system temporary directory.
 *
 * The path is resolved programmatically at runtime through `os.tmpdir()`,
 * which is portable across platforms:
 *
 * - Linux: `/tmp/.data`
 * - macOS: `/tmp/.data` (or `$TMPDIR/.data` when set)
 * - Windows: `%TEMP%\.data`
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Name of the working directory under the system temporary directory. */
const WORK_DIR_NAME = ".data";

/**
 * Compute the absolute path of the working directory.
 *
 * @returns {string} Absolute path, e.g. `/tmp/.data`.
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
