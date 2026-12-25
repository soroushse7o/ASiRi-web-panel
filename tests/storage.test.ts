import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"

const dir = mkdtempSync(path.join(tmpdir(), "asiri-storage-"))
process.env.TMPDIR = dir
process.env.STORAGE_DRIVER = "fs"

test("storage: filesystem roundtrip, clear and flush", async () => {
  const storage = await import("../web/lib/storage.ts")
  await storage.initStorage()
  assert.equal(storage.storageDriver(), "fs")

  storage.storageWriteJson("test.json", { a: 1, b: "two" })
  assert.deepEqual(storage.storageReadJson("test.json", null), { a: 1, b: "two" })
  assert.ok(existsSync(path.join(dir, ".aether/test.json")))

  await storage.storageFlush()
  assert.equal(storage.storageReadText("test.json"), JSON.stringify({ a: 1, b: "two" }, null, 2))

  storage.storageClearText("test.json")
  assert.equal(storage.storageReadText("test.json"), null)
  await storage.storageFlush()
  assert.equal(existsSync(path.join(dir, ".aether/test.json")), false)
})

test("storage: labels", async () => {
  const { storageDriverLabel } = await import("../web/lib/storage.ts")
  assert.equal(storageDriverLabel("fs"), "fs (local; Volume recommended)")
  assert.equal(storageDriverLabel("s3"), "S3/U3")
  assert.equal(storageDriverLabel("postgres"), "Postgres")
  assert.equal(storageDriverLabel("mysql"), "MySQL")
  assert.equal(storageDriverLabel("valkey"), "Valkey/KV")
})

test("storage: missing key falls back", async () => {
  const storage = await import("../web/lib/storage.ts")
  assert.deepEqual(storage.storageReadJson("missing.json", { fallback: true }), { fallback: true })
  storage.storageClearText("missing.json")
  await storage.storageFlush()
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
