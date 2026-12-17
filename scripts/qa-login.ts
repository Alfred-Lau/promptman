import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getApiBaseUrl } from '../electron/main/prompthub/endpoint'

test('email login uses the configured service and keeps sessions scoped to it', async t => {
  const previous = process.env.PROMPTHUB_API_BASE_URL
  const dir = await mkdtemp(join(tmpdir(), 'pm-auth-'))
  t.after(async () => {
    if (previous === undefined) delete process.env.PROMPTHUB_API_BASE_URL
    else process.env.PROMPTHUB_API_BASE_URL = previous
    await rm(dir, { force: true, recursive: true })
  })
  delete process.env.PROMPTHUB_API_BASE_URL
  assert.equal(getApiBaseUrl(), 'https://prompt.solokit.run')
  for (const url of ['http://hub.example.org', 'https://u:p@hub.example.org', 'invalid']) {
    process.env.PROMPTHUB_API_BASE_URL = url
    assert.throws(getApiBaseUrl, /PROMPTHUB_API_BASE_URL/)
  }

  const calls: unknown[] = []
  let status = 200
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push([req.method, req.url, req.headers.origin, JSON.parse(body)])
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(status === 200
      ? { user: { id: '1', email: 'qa@example.test', name: 'QA', apiToken: 'test-token' } }
      : { error: 'invalid' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  process.env.PROMPTHUB_API_BASE_URL = base + '/'

  // Only replace Electron filesystem/logging dependencies in this test process.
  for (const [name, exports] of Object.entries({
    dataPaths: { getDataRoot: () => dir },
    appErrorLog: { appendIPCApiLog: () => {} },
    'prompthub/sync': {},
  })) {
    const id = require.resolve('../electron/main/' + name)
    require.cache[id] = { id, loaded: true, exports } as NodeModule
    t.after(() => { delete require.cache[id] })
  }
  const { emailLogin } = require('../electron/main/auth')
  const { store } = require('../electron/main/store')
  const login = () => emailLogin('QA@example.test', 'test-password')
  assert.equal((await login()).user.email, 'qa@example.test')
  assert.deepEqual(calls, [['POST', '/api/auth/login', base, { email: 'qa@example.test', password: 'test-password' }]])
  assert.equal((await store.getPromptHubAuth()).token, 'test-token')
  process.env.PROMPTHUB_API_BASE_URL = base + '/other'
  assert.equal((await store.getPromptHubAuth()).token, null)
  process.env.PROMPTHUB_API_BASE_URL = base
  status = 401
  await assert.rejects(login(), /邮箱或密码错误/)
  await new Promise<void>(resolve => server.close(() => resolve()))
  await assert.rejects(login(), /检查网络/)
})
