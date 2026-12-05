import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { dataDir } from "#shared/tmp.js";

import {
  cacheFilePath,
  EXIT,
  extractBasename,
  fetchSites,
  invalidateCache,
  normalizeUrl,
  readCache,
  resolveSiteUrl,
  resolveUrl,
  searchSites,
  writeCache,
} from "../index.js";
import { run } from "../main.js";

/** @import { Site } from "../index.js"; */

/**
 * Run `fn` while capturing stdout and stderr separately.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ code: T, stdout: string, stderr: string }>}
 */
async function captureOutput(fn) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => {
    out.push(args.join(" "));
  };
  console.error = (...args) => {
    err.push(args.join(" "));
  };
  try {
    const code = await fn();
    return { code, stdout: out.join("\n"), stderr: err.join("\n") };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

/**
 * Build a fake fetch serving a paginated site directory (no network).
 *
 * @param {Array<{ data: Site[], lastPage: number }>} pages One entry per page.
 * @returns {{ fetchImpl: typeof fetch, calls: Array<{ url: string, headers: Record<string, string | null> }> }}
 */
function makeFakeFetch(pages) {
  /** @type {Array<{ url: string, headers: Record<string, string | null> }>} */
  const calls = [];
  let next = 1;
  /** @type {typeof fetch} */
  const fetchImpl = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      headers: {
        "user-agent": headers.get("user-agent"),
        accept: headers.get("accept"),
        "accept-language": headers.get("accept-language"),
        referer: headers.get("referer"),
      },
    });
    const page = pages[next - 1];
    if (page === undefined) {
      throw new Error(`unexpected request: ${url}`);
    }
    next += 1;
    const body = { success: true, data: page.data, meta: { last_page: page.lastPage } };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

/**
 * Build a fake sleep that records the requested delays (no waiting).
 *
 * @returns {{ sleep: (ms: number) => Promise<void>, calls: number[] }}
 */
function makeFakeSleep() {
  /** @type {number[]} */ const calls = [];
  /** @type {(ms: number) => Promise<void>} */
  const sleep = async (ms) => {
    calls.push(ms);
  };
  return { sleep, calls };
}

/**
 * Build a fake pino-like logger that records the messages it receives.
 *
 * @returns {{
 *   records: Array<{ level: string, message: string }>,
 *   info: (message: string) => void,
 *   error: (message: string) => void,
 * }}
 */
function makeFakeLogger() {
  /** @type {Array<{ level: string, message: string }>} */
  const records = [];
  /**
   * @param {string} level
   * @returns {(message: string) => void}
   */
  const record = (level) => (message) => {
    records.push({ level, message });
  };
  return { records, info: record("info"), error: record("error") };
}

/**
 * A site entry with a resolvable current URL.
 *
 * @param {string} name
 * @param {string} url
 * @param {string} [description]
 * @returns {Site}
 */
function makeSite(name, url, description) {
  const base = {
    id: 1,
    slug: name.toLowerCase(),
    name,
    current_url: { url },
  };
  return description === undefined ? base : { ...base, description };
}

/**
 * Run `fn` while `process.env[name]` is set to `value` (or deleted when
 * `value` is null), restoring the original value afterwards.
 *
 * @param {string} name
 * @param {string | null} value
 * @param {() => void | Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withEnvVar(name, value, fn) {
  const original = process.env[name];
  if (value === null) delete process.env[name];
  else process.env[name] = value;
  try {
    await fn();
  } finally {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  }
}

test("extractBasename reduces a URL-like string to its domain label", () => {
  assert.equal(extractBasename("https://www.wawacity.rentals/stream/xyz"), "wawacity");
  assert.equal(extractBasename("https://fr.vodstream.org/abc"), "vodstream");
  assert.equal(extractBasename("https://example.com"), "example");
  assert.equal(extractBasename("https://localhost:3000/x"), "localhost");
  assert.equal(extractBasename("wawacity.rentals"), "wawacity");
  assert.equal(extractBasename("https://WWW.Example.COM/x"), "example");
});

test("extractBasename returns null for empty or unparseable input", () => {
  assert.equal(extractBasename(""), null);
  assert.equal(extractBasename("   "), null);
  assert.equal(extractBasename("https://not a url"), null);
  assert.equal(extractBasename("https://"), null);
});

test("normalizeUrl adds the missing scheme", () => {
  assert.equal(normalizeUrl(""), "");
  assert.equal(normalizeUrl("/x"), "/x");
  assert.equal(normalizeUrl("//example.com"), "https://example.com");
  assert.equal(normalizeUrl("example.com/x"), "https://example.com/x");
  assert.equal(normalizeUrl("https://example.com/x"), "https://example.com/x");
});

test("resolveSiteUrl prefers current_url and falls back to urls[]", () => {
  assert.equal(
    resolveSiteUrl({ current_url: { url: "https://a.com/x" }, urls: [{ url: "https://b.com" }] }),
    "https://a.com/x",
  );
  assert.equal(resolveSiteUrl({ urls: [{ url: "b.com" }] }), "https://b.com");
  assert.equal(resolveSiteUrl({ current_url: { url: "/x" } }), "/x");
  assert.equal(resolveSiteUrl({}), "");
});

test("searchSites prefers the domain label match over the text search", () => {
  const sites = [
    makeSite("Wawa City", "https://wawacity.rentals"),
    makeSite("Unrelated", "https://other.org", "a mirror of wawacity"),
  ];
  assert.deepEqual(searchSites(sites, "wawacity"), [sites[0]]);
});

test("searchSites falls back to a diacritic-insensitive text search", () => {
  const sites = [makeSite("Café", "https://cafe.example.org")];
  assert.deepEqual(searchSites(sites, "cafe"), sites);
  assert.deepEqual(searchSites(sites, "nope"), []);
});

test("searchSites returns no match for an empty basename", () => {
  const sites = [makeSite("Café", "https://cafe.example.org")];
  assert.deepEqual(searchSites(sites, ""), []);
});

test("fetchSites loads every page sequentially with polite headers", async () => {
  const sitesA = [makeSite("A", "https://a.com")];
  const sitesB = [makeSite("B", "https://b.com")];
  const { fetchImpl, calls } = makeFakeFetch([
    { data: sitesA, lastPage: 2 },
    { data: sitesB, lastPage: 2 },
  ]);
  const { sleep, calls: sleepCalls } = makeFakeSleep();
  const sites = await fetchSites({
    baseUrl: "https://app.oustreamer.com",
    delayMs: 1000,
    fetchImpl,
    sleep,
  });
  assert.deepEqual(sites, [...sitesA, ...sitesB]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, "https://app.oustreamer.com/api/sites?per_page=100&page=1");
  assert.equal(calls[1]?.url, "https://app.oustreamer.com/api/sites?per_page=100&page=2");
  assert.ok(calls[0]?.headers["user-agent"]?.includes("Mozilla"));
  assert.equal(calls[0]?.headers.accept, "application/json, text/plain, */*");
  assert.equal(calls[0]?.headers.referer, "https://app.oustreamer.com/");
  assert.deepEqual(sleepCalls, [1000], "delay between pages only");
});

test("fetchSites retries a failed page before giving up", async () => {
  let attempts = 0;
  const failingFetch = async () => {
    attempts += 1;
    throw new Error("network down");
  };
  const { sleep, calls: sleepCalls } = makeFakeSleep();
  await assert.rejects(
    () =>
      fetchSites({
        baseUrl: "https://x.test",
        delayMs: 0,
        timeoutMs: 100,
        maxAttempts: 3,
        fetchImpl: failingFetch,
        sleep,
      }),
    /failed after 3 attempt/,
  );
  assert.equal(attempts, 3, "one attempt per retry");
  assert.equal(sleepCalls.length, 2, "delay between attempts only");
});

test("fetchSites rejects on an unexpected response body", async () => {
  const fetchImpl = async () =>
    new Response(JSON.stringify({ success: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  await assert.rejects(
    () => fetchSites({ baseUrl: "https://x.test", delayMs: 0, maxAttempts: 1, fetchImpl }),
    /unexpected response/,
  );
});

test("resolveUrl prints the resolved URL and exits 0", async () => {
  const site = makeSite("Wawa City", "https://wawacity.rentals");
  const { fetchImpl } = makeFakeFetch([{ data: [site], lastPage: 1 }]);
  const { sleep } = makeFakeSleep();
  const logger = makeFakeLogger();
  const { code, stdout } = await captureOutput(() =>
    resolveUrl("https://www.wawacity.rentals/stream/xyz", {
      baseUrl: "https://app.oustreamer.com",
      delayMs: 0,
      fetchImpl,
      sleep,
      invalidate: true,
      logger,
    }),
  );
  assert.equal(code, EXIT.OK);
  assert.equal(stdout, "https://wawacity.rentals");
  assert.ok(
    logger.records.some((record) => record.message.includes("1 site(s) loaded")),
    "logs the directory load diagnostic",
  );
  assert.ok(
    logger.records.some((record) => record.message.includes("Resolved URL")),
    "logs the resolved-URL step",
  );
});

test("resolveUrl exits 1 when no site matches", async () => {
  const { fetchImpl } = makeFakeFetch([{ data: [], lastPage: 1 }]);
  const { sleep } = makeFakeSleep();
  const { code, stdout } = await captureOutput(() =>
    resolveUrl("https://example.org/x", {
      baseUrl: "https://app.oustreamer.com",
      delayMs: 0,
      fetchImpl,
      sleep,
      invalidate: true,
    }),
  );
  assert.equal(code, EXIT.NOT_FOUND);
  assert.equal(stdout, "");
});

test("resolveUrl exits 2 when the basename cannot be extracted", async () => {
  const { fetchImpl, calls } = makeFakeFetch([]);
  const { sleep } = makeFakeSleep();
  const { code } = await captureOutput(() =>
    resolveUrl("not a url", {
      baseUrl: "https://app.oustreamer.com",
      delayMs: 0,
      fetchImpl,
      sleep,
      invalidate: true,
    }),
  );
  assert.equal(code, EXIT.ERROR);
  assert.equal(calls.length, 0, "no request sent");
});

test("resolveUrl exits 2 when the directory cannot be loaded", async () => {
  const failingFetch = async () => {
    throw new Error("network down");
  };
  const { code } = await captureOutput(() =>
    resolveUrl("https://example.org", {
      baseUrl: "https://app.oustreamer.com",
      delayMs: 0,
      maxAttempts: 1,
      fetchImpl: failingFetch,
      invalidate: true,
    }),
  );
  assert.equal(code, EXIT.ERROR);
});

test("resolveUrl exits 1 when the matched site has no resolvable URL", async () => {
  const site = { id: 1, slug: "ghost", name: "Ghost" };
  const { fetchImpl } = makeFakeFetch([{ data: [site], lastPage: 1 }]);
  const { sleep } = makeFakeSleep();
  const { code } = await captureOutput(() =>
    resolveUrl("https://ghost.example.org", {
      baseUrl: "https://app.oustreamer.com",
      delayMs: 0,
      fetchImpl,
      sleep,
      invalidate: true,
    }),
  );
  assert.equal(code, EXIT.NOT_FOUND);
});

test("run() with --help exits 0 and prints the usage", async () => {
  const { code, stdout } = await captureOutput(() => run(["--help"]));
  assert.equal(code, 0);
  assert.ok(stdout.includes("Usage: scrapeWeb"));
  assert.ok(stdout.includes("--url"));
});

test("run() with -h exits 0 and prints the usage", async () => {
  const { code, stdout } = await captureOutput(() => run(["-h"]));
  assert.equal(code, 0);
  assert.ok(stdout.includes("Usage: scrapeWeb"));
});

test("run() with no option exits 0 and prints the usage", async () => {
  const { code, stdout } = await captureOutput(() => run([]));
  assert.equal(code, 0);
  assert.ok(stdout.includes("Usage: scrapeWeb"));
});

test("run() rejects on an unknown option", async () => {
  await assert.rejects(() => run(["--unknown"]), TypeError);
});

test("run() with --url resolves through the fake directory", async () => {
  const site = makeSite("Wawa City", "https://wawacity.rentals");
  const { fetchImpl } = makeFakeFetch([{ data: [site], lastPage: 1 }]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    await invalidateCache();
    const { code, stdout } = await captureOutput(() =>
      run(["--url", "https://www.wawacity.rentals/stream/xyz"]),
    );
    assert.equal(code, EXIT.OK);
    assert.equal(stdout, "https://wawacity.rentals");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cache: write then read round-trip returns the cached sites", async () => {
  const tmpPath = "/tmp/scrape-cache-roundtrip.json";
  const sites = [makeSite("A", "https://a.com")];
  await writeCache(sites, { filePath: tmpPath, now: 1000 });
  const read = await readCache({ filePath: tmpPath, ttlMs: 60_000, now: 1001 });
  assert.deepEqual(read, sites);
  await fs.rm(tmpPath, { force: true });
});

test("cache: an expired cache is treated as absent (null)", async () => {
  const tmpPath = "/tmp/scrape-cache-stale.json";
  await writeCache([makeSite("A", "https://a.com")], { filePath: tmpPath, now: 0 });
  const read = await readCache({ filePath: tmpPath, ttlMs: 1000, now: 2000 });
  assert.equal(read, null, "stale cache is not returned");
  await fs.rm(tmpPath, { force: true });
});

test("cache: a corrupt cache file is treated as absent (null)", async () => {
  const tmpPath = "/tmp/scrape-cache-corrupt.json";
  await fs.mkdir("/tmp", { recursive: true });
  await fs.writeFile(tmpPath, "not-json", "utf8");
  const read = await readCache({ filePath: tmpPath, ttlMs: 1000, now: 0 });
  assert.equal(read, null, "corrupt cache is not returned");
  await fs.rm(tmpPath, { force: true });
});

test("cache: invalidate removes the file silently (idempotent)", async () => {
  const tmpPath = "/tmp/scrape-cache-invalidate.json";
  await writeCache([makeSite("A", "https://a.com")], { filePath: tmpPath, now: 0 });
  await invalidateCache({ filePath: tmpPath });
  const read = await readCache({ filePath: tmpPath, ttlMs: 1000, now: 0 });
  assert.equal(read, null, "no cache after invalidation");
  await invalidateCache({ filePath: tmpPath }); // second call is a no-op
});

test("cacheFilePath honors SCRAPE_CACHE_PATH when it is set", () => {
  return withEnvVar("SCRAPE_CACHE_PATH", "/tmp/custom-scrape-cache.json", () => {
    assert.equal(cacheFilePath(), "/tmp/custom-scrape-cache.json");
  });
});

test("cacheFilePath falls back to the data directory when SCRAPE_CACHE_PATH is unset", () => {
  return withEnvVar("SCRAPE_CACHE_PATH", null, () => {
    assert.equal(cacheFilePath(), path.join(dataDir(), "scrape-cache.json"));
  });
});

test("cache: SCRAPE_CACHE_PATH redirects write/read to the custom file", async () => {
  const custom = "/tmp/scrape-cache-custom-env.json";
  await withEnvVar("SCRAPE_CACHE_PATH", custom, async () => {
    const sites = [makeSite("A", "https://a.com")];
    await writeCache(sites); // no filePath → resolves via SCRAPE_CACHE_PATH
    const read = await readCache(); // no filePath → resolves via SCRAPE_CACHE_PATH
    assert.deepEqual(read, sites);
  });
  await fs.rm(custom, { force: true });
});
