export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { scheduleSelfBoot } = await import("./lib/self-boot")
  scheduleSelfBoot()
  const { initStorage, storageDriver, storageFlush } = await import("./lib/storage")
  await initStorage()
  ;(globalThis as unknown as { __aetherFlushStorage?: () => Promise<void> }).__aetherFlushStorage = storageFlush
  console.log(`[storage] driver=${storageDriver()}`)

}
