/**
 * Environment configuration.
 *
 * Loads the `.env` file once (if present) and validates variables with
 * zod. `mise` already loads `.env` for its tasks; `process.loadEnvFile()`
 * covers direct execution (`node src/...`) from the project root.
 */

import { z } from "zod";

let envFileLoaded = false;

/**
 * Load the `.env` file at the project root, once.
 *
 * A missing file is not an error: the ambient environment (set by mise)
 * is then used as is.
 *
 * @returns {void}
 */
function loadEnvFileOnce() {
  if (envFileLoaded) {
    return;
  }
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: rely on the ambient environment.
  }
  envFileLoaded = true;
}

/**
 * @typedef {Readonly<{
 *   GITHUB_TOKEN?: string,
 *   GITHUB_OWNER: string,
 *   GITHUB_REPO: string,
 * }>} GithubEnv
 */

const githubEnvSchema = z.object({
  /**
   * Optional: public repos can be read unauthenticated
   * (60 requests/hour per IP, 5000/hour with a token).
   */
  GITHUB_TOKEN: z.string().min(1).optional(),
  GITHUB_OWNER: z.string().min(1),
  GITHUB_REPO: z.string().min(1),
});

/**
 * Validate the GitHub environment variables.
 *
 * @returns {GithubEnv} The validated variables.
 * @throws {Error} When a required variable is missing or invalid.
 */
export function loadGithubEnv() {
  loadEnvFileOnce();
  const parsed = githubEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid GitHub environment: ${details}`);
  }
  return parsed.data;
}

/**
 * Validated scrape environment variables.
 *
 * @typedef {Readonly<{
 *   SCRAPE_BASE_URL: string,
 *   SCRAPE_DELAY_MS: number,
 *   SCRAPE_CACHE_TTL_MS: number,
 *   SCRAPE_CACHE_PATH: string | undefined,
 *   SCRAPE_CACHE_INVALIDATE: "0" | "1",
 * }>} ScrapeEnv
 */

const scrapeEnvSchema = z.object({
  /**
   * Optional: defaults to https://app.oustreamer.com.
   */
  SCRAPE_BASE_URL: z.string().url().optional(),
  /**
   * Optional: delay between paginated requests, in milliseconds
   * (default: 1000).
   */
  SCRAPE_DELAY_MS: z.coerce.number().int().min(0).optional(),
  /**
   * Optional: on-disk site-directory cache lifetime, in milliseconds
   * (default: 86400000 = 24 hours). The SPA rarely changes, so repeated CLI
   * calls reuse the cached directory instead of re-fetching every page. The
   * pipeline invokes one CLI process per site, so a long TTL means the
   * directory is fetched once per day rather than once per site.
   */
  SCRAPE_CACHE_TTL_MS: z.coerce.number().int().min(0).optional(),
  /**
   * Optional: path of the site-directory cache file. Defaults to
   * `<dataDir>/scrape-cache.json` when unset.
   */
  SCRAPE_CACHE_PATH: z.string().min(1).optional(),
  /**
   * Optional: when `"1"`, drop the cache before resolving, so the directory
   * is re-fetched fresh. The `--all` orchestrator already invalidates the
   * cache once at startup via a direct call, so this variable mainly
   * matters for standalone `scrape-web` invocations.
   */
  SCRAPE_CACHE_INVALIDATE: z.enum(["0", "1"]).optional(),
});

/**
 * Treat an empty or whitespace-only string as a missing variable.
 *
 * @param {string | undefined} value Raw environment variable value.
 * @returns {string | undefined} The value, or `undefined` when empty.
 */
function emptyToUndefined(value) {
  return typeof value === "string" && value.trim() === "" ? undefined : value;
}

/**
 * Validate the scrape environment variables.
 *
 * @returns {ScrapeEnv} The validated variables (defaults applied).
 * @throws {Error} When a variable is invalid.
 */
export function loadScrapeEnv() {
  loadEnvFileOnce();
  const raw = {
    SCRAPE_BASE_URL: emptyToUndefined(process.env.SCRAPE_BASE_URL),
    SCRAPE_DELAY_MS: emptyToUndefined(process.env.SCRAPE_DELAY_MS),
    SCRAPE_CACHE_TTL_MS: emptyToUndefined(process.env.SCRAPE_CACHE_TTL_MS),
    SCRAPE_CACHE_PATH: emptyToUndefined(process.env.SCRAPE_CACHE_PATH),
    SCRAPE_CACHE_INVALIDATE: emptyToUndefined(process.env.SCRAPE_CACHE_INVALIDATE),
  };
  const parsed = scrapeEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid scrape environment: ${details}`);
  }
  return {
    SCRAPE_BASE_URL: parsed.data.SCRAPE_BASE_URL ?? "https://app.oustreamer.com",
    SCRAPE_DELAY_MS: parsed.data.SCRAPE_DELAY_MS ?? 1000,
    SCRAPE_CACHE_TTL_MS: parsed.data.SCRAPE_CACHE_TTL_MS ?? 86400000,
    SCRAPE_CACHE_PATH: parsed.data.SCRAPE_CACHE_PATH,
    SCRAPE_CACHE_INVALIDATE: parsed.data.SCRAPE_CACHE_INVALIDATE ?? "0",
  };
}

/**
 * Validated WakeOnLAN environment variables.
 *
 * @typedef {Readonly<{
 *   WOL_BROADCAST: string,
 * }>} WolEnv
 */

const wolEnvSchema = z.object({
  /**
   * Optional: broadcast address used for the WOL magic packet
   * (default: 192.168.0.255).
   */
  WOL_BROADCAST: z.string().min(1).optional(),
});

/**
 * Validate the WakeOnLAN environment variables.
 *
 * @returns {WolEnv} The validated variables (defaults applied).
 * @throws {Error} When a variable is invalid.
 */
export function loadWolEnv() {
  loadEnvFileOnce();
  const raw = {
    WOL_BROADCAST: emptyToUndefined(process.env.WOL_BROADCAST),
  };
  const parsed = wolEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid WakeOnLAN environment: ${details}`);
  }
  return {
    WOL_BROADCAST: parsed.data.WOL_BROADCAST ?? "192.168.0.255",
  };
}
