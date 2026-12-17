// All Bearer clients share the same local token, including the Python harness.
// Grants are intentionally process-local and expire even without a renderer.
let writeUntil = 0

export function setCliWriteAccess(enable: boolean) {
  writeUntil = enable ? Date.now() + 15 * 60_000 : 0
}

export function cliWriteUntil() {
  return Date.now() < writeUntil ? writeUntil : 0
}
