# ssh-push — `ssh-push`

Wakes a remote host via WakeOnLAN, waits for wake, then copies a file via SSH with rotation on the remote host.

## Usage

```sh
node src/modules/ssh-push/main.js --help
node src/modules/ssh-push/main.js --pull --mac 1C:69:7A:6A:38:57 --host nucsalon --src /tmp/sites.json --dest /var/home/julien/.var/app/tv.kodi.Kodi/data/userdata/addon_data/plugin.video.vstream sites.json
```

## CLI options

| Option          | Description                                          |
| --------------- | ---------------------------------------------------- |
| `--pull`        | Perform the full push workflow (wake → copy).        |
| `--mac <MAC>`   | MAC address of the target host to wake (required).   |
| `--host <HOST>` | SSH hostname of the target host (required).          |
| `--src <SRC>`   | Local source path of the file to copy (required).    |
| `--dest <DEST>` | Destination directory on the remote host (required). |
| `-h, --help`    | Show this help text.                                 |

## Exit codes

| Code | Meaning                                                                            |
| ---- | ---------------------------------------------------------------------------------- |
| 0    | Success                                                                            |
| 1    | Error (wake failed, host unreachable, SSH refused, write impossible, file missing) |

## Logging

The module uses **pino** for structured logging:

- **Transport**: `console` with `pino-pretty` for human-readable output
- **Levels**: `info` for normal operations, `error` for errors
- **Location**: stdout (default), stderr for critical errors
- **Messages**: All logs are in English
