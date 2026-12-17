/**
 * 分发回滚
 *
 * 体检只回答「变没变」，回滚要回答「原来是什么」。
 * 所以这里依赖两处基线内容：
 * - MCP：agent_distribution.baseline_content 里存的那份条目 JSON（写入/登记时快照）
 * - 技能：库里的 agent_skills（多文件包走 package_dir，单文件走 template）
 *
 * 安全约定：
 * - 还原前一律先备份当前状态到 <path>.pmbak-<ts>，失败就中止，不留半成品
 * - 还原后立刻重算指纹与基线比对，不一致要如实报「还原了但没对上」
 * - 只改 drift_state / last_checked_at，不动基线本身
 */
import { existsSync } from 'fs';
import {
  activeSkillPaths,
  checkPath,
  skillDirectoryFingerprint,
} from './skillBatchInstall';
import { getInstallableAgent } from './agentInstallPaths';
import { createHash, randomUUID } from 'crypto';
import { dirname } from 'path';
import { readFileSync } from 'fs';
import { rename, mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { generateExportFiles } from '../shared/skillExport';
import { getCurrentAgentSkillBySkillId, getDB } from './sqlitedb';
import { computeDirChecksum } from './agentFileOps';
import { getMcpTarget } from './agentMcpPaths';
import { listMcpServers, restoreMcpEntry } from './mcpInstaller';
import { computeMcpEntryChecksum } from './mcpDrift';
import {
  copyPackageDirTo,
  hasSkillPackage,
  getSkillPackageDir,
} from './skillPackages';

export interface RollbackOutcome {
  ok: boolean;
  agentId: string;
  name: string;
  toolType: string;
  /** 被还原的目标：技能目录或 MCP 配置文件 */
  targetPath: string;
  /** 还原前的现场备份（存在覆盖行为时） */
  backupPath: string | null;
  /** 内容来源，用于在界面上说清楚「拿什么还原的」 */
  restoredFrom: string;
  expected: string;
  actual: string;
  matchesBaseline: boolean;
  message: string;
}

interface RollbackRow {
  id: string;
  agentId: string;
  skillId: string;
  folderName: string;
  skillDir: string;
  status: string;
  toolType: string;
  checksum: string;
  baselineContent: string;
}

function readRow(id: string): RollbackRow | undefined {
  const db = getDB();
  return db
    .prepare(
      `SELECT id, agent_id AS agentId, skill_id AS skillId, folder_name AS folderName,
              skill_dir AS skillDir, status, tool_type AS toolType, checksum,
              baseline_content AS baselineContent
         FROM agent_distribution a WHERE id = ? AND target_scope='global'
         AND NOT EXISTS(SELECT 1 FROM agent_distribution b WHERE b.id<>a.id AND b.status<>'removed'
          AND b.skill_dir=a.skill_dir AND b.folder_name=a.folder_name AND b.tool_type=a.tool_type)`,
    )
    .get(id) as RollbackRow | undefined;
}

function markDrift(id: string, state: 'clean' | 'drifted' | 'missing'): void {
  const db = getDB();
  db.prepare(
    `UPDATE agent_distribution SET drift_state = ?, last_checked_at = ? WHERE id = ?`,
  ).run(state, new Date().toISOString(), id);
}

function failure(row: RollbackRow, message: string): RollbackOutcome {
  return {
    ok: false,
    agentId: row.agentId,
    name: row.folderName,
    toolType: row.toolType,
    targetPath: row.skillDir,
    backupPath: null,
    restoredFrom: '',
    expected: row.checksum,
    actual: '',
    matchesBaseline: false,
    message,
  };
}

/* ------------------------------------------------------------------ */
/* MCP                                                                 */
/* ------------------------------------------------------------------ */

function rollbackMcp(row: RollbackRow): RollbackOutcome {
  const target = getMcpTarget(row.agentId);
  if (!target) return failure(row, `未知的 Agent：${row.agentId}`);
  if (!target.writable)
    return failure(row, `${target.agentName} 的配置暂不支持自动写入`);
  if (!row.baselineContent) {
    return failure(
      row,
      '这条记录没有内容基线（早期版本写入或扫描登记），无法还原。可以移除后重新安装。',
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(row.baselineContent);
  } catch {
    return failure(row, '基线内容已损坏，无法解析');
  }

  let backupPath: string | null = null;
  try {
    const written = restoreMcpEntry(target, row.folderName, raw);
    backupPath = written.backupPath;
  } catch (error) {
    return failure(
      row,
      error instanceof Error ? error.message : '写回配置失败',
    );
  }

  const entry = listMcpServers(target).find(
    (server) => server.name === row.folderName,
  );
  const actual = entry ? computeMcpEntryChecksum(entry.raw) : '';
  const matches = !!actual && actual === row.checksum;
  markDrift(row.id, matches ? 'clean' : 'drifted');

  return {
    ok: matches,
    agentId: row.agentId,
    name: row.folderName,
    toolType: 'mcp',
    targetPath: target.absolutePath,
    backupPath,
    restoredFrom: '写入时保存的配置快照',
    expected: row.checksum,
    actual,
    matchesBaseline: matches,
    message: matches
      ? '已还原到写入时的配置'
      : '已写回基线内容，但指纹仍与基线不一致（可能配置里还有其他改动）',
  };
}

/* ------------------------------------------------------------------ */
/* 技能                                                                */
/* ------------------------------------------------------------------ */

async function rollbackSkill(
  row: RollbackRow,
  confirm: Confirm,
): Promise<RollbackOutcome> {
  if (!row.skillId) {
    return failure(
      row,
      '这条记录来自本机扫描，PromptMan 库里没有对应技能，无法还原',
    );
  }

  const skill = await getCurrentAgentSkillBySkillId(row.skillId);
  if (!skill) return failure(row, '库里已经找不到这个技能，无法还原');

  const packaged = hasSkillPackage(row.skillId);
  const libraryVersion = JSON.stringify(generateExportFiles(skill));
  const packageHash = packaged
    ? await skillDirectoryFingerprint(getSkillPackageDir(row.skillId))
    : null;
  const restoredFrom = packaged ? '库内技能包' : '库内 SKILL.md';

  const root = dirname(row.skillDir);
  const original = new Map<string, string>(),
    target = new Map<string, string>();
  const before = await skillDirectoryFingerprint(
    row.skillDir,
    undefined,
    original,
  );
  const temp = await mkdtemp(join(dirname(root), '.promptman-restore-'));
  let backupPath: string | null = null;
  try {
    if (packaged) copyPackageDirTo(row.skillId, temp);
    await skillDirectoryFingerprint(temp);
    if ((await computeDirChecksum(temp)) !== row.checksum) {
      for (const file of generateExportFiles(skill))
        await writeFile(join(temp, file.filename), file.content);
    }
    if (!packaged && (await computeDirChecksum(temp)) !== row.checksum) {
      await rm(join(temp, 'examples.md'), { force: true });
      await writeFile(join(temp, 'SKILL.md'), skill.template ?? '');
    }
    const next = await skillDirectoryFingerprint(temp, undefined, target);
    if (
      !next ||
      (row.baselineContent?.startsWith('dir-sha256-v1:') &&
        row.baselineContent !== 'dir-sha256-v1:' + next) ||
      !row.checksum ||
      (await computeDirChecksum(temp)) !== row.checksum
    )
      return failure(row, '库内版本与历史基线不符，请重新预览安装');
    const backups = join(dirname(root), '.promptman-backups');
    const backup = join(backups, randomUUID());
    if (
      !(await confirm(
        [
          row.skillDir,
          '新增 ' +
            [...target.keys()].filter((k) => !original.has(k)).length +
            ' · 修改 ' +
            [...target.keys()].filter(
              (k) => original.has(k) && original.get(k) !== target.get(k),
            ).length +
            ' · 删除 ' +
            [...original.keys()].filter((k) => !target.has(k)).length,
          '当前 SHA256 ' + (before ?? '缺失'),
          '来源 SHA256 ' + next,
          '历史短摘要 ' + row.checksum,
          before ? '备份 ' + backup : '',
        ].join('\n'),
      ))
    )
      return failure(row, '已取消');
    await checkPath(row.skillDir);
    await checkPath(backups);
    const current = await getCurrentAgentSkillBySkillId(row.skillId);
    if (
      !current ||
      current.id !== skill.id ||
      JSON.stringify(generateExportFiles(current)) !== libraryVersion ||
      hasSkillPackage(row.skillId) !== packaged ||
      (packaged &&
        (await skillDirectoryFingerprint(getSkillPackageDir(row.skillId))) !==
          packageHash)
    )
      return failure(row, '库内版本已变化，请重新预览');
    if (!before) {
      await mkdir(root, { recursive: true });
      await checkPath(root);
    }
    if (before) await mkdir(backups, { recursive: true });
    if (
      JSON.stringify(readRow(row.id)) !== JSON.stringify(row) ||
      (await skillDirectoryFingerprint(temp)) !== next ||
      (await skillDirectoryFingerprint(row.skillDir)) !== before
    )
      return failure(row, '内容已变化，请重新预览');
    if (before) {
      await rename(row.skillDir, backup);
      backupPath = backup;
      if ((await skillDirectoryFingerprint(backup)) !== before)
        throw new Error();
    }
    if ((await skillDirectoryFingerprint(row.skillDir)) !== null)
      throw new Error();
    await rename(temp, row.skillDir);
    if ((await skillDirectoryFingerprint(row.skillDir)) !== next)
      throw new Error();
  } catch {
    if (backupPath && !existsSync(row.skillDir)) {
      try {
        await checkPath(row.skillDir);
        await rename(backupPath, row.skillDir);
        backupPath = null;
      } catch {
        /* preserve backup */
      }
    }
    return { ...failure(row, '还原或校验失败，请核对现场'), backupPath };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  let actual = '';
  try {
    actual = await computeDirChecksum(row.skillDir);
  } catch {
    actual = '';
  }
  const matches = !!actual && actual === row.checksum;
  markDrift(row.id, matches ? 'clean' : 'drifted');

  return {
    ok: matches,
    agentId: row.agentId,
    name: row.folderName,
    toolType: 'skill',
    targetPath: row.skillDir,
    backupPath,
    restoredFrom,
    expected: row.checksum,
    actual,
    matchesBaseline: matches,
    message: matches
      ? `已从${restoredFrom}还原`
      : `已从${restoredFrom}还原，但指纹与基线不一致（库内技能可能已更新过）`,
  };
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

type Confirm = (detail: string) => Promise<boolean>;
export async function rollbackDistribution(
  id: string,
  confirm: Confirm,
): Promise<RollbackOutcome> {
  const row = readRow(id);
  if (!row) {
    return {
      ok: false,
      agentId: '',
      name: '',
      toolType: '',
      targetPath: '',
      backupPath: null,
      restoredFrom: '',
      expected: '',
      actual: '',
      matchesBaseline: false,
      message: '分发记录不存在',
    };
  }
  if (row.status === 'removed')
    return failure(row, '这条记录已移除，没有可还原的内容');
  if (activeSkillPaths.has(row.skillDir))
    return failure(row, '正在写入，请稍后重试');
  activeSkillPaths.add(row.skillDir);
  try {
    const invalid = () => failure(row, '目标或基线不可验证，请手动核对');
    if (row.toolType === 'mcp') {
      const target = getMcpTarget(row.agentId);
      if (
        !target?.writable ||
        target.absolutePath !== row.skillDir ||
        !row.baselineContent ||
        target.format === 'toml'
      )
        return invalid();
      await checkPath(row.skillDir);
      const digest = () =>
        createHash('sha256').update(readFileSync(row.skillDir)).digest('hex');
      const before = digest();
      try {
        JSON.parse(readFileSync(row.skillDir, 'utf8'));
      } catch {
        return invalid();
      }
      const raw = JSON.parse(row.baselineContent);
      if (computeMcpEntryChecksum(raw) !== row.checksum) return invalid();
      if (
        !(await confirm(
          [
            row.skillDir,
            row.folderName,
            '配置文件 SHA256 ' + before,
            '条目基线 ' + row.checksum,
          ].join('\n'),
        ))
      )
        return failure(row, '已取消');
      await checkPath(row.skillDir);
      if (
        before !== digest() ||
        JSON.stringify(readRow(id)) !== JSON.stringify(row)
      )
        return invalid();
      return rollbackMcp(row);
    }
    const agent = getInstallableAgent(row.agentId);
    if (
      !agent ||
      row.toolType !== 'skill' ||
      !/^[a-zA-Z0-9一-鿿][a-zA-Z0-9一-鿿._-]*$/.test(row.folderName) ||
      join(agent.skillsPath, row.folderName) !== row.skillDir
    )
      return invalid();
    await checkPath(row.skillDir);
    return await rollbackSkill(row, confirm);
  } finally {
    activeSkillPaths.delete(row.skillDir);
  }
}
