/**
 * maj_auto_sites_vstream — pure logic of the top-level orchestrator.
 *
 * Coordinates the three modules:
 *
 * - `pull` — fetch `sites.json` from GitHub (github module).
 * - `scrape` — resolve a URL against the site directory (scrape-web module).
 * - `sshPush` — wake the host and copy a file (ssh-push module).
 * - `runAll` — the full pipeline:
 *
 *   1. Pull `sites.json` from GitHub into the working directory
 *      (`os.tmpdir()/.vstream`, e.g. `/tmp/.vstream`) and verify it exists.
 *   2. Make a working copy `sites.old.json`: it is parsed to read the old
 *      URLs, while `sites.json` itself is the file that gets updated.
 *   3. For every entry with a non-empty `url`, invoke the scrape-web module
 *      CLI (`--url <oldUrl>`). On success (exit 0) its stdout holds the new
 *      URL, and every quoted occurrence of the old URL in `sites.json` is
 *      replaced by the quoted new URL (string replacement, no re-serialization,
 *      so indentation and CRLF line endings are preserved). A failing entry
 *      keeps its old URL and the loop continues; only major failures (pull,
 *      copy, parse, push) stop the pipeline.
 *   4. Push the updated `sites.json` to the remote host (ssh-push module).
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import pinoPretty from "pino-pretty";

import { dataDir } from "#shared/tmp.js";
import { pullSitesJson } from "./modules/github/index.js";
import { invalidateCache, resolveUrl } from "./modules/scrape-web/index.js";
import { pushSitesFile } from "./modules/ssh-push/index.js";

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
 * Process exit codes of the orchestrator.
 *
 * @constant {Readonly<{ OK: 0, ERROR: 1 }>}
 */
export const EXIT = {
  OK: 0,
  /** A step of the requested action failed. */
  ERROR: 1,
};

/**
 * File name pulled from GitHub and pushed to the remote host.
 *
 * @constant
 */
const SITES_FILE = "sites.json";

/**
 * Working copy of `SITES_FILE` parsed to read the old URLs.
 *
 * @constant
 */
const OLD_SITES_FILE = "sites.old.json";

/**
 * Location of the scrape-web module CLI, invoked by {@link runAll}.
 *
 * @constant {string}
 */
const SCRAPE_MAIN = fileURLToPath(new URL("./modules/scrape-web/main.js", import.meta.url));

/**
 * Logging surface used by the exported functions: the pino `Logger` created
 * at module scope satisfies it, and tests can inject a fake.
 *
 * @typedef {Readonly<{
 *   info: (message: string) => void,
 *   warn: (message: string) => void,
 *   error: (message: string) => void,
 * }>} Logger
 */

/**
 * Options for {@link pull}.
 *
 * @typedef {Readonly<{
 *   to?: string,
 *   logger?: Logger,
 * }>} PullOptions
 */

/**
 * Options for {@link scrape}.
 *
 * @typedef {Readonly<{
 *   url: string,
 *   logger?: Logger,
 * }>} ScrapeOptions
 */

/**
 * Options for {@link sshPush}.
 *
 * @typedef {Readonly<{
 *   mac: string,
 *   host: string,
 *   src: string,
 *   dest: string,
 *   filename: string,
 *   logger?: Logger,
 * }>} SshPushOptions
 */

/**
 * Options for {@link runAll}.
 *
 * @typedef {Readonly<{
 *   mac: string,
 *   host: string,
 *   src: string,
 *   dest: string,
 *   logger?: Logger,
 * }>} AllOptions
 */

/**
 * One site entry of the upstream `sites.json`.
 *
 * @typedef {Readonly<{ url?: unknown }>} SiteEntry
 */

/**
 * Shape of the upstream `sites.json`: a top-level `sites` object mapping
 * site names to entries.
 *
 * @typedef {Readonly<{ sites?: Record<string, SiteEntry> }>} SitesFile
 */

/**
 * Outcome of one scrape-web CLI invocation.
 *
 * @typedef {Readonly<{ code: number, stdout: string }>} ScrapeOutcome
 */

/**
 * Pull `sites.json` from the upstream GitHub repository (github module).
 *
 * @param {PullOptions} [options] Pull options.
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function pull(options = {}) {
  const log = options.logger ?? logger;
  log.info(`pulling ${SITES_FILE} from GitHub`);
  const code = await pullSitesJson({
    destDir: options.to,
    logger: log,
  });
  if (code !== 0) {
    log.error("pull failed");
  }
  return code === 0 ? EXIT.OK : EXIT.ERROR;
}

/**
 * Resolve a URL-like string against the site directory (scrape-web module).
 * The resolved URL is printed on stdout by the module on success.
 *
 * @param {ScrapeOptions} options Scrape options.
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` otherwise.
 */
export async function scrape(options) {
  const log = options.logger ?? logger;
  log.info(`resolving "${options.url}"`);
  const code = await resolveUrl(options.url, { logger: log });
  if (code !== 0) {
    log.error(`no resolved URL for "${options.url}" (exit ${code})`);
  }
  return code === 0 ? EXIT.OK : EXIT.ERROR;
}

/**
 * Wake the host and copy a file to it (ssh-push module).
 *
 * @param {SshPushOptions} options Push options.
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` otherwise.
 */
export async function sshPush(options) {
  const log = options.logger ?? logger;
  log.info(`pushing ${options.filename} to ${options.host}:${options.dest}`);
  const result = await pushSitesFile({
    mac: options.mac,
    host: options.host,
    src: options.src,
    dest: options.dest,
    filename: options.filename,
  });
  if (result.code !== 0) {
    log.error(`ssh-push failed: ${result.error ?? `exit ${result.code}`}`);
    return EXIT.ERROR;
  }
  log.info(`push of ${options.filename} completed`);
  return EXIT.OK;
}

/**
 * Run the full pipeline (the `--all` mode).
 *
 * @param {AllOptions} options Pipeline options.
 * @returns {Promise<number>} `EXIT.OK` on success, `EXIT.ERROR` on failure.
 */
export async function runAll(options) {
  const log = options.logger ?? logger;
  const dir = dataDir();
  const sitesPath = path.join(dir, SITES_FILE);
  const oldSitesPath = path.join(dir, OLD_SITES_FILE);

  // On invalide le cache du répertoire de sites au démarrage du pipeline :
  // chaque run part d'un répertoire frais plutôt que de celui laissé par le run
  // précédent. Le cache étant un fichier, le supprimer ici le vide aussi pour
  // tous les processus scrape-web lancés à l'étape 3 (premier site). Aucun fichier
  // présent (premier run) = rien à supprimer (no-op).
  await invalidateCache();
  log.info("scrape-web cache invalidated for a fresh run");

  // Step 1 — pull sites.json from GitHub and verify it exists.
  log.info("[1/4] pulling sites.json from GitHub");
  const pullCode = await pull({ logger: log });
  if (pullCode !== EXIT.OK) {
    log.error("pipeline stopped: step 1 failed");
    return EXIT.ERROR;
  }
  try {
    await fs.access(sitesPath, fs.constants.R_OK | fs.constants.W_OK);
  } catch {
    log.error(`pipeline stopped: ${sitesPath} not found after pull`);
    return EXIT.ERROR;
  }

  // Step 2 — working copy: sites.old.json is parsed, sites.json is updated.
  log.info("[2/4] making working copy");
  try {
    await fs.cp(sitesPath, oldSitesPath);
  } catch (error) {
    log.error(
      `pipeline stopped: cannot copy ${sitesPath} to ${oldSitesPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return EXIT.ERROR;
  }
  log.info(`working copy written to ${oldSitesPath}`);

  // Step 3 — resolve each old URL and update sites.json in place.
  log.info("[3/4] resolving URLs and updating sites.json");
  let content;
  try {
    content = await fs.readFile(sitesPath, "utf8");
  } catch (error) {
    log.error(
      `pipeline stopped: cannot read ${sitesPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return EXIT.ERROR;
  }
  /** @type {SitesFile} */ let oldData;
  try {
    const oldRaw = await fs.readFile(oldSitesPath, "utf8");
    oldData = JSON.parse(oldRaw);
  } catch (error) {
    log.error(
      `pipeline stopped: cannot parse ${oldSitesPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return EXIT.ERROR;
  }
  const sites = oldData.sites;
  if (sites === undefined || sites === null || Array.isArray(sites)) {
    log.error(`pipeline stopped: no "sites" object found in ${OLD_SITES_FILE}`);
    return EXIT.ERROR;
  }

  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  let empty = 0;
  for (const [name, entry] of Object.entries(sites)) {
    const oldUrl = entry?.url;
    if (typeof oldUrl !== "string" || oldUrl === "") {
      empty += 1;
      log.info(`  ${name}: no url, skipping`);
      continue;
    }
    const outcome = await resolveOldUrl(oldUrl);
    const newUrl = outcome.stdout.trim();
    if (outcome.code !== 0 || newUrl === "") {
      failed += 1;
      log.warn(`  ${name}: scrape-web failed (exit ${outcome.code}), keeping ${oldUrl}`);
      continue;
    }
    if (newUrl === oldUrl) {
      unchanged += 1;
      log.info(`  ${name}: unchanged (${newUrl})`);
      continue;
    }
    content = replaceQuotedUrl(content, oldUrl, newUrl);
    updated += 1;
    log.info(`  ${name}: ${oldUrl} -> ${newUrl}`);
  }
  log.info(
    `URLs: ${updated} updated, ${unchanged} unchanged, ${failed} failed, ${empty} without url`,
  );
  try {
    await fs.writeFile(sitesPath, content);
  } catch (error) {
    log.error(
      `pipeline stopped: cannot write ${sitesPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return EXIT.ERROR;
  }
  log.info(`sites.json updated in place (${sitesPath})`);

  // Step 4 — push the updated sites.json to the remote host.
  log.info("[4/4] pushing sites.json");
  const pushCode = await sshPush({
    mac: options.mac,
    host: options.host,
    src: sitesPath,
    dest: options.dest,
    filename: SITES_FILE,
    logger: log,
  });
  if (pushCode !== EXIT.OK) {
    log.error("pipeline stopped: step 4 failed");
    return EXIT.ERROR;
  }
  log.info("pipeline completed successfully");
  return EXIT.OK;
}

/**
 * Invoke the scrape-web module CLI for one old URL.
 *
 * The child's stdout carries only the resolved URL on success (the module's
 * logger writes to stderr), and stderr is inherited so the module's
 * diagnostics stay visible.
 *
 * @param {string} oldUrl URL to resolve.
 * @returns {Promise<ScrapeOutcome>} Exit code and captured stdout.
 */
async function resolveOldUrl(oldUrl) {
  const result = spawnSync(process.execPath, [SCRAPE_MAIN, "--url", oldUrl], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error !== undefined) {
    return { code: 2, stdout: "" };
  }
  return { code: result.status ?? 1, stdout: result.stdout ?? "" };
}

/**
 * Replace every quoted occurrence of `oldUrl` by the quoted `newUrl`.
 *
 * Matching the quoted form keeps the replacement inside JSON string values:
 * a URL that is a prefix of another value (e.g. of `url_api`) is left
 * untouched. The file is not re-serialized, so its indentation and CRLF
 * line endings are preserved.
 *
 * @param {string} content Raw file content.
 * @param {string} oldUrl Old URL value.
 * @param {string} newUrl New URL value.
 * @returns {string} Updated content.
 */
export function replaceQuotedUrl(content, oldUrl, newUrl) {
  return content.split(`"${oldUrl}"`).join(`"${newUrl}"`);
}
