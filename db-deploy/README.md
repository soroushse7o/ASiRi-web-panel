# DB-backed panel (separate service)

This branch keeps the panel code but stores its JSON state (`tunnel-config.json`, `panel-settings.json`, `subscription.json`, `share-settings.json`) in Postgres or MySQL instead of the local filesystem. Use it as a **separate service/deployment** (e.g. a new Railway/Render service from this repo with branch `db-persistence`). The `main` branch stays the fs + Volume version.

## Deploy

1. Create a new service from this repo and select branch `db-persistence` (Docker build).
2. Set `STORAGE_DRIVER=postgres` (or `mysql`) and the connection variables below. The app creates the `aether_storage` table on boot.
3. Set the usual panel secrets (`PANEL_USER`, `PANEL_PASSWORD`, `SHARE_USERNAME`, `SHARE_PASSWORD`, `AUTO_START`) and the public host/port/relay settings.
4. If the old instance had a Volume, copy `/data/tmp/.aether/*.json` into a local directory and run the import below before first boot. There is no automatic migration.
5. Keep the service **single instance**. The app caches state in memory and flushes on shutdown.

## Env

- Postgres: `STORAGE_DRIVER=postgres`, `DATABASE_URL` (or `POSTGRES_URL`).
- MySQL: `STORAGE_DRIVER=mysql`, `MYSQL_URL` or `MYSQL_HOST/MYSQL_PORT/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE`.
- The panel still needs its normal secrets and relay/public settings. A Volume is not required for the panel JSON, but Aether's own identity/last gateway may still be local and may need a Volume or separate handling.

## Import / export

```sh
# from a directory containing the old JSON files
node db-deploy/db-files.mjs import ./data

# back up the DB to JSON files
node db-deploy/db-files.mjs export ./export
```

Set `STORAGE_DRIVER` and the DB URL/vars for the command. Import upserts (existing DB keys are overwritten by the files). The schema files (`schema.postgres.sql`, `schema.mysql.sql`) are for manual provisioning; the app creates the table automatically.

## Backup / restore

Use `export` for a JSON backup and `import` to restore; `pg_dump`/`mysqldump` also work. Keep the `aether_storage` table.

## Rollback

Set `STORAGE_DRIVER=fs` and provide the previous Volume/`TMPDIR` layout (the fs driver is in this branch), or redeploy the `main` branch.

## Caveats

- Missing DB credentials fail fast at boot (no silent fs fallback).
- Single instance only; shared DB writes are last-write-wins for these files.
- Aether identity/last-gateway data is separate from this JSON state; verify it survives your deployment (a Volume may still be needed for the binary's own files).
- This branch is not the default `main`; do not deploy it to the existing service unless you intend to move that service to DB storage.
