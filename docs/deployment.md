# Deployment

Production runs on the shared Hetzner VPS (`root@204.168.176.128`, Ubuntu 24.04
ARM64) next to the other projects: the checkout is `/opt/dalimil`, PM2 runs it
as `dalimil` (`next start` on `127.0.0.1:3008`, `ecosystem.config.cjs`), Caddy
terminates HTTPS (`deploy/Caddyfile`) and PostgreSQL holds the database
`dalimil`. Uploaded files live in `/opt/dalimil-uploads` (`UPLOAD_DIR`), outside
the checkout.

## Deploying

```bash
ssh root@204.168.176.128 /opt/dalimil/scripts/deploy.sh
```

The script pulls `master`, installs, builds and reloads the PM2 process, then
checks that the app answers. It builds in place, so pages can fail for the
minute the build takes.

**Schema changes are not part of the deploy.** Apply the new files of
`docs/sql/` first, then deploy the code that reads them:

```bash
ssh root@204.168.176.128 'runuser -u postgres -- psql -v ON_ERROR_STOP=1 dalimil' < docs/sql/<file>.sql
```

Tables created this way belong to `postgres`; the files of a new table must be
followed by `ALTER TABLE <table> OWNER TO dalimil` (or run as the `dalimil`
role with the `DATABASE_URL` of `/opt/dalimil/.env.local`).

## Environment

`/opt/dalimil/.env.local` (mode 600) – see `.env.example`. Production needs
`DATABASE_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `CRON_SECRET`,
`UPLOAD_DIR=/opt/dalimil-uploads` and `ANTHROPIC_API_KEY`; the three
`UCTARNA_*` variables turn payments on and are set together (see "Placené
kroniky" in `CLAUDE.md` for the order).

## Scheduled work

- `dalimil-crawl.timer` – Sunday 03:30, calls `/api/cron/crawl` with
  `CRON_SECRET` from the env file.
- `dalimil-backup.timer` – daily 03:10, `deploy/backup.sh`: a dump of the
  database and an archive of the uploads in `/var/backups/dalimil`, last 7
  days. The backups are on the same disk as the data.

The unit files are in `deploy/`; copy them to `/etc/systemd/system/` and
`systemctl enable --now` the timers.

## First setup

1. Database: `CREATE ROLE dalimil LOGIN PASSWORD …; CREATE DATABASE dalimil OWNER dalimil;`
2. `git clone https://github.com/claryaldringen/Dalimil.AI.git /opt/dalimil`,
   write `.env.local`, `mkdir /opt/dalimil-uploads`.
3. `yarn install --immutable`, then the schema on the empty database:
   `yarn db:push` (the only time it is run in production – later changes go
   through `docs/sql/`).
4. `scripts/deploy.sh`, the Caddy block, the timers.
