import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { versionNotice } from '../electron/main/versionNotice';
import { normalizeUpdaterReleaseNotes as notes } from '../src/lib/updaterReleaseNotes';
import release from '../src/lib/highlights.json';

test('fresh install, restart, upgrade, dismissal and rollback', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pm-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (version: string, existing = true) =>
    versionNotice(dir, version, existing);
  assert.equal(run('0.1.9', false).get(), null);
  assert.equal(run('0.1.9').get(), null);
  assert.equal(run('0.1.10').get(), '0.1.10');
  const pending = run('0.1.10');
  assert.equal(pending.get(), '0.1.10');
  pending.acknowledge();
  assert.equal(pending.get(), null);
  assert.equal(run('0.1.10').get(), null);
  assert.equal(run('0.1.9').get(), null);
  assert.equal(run('0.1.10').get(), null);
  assert.equal(run('0.2.0').get(), '0.2.0');
});
test('legacy library sees the notice once without an existing version file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pm-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const notice = versionNotice(dir, release.version, true);
  assert.equal(notice.get(), release.version);
  notice.acknowledge();
  assert.equal(versionNotice(dir, release.version, true).get(), null);
});
test('GitHub URL, HTML and Markdown comparison footers are hidden', () => {
  const url = 'https://github.com/org/repo/compare/v1...v2';
  for (const input of [
    url,
    '**Full Changelog**: ' + url,
    '<p><strong>Full Changelog</strong>: <a href="' + url + '">v1...v2</a></p>',
    '[Full Changelog](' + url + ')',
  ])
    assert.equal(notes(input), null);
  assert.equal(
    notes([{ note: 'Useful changes' }, { note: 'Full Changelog: ' + url }]),
    'Useful changes',
  );
});
test('matching releases display localized offline features', () => {
  for (const lang of ['zh', 'en'] as const) {
    const text = notes(
      'https://github.com/org/repo',
      'v' + release.version,
      lang,
    );
    assert.ok(text && text.includes(release[lang][0][0]));
    assert.ok(!text.includes('github.com'));
  }
});
