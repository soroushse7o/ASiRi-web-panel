// Import/export the panel JSON state between the local fs and Postgres/MySQL.
// Usage:
//   STORAGE_DRIVER=postgres DATABASE_URL=... node db-deploy/db-files.mjs import ./data
//   STORAGE_DRIVER=postgres DATABASE_URL=... node db-deploy/db-files.mjs export ./export
import { existsSync, mkdirSync, readdir, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const KEYS = [
  "tunnel-config.json",
  "panel-settings.json",
  "subscription.json",
  "share-settings.json",
]

const mode = process.argv[2] ?? "import"
const targetDir = process.argv[3] ?? (mode === "import" ? process.env.FS_DIR ?? path.join(process.env.TMPDIR ?? ".", ".aether") : "./export")
const driver = (process.env.STORAGE_DRIVER ?? "postgres").toLowerCase()

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

async function withPostgres(fn) {
  const { Pool } = await import("pg")
  const pool = new Pool({ connectionString: required("DATABASE_URL") })
  try {
    await fn((text, values) => pool.query(text, values))
  } finally {
    await pool.end()
  }
}

async function withMySql(fn) {
  const mysql = await import("mysql2/promise")
  const conn = process.env.MYSQL_URL
    ? await mysql.createConnection({ uri: process.env.MYSQL_URL })
    : await mysql.createConnection({
        host: process.env.MYSQL_HOST ?? "127.0.0.1",
        port: Number(process.env.MYSQL_PORT ?? 3306),
        user: required("MYSQL_USER"),
        password: process.env.MYSQL_PASSWORD ?? "",
        database: required("MYSQL_DATABASE"),
      })
  try {
    await fn((text, values) => conn.query(text, values))
  } finally {
    await conn.end()
  }
}

const ensurePostgres = "create table if not exists aether_storage (key text primary key, value text not null, updated_at timestamptz not null default now())"
const ensureMySql = "create table if not exists aether_storage (storage_key varchar(255) primary key, value text not null, updated_at timestamp not null default current_timestamp on update current_timestamp) engine=innodb"

async function main() {
  if (driver !== "postgres" && driver !== "mysql") throw new Error("STORAGE_DRIVER must be postgres or mysql for this script")
  const files = existsSync(targetDir) ? readdirSync(targetDir).filter((f) => KEYS.includes(f)) : []

  if (mode === "import") {
    if (files.length === 0) throw new Error(`No panel JSON files found in ${targetDir}`)
    const work = async (query) => {
      await query(driver === "postgres" ? ensurePostgres : ensureMySql)
      for (const file of files) {
        const value = readFileSync(path.join(targetDir, file), "utf8")
        if (driver === "postgres") {
          await query("insert into aether_storage (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()", [file, value])
        } else {
          await query("insert into aether_storage (storage_key, value) values (?, ?) on duplicate key update value = values(value)", [file, value])
        }
        console.log(`imported ${file}`)
      }
    }
    if (driver === "postgres") await withPostgres(work)
    else await withMySql(work)
    console.log(`Done: ${files.length} file(s) imported into ${driver}.`)
  } else if (mode === "export") {
    mkdirSync(targetDir, { recursive: true })
    const work = async (query) => {
      const [rows] = await query(driver === "postgres" ? "select key as `key`, value from aether_storage" : "select storage_key as `key`, value from aether_storage")
      for (const row of rows) {
        if (!KEYS.includes(row.key)) continue
        writeFileSync(path.join(targetDir, row.key), row.value)
        console.log(`exported ${row.key}`)
      }
    }
    if (driver === "postgres") await withPostgres(work)
    else await withMySql(work)
    console.log(`Done: state exported to ${targetDir}.`)
  } else {
    throw new Error("Mode must be import or export")
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
