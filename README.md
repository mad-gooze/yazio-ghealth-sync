# YAZIO → Google Health

[Home page](https://mad-gooze.github.io/yazio-ghealth-sync/) · [Privacy policy](https://mad-gooze.github.io/yazio-ghealth-sync/privacy.html) · [Terms](https://mad-gooze.github.io/yazio-ghealth-sync/terms.html) · MIT license

A self-hosted tool that copies the meals logged in your YAZIO food diary into your Google Health account as nutrition records.

Requires Node.js 24+. Each run reconciles today and the six previous days, catches up on days that were never synced, and rechecks older days one at a time. Unchanged items are not sent again. A record is deleted only if it is in the local log and missing from two successfully read diary snapshots.

## Setup

Copy `.env.example` to `.env` and set its mode to `0600`. Fill in the [YAZIO API](https://github.com/saganos/yazio_public_api) and Google OAuth settings. `DIARY_TIME_ZONE` is the time zone of your diary. Enable the Google Health API in your Google Cloud project and create a dedicated OAuth client of type Desktop app with the `googlehealth.nutrition.writeonly` scope.

On a machine with a browser, run `npm run auth` and grant access at the printed URL. To move the setup elsewhere, keep `.env` and `.data/google-token.json` outside Git. While the OAuth app is in Testing mode, a refresh token usually lasts seven days; renewing it does not reset the log.

## Test and run

```sh
npm test
npm run sync -- --from YYYY-MM-DD --dry-run
```

`--from` includes the given date; `--last-synced YYYY-MM-DD` starts from the next day. `--dry-run` changes nothing in Google Health and does not advance the log. To write, run the same command without `--dry-run`. After a successful run the date is saved in `.data/state.json`, so later runs need no flag.

## Server

On a server, the code lives in `/opt/yazio-ghealth-sync` and the image `yazio-ghealth-sync:current` is built from the `Dockerfile`. The container listens on no ports and runs as UID/GID `1000:1000`. Copy `.env` and `.data/google-token.json` over SSH separately from the code: the files must have mode `0600`, `.data` mode `0700`, all owned by UID 1000. Never bake secrets or the log into the image.

After a manual first run in the container, install the files from `systemd/` into `/etc/systemd/system/`, then run `systemctl daemon-reload` and `systemctl enable --now yazio-ghealth-sync.timer`. The timer starts one container every five minutes. Check it with `systemctl list-timers yazio-ghealth-sync.timer` and `journalctl -u yazio-ghealth-sync.service`. To stop, disable the timer; to roll back, retag the image to the previous version without rolling back the log.

Keep a protected copy of `.data/state.json`. If a write ended ambiguously, do not clear the log: the next run checks whether Google stored the record and does not blindly send it again. A run holds `.data/sync.lock` and refreshes its modification time every 30 seconds; the next run treats a lock not refreshed for two minutes as abandoned and takes it over, so there is no need to delete it by hand after a crash.

## License

[MIT](LICENSE).
