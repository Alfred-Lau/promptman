// Compile Electron first. This process has a disposable HOME and no live app database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const { join } = require('node:path');
const Database = require('better-sqlite3');
const { SCHEMA_SQL } = require('../dist-electron/main/sqlitedb/schema');

test('exact distribution matching and guarded restoration', async (t) => {
  const home = await fs.mkdtemp(join(os.tmpdir(), 'pm-recovery-'));
  const db = new Database(':memory:');
  t.after(async () => {
    db.close();
    await fs.rm(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  db.exec(SCHEMA_SQL);
  const skill = { name: 'demo', template: 'initial' };
  const mock = (key, exports) => {
    const id = require.resolve('../dist-electron/main/' + key);
    require.cache[id] = { id, loaded: true, exports };
  };
  mock('sqlitedb', {
    getDB: () => db,
    getCurrentAgentSkillBySkillId: async () => skill,
  });
  mock('sqlitedb/db', { getDB: () => db });
  mock('skillPackages', { hasSkillPackage: () => false });
  const ops = require('../dist-electron/main/agentFileOps');
  const {
    rollbackDistribution,
  } = require('../dist-electron/main/distributionRollback');
  const { generateSkillMd } = require('../dist-electron/shared/skillExport');
  const {
    skillDirectoryFingerprint,
  } = require('../dist-electron/main/skillBatchInstall');
  const dir = join(home, '.claude', 'skills', 'demo');
  const entry = join(dir, 'SKILL.md');
  await fs.mkdir(dir, { recursive: true });
  const initial = generateSkillMd(skill);
  await fs.writeFile(entry, initial);
  const input = {
    agentId: 'claude',
    folderName: 'demo',
    skillId: 'demo',
    skillDir: dir,
    status: 'applied',
    checksum: await ops.computeDirChecksum(dir),
    baselineContent: 'dir-sha256-v1:' + (await skillDirectoryFingerprint(dir)),
  };
  ops.recordDistribution(input);
  ops.recordDistribution({
    ...input,
    targetScope: 'project',
    skillDir: join(home, 'project', 'demo'),
  });
  ops.recordDistribution(input);
  const rows = ops.listDistributions('claude');
  assert.equal(rows.length, 2);
  await ops.verifyDistributionChecksums();
  const id = rows.find((row) => row.targetScope === 'global').id;
  await fs.writeFile(entry, 'edited');
  const stale = await rollbackDistribution(id, async () => {
    await fs.writeFile(entry, 'newer');
    return true;
  });
  assert.equal(stale.ok, false);
  assert.equal(await fs.readFile(entry, 'utf8'), 'newer');
  skill.template = 'updated';
  assert.equal((await rollbackDistribution(id, async () => true)).ok, false);
  assert.equal(await fs.readFile(entry, 'utf8'), 'newer');
  skill.template = 'initial';
  const restored = await rollbackDistribution(id, async () => true);
  assert.equal(restored.ok, true, restored.message);
  assert.equal(await fs.readFile(entry, 'utf8'), initial);
  assert.equal(
    await fs.readFile(join(restored.backupPath, 'SKILL.md'), 'utf8'),
    'newer',
  );

  await fs.rm(join(home, '.claude', 'skills'), { recursive: true });
  let detail = '';
  assert.equal(
    (
      await rollbackDistribution(id, async (text) => {
        detail = text;
        return false;
      })
    ).ok,
    false,
  );
  assert.match(detail, /新增 1 · 修改 0 · 删除 0/);
  await assert.rejects(fs.stat(join(home, '.claude', 'skills')), {
    code: 'ENOENT',
  });
  const recovered = await rollbackDistribution(id, async () => true);
  assert.equal(recovered.ok, true, recovered.message);
  assert.equal(await fs.readFile(entry, 'utf8'), initial);
  const { computeMcpEntryChecksum } = require('../dist-electron/main/mcpDrift');
  const path = join(home, '.claude.json');
  const original = { command: 'demo', env: { TEST: 'private-fixture' } };
  const other = { command: 'preserve' };
  const local = {
    mcpServers: { demo: { command: 'local' }, other },
    setting: true,
  };
  await fs.writeFile(path, JSON.stringify(local));
  ops.recordDistribution({
    ...input,
    toolType: 'mcp',
    skillId: '',
    skillDir: path,
    checksum: computeMcpEntryChecksum(original),
    baselineContent: JSON.stringify(original),
  });
  const mcpId = ops
    .listDistributions('claude')
    .find((row) => row.toolType === 'mcp').id;
  const rejected = await rollbackDistribution(mcpId, async (detail) => {
    assert.ok(!detail.includes('private-fixture'));
    local.setting = false;
    await fs.writeFile(path, JSON.stringify(local));
    return true;
  });
  assert.equal(rejected.ok, false);
  assert.deepEqual(JSON.parse(await fs.readFile(path, 'utf8')), local);
  const mcp = await rollbackDistribution(mcpId, async () => true);
  assert.equal(mcp.ok, true, mcp.message);
  assert.deepEqual(
    JSON.parse(await fs.readFile(mcp.backupPath, 'utf8')),
    local,
  );
  assert.deepEqual(JSON.parse(await fs.readFile(path, 'utf8')), {
    ...local,
    mcpServers: { demo: original, other },
  });

  await t.test(
    'D2 library changes during confirmation require another preview',
    async () => {
      await fs.writeFile(entry, 'personal');
      const result = await rollbackDistribution(id, async () => {
        skill.template = 'changed while confirming';
        return true;
      });
      assert.equal(result.ok, false);
      assert.equal(await fs.readFile(entry, 'utf8'), 'personal');
    },
  );
  await t.test(
    'D1 full verification catches same-length edit beyond legacy cutoff',
    async () => {
      const large = join(dir, 'large.txt');
      await fs.writeFile(large, Buffer.alloc(2100000, 65));
      ops.recordDistribution({
        ...input,
        checksum: await ops.computeDirChecksum(dir),
        baselineContent:
          'dir-sha256-v1:' + (await skillDirectoryFingerprint(dir)),
      });
      await fs.writeFile(large, Buffer.alloc(2100000, 66));
      const result = await ops.verifyDistributionChecksums();
      assert.equal(result.drifted, 1);
    },
  );
});
