import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'

/** The browser receives only a short-lived code. The verifier stays in Electron. */
export async function desktopSso(base: string, zh: boolean, open: (url: string) => Promise<void>, signal: AbortSignal) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const server = createServer()
  try {
    const code = await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error(zh ? '登录已取消或超时' : 'Sign-in cancelled or timed out')), { once: true })
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (!addr || typeof addr === 'string') return reject(new Error('No callback port'))
        const port = String(addr.port)
        server.on('request', (req, res) => {
          const raw = req.url ?? ''
          const params = new URLSearchParams(raw.slice(raw.indexOf('?') + 1))
          const ticket = params.get('code') ?? ''
          if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + port ||
              !raw.startsWith('/callback?') || params.get('state') !== state || !/^[\w-]{43}$/.test(ticket)) {
            res.writeHead(400).end()
            return
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
          res.end(zh ? '授权已返回，请回到 PromptMan 查看登录结果。' : 'Return to PromptMan to check your sign-in.')
          resolve(ticket)
        })
        open(base + (zh ? '/zh' : '') + '/desktop-login?' + new URLSearchParams({ state, port, challenge })).catch(reject)
      })
    })
    const res = await fetch(base + '/api/auth/desktop', {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'exchange', code, verifier }),
    })
    const user = res.ok ? await res.json() as Record<string, unknown> : null
    if (!user || !['userId', 'email', 'token'].every(key => typeof user[key] === 'string' && user[key].trim())) {
      throw new Error(zh ? '授权无效或已过期，请重新登录' : 'Invalid or expired authorization. Please retry.')
    }
    return { token: String(user.token), userId: String(user.userId), email: String(user.email), name: String(user.name || '') }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
