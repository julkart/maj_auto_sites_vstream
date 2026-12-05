/**
 * scrape-web module — pure logic for the `scrapeWeb` CLI.
 *
 * Resolves a URL-like string against the app.oustreamer.com site
 * directory:
 *
 * - The input is reduced to its "basename": the domain label without
 *   the scheme, `www.`, TLD or path
 *   (`https://www.wawacity.rentals/xxx` → `wawacity`).
 * - The full site directory is loaded from the public API
 *   (`GET /api/sites?per_page=100&page=N`): there is no server-side
 *   search endpoint, the SPA filters client-side, so we do the same.
 * - The basename is matched first against each site's current-URL
 *   domain label (handles domain changes, e.g. `wawacity.wine` →
 *   `wawacity.rentals`), then as a diacritic-insensitive text search
 *   over name / current URL / description, exactly like the SPA.
 *
 * Anti-robot posture (simple, polite): browser-like headers, strictly
 * sequential requests, a delay between pages, per-request timeout with
 * a couple of retries.
 */

/** @import { ScrapeEnv } from "../../shared/config.js"; */

import fs from "node:fs/promises";
import path from "node:path";
import pino from "pino";
import pinoPretty from "pino-pretty";

import { loadScrapeEnv } from "#shared/config.js";
import { dataDir } from "#shared/tmp.js";

// Pino logger with pino-pretty for human-readable output.
// Diagnostics go to stderr (fd 2) so that the resolved URL stays the
// only thing printed on stdout — the CLI's composability contract.
const logger = pino(
  pinoPretty({
    colorize: true,
    singleLine: false,
    translateTime: "HH:MM:ss Z",
    ignore: "hostname,pid",
    destination: 2, // stderr
  }),
);

/**
 * Process exit codes.
 *
 * @constant {Readonly<{ OK: 0, NOT_FOUND: 1, ERROR: 2 }>}
 */
export const EXIT = {
  OK: 0,
  /** No site matched the requested basename. */
  NOT_FOUND: 1,
  /** Usage, network, or unexpected error. */
  ERROR: 2,
};

/**
 * Default per-request timeout, in milliseconds.
 *
 * @constant {number}
 */
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Maximum attempts per request (initial attempt + retries).
 *
 * @constant {number}
 */
const MAX_ATTEMPTS = 3;

/**
 * Maximum text-search results, same cap as the SPA.
 *
 * @constant {number}
 */
const MAX_TEXT_RESULTS = 50;

/**
 * User-Agent sent with every request (real desktop browser, as seen
 * from the SPA's host page).
 *
 * @constant {string}
 */
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * One site entry as returned by `GET /api/sites`.
 *
 * @typedef {Readonly<{
 *   id?: number,
 *   slug?: string,
 *   name?: string,
 *   description?: string,
 *   current_url?: Readonly<{ url?: string }>,
 *   urls?: Array<Readonly<{ url?: string }>>,
 * }>} Site
 */

/**
 * Parsed body of a `GET /api/sites` directory page.
 *
 * @typedef {Readonly<{
 *   success?: boolean,
 *   data?: Site[],
 *   meta?: Readonly<{ last_page?: number }>,
 * }>} SitePageBody
 */

/**
 * Logging surface used by {@link resolveUrl}: the pino `Logger` created
 * at module scope satisfies it, and tests can inject a fake.
 *
 * @typedef {Readonly<{
 *   info: (message: string) => void,
 *   error: (message: string) => void,
 * }>} Logger
 */

/**
 * Options for {@link fetchSites} and {@link resolveUrl}.
 *
 * @typedef {Readonly<{
 *   baseUrl?: string,
 *   delayMs?: number,
 *   timeoutMs?: number,
 *   maxAttempts?: number,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 *   invalidate?: boolean,
 *   ttlMs?: number,
 *   now?: number,
 *   cacheFilePath?: string,
 *   logger?: Logger,
 * }>} FetchSitesOptions
 */

/**
 * Sleep for `ms` milliseconds.
 *
 * @param {number} ms Delay in milliseconds.
 * @returns {Promise<void>} Resolves when the delay elapsed.
 */
function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lowercase and strip combining diacritics, the SPA's search
 * normalization (RechercheView `h()`).
 *
 * @param {unknown} value Value to normalize.
 * @returns {string} Normalized string.
 */
function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Normalize a raw URL the way the SPA does (`useVisitSite s()`).
 *
 * @param {unknown} raw Raw URL.
 * @returns {string} Normalized URL, or an empty string.
 */
export function normalizeUrl(raw) {
  const value = String(raw ?? "").trim();
  if (!value) {
    return "";
  }
  if (/^https?:\/\//i.test(value)) {
    return value;
  }
  if (value.startsWith("//")) {
    return `https:${value}`;
  }
  if (value.startsWith("/")) {
    return value;
  }
  return `https://${value.replace(/^\/+/, "")}`;
}

/**
 * Reduce a URL-like string to its basename: the domain label without
 * the scheme, `www.`, TLD or path.
 *
 * Examples:
 *
 * - `https://www.wawacity.rentals/stream/xyz` → `wawacity`
 * - `https://fr.vodstream.org/abc` → `vodstream`
 * - `wawacity.rentals` → `wawacity`
 * - `https://localhost:3000/x` → `localhost`
 *
 * @param {string} raw URL-like string.
 * @returns {string | null} The basename, or `null` when no domain can
 *   be extracted.
 */
export function extractBasename(raw) {
  let candidate = String(raw ?? "").trim();
  if (!candidate) {
    return null;
  }
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!host) {
    return null;
  }
  const core = host.split(".").filter((label) => label !== "" && label !== "www");
  if (core.length === 0) {
    return host;
  }
  if (core.length === 1) {
    return core[0] ?? null;
  }
  return core[core.length - 2] ?? null;
}

/**
 * Resolve the "Aller sans VPN" URL of a site: `current_url.url` with a
 * fallback to the first entry of `urls[]`, normalized.
 *
 * @param {Site} site Site entry.
 * @returns {string} Resolved URL, or an empty string.
 */
export function resolveSiteUrl(site) {
  return normalizeUrl(site.current_url?.url ?? site.urls?.[0]?.url ?? "");
}

/**
 * Domain label of a site's resolved URL: the second-to-last hostname
 * label, i.e. the brand without TLD (`wawacity.rentals` → `wawacity`).
 *
 * @param {Site} site Site entry.
 * @returns {string | null} Domain label, or `null` when unresolvable.
 */
function siteDomainLabel(site) {
  const url = resolveSiteUrl(site);
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const core = hostname.split(".").filter((label) => label !== "" && label !== "www");
  if (core.length === 0) {
    return null;
  }
  if (core.length === 1) {
    return core[0] ?? null;
  }
  return core[core.length - 2] ?? null;
}

/**
 * Diacritic-insensitive text match, the SPA's client-side filter
 * (RechercheView): basename contained in name, current URL, or
 * description.
 *
 * @param {Site} site Site entry.
 * @param {string} query Search text (normalized).
 * @returns {boolean} Whether the site matches.
 */
function textMatches(site, query) {
  return (
    normalizeText(site.name).includes(query) ||
    normalizeText(site.current_url?.url).includes(query) ||
    normalizeText(site.description).includes(query)
  );
}

/**
 * Search the directory for a basename, the SPA way.
 *
 * Priority:
 *
 * 1. **Domain label match**: the site's resolved-URL domain label
 *    equals the basename — deterministic, and handles sites whose
 *    domain changed (e.g. `wawacity.wine` → `wawacity.rentals`).
 * 2. **Text search**: diacritic-insensitive containment over name,
 *    current URL, and description, capped like the SPA.
 *
 * @param {Site[]} sites Loaded site directory.
 * @param {string} basename Domain label to look for.
 * @returns {Site[]} Matching sites, most relevant first.
 */
export function searchSites(sites, basename) {
  const query = normalizeText(basename);
  if (!query) {
    return [];
  }
  const domainMatches = sites.filter((site) => siteDomainLabel(site) === basename.toLowerCase());
  if (domainMatches.length > 0) {
    return domainMatches;
  }
  return sites.filter((site) => textMatches(site, query)).slice(0, MAX_TEXT_RESULTS);
}

/**
 * Fetch one directory page.
 *
 * @param {typeof fetch} fetchImpl Fetch implementation.
 * @param {string} url Page URL.
 * @param {string} referer Referer header value.
 * @param {number} timeoutMs Per-request timeout.
 * @param {number} maxAttempts Attempts for this request.
 * @param {(ms: number) => Promise<void>} sleep Delay between attempts.
 * @returns {Promise<SitePageBody>} Parsed JSON body.
 * @throws {Error} When every attempt failed or the body is unexpected.
 */
async function fetchPage(fetchImpl, url, referer, timeoutMs, maxAttempts, sleep) {
  /** @type {string} */ let lastError = "unknown error";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          Referer: referer,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        lastError = `GET ${url} -> HTTP ${res.status}`;
        await res.body?.cancel().catch(() => {});
      } else {
        const body = /** @type {SitePageBody} */ (await res.json());
        if (body?.success !== true) {
          lastError = `GET ${url} -> unexpected response`;
        } else {
          return body;
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < maxAttempts) {
      await sleep(timeoutMs / 2);
    }
  }
  throw new Error(`GET ${url} failed after ${maxAttempts} attempt(s): ${lastError}`);
}

/**
 * Load the whole site directory, page by page, strictly sequentially.
 *
 * @param {FetchSitesOptions} [options] Fetch options.
 * @returns {Promise<Site[]>} The full site directory.
 * @throws {Error} When a page cannot be fetched or parsed.
 */
export async function fetchSites(options = {}) {
  const env = loadScrapeEnv();
  const baseUrl = (options.baseUrl ?? env.SCRAPE_BASE_URL).replace(/\/+$/, "");
  const delayMs = options.delayMs ?? env.SCRAPE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const referer = `${baseUrl}/`;

  /** @type {Site[]} */ const sites = [];
  let page = 1;
  for (;;) {
    const url = `${baseUrl}/api/sites?per_page=100&page=${page}`;
    const body = await fetchPage(fetchImpl, url, referer, timeoutMs, maxAttempts, sleep);
    const data = Array.isArray(body.data) ? body.data : [];
    sites.push(...data);
    const lastPage = Number(body.meta?.last_page ?? 1);
    if (page >= lastPage || data.length === 0) {
      break;
    }
    await sleep(delayMs);
    page += 1;
  }
  return sites;
}

/**
 * Path of the on-disk site-directory cache file.
 *
 * Honors `SCRAPE_CACHE_PATH` when set; otherwise defaults to
 * `<dataDir>/scrape-cache.json` (e.g. `/tmp/.vstream/scrape-cache.json`).
 *
 * @returns {string} The cache file path.
 */
export function cacheFilePath() {
  return loadScrapeEnv().SCRAPE_CACHE_PATH ?? path.join(dataDir(), "scrape-cache.json");
}

/**
 * Read the site-directory cache if it exists, is valid, and is fresh.
 *
 * @param {{ ttlMs?: number, now?: number, filePath?: string }} [options]
 *   TTL in milliseconds (defaults to the `SCRAPE_CACHE_TTL_MS` env value),
 *   the current time in milliseconds, and the cache file path.
 * @returns {Promise<Site[] | null>} The cached sites when the cache is
 *   present, valid, and fresh; `null` when the cache is absent, corrupt,
 *   or stale.
 */
export async function readCache(options = {}) {
  const env = loadScrapeEnv();
  const ttlMs = options.ttlMs ?? env.SCRAPE_CACHE_TTL_MS;
  const now = options.now ?? Date.now();
  const filePath = options.filePath ?? cacheFilePath();
  let raw;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch {
    return null; // absent or unreadable
  }
  /** @type {{ fetchedAt?: unknown, sites?: Site[] }} */
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return null; // corrupt
  }
  const fetchedAt = Number(body.fetchedAt);
  if (!Number.isFinite(fetchedAt) || now - fetchedAt > ttlMs) {
    return null; // missing timestamp or stale
  }
  if (!Array.isArray(body.sites)) {
    return null;
  }
  return body.sites;
}

/**
 * Write the site directory to the on-disk cache.
 *
 * @param {Site[]} sites Sites to cache.
 * @param {{ now?: number, filePath?: string }} [options] Current time in
 *   milliseconds and the cache file path.
 * @returns {Promise<void>}
 */
export async function writeCache(sites, options = {}) {
  const now = options.now ?? Date.now();
  const filePath = options.filePath ?? cacheFilePath();
  // Ensure the parent directory exists. For the default path this is
  // dataDir(); for a custom SCRAPE_CACHE_PATH it may be a directory that
  // does not exist yet.
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify({ fetchedAt: now, sites }), "utf8");
}

/**
 * Invalidate the site-directory cache by removing the file silently.
 *
 * @param {{ filePath?: string }} [options] The cache file path.
 * @returns {Promise<void>}
 */
export async function invalidateCache(options = {}) {
  const filePath = options.filePath ?? cacheFilePath();
  await fs.rm(filePath, { force: true });
}

/**
 * Resolve a URL-like string against the site directory.
 *
 * Prints the resolved URL on stdout and diagnostics on stderr.
 *
 * @param {string} raw URL-like string (e.g. `https://www.example.com/xxx`).
 * @param {FetchSitesOptions} [options] Fetch options.
 * @returns {Promise<number>} `EXIT.OK` with the URL on stdout,
 *   `EXIT.NOT_FOUND` when no site matches, `EXIT.ERROR` on error.
 */
export async function resolveUrl(raw, options = {}) {
  const log = options.logger ?? logger;
  const basename = extractBasename(raw);
  if (basename === null) {
    log.error(`resolveUrl: cannot extract a basename from "${raw}"`);
    return EXIT.ERROR;
  }

  const env = loadScrapeEnv();
  const baseUrl = options.baseUrl ?? env.SCRAPE_BASE_URL;
  const delayMs = options.delayMs ?? env.SCRAPE_DELAY_MS;
  const invalidate = options.invalidate ?? env.SCRAPE_CACHE_INVALIDATE === "1";
  const ttlMs = options.ttlMs ?? env.SCRAPE_CACHE_TTL_MS;
  const now = options.now;
  const filePath = options.cacheFilePath;

  if (invalidate) {
    await invalidateCache({ filePath });
  }

  const cached = await readCache({ ttlMs, now, filePath });
  let sites;
  if (cached !== null) {
    sites = cached;
    log.info(`[1/3] Site directory read from cache: ${sites.length} site(s) (no HTTP)`);
  } else {
    log.info(`[1/3] Loading site directory from ${baseUrl} ...`);
    try {
      sites = await fetchSites({
        baseUrl,
        delayMs,
        timeoutMs: options.timeoutMs,
        maxAttempts: options.maxAttempts,
        fetchImpl: options.fetchImpl,
        sleep: options.sleep,
      });
    } catch (error) {
      log.error(`resolveUrl: ${error instanceof Error ? error.message : error}`);
      return EXIT.ERROR;
    }
    log.info(`      ${sites.length} site(s) loaded`);
    await writeCache(sites, { now, filePath });
  }

  log.info(`[2/3] Searching "${basename}" (domain label first, then text) ...`);
  const matches = searchSites(sites, basename);
  if (matches.length === 0) {
    log.info(`      0 result(s) for "${basename}"`);
    return EXIT.NOT_FOUND;
  }
  if (matches.length > 1) {
    const names = matches
      .slice(0, 5)
      .map((site) => site.name ?? site.slug ?? "<unnamed>")
      .join(", ");
    log.info(
      `      ${matches.length} match(es) — using the first: ${names}${matches.length > 5 ? " …" : ""}`,
    );
  }
  const site = matches[0];
  if (site === undefined) {
    log.info(`      no match selected for "${basename}"`);
    return EXIT.ERROR;
  }

  const url = resolveSiteUrl(site);
  if (!url) {
    log.info(`      site "${site.name ?? site.slug ?? basename}" has no resolvable URL`);
    return EXIT.NOT_FOUND;
  }

  log.info(`[3/3] Resolved URL:`);
  console.log(url);
  return EXIT.OK;
}
