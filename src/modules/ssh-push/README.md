# ssh-push — `ssh-push`

Wakes a remote host via WakeOnLAN, waits for wake, then copies a file via SSH with rotation on the remote host.

## Usage

```sh
node src/modules/ssh-push/main.js --help
node src/modules/ssh-push/main.js \
  --mac AA:BB:CC:DD:EE:FF \
  --host remote-host \
  --src /tmp/.vstream/sites.json \
  --dest /var/home/user/.var/app/tv.kodi.Kodi/data/userdata/addon_data/plugin.video.vstream \
  sites.json
```

## CLI options

| Option          | Description                                          |
| --------------- | ---------------------------------------------------- |
| `--mac <MAC>`   | MAC address of the target host to wake (required).   |
| `--host <HOST>` | SSH hostname of the target host (required).          |
| `--src <SRC>`   | Local source path of the file to copy (required).    |
| `--dest <DEST>` | Destination directory on the remote host (required). |
| `<filename>`    | Name of the file to push (positional, required).     |
| `-h, --help`    | Show this help text.                                 |

## Environment

| Variable        | Description                                                            |
| --------------- | ---------------------------------------------------------------------- |
| `WOL_BROADCAST` | Broadcast address for the WOL magic packet (default: `192.168.0.255`). |

## Exit codes

| Code | Meaning                                                                            |
| ---- | ---------------------------------------------------------------------------------- |
| 0    | Success                                                                            |
| 1    | Error (wake failed, host unreachable, SSH refused, write impossible, file missing) |

## Logging

The module uses **pino** for structured logging, with **pino-pretty** for
human-readable output (logger created at module scope in `index.js`):

- **Levels**: `info` for normal operations, `error` for errors
- **Location**: stdout
- **Messages**: All logs are in English
