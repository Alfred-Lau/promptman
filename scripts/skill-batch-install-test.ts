import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createSkillBatchInstaller, skillDirectoryFingerprint } from '../electron/main/skillBatchInstall';
import type { SkillInstallSource } from '../electron/shared/skillInstall';

const source: SkillInstallSource = { folderName: 'review', skillId: 'skill-1', version: '3', files: [{ filename: 'SKILL.md', content: '---\nname: review\ndescription: Review code\n---\nReview this code.' }] };

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'promptman-install-test-'));
  const records: string[] = [];
  let failRecord = '';
  let packageContent = 'helper v1';
  const installer = createSkillBatchInstaller({
    getAgent: (id) => ['claude', 'cursor', 'codex'].includes(id) ? { skillsPath: join(root, id, 'skills') } : null,
    writeSource: async (dir, input) => {
      await mkdir(join(dir, 'scripts'), { recursive: true });
      await writeFile(join(dir, 'scripts/helper.py'), packageContent);
      for (const file of input.files) {
        await mkdir(dirname(join(dir, file.filename)), { recursive: true });
        await writeFile(join(dir, file.filename), file.content);
      }
    },
    record: async (result) => { if (result.agentId === failRecord) throw new Error('Database unavailable'); records.push(result.agentId); },
  });
  return { root, installer, records, path: (id: string) => join(root, id, 'skills/review'), fail: (id: string) => { failRecord = id; }, changePackage: () => { packageContent = 'helper v2'; }, clean: () => rm(root, { recursive: true, force: true }) };
}

test('preview is read-only for Agent directories; full multi-file package installs, then skips identical content', async () => {
  const f = await fixture();
  try {
    const preview = await f.installer.preview(source, ['claude', 'cursor', 'claude']);
    assert.equal(preview.targets.length, 2);
    assert.deepEqual(await readdir(f.root), []);
    for (const target of preview.targets) assert.equal((await f.installer.install({ source, sourceFingerprint: preview.sourceFingerprint, target })).status, 'installed');
    assert.equal(await readFile(join(f.path('claude'), 'scripts/helper.py'), 'utf8'), 'helper v1');
    const again = await f.installer.preview(source, ['claude']);
    assert.equal(again.targets[0].state, 'same');
    assert.equal((await f.installer.install({ source, sourceFingerprint: again.sourceFingerprint, target: again.targets[0] })).status, 'same');
    assert.deepEqual(f.records, ['claude', 'cursor']);
  } finally { await f.clean(); }
});

test('conflicts require a decision; keep is untouched; replace backs up and removes stale files', async () => {
  const f = await fixture();
  try {
    await mkdir(f.path('claude'), { recursive: true });
    await writeFile(join(f.path('claude'), 'SKILL.md'), 'local version');
    await writeFile(join(f.path('claude'), 'old.txt'), 'stale');
    const preview = await f.installer.preview(source, ['claude']);
    const request = { source, sourceFingerprint: preview.sourceFingerprint, target: preview.targets[0] };
    assert.equal(request.target.state, 'conflict');
    assert.equal((await f.installer.install(request)).status, 'error');
    assert.equal((await f.installer.install({ ...request, decision: 'keep' })).status, 'kept');
    assert.equal(await readFile(join(f.path('claude'), 'SKILL.md'), 'utf8'), 'local version');
    const result = await f.installer.install({ ...request, decision: 'replace' });
    assert.equal(result.status, 'updated');
    assert.ok(result.backupDir && !result.backupDir.startsWith(join(f.root, 'claude/skills')));
    assert.equal(await readFile(join(result.backupDir!, 'old.txt'), 'utf8'), 'stale');
    assert.equal((await readdir(f.path('claude'))).includes('old.txt'), false);
  } finally { await f.clean(); }
});

test('source or target changing after preview blocks writes, including forced replacement', async () => {
  const f = await fixture();
  try {
    const preview = await f.installer.preview(source, ['claude', 'cursor']);
    await mkdir(f.path('claude'), { recursive: true });
    await writeFile(join(f.path('claude'), 'SKILL.md'), 'new local edit');
    assert.equal((await f.installer.install({ source, sourceFingerprint: preview.sourceFingerprint, target: preview.targets[0], decision: 'replace' })).status, 'error');
    assert.equal(await readFile(join(f.path('claude'), 'SKILL.md'), 'utf8'), 'new local edit');
    f.changePackage();
    assert.equal((await f.installer.install({ source, sourceFingerprint: preview.sourceFingerprint, target: preview.targets[1] })).status, 'error');
    assert.equal(await skillDirectoryFingerprint(f.path('cursor')), null);
  } finally { await f.clean(); }
});

test('failed distribution recording restores old directory; other targets succeed and failed target can retry', async () => {
  const f = await fixture();
  try {
    await mkdir(f.path('claude'), { recursive: true });
    await writeFile(join(f.path('claude'), 'SKILL.md'), 'original');
    const preview = await f.installer.preview(source, ['claude', 'cursor']);
    f.fail('claude');
    const request = { source, sourceFingerprint: preview.sourceFingerprint, target: preview.targets[0], decision: 'replace' as const };
    assert.equal((await f.installer.install(request)).status, 'error');
    assert.equal(await readFile(join(f.path('claude'), 'SKILL.md'), 'utf8'), 'original');
    assert.equal((await f.installer.install({ ...request, target: preview.targets[1] })).status, 'installed');
    f.fail('');
    assert.equal((await f.installer.install(request)).status, 'updated');
    assert.deepEqual(f.records, ['cursor', 'claude']);
  } finally { await f.clean(); }
});

test('new install rolls back if recording fails', async () => {
  const f = await fixture();
  try {
    const preview = await f.installer.preview(source, ['claude']);
    f.fail('claude');
    assert.equal((await f.installer.install({ source, sourceFingerprint: preview.sourceFingerprint, target: preview.targets[0] })).status, 'error');
    assert.equal(await skillDirectoryFingerprint(f.path('claude')), null);
  } finally { await f.clean(); }
});

test('reject unsafe source paths, unknown Agents and symlink targets without writing outside target', async () => {
  const f = await fixture();
  try {
    for (const folderName of ['../escape', '/tmp/escape', '.', '..', 'a/b']) await assert.rejects(f.installer.preview({ ...source, folderName }, ['claude']));
    await assert.rejects(f.installer.preview({ ...source, files: [{ filename: '../escape', content: 'x' }] }, ['claude']));
    const unknown = await f.installer.preview(source, ['unknown']);
    assert.equal(unknown.targets[0].state, 'error');
    await mkdir(join(f.root, 'outside'));
    await mkdir(dirname(f.path('claude')), { recursive: true });
    await symlink(join(f.root, 'outside'), f.path('claude'));
    assert.equal((await f.installer.preview(source, ['claude'])).targets[0].state, 'error');
    assert.deepEqual(await readdir(join(f.root, 'outside')), []);
  } finally { await f.clean(); }
});

test('fingerprint reads large file content and every file beyond 500', async () => {
  const f = await fixture();
  try {
    const dir = join(f.root, 'hash');
    await mkdir(dir);
    await writeFile(join(dir, 'big'), Buffer.alloc(2 * 1024 * 1024 + 1, 65));
    const before = await skillDirectoryFingerprint(dir);
    await writeFile(join(dir, 'big'), Buffer.alloc(2 * 1024 * 1024 + 1, 66));
    assert.notEqual(await skillDirectoryFingerprint(dir), before);
    await Promise.all(Array.from({ length: 501 }, (_, i) => writeFile(join(dir, `f${String(i).padStart(4, '0')}`), 'x')));
    const many = await skillDirectoryFingerprint(dir);
    await writeFile(join(dir, 'f0500'), 'y');
    assert.notEqual(await skillDirectoryFingerprint(dir), many);
  } finally { await f.clean(); }
});
