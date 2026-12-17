import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readFile,
  mkdir,
  symlink,
  writeFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { createInstallQueue } from '../electron/main/installQueue';
import { inspectSkills } from '../electron/main/inspection';
import { createSkillBatchInstaller } from '../electron/main/skillBatchInstall';
import type { SkillInstallRequest } from '../electron/shared/skillInstall';

test('project scan isolates global baselines, rejects links, reports conflicts and cancels', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pm-scan-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const roots = ['global', 'project'].map((scope) => ({
    scope,
    path: join(root, scope),
  }));
  for (const r of roots) {
    await mkdir(join(r.path, 'demo'), { recursive: true });
    await writeFile(join(r.path, 'demo', 'SKILL.md'), r.scope);
  }
  await symlink(roots[0].path, join(roots[1].path, 'link'), 'junction');
  const signal = new AbortController();
  let calls = 0;
  const run = () =>
    inspectSkills(roots, signal.signal, async () => {
      calls++;
      return { status: 'baseline' };
    });
  const rows = await run();
  assert.equal(calls, 1);
  assert.ok(rows[0].differences?.[0].startsWith('/SKILL.md'));
  assert.equal(rows.filter((r) => r.comparison === 'different').length, 2);
  assert.equal(rows.find((r) => r.name === 'link')?.status, 'unavailable');
  signal.abort();
  await assert.rejects(run);
});

test('3 x 2 batch: isolate failure, pending conflict, deduplicate, retry, interrupt', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pm-queue-'));
  const db = new Database(':memory:');
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  db.exec('CREATE TABLE test_baseline(path TEXT PRIMARY KEY)');
  let fail = true;
  const writes: string[] = [];
  const installer = createSkillBatchInstaller({
    getAgent: (id) => ({ skillsPath: join(root, id, 'skills') }),
    writeSource: async (dir, source) => {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), source.folderName);
    },
    record: async (r, _source, _fingerprint, commit) => {
      commit(() => {
        db.prepare('INSERT INTO test_baseline VALUES (?)').run(r.skillDir);
        if (fail && r.agentId === 'claude' && r.skillDir.endsWith('two'))
          throw Error('disk full');
        writes.push(r.skillDir);
      });
    },
  });
  const queue = createInstallQueue(db, installer);
  const old = join(root, 'codex', 'skills', 'one');
  await mkdir(old, { recursive: true });
  await writeFile(join(old, 'SKILL.md'), 'local');
  const requests: SkillInstallRequest[] = [];
  for (const folderName of ['one', 'two', 'three']) {
    const source = { folderName, files: [] };
    const { targets, sourceFingerprint } = await installer.preview(source, [
      'claude',
      'codex',
    ]);
    for (const target of targets)
      requests.push({ target, source, sourceFingerprint });
  }
  const id = randomUUID();
  const job = queue.submit(id, requests);
  assert.equal(queue.submit(id, requests), job);
  const results = await job;
  assert.equal(results.filter((r) => r.status === 'error').length, 1);
  assert.equal(writes.length, 4);
  assert.equal(db.prepare('SELECT * FROM test_baseline').all().length, 4);
  assert.equal(await readFile(join(old, 'SKILL.md'), 'utf8'), 'local');
  const history = queue.history() as { id: string; status: string }[];
  assert.equal(history.length, 6);
  assert.equal(history.filter((r) => r.status === 'pending').length, 1);
  const failed = history.find((r) => r.status === 'error')!;
  fail = false;
  await queue.retry(failed.id);
  assert.equal(writes.length, 5);
  assert.throws(() => queue.retry(failed.id));
  const pending = history.find((r) => r.status === 'pending')!;
  await writeFile(join(old, 'SKILL.md'), 'edited');
  assert.equal((await queue.retry(pending.id, 'replace'))[0].status, 'error');
  assert.equal(await readFile(join(old, 'SKILL.md'), 'utf8'), 'edited');
  db.prepare("UPDATE install_attempt SET status='running' WHERE id=?").run(
    failed.id,
  );
  createInstallQueue(db, installer);
  assert.deepEqual(
    db.prepare('SELECT status FROM install_attempt WHERE id=?').get(failed.id),
    { status: 'interrupted' },
  );
  assert.equal(writes.length, 5);
});
