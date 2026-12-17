import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  mkdtemp,
  writeFile,
  mkdir,
  readFile,
  rm,
  symlink,
  unlink,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import {
  createSkillBatchInstaller,
  skillDirectoryFingerprint,
} from '../electron/main/skillBatchInstall';
import { createInstallQueue } from '../electron/main/installQueue';
import { inspectSkills, compareSkills } from '../electron/main/inspection';

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'qa-install-'));
  const db = new Database(join(base, 'db.sqlite'));
  db.pragma('journal_mode = WAL');
  t.after(async () => {
    if (db.open) db.close();
    await rm(base, { force: true, recursive: true });
  });
  let root = join(base, 'skills');
  const dir = join(root, 'demo');
  const installer = createSkillBatchInstaller({
    getAgent: () => ({ skillsPath: root }),
    writeSource: async (path) => {
      await mkdir(path);
      await writeFile(join(path, 'SKILL.md'), 'source');
    },
    record: async () => {},
  });
  const queue = createInstallQueue(db, installer);
  async function preview() {
    const source = { folderName: 'demo', files: [] };
    const p = await installer.preview(source, ['claude']);
    return {
      source,
      target: p.targets[0],
      sourceFingerprint: p.sourceFingerprint,
    };
  }
  async function local() {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), 'mine');
  }
  return {
    base,
    dir,
    db,
    installer,
    queue,
    preview,
    local,
    move: () => {
      root = join(base, 'other');
    },
  };
}
test('D3 never execute an unreadable preview after the target disappears', async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.base, 'skills'));
  await symlink(f.base, f.dir, 'junction');
  const r = await f.preview();
  assert.equal(r.target.state, 'error');
  await unlink(f.dir);
  assert.equal((await f.installer.install(r)).status, 'error');
  assert.equal(await skillDirectoryFingerprint(f.dir), null);
});
test('D3 bind preview to its original absolute target', async (t) => {
  const f = await fixture(t);
  const r = await f.preview();
  f.move();
  assert.equal((await f.installer.install(r)).status, 'error');
  assert.equal(
    await skillDirectoryFingerprint(join(f.base, 'other', 'demo')),
    null,
  );
});
test('D3 completed retry clears history without deleting backups', async (t) => {
  const f = await fixture(t);
  await f.local();
  await f.queue.submit(randomUUID(), [await f.preview()]);
  const [result] = await f.queue.retry(f.queue.history()[0].id, 'replace');
  assert.equal(result.status, 'updated');
  f.queue.clear();
  assert.equal(f.queue.history().length, 0);
  assert.equal(
    await readFile(join(result.backupDir!, 'SKILL.md'), 'utf8'),
    'mine',
  );
});
test('D2 after external change during verify return the retained backup', async (t) => {
  const f = await fixture(t);
  await f.local();
  const fs = await import('node:fs');
  const result = await f.installer.install(
    { ...(await f.preview()), decision: 'replace' },
    (phase) => {
      if (phase === 'verify')
        fs.writeFileSync(join(f.dir, 'SKILL.md'), 'other edit');
    },
  );
  assert.equal(result.status, 'error');
  assert.equal(await readFile(join(f.dir, 'SKILL.md'), 'utf8'), 'other edit');
  assert.ok(result.backupDir);
  assert.equal(
    await readFile(join(result.backupDir, 'SKILL.md'), 'utf8'),
    'mine',
  );
});
test('D2 blocked backup directory never replaces current contents', async (t) => {
  const f = await fixture(t);
  await f.local();
  await writeFile(join(f.base, '.promptman-backups'), 'blocked');
  const result = await f.installer.install({
    ...(await f.preview()),
    decision: 'replace',
  });
  assert.equal(result.status, 'error');
  assert.equal(await readFile(join(f.dir, 'SKILL.md'), 'utf8'), 'mine');
});
test('D1 same names across projects refresh independently, malformed entry and untracked', async (t) => {
  const f = await fixture(t);
  await f.local();
  for (const project of ['A', 'B']) {
    const path = join(f.base, project);
    await mkdir(join(path, 'demo'), { recursive: true });
    await mkdir(join(path, 'broken'));
    await writeFile(
      join(path, 'demo', 'SKILL.md'),
      project === 'A' ? 'mine' : 'changed',
    );
    const rows = await inspectSkills(
      [
        { scope: 'global', path: join(f.base, 'skills') },
        { scope: 'project', path },
      ],
      new AbortController().signal,
      async () => ({ status: 'untracked' }),
    );
    assert.equal(rows.find((r) => r.name === 'broken')?.status, 'unavailable');
    assert.equal(rows.find((r) => r.scope === 'global')?.status, 'untracked');
    assert.equal(
      rows.filter(
        (r) => r.comparison === (project === 'A' ? 'same' : 'different'),
      ).length,
      2,
    );
    assert.equal(f.queue.history().length, 0);
  }
});
test('D3 reopen on-disk SQLite without replay after replacement', async (t) => {
  const f = await fixture(t);
  const r = await f.preview();
  await f.queue.submit(randomUUID(), [r]);
  f.db.exec("UPDATE install_attempt SET status='running', phase='verify'");
  f.db.close();
  const db = new Database(join(f.base, 'db.sqlite'));
  try {
    const q = createInstallQueue(db, f.installer);
    const [item] = q.history();
    assert.equal(item.status, 'interrupted');
    assert.equal(await skillDirectoryFingerprint(f.dir), r.sourceFingerprint);
    assert.throws(() => q.retry(item.id));
    q.clear();
    assert.equal(q.history().length, 1);
  } finally {
    db.close();
  }
});
test('D1 one physical directory cannot conflict with itself when home is the chosen project', async (t) => {
  const f = await fixture(t);
  await f.local();
  const path = join(f.base, 'skills');
  const rows = await inspectSkills(
    [
      { scope: 'global', path },
      { scope: 'project', path },
    ],
    new AbortController().signal,
    async () => ({ status: 'baseline' }),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].comparison, undefined);
});

test('batch pages keep older retries with their items beyond the 200-attempt feed', async (t) => {
  const { db, queue } = await fixture(t);
  const insert = db.prepare(
    'INSERT INTO install_attempt(id,batch,item,status,created) VALUES(?,?,?,?,?)',
  );
  for (let i = 0; i < 206; i++)
    insert.run(String(i), String(i), 'item' + i, 'error', Date.now());
  insert.run('new', '0', 'item0', 'installed', Date.now());
  const first = queue.page(0);
  assert.equal(first.total, 206);
  assert.equal(first.rows.length, 6);
  assert.deepEqual(
    first.rows.map((r) => r.id),
    ['new', '205', '204', '203', '202', '0'],
  );
  assert.equal(queue.page(999).rows[0].id, '1');
  assert.equal(queue.page(-1).current, 0);
  queue.clear();
  assert.equal(queue.page(0).total, 205);
});
test('inspection comparison checks both directory hashes and refuses links, MCP, oversize and cancellation', async (t) => {
  const { base } = await fixture(t);
  const roots = ['project', 'global'].map((scope) => ({
    scope,
    path: join(base, scope),
  }));
  for (const root of roots) {
    await mkdir(join(root.path, 'demo'), { recursive: true });
    await writeFile(join(root.path, 'demo', 'SKILL.md'), root.scope);
  }
  const ctrl = new AbortController();
  const scan = () =>
    inspectSkills(roots, ctrl.signal, async () => ({ status: 'baseline' }));
  const [a, b] = await scan();
  const compare = () => compareSkills(a, b, ctrl.signal);
  assert.deepEqual(await compare(), ['project', 'global']);
  await assert.rejects(compareSkills(a, { ...b, scope: 'MCP' }, ctrl.signal));
  await assert.rejects(compareSkills(a, { ...b, name: 'other' }, ctrl.signal));
  await writeFile(join(a.path, 'extra'), 'edited');
  await assert.rejects(compare(), /STALE/);
  await unlink(join(a.path, 'extra'));
  const entry = join(a.path, 'SKILL.md');
  await unlink(entry);
  await symlink(join(b.path, 'SKILL.md'), entry);
  await assert.rejects(compare());
  await unlink(entry);
  await writeFile(entry, 'a'.repeat(262145));
  await assert.rejects(compare(), /SIZE_LIMIT/);
  await writeFile(entry, 'project');
  ctrl.abort();
  await assert.rejects(compare(), { name: 'AbortError' });
});

test('inspection identifies the affected path and clears diagnostics on repair', async (t) => {
  const { base } = await fixture(t);
  const root = join(base, 'inspection');
  const skill = join(root, 'demo');
  const entry = join(skill, 'SKILL.md');
  const scan = async () =>
    (
      await inspectSkills(
        [{ path: root, scope: 'project' }],
        new AbortController().signal,
        async () => ({ status: 'baseline' }),
      )
    )[0];
  assert.equal((await scan()).status, 'missing');
  await mkdir(skill, { recursive: true });
  const missing = await scan();
  assert.equal(missing.reason, 'missingEntry');
  assert.equal(missing.problemPath, entry);
  await mkdir(entry);
  assert.equal((await scan()).reason, 'invalidEntry');
  await rm(entry, { recursive: true });
  await writeFile(entry, 'demo');
  const nested = join(skill, 'shared');
  await symlink(entry, nested);
  const problem = await scan();
  assert.equal(problem.reason, 'link');
  assert.equal(problem.problemPath, nested);
  await unlink(nested);
  const fixed = await scan();
  assert.equal(fixed.status, 'untracked');
  assert.equal(fixed.reason, undefined);
  assert.equal(await readFile(entry, 'utf8'), 'demo');
});

test('inspection reports permissions and malformed config without sharing private errors', async () => {
  const { inspectionProblem } = await import('../electron/main/inspection');
  for (const [code, reason] of [
    ['EACCES', 'permission'],
    ['EPERM', 'permission'],
    ['INVALID_JSON', 'invalidJson'],
    ['EIO', 'unreadable'],
  ]) {
    assert.deepEqual(
      inspectionProblem({ code, path: '/config', message: 'private' }),
      { reason, problemPath: '/config' },
    );
  }
});
