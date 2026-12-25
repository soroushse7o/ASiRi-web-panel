// Pluggable persistence for the panel's JSON state.
// Default: the local data directory (use a Volume for durability).
// Without a Volume, pick one Railway storage service: S3/U3, Postgres, MySQL, or Valkey/KV.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

export type StorageDriver = "fs" | "s3" | "postgres" | "mysql" | "valkey"

const KNOWN_KEYS = [
  "tunnel-config.json",
  "panel-settings.json",
  "subscription.json",
  "share-settings.json",
]

const fsDir = () => path.join(os.tmpdir(), ".aether")
let driver: StorageDriver = "fs"
let ready: Promise<void> | null = null
const cache = new Map<string, string>()
let queue: Promise<void> = Promise.resolve()
let generation = 0
let lastSuccess = 0
let lastError: { message: string; at: number } | null = null
const writes = new Set<Promise<void>>()

let s3Client: any = null
let pgPool: any = null
let mysqlPool: any = null
let redis: any = null

function env(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]
    if (value) return value
  }
  return undefined
}

function normalizeDriver(raw: string | undefined): StorageDriver | null {
  switch ((raw ?? "fs").trim().toLowerCase()) {
    case "fs":
    case "file":
    case "filesystem":
      return "fs"
    case "s3":
    case "u3":
      return "s3"
    case "postgres":
    case "postgresql":
      return "postgres"
    case "mysql":
      return "mysql"
    case "valkey":
    case "redis":
    case "kv":
      return "valkey"
    default:
      return null
  }
}

function fsRead(key: string): string | null {
  try {
    return readFileSync(path.join(fsDir(), key), "utf8")
  } catch {
    return null
  }
}

function fsWrite(key: string, value: string): void {
  mkdirSync(fsDir(), { recursive: true })
  const tmp = path.join(fsDir(), `.${key}.${process.pid}.tmp`)
  writeFileSync(tmp, value, { mode: 0o600 })
  renameSync(tmp, path.join(fsDir(), key))
}

function fsClear(key: string): void {
  try {
    unlinkSync(path.join(fsDir(), key))
  } catch {
    /* not found */
  }
}

function enqueue(p: Promise<void>): void {
  generation += 1
  const at = generation
  writes.add(p)
  p.then(
    () => {
      lastSuccess = Math.max(lastSuccess, at)
      writes.delete(p)
    },
    (err) => {
      lastError = { message: err instanceof Error ? err.message : String(err), at }
      writes.delete(p)
    },
  )
  queue = queue.then(() => undefined)
}

async function ensureS3() {
  if (s3Client) return s3Client
  const { S3Client } = await import("@aws-sdk/client-s3")
  s3Client = new S3Client({
    endpoint: env("S3_ENDPOINT", "U3_ENDPOINT"),
    region: env("S3_REGION", "U3_REGION") ?? "auto",
    forcePathStyle: true,
    credentials: {
      accessKeyId: env("S3_ACCESS_KEY_ID", "U3_ACCESS_KEY_ID", "S3_ACCESS_KEY", "U3_ACCESS_KEY") ?? "",
      secretAccessKey: env("S3_SECRET_ACCESS_KEY", "U3_SECRET_ACCESS_KEY", "S3_SECRET_KEY", "U3_SECRET_KEY") ?? "",
    },
  })
  return s3Client
}

const s3Key = (key: string) => `panel/${key}`

async function s3Get(key: string): Promise<string | null> {
  const { GetObjectCommand } = await import("@aws-sdk/client-s3")
  try {
    const out = await s3Client.send(new GetObjectCommand({ Bucket: required("S3_BUCKET", "U3_BUCKET"), Key: s3Key(key) }))
    return await out.Body?.transformToString() ?? null
  } catch (err) {
    if ((err as { name?: string })?.name === "NoSuchKey") return null
    throw err
  }
}

async function s3Put(key: string, value: string): Promise<void> {
  const { PutObjectCommand } = await import("@aws-sdk/client-s3")
  await s3Client.send(new PutObjectCommand({
    Bucket: required("S3_BUCKET", "U3_BUCKET"),
    Key: s3Key(key),
    Body: value,
    ContentType: "application/json",
  }))
}

async function s3Delete(key: string): Promise<void> {
  const { DeleteObjectCommand } = await import("@aws-sdk/client-s3")
  await s3Client.send(new DeleteObjectCommand({ Bucket: required("S3_BUCKET", "U3_BUCKET"), Key: s3Key(key) }))
}

function required(...names: string[]): string {
  const value = env(...names)
  if (!value) throw new Error(`Storage: missing ${names.join(" / ")}`)
  return value
}

async function pgGet(key: string): Promise<string | null> {
  const out = await pgPool.query("select value from aether_storage where key = $1", [key])
  return out.rows[0]?.value ?? null
}

async function pgPut(key: string, value: string): Promise<void> {
  await pgPool.query(
    "insert into aether_storage (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()",
    [key, value],
  )
}

async function pgDelete(key: string): Promise<void> {
  await pgPool.query("delete from aether_storage where key = $1", [key])
}

async function mysqlGet(key: string): Promise<string | null> {
  const [rows] = await mysqlPool.query("select value from aether_storage where storage_key = ?", [key])
  return (rows as { value: string }[])[0]?.value ?? null
}

async function mysqlPut(key: string, value: string): Promise<void> {
  await mysqlPool.query(
    "insert into aether_storage (storage_key, value) values (?, ?) on duplicate key update value = values(value)",
    [key, value],
  )
}

async function mysqlDelete(key: string): Promise<void> {
  await mysqlPool.query("delete from aether_storage where storage_key = ?", [key])
}

async function redisGet(key: string): Promise<string | null> {
  return await redis.get(key)
}

async function redisPut(key: string, value: string): Promise<void> {
  await redis.set(key, value)
}

async function redisDelete(key: string): Promise<void> {
  await redis.del(key)
}

export function storageDriver(): StorageDriver {
  return driver
}

export function storageDriverLabel(driverOverride?: StorageDriver): string {
  switch (driverOverride ?? driver) {
    case "fs":
      return "fs (local; Volume recommended)"
    case "s3":
      return "S3/U3"
    case "postgres":
      return "Postgres"
    case "mysql":
      return "MySQL"
    case "valkey":
      return "Valkey/KV"
  }
}

export function initStorage(): Promise<void> {
  if (ready) return ready
  ready = (async () => {
    const selected = normalizeDriver(process.env.STORAGE_DRIVER) ?? "fs"
    driver = selected
    if (selected === "fs") return

    if (selected === "s3") {
      await ensureS3()
      for (const key of KNOWN_KEYS) {
        const value = await s3Get(key)
        if (value !== null) cache.set(key, value)
      }
      return
    }

    if (selected === "postgres") {
      const { Pool } = await import("pg")
      pgPool = new Pool({ connectionString: required("POSTGRES_URL", "DATABASE_URL") })
      await pgPool.query(
        "create table if not exists aether_storage (key text primary key, value text not null, updated_at timestamptz not null default now())",
      )
      const out = await pgPool.query("select key, value from aether_storage where key = any($1::text[])", [KNOWN_KEYS])
      for (const row of out.rows) cache.set(row.key, row.value)
      return
    }

    if (selected === "mysql") {
      const mysql = await import("mysql2/promise")
      const url = env("MYSQL_URL")
      mysqlPool = url
        ? await mysql.createConnection({ uri: url })
        : await mysql.createConnection({
            host: env("MYSQL_HOST") ?? "127.0.0.1",
            port: Number(env("MYSQL_PORT") ?? 3306),
            user: required("MYSQL_USER"),
            password: env("MYSQL_PASSWORD") ?? "",
            database: required("MYSQL_DATABASE"),
          })
      await mysqlPool.query(
        "create table if not exists aether_storage (storage_key varchar(255) primary key, value text not null, updated_at timestamp not null default current_timestamp on update current_timestamp) engine=innodb",
      )
      const [rows] = await mysqlPool.query("select storage_key as `key`, value from aether_storage where storage_key in (?)", [KNOWN_KEYS])
      for (const row of rows as { key: string; value: string }[]) cache.set(row.key, row.value)
      return
    }

    const { createClient } = await import("redis")
    redis = createClient({ url: required("VALKEY_URL", "REDIS_URL", "KV_URL") })
    redis.on("error", () => { /* logged by the client */ })
    await redis.connect()
    for (const key of KNOWN_KEYS) {
      const value = await redisGet(key)
      if (value !== null) cache.set(key, value)
    }
  })().catch((err) => {
    ready = null
    throw err
  })
  return ready
}

export function storageReadText(key: string): string | null {
  if (driver === "fs") return fsRead(key)
  return cache.get(key) ?? null
}

export function storageWriteText(key: string, value: string): void {
  if (driver === "fs") {
    fsWrite(key, value)
    generation += 1
    lastSuccess = Math.max(lastSuccess, generation)
    return
  }
  cache.set(key, value)
  const p = (async () => {
    if (driver === "s3") await s3Put(key, value)
    else if (driver === "postgres") await pgPut(key, value)
    else if (driver === "mysql") await mysqlPut(key, value)
    else await redisPut(key, value)
  })()
  enqueue(p)
}

export function storageClearText(key: string): void {
  if (driver === "fs") {
    fsClear(key)
    return
  }
  cache.delete(key)
  const p = (async () => {
    if (driver === "s3") await s3Delete(key)
    else if (driver === "postgres") await pgDelete(key)
    else if (driver === "mysql") await mysqlDelete(key)
    else await redisDelete(key)
  })()
  enqueue(p)
}

export function storageReadJson<T>(key: string, fallback: T): T {
  const raw = storageReadText(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function storageWriteJson(key: string, value: unknown): void {
  storageWriteText(key, JSON.stringify(value, null, 2))
}

export async function storageFlush(): Promise<void> {
  await queue
  if (writes.size > 0) await Promise.all([...writes])
  if (lastError && lastError.at > lastSuccess) throw new Error(lastError.message)
}
