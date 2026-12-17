// Run with Electron as Node after compiling electron/tsconfig.json.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const Database = require('better-sqlite3');
const { createInstallQueue } = require('../dist-electron/main/installQueue');
const {
  createSkillBatchInstaller,
} = require('../dist-electron/main/skillBatchInstall');

function setup(base, success = false) {
  const db = new Database(join(base, 'jobs.db'));
  db.pragma('journal_mode = WAL');
  const installer = createSkillBatchInstaller({
    getAgent: () => ({ skillsPath: join(base, 'skills') }),
    writeSource: async (dir, source) => {
      await fs.mkdir(dir);
      await fs.writeFile(join(dir, 'SKILL.md'), source.files[0].content);
    },
    record: async (r, s, h, commit) => {
      if (!success) throw Error('injected failure');
      commit(() => {});
    },
  });
  return { db, installer };
}
async function submit(base, stop) {
  const { db, installer } = setup(base);
  const install = installer.install;
  installer.install = (request, journal, commit) =>
    install(
      request,
      (phase, backup) => {
        journal(phase, backup);
        if (phase === stop) process.exit(42);
      },
      commit,
    );
  const queue = createInstallQueue(db, installer);
  const source = {
    folderName: 'demo',
    skillId: 'fixture',
    files: [{ filename: 'SKILL.md', content: 'new' }],
  };
  const p = await installer.preview(source, ['claude']);
  await queue.submit(randomUUID(), [
    {
      source,
      sourceFingerprint: p.sourceFingerprint,
      target: p.targets[0],
      decision: 'replace',
    },
  ]);
  db.close();
}
if (process.argv[2] === 'child') {
  submit(process.argv[3], process.argv[4]).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
} else
  for (const phase of [
    'backup',
    'replace',
    'verify',
    'retry',
    'success',
    'stale',
  ]) {
    test('on-disk recovery after ' + phase, async (t) => {
      const base = await fs.mkdtemp(join(tmpdir(), 'qa-crash-'));
      const dir = join(base, 'skills', 'demo');
      t.after(() => fs.rm(base, { recursive: true, force: true }));
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(join(dir, 'SKILL.md'), 'local');
      const child = spawnSync(
        process.execPath,
        [__filename, 'child', base, phase],
        { encoding: 'utf8', timeout: 10000 },
      );
      const completed = ['retry', 'success', 'stale'].includes(phase);
      assert.equal(child.status, completed ? 0 : 42, child.stderr);
      const { db, installer } = setup(base, phase === 'success');
      t.after(() => db.close());
      const source = async (skillId) => ({
        folderName: 'demo',
        skillId,
        files: [
          {
            filename: 'SKILL.md',
            content: phase === 'stale' ? 'different' : 'new',
          },
        ],
      });
      const queue = createInstallQueue(db, installer, source);
      const [row] = queue.history();
      assert.equal(row.status, completed ? 'error' : 'interrupted');
      const read = (dir) => fs.readFile(join(dir, 'SKILL.md'), 'utf8');
      if (completed) {
        assert.equal(row.canRetry, true);
        const work = queue.retry(row.id);
        if (phase === 'stale') await assert.rejects(work, /重新预览/);
        else if (phase === 'success') {
          await assert.rejects(queue.retry(row.id));
          assert.equal((await work)[0].status, 'updated');
          assert.equal(await read(dir), 'new');
          assert.equal(queue.history().filter((r) => r.canRetry).length, 0);
          queue.clear();
          assert.equal(queue.history().length, 0);
          return;
        } else {
          // The simulation still fails recording, so compensation must preserve "local".
          const [result] = await work;
          assert.equal(result.status, 'error');
          assert.equal(queue.history().length, 2);
        }
        assert.equal(await read(dir), 'local');
      } else {
        if (phase === 'replace')
          await assert.rejects(read(dir), { code: 'ENOENT' });
        else
          assert.equal(await read(dir), phase === 'backup' ? 'local' : 'new');
        if (phase !== 'backup') assert.equal(await read(row.backup), 'local');
        assert.equal(row.canRetry, false);
        assert.equal(queue.history().length, 1);
      }
      assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    });
  }
