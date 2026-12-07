const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { installTarget, parseRequest, validateTarget, createBridge, run } = require('../cli/agent-install');
const target = { repo: 'volcengine/volcengine-agent-toolkit', name: 'volcengine-core', kind: 'plugin', agent: 'codex' };
const manifest = { name: 'volcengine-skills', plugins: [{ name: target.name }] };
const id = 'volcengine-core@volcengine-skills';

test('parses the original Chinese instruction without evaluating shell text', () => {
  assert.deepEqual(parseRequest('请按 https\\://github.com/volcengine/volcengine-agent-toolkit 的官方说明，为当前 Agent 安装 volcengine-core Plugin', 'codex'), target);
  assert.throws(() => validateTarget({ ...target, name: 'x;touch /tmp/no' }));
  assert.throws(() => validateTarget({ ...target, repo: '--config/x' }));
  assert.throws(() => parseRequest('https://example.com/a/b core Plugin', 'codex'));
  assert.throws(() => parseRequest('https://github.com/a/b core Plugin and other Plugin', 'codex'));
});

for (const agent of ['codex', 'claude']) {
  test(`${agent} installs through native commands then verifies inventory, repeat skips`, async () => {
    let registered = false, installed = false;
    const commands = [];
    const execute = async (cmd, args) => {
      commands.push([cmd, ...args]);
      if (args.join(' ') === 'plugin --help') return '';
      if (args.join(' ') === 'plugin marketplace list --json') {
        const rows = registered ? [agent === 'codex' ? { name: manifest.name, marketplaceSource: { source: `https://github.com/${target.repo}.git` } } : { name: manifest.name, source: 'git', url: `https://github.com/${target.repo}.git` }] : [];
        return JSON.stringify(agent === 'codex' ? { marketplaces: rows } : rows);
      }
      if (args.slice(0, 3).join(' ') === 'plugin marketplace add') { registered = true; return ''; }
      if (args.join(' ') === 'plugin list --json') {
        const rows = installed ? [{ [agent === 'codex' ? 'pluginId' : 'id']: id, enabled: true, installed: true, scope: "user", installPath: os.tmpdir() }] : [];
        return JSON.stringify(agent === 'codex' ? { installed: rows } : rows);
      }
      if (['add', 'install'].includes(args[1])) { assert.equal(args[2], id); installed = true; return ''; }
      throw new Error('unexpected command');
    };
    const deps = { execute, readManifest: async () => manifest };
    assert.equal((await installTarget({ ...target, agent }, deps)).verified, true);
    assert.equal((await installTarget({ ...target, agent }, deps)).status, 'already-installed');
    assert.equal(commands.filter((c) => ['add', 'install'].includes(c[2])).length, 1);
  });
}

test('same-name marketplace from another repo is never overwritten', async () => {
  const execute = async (_cmd, args) => {
    assert(!args.includes('add') && !args.includes('install'));
    return args.includes('list') ? JSON.stringify({ marketplaces: [{ name: manifest.name, marketplaceSource: { source: 'https://github.com/other/repo.git' } }] }) : '';
  };
  await assert.rejects(installTarget(target, { execute, readManifest: async () => manifest }), /其他来源/);
});

test('successful process exit alone does not report verified installation', async () => {
  const execute = async (_cmd, args) => args.includes('marketplace') && args.includes('list')
    ? JSON.stringify({ marketplaces: [{ name: manifest.name, marketplaceSource: { source: target.repo } }] })
    : args.includes('list') ? JSON.stringify({ installed: [] }) : '';
  await assert.rejects(installTarget(target, { execute, readManifest: async () => manifest }), /未确认插件/);
});

test('single skill uses explicit agent and global scope, then checks source', async () => {
  let installed = false;
  const execute = async (cmd, args) => {
    if (cmd === 'codex') return '';
    if (args.includes('list')) return JSON.stringify(installed ? [{ name: target.name, scope: 'global', path: '/tmp/test-skill', source: target.repo }] : []);
    assert(args.includes('--skill') && args.includes('--global') && args.includes('--copy'));
    assert.equal(args[args.indexOf('--agent') + 1], 'codex'); installed = true; return '';
  };
  assert.equal((await installTarget({ ...target, kind: 'skill' }, { execute })).verified, true);
});

test('native process timeout returns an error', async () => {
  await assert.rejects(run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], 50), /超时/);
});

test('loopback bridge checks origin, host, capability and idempotency', async () => {
  let calls = 0;
  let finish;
  const { server, token } = createBridge({ origin: 'http://localhost:3107', detect: async () => [{ id: 'codex', label: 'Codex' }],
    install: async () => { calls++; await new Promise((resolve) => { finish = resolve; }); return { ...target, verified: true }; } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { Origin: 'http://localhost:3107', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  try {
    assert.equal((await fetch(`${url}/status`, { headers })).status, 200);
    assert.equal((await fetch(`${url}/status`, { headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(`${url}/status`, { headers: { ...headers, Authorization: 'Bearer wrong' } })).status, 401);
    assert.equal(await new Promise((resolve, reject) => {
      const request = http.get(`${url}/status`, { headers: { ...headers, Host: 'evil.example' } }, (response) => { response.resume(); resolve(response.statusCode); });
      request.on('error', reject);
    }), 403);
    assert.equal((await fetch(`${url}/install`, { method: 'OPTIONS', headers })).headers.get('access-control-allow-origin'), headers.Origin);
    const requestId = randomUUID();
    const body = JSON.stringify({ target, requestId });
    assert.equal((await fetch(`${url}/install`, { method: 'POST', headers, body })).status, 202);
    assert.equal((await fetch(`${url}/install`, { method: 'POST', headers, body })).status, 200);
    assert.equal((await fetch(`${url}/install`, { method: 'POST', headers, body: JSON.stringify({ target, requestId: randomUUID() }) })).status, 409);
    assert.equal(calls, 1); finish();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const job = await (await fetch(`${url}/jobs/${requestId}`, { headers })).json();
    assert.equal(job.state, 'completed'); assert.equal(job.result.verified, true);
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});
