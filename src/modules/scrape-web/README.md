# scrape-web — `scrapeWeb`

Resolves a URL-like string against the app.oustreamer.com site directory
and prints the matching site's resolved URL ("Aller sans VPN" URL).

## Usage

```sh
node src/modules/scrape-web/main.js --url "https://www.wawacity.rentals/xxx"
```

The input is reduced to its **basename**: the domain label without the
scheme, `www.`, TLD, or path. `https://www.wawacity.rentals/xxx` becomes
`wawacity`.

The basename is then matched against the site directory:

1. **domain label match** — a site whose current URL's domain label equals
   the basename (handles domain changes, e.g. `wawacity.wine` →
   `wawacity.rentals`);
2. **text search** — diacritic-insensitive containment over site name,
   current URL, and description, exactly like the SPA.

On success the resolved URL is printed on **stdout** (diagnostics go to
stderr), which makes the CLI composable:

```sh
url=$(node src/modules/scrape-web/main.js --url "$input")
```

Exit codes: `0` = found, `1` = no match, `2` = usage or network error.

## How the query works

There is no server-side search endpoint on app.oustreamer.com: the SPA
loads the whole directory from `GET /api/sites?per_page=100&page=N` and
filters client-side. This module does the same, strictly sequentially.

## Anti-robot posture (simple, polite)

- browser-like headers on every request (`User-Agent`, `Accept`,
  `Accept-Language`, `Referer`);
- strictly sequential requests, one page at a time;
- a delay between pages (`SCRAPE_DELAY_MS`, default 1000 ms);
- per-request timeout (15 s) with up to 3 attempts;
- no cookies, no tracking POST.

## Site directory cache

The site directory is small, static data. To avoid re-fetching every page on
each run, the loaded directory is cached in a local file:
`os.tmpdir()/.vstream/scrape-cache.json`. On the next run the cache is read
first; if it is fresh it is used and the API is not called. A corrupt or
expired cache (older than `SCRAPE_CACHE_TTL_MS`) is simply ignored and
re-fetched. The `--all` pipeline also wipes the cache file at the start of
every run, so each run starts from a fresh directory.

| Variable              | Description                                 | Default                                  |
| --------------------- | ------------------------------------------- | ---------------------------------------- |
| `SCRAPE_CACHE_TTL_MS` | Cache validity in milliseconds (0 disables) | `86400000` (24 h)                        |
| `SCRAPE_CACHE_PATH`   | Cache file location                         | `os.tmpdir()/.vstream/scrape-cache.json` |

## Environment

| Variable          | Description                                      | Default                      |
| ----------------- | ------------------------------------------------ | ---------------------------- |
| `SCRAPE_BASE_URL` | Directory API base URL                           | `https://app.oustreamer.com` |
| `SCRAPE_DELAY_MS` | Delay in milliseconds between paginated requests | `1000`                       |

## Logging

Diagnostics are logged with **pino** + **pino-pretty** to **stderr**
(`destination: 2`, logger created at module scope in `index.js`). This keeps
the resolved URL as the only thing printed on stdout, which is what makes the
CLI composable (`url=$(node src/modules/scrape-web/main.js --url "$input")`):

- **Levels**: `info` for progress and results, `error` for failures
- **Messages**: All logs are in English
