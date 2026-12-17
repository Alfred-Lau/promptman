import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Run under Electron's Node runtime, with a disposable home, SQLite DB and HTTP listener.
test('bundled CLI and desktop API', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pm-cli-'))
  const original = { ...process.env }
  process.env.HOME = process.env.USERPROFILE = root
  t.after(() => {
    process.env = original
    rmSync(root, { recursive: true, force: true })
  })
  assert.equal(homedir(), root)
  process.env = { ...process.env, NODE_ENV: 'development' }
  mkdirSync(join(root, 'cli'))
  for (const { from, to } of require('../package.json').build.extraResources) {
    if (to.startsWith('cli/')) cpSync(from, join(root, to))
  }
  for (const [moduleName, exports] of Object.entries({
    electron: { app: { getAppPath: () => root, getVersion: () => 'test' } },
    '../electron/main/dataPaths': { getDataRoot: () => root },
    '../electron/main/sqlitedb/embedder': {
      embed: async () => new Float32Array(384),
      vecToBuffer: () => Buffer.alloc(1536),
      EMBED_DIMENSION: 384,
    },
  })) {
    const id = require.resolve(moduleName)
    require.cache[id] = { id, loaded: true, exports } as NodeModule
  }
  const auth = require('../electron/main/cliAuth')
  const { managePromptmanSkill, cliStatus } = require('../electron/main/cliManager')
  const { setCliWriteAccess, cliWriteUntil } = require('../electron/main/cliAccess')
  const db = require('../electron/main/sqlitedb')
  const { handleRequest } = require('../electron/main/extensionServer')
  db.initDB()
  const server = createServer(handleRequest)
  t.after(() => {
    server.close()
    db.closeDB()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port
  const cli = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      'node',
      [auth.cliScriptPath(), ...args, '--json', '--no-launch'],
      { env: { ...process.env, PROMPTMAN_API_URL: base } },
    )
    return JSON.parse(stdout)
  }
  await t.test('repair and diagnostics, no returned secret', async () => {
    assert.equal((await cli('health')).ok, true)
    await assert.rejects(cli('skills', 'list'), { code: 4 })
    auth.repairCli()
    writeFileSync(auth.TOKEN_PATH, '')
    auth.repairCli()
    const info = await cliStatus('claude')
    assert.equal(info.link, true)
    assert.equal(info.token, true)
    assert.equal(info.version, require('../cli/package.json').version)
    assert.ok(!JSON.stringify(info).includes(auth.readCliToken()))
  })
  await t.test('install is idempotent, rejects links and preserves custom instructions', () => {
    assert.throws(() => managePromptmanSkill('../test', true))
    for (const agent of ['claude', 'codex']) {
      mkdirSync(join(root, '.' + agent))
      assert.equal(managePromptmanSkill(agent).status, 'missing')
      const { path, status } = managePromptmanSkill(agent, true)
      assert.equal(status, 'installed')
      assert.match(readFileSync(path, 'utf8'), /promptman prompts search/)
      assert.equal(managePromptmanSkill(agent, true).status, 'installed')
      const bundled = readFileSync(path,'utf8')
      assert.ok(bundled.includes('skills use RECORD_ID --agent '+agent))
      writeFileSync(path, bundled.split('\nWith permission and an active CLI write grant')[0])
      assert.equal(managePromptmanSkill(agent).status,'outdated')
      assert.equal(managePromptmanSkill(agent,true).status,'installed')
      assert.equal(readFileSync(path,'utf8'),bundled)
      writeFileSync(path, 'custom')
      assert.equal(managePromptmanSkill(agent, true).status, 'conflict')
      assert.equal(readFileSync(path, 'utf8'), 'custom')
    }
    mkdirSync(join(root, '.cursor'))
    symlinkSync(root, join(root, '.cursor', 'skills'), 'junction')
    assert.equal(managePromptmanSkill('cursor', true).status, 'conflict')
  })
  await t.test('default read-only, explicit authorization precedes extension headers', async () => {
    const url = base + '/api/prompts'
    for (const [token, status] of [
      ['invalid', 401],
      [auth.readCliToken(), 403],
    ]) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'x-promptman-extension': '1' },
      })
      assert.equal(response.status, status)
    }
    assert.equal(
      (await fetch(base + '/api/prompts/current', { headers: { 'x-promptman-extension': '1' } })).status,
      200,
    )
    await assert.rejects(cli('ai', 'polish', '--content', 'test'), /403/)
  })
  await t.test(
    'skill installations, version-specific usage and uninstalls are independent',
    async () => {
      const { skillActivity } = require('../electron/main/skillActivity')
      setCliWriteAccess(true)
      const { id, skillId } = await cli(
        'skills',
        'create',
        '--title',
        'sample',
        '--content',
        'instructions',
      )
      const dir = join(root, '.claude', 'skills', 'sample')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'SKILL.md')
      writeFileSync(file, 'instructions')
      const sql = db.getDB()
      sql
        .prepare(
          `INSERT INTO agent_distribution
      (id,agent_id,skill_id,folder_name,skill_dir,status,installed_at,updated_at)
      VALUES('test-dist','claude',?,'sample',?,'applied','now','now')`,
        )
        .run(skillId, dir)
      sql.prepare('UPDATE agent_skills SET uses=8 WHERE id=?').run(id)
      await cli('skills', 'get', id)
      const initial = await skillActivity()
      assert.deepEqual(initial.installed, [{ agent: 'claude', skill: skillId }])
      assert.deepEqual(initial.usage, [])
      sql.prepare("UPDATE agent_distribution SET status='removed' WHERE id='test-dist'").run()
      assert.deepEqual((await skillActivity()).installed, [])
      // Only the exact scanned SKILL.md under a known agent root counts.
      sql.prepare('UPDATE agent_skills SET source_path=? WHERE id=?').run(file, id)
      assert.deepEqual((await skillActivity()).installed, initial.installed)
      sql.prepare("UPDATE agent_distribution SET status='applied' WHERE id='test-dist'").run()
      assert.deepEqual((await skillActivity()).installed, initial.installed)
      assert.deepEqual((await skillActivity()).usage, [])
      const report = (agent: string) => cli('skills', 'use', id, '--agent', agent)
      await assert.rejects(report('fake'), /400/)
      await assert.rejects(cli('skills', 'use', 'missing', '--agent', 'codex'), /404/)
      assert.equal(
        (
          await fetch(base + '/api/skills/' + id + '/use', {
            method: 'POST',
            headers: { 'x-promptman-extension': '1' },
            body: '{"agent":"codex"}',
          })
        ).status,
        401,
      )
      setCliWriteAccess(false)
      await assert.rejects(report('codex'), /403/)
      setCliWriteAccess(true)
      await report('codex')
      await report('codex')
      const active = await skillActivity()
      assert.equal(active.usage.length, 1)
      assert.equal(active.usage[0].id, id)
      assert.equal(active.usage[0].agent, 'codex')
      assert.equal(active.usage[0].uses, 2)
      assert.equal((await cli('skills', 'get', id)).data.uses, 10)
      assert.deepEqual(active.installed, initial.installed)
      await report('claude')
      rmSync(file)
      const removed = await skillActivity()
      assert.deepEqual(removed.installed, [])
      assert.equal(removed.usage.length, 2)
      sql
        .prepare(
          `INSERT INTO agent_skills (id,skill_id,name,version,created_at,updated_at)
      VALUES('new-version',?,'sample',2,'now','now')`,
        )
        .run(skillId)
      assert.equal(
        (await skillActivity()).usage.some((x: { id: string }) => x.id === 'new-version'),
        false,
      )
      sql.prepare('DELETE FROM agent_skills WHERE skill_id=?').run(skillId)
      assert.deepEqual((await skillActivity()).usage, [])
      setCliWriteAccess(false)
    },
  )
  for (const kind of ['prompts', 'skills']) {
    await t.test(kind + ' CRUD through CLI, revocation and confirmation', async () => {
      const args = [kind, 'create', '--title', 'qa', '--content', 'first']
      await assert.rejects(cli(...args), /403/)
      setCliWriteAccess(true)
      const { id } = await cli(...args)
      assert.ok(id)
      assert.ok((await cli(kind, 'list')).data.ids.includes(id))
      assert.ok((await cli(kind, 'search', 'qa')).data.ids.includes(id))
      await assert.rejects(cli(kind, 'delete', id, '--yes=false'), /--yes/)
      assert.match(JSON.stringify(await cli(kind, 'get', id)), /first/)
      await cli(kind, 'update', id, '--content', 'second')
      assert.match(JSON.stringify(await cli(kind, 'get', id)), /second/)
      await assert.rejects(cli(kind, 'delete', id), /--yes/)
      setCliWriteAccess(false)
      await assert.rejects(cli(kind, 'delete', id, '--yes'), /403/)
      setCliWriteAccess(true)
      await cli(kind, 'delete', id, '--yes')
      await assert.rejects(cli(kind, 'get', id), /404/)
      setCliWriteAccess(false)
    })
  }
  await t.test('grant expires after 15 minutes', () => {
    setCliWriteAccess(true)
    const until = cliWriteUntil()
    assert.ok(until - Date.now() <= 900000 && until > Date.now())
    const originalNow = Date.now
    try {
      Date.now = () => until
      assert.equal(cliWriteUntil(), 0)
    } finally {
      Date.now = originalNow
    }
  })
})
