# manageVstreamCode — `github`

Pulls `sites.json` from the upstream Kodi plugin repository and copies it into
a destination directory. No cloning: a single contents API request (with an
optional recursive tree search when the file has moved) is enough to locate it.

## Usage

```sh
# Pull sites.json into the working directory (/tmp/.vstream by default).
node src/modules/github/main.js --pull

# Pull into a specific directory.
node src/modules/github/main.js --pull --to "/var/home/julien/Sites"
```

## CLI options

| Option       | Description                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `--pull`     | Fetch `sites.json` from the upstream repository and copy it into the destination.                                |
| `--to <d>`   | Directory to write `sites.json` into. **Optional** — defaults to the working directory (`os.tmpdir()/.vstream`). |
| `-h, --help` | Show this help text.                                                                                             |

## Destination behaviour

When `--pull` runs without `--to`, `sites.json` is written into the working
directory resolved by `#shared/tmp.js` (`os.tmpdir()/.vstream`), which is
created when missing:

- Linux: `/tmp/.vstream/sites.json`
- macOS: `/tmp/.vstream/sites.json` (or `$TMPDIR/.vstream/sites.json` when set)
- Windows: `%TEMP%\.vstream\sites.json`

Use `--to <directory>` to write into an explicit location. The path must exist
and be a directory; otherwise the CLI prints an error on **stderr** and exits
with code **2**. A trailing slash is ignored.

## Upstream source

| Field        | Value                                       |
| ------------ | ------------------------------------------- |
| Owner        | `Kodi-vStream`                              |
| Repository   | `venom-xbmc-addons`                         |
| Branch       | `Beta`                                      |
| Default path | `plugin.video.vstream/resources/sites.json` |

The module tries the default path first (one request). If it returns a GitHub
404, it falls back to a recursive tree search (`GET /git/trees/Beta?recursive=1`)
and picks the match under `plugin.video.vstream`, if any. This guards against
file renames/moves in the repository.

## Exit codes

| Code | Meaning                                           |
| ---- | ------------------------------------------------- |
| `0`  | Success — `sites.json` written.                   |
| `2`  | Usage error, invalid `--to`, or upstream failure. |

## Environment variables (unchanged)

The GitHub environment is read strictly via `#shared/config.js` and validated
with Zod (`GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`). The CLI reads no
environment variable of its own: the source repository is hardcoded as described
above, and authentication (when desired) comes from the project-wide `.env`.

| Variable       | Description                                                |
| -------------- | ---------------------------------------------------------- |
| `GITHUB_TOKEN` | Fine-grained token used by Octokit when present. Optional. |
| `GITHUB_OWNER` | Project owner (`julkart`).                                 |
| `GITHUB_REPO`  | This repository name (`vstream2`).                         |

A public-repo client works without a token (GitHub allows 60 requests/hour per
IP for unauthenticated access); providing the token raises that to 5000/hour.

## How it works

1. **CLI layer** — `main.js` parses arguments with `parseArgs` (strict mode),
   validates `--to` with `validateDestDir()`, then delegates to `pullSitesJson()`;
2. **Pure logic** — `index.js` builds an Octokit client, searches for the file,
   downloads it as a raw Buffer, and writes it atomically into `destDir`.

Tests use fakes (fake fetch / fake GitHub client) — no real network calls. Run
offline with `mise run test`.

## Logging

The module uses **pino** for structured logging, with **pino-pretty** for
human-readable output (logger created at module scope in `index.js`):

- **Levels**: `info` for normal operations, `error` for errors
- **Location**: stdout
- **Messages**: All logs are in English
