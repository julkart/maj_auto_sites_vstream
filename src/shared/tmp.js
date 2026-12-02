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
import { fileURLToPath } from "node:url";

/** Name of the working directory under the system temporary directory. */
const WORK_DIR_NAME = ".data";

/** Name of the persistent backup directory at the project root. */
const SAVED_DIR_NAME = "saved";

/**
 * Project root: two levels above `src/shared/`, resolved from this module's
 * URL so it does not depend on the current working directory.
 *
 * @constant {string}
 */
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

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

/**
 * Compute the absolute path of the persistent backup directory.
 *
 * The directory lives at the project root (`saved/`), outside the system
 * temporary directory, so it survives reboots and tmp cleanup.
 *
 * @returns {string} Absolute path, e.g. `/var/home/julien/Scripts/vstream2/saved`.
 */
export function savedDir() {
  return path.join(PROJECT_ROOT, SAVED_DIR_NAME);
}

/**
 * Ensure the backup directory exists and is readable and writable,
 * creating it when missing.
 *
 * @returns {Promise<string>} Absolute path of the backup directory.
 * @throws {NodeJS.ErrnoException} When the directory cannot be created
 *   or accessed.
 */
export async function ensureSavedDir() {
  const dir = savedDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.access(dir, fs.constants.R_OK | fs.constants.W_OK);
  return dir;
}

/**
 * Create an empty backup file when it does not exist.
 *
 * An existing file is left untouched.
 *
 * @param {string} fileName File name inside the backup directory.
 * @returns {Promise<void>}
 * @throws {NodeJS.ErrnoException} When the file cannot be created.
 */
export async function ensureSavedFile(fileName) {
  const file = path.join(savedDir(), fileName);
  try {
    await fs.access(file, fs.constants.F_OK);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "");
      return;
    }
    throw error;
  }
}

/**
 * Remove a file from the backup directory.
 *
 * The removal is silent when the file does not exist (ENOENT).
 *
 * @param {string} fileName File name inside the backup directory.
 * @returns {Promise<void>}
 * @throws {NodeJS.ErrnoException} When the file cannot be removed.
 */
export async function removeSavedFile(fileName) {
  await fs.rm(path.join(savedDir(), fileName), { force: true });
}
