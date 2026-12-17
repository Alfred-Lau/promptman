import { createHash, randomUUID } from 'crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
} from 'fs/promises';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import type {
  SkillInstallPreview,
  SkillInstallRequest,
  SkillInstallResult,
  SkillInstallSource,
  SkillInstallTarget,
} from '../shared/skillInstall';

export const activeSkillPaths = new Set<string>();
export async function checkPath(path: string): Promise<void> {
  if (dirname(path) !== path) await checkPath(dirname(path));
  try {
    if ((await lstat(path)).isSymbolicLink())
      throw Object.assign(new Error('路径包含符号链接，需人工确认'), {code:'SYMLINK',path});
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

interface Dependencies {
  getAgent: (id: string) => { skillsPath: string } | null;
  writeSource: (dir: string, source: SkillInstallSource) => Promise<void>;
  record: (
    result: SkillInstallResult,
    source: SkillInstallSource,
    fingerprint: string,
    commit: (record: () => void) => void,
  ) => Promise<void>;
}

/** Full content hash: never silently treat unreadable / truncated content as equal. */
export async function skillDirectoryFingerprint(
  dir: string,
  signal?: AbortSignal,
  files?: Map<string, string>,
): Promise<string | null> {
  try {
    await lstat(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let bytes = 0,
    entries = 0;
  const hash = createHash('sha256');
  async function walk(path: string, relative: string): Promise<void> {
    signal?.throwIfAborted();
    const stat = await lstat(path);
    bytes += stat.size;
    if (++entries > 5000 || bytes > 128 * 1024 * 1024)
      throw new Error('SIZE_LIMIT');
    if (stat.isSymbolicLink())
      throw Object.assign(new Error('目录内含符号链接，需人工处理'), {code:'SYMLINK',path});
    if (stat.isDirectory()) {
      hash.update(JSON.stringify(['directory', relative]));
      for (const name of (await readdir(path)).sort()) {
        if (name !== '.DS_Store')
          await walk(join(path, name), `${relative}/${name}`);
      }
    } else if (stat.isFile()) {
      hash.update(JSON.stringify(['file', relative, stat.size]));
      const content = await readFile(path);
      hash.update(content);
      files?.set(relative, createHash('sha256').update(content).digest('hex'));
    } else throw Object.assign(new Error('存在不支持的文件类型'), {code:'UNSUPPORTED_FILE',path});
  }
  await walk(dir, '');
  return hash.digest('hex');
}

function validateSource(source: SkillInstallSource) {
  if (
    !source ||
    !/^[a-zA-Z0-9一-鿿][a-zA-Z0-9一-鿿._-]*$/.test(source.folderName)
  )
    throw new Error('Invalid skill folder name.');
  if (!Array.isArray(source.files)) throw new Error('Invalid skill files.');
  for (const file of source.files) {
    if (
      typeof file.filename !== 'string' ||
      typeof file.content !== 'string' ||
      file.filename.includes('\\') ||
      file.filename.includes(':') ||
      file.filename
        .split('/')
        .some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('Invalid skill file path.');
    }
  }
}

export function createSkillBatchInstaller(deps: Dependencies) {
  const active = activeSkillPaths;
  async function prepare(source: SkillInstallSource) {
    validateSource(source);
    const temp = await mkdtemp(join(tmpdir(), 'promptman-skill-'));
    try {
      const content = join(temp, 'content');
      await deps.writeSource(content, source);
      const entry = await lstat(join(content, 'SKILL.md'));
      if (!entry.isFile()) throw new Error('SKILL.md is required.');
      const fingerprint = await skillDirectoryFingerprint(content);
      if (!fingerprint) throw new Error('Empty skill package.');
      return { temp, content, fingerprint };
    } catch (error) {
      await rm(temp, { recursive: true, force: true });
      throw error;
    }
  }
  function targetPath(agentId: string, folderName: string) {
    const agent = deps.getAgent(agentId);
    if (!agent) throw new Error(`Unknown Agent: ${agentId}`);
    return join(agent.skillsPath, folderName);
  }
  async function inspect(
    agentId: string,
    source: SkillInstallSource,
    sourceFingerprint: string,
  ): Promise<SkillInstallTarget> {
    let skillDir = '';
    try {
      skillDir = targetPath(agentId, source.folderName);
      await checkPath(skillDir);
      const fingerprint = await skillDirectoryFingerprint(skillDir);
      return {
        agentId,
        skillDir,
        fingerprint,
        state:
          fingerprint === null
            ? 'new'
            : fingerprint === sourceFingerprint
              ? 'same'
              : 'conflict',
      };
    } catch (error) {
      return {
        agentId,
        skillDir,
        fingerprint: null,
        state: 'error',
        error: String(error),
      };
    }
  }
  return {
    async preview(
      source: SkillInstallSource,
      agentIds: string[],
    ): Promise<SkillInstallPreview> {
      const prepared = await prepare(source);
      try {
        const targets = await Promise.all(
          [...new Set(agentIds)].map((id) =>
            inspect(id, source, prepared.fingerprint),
          ),
        );
        return { sourceFingerprint: prepared.fingerprint, targets };
      } finally {
        await rm(prepared.temp, { recursive: true, force: true });
      }
    },
    async install(
      request: SkillInstallRequest,
      journal?: (phase: string, backup?: string) => void,
      commit?: (record: () => void, result: SkillInstallResult) => void,
    ): Promise<SkillInstallResult> {
      const { source, target, decision } = request;
      let skillDir = '';
      let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
      let stage: string | undefined;
      let backupDir: string | undefined;
      let backedUp = false;
      let committed = false;
      let locked = false;
      try {
        validateSource(source);
        skillDir = targetPath(target.agentId, source.folderName);
        // An unreadable preview is not evidence of an absent destination.
        if (target.state === 'error' || target.skillDir !== skillDir)
          throw new Error(
            'Target unavailable or moved. Refresh the preview before installing.',
          );
        if (active.has(skillDir))
          throw new Error('Another installation is using this directory.');
        active.add(skillDir);
        locked = true;
        await checkPath(skillDir);
        if (decision === 'keep')
          return { agentId: target.agentId, skillDir, status: 'kept' };
        prepared = await prepare(source);
        if (prepared.fingerprint !== request.sourceFingerprint)
          throw new Error(
            'Skill changed. Refresh the preview before installing.',
          );
        const current = await skillDirectoryFingerprint(skillDir);
        if (current !== target.fingerprint)
          throw new Error(
            'Target changed. Refresh the preview before installing.',
          );
        if (current === prepared.fingerprint)
          return { agentId: target.agentId, skillDir, status: 'same' };
        if (current !== null && decision !== 'replace')
          throw new Error('Choose keep or backup and replace first.');
        const root = dirname(skillDir);
        await mkdir(root, { recursive: true });
        if ((await lstat(root)).isSymbolicLink())
          throw new Error(
            'Linked skills directories require manual installation.',
          );
        stage = await mkdtemp(join(dirname(root), '.promptman-install-'));
        const stagedContent = join(stage, 'content');
        await cp(prepared.content, stagedContent, {
          recursive: true,
          errorOnExist: true,
          force: false,
        });
        // Recheck after staging so a changed target is never silently replaced.
        if ((await skillDirectoryFingerprint(skillDir)) !== current)
          throw new Error(
            'Target changed. Refresh the preview before installing.',
          );
        if (current !== null) {
          const backupRoot = join(dirname(root), '.promptman-backups');
          await checkPath(backupRoot);
          await mkdir(backupRoot, { recursive: true });
          backupDir = join(backupRoot, `${source.folderName}-${randomUUID()}`);
          journal?.('backup', backupDir);
          await checkPath(skillDir);
          await rename(skillDir, backupDir);
          backedUp = true;
          if ((await skillDirectoryFingerprint(backupDir)) !== current)
            throw new Error('Target changed during backup');
        }
        journal?.('replace', backupDir);
        await checkPath(skillDir);
        if ((await skillDirectoryFingerprint(skillDir)) !== null)
          throw new Error('Target changed');
        await rename(stagedContent, skillDir);
        committed = true;
        const result: SkillInstallResult = {
          agentId: target.agentId,
          skillDir,
          status: current === null ? 'installed' : 'updated',
          backupDir,
        };
        journal?.('verify', backupDir);
        if (
          (await skillDirectoryFingerprint(skillDir)) !== prepared.fingerprint
        )
          throw new Error('VERIFY_FAILED');
        await deps.record(result, source, prepared.fingerprint, (record) => {
          if (commit) commit(record, result);
          else record();
        });
        return result;
      } catch (error) {
        let message = error instanceof Error ? error.message : String(error);
        try {
          if (committed && prepared && stage) {
            if (
              (await skillDirectoryFingerprint(skillDir)) !==
              prepared.fingerprint
            )
              throw new Error('External change');
            await rename(skillDir, join(stage, 'failed'));
          }
          if (
            backedUp &&
            backupDir &&
            (await skillDirectoryFingerprint(skillDir)) === null
          ) {
            await checkPath(skillDir);
            await rename(backupDir, skillDir);
            backedUp = false;
          }
        } catch (restoreError) {
          message += ` Recovery failed: ${String(restoreError)}. Backup: ${backupDir}`;
        }
        return {
          agentId: target.agentId,
          skillDir,
          status: 'error',
          backupDir: backedUp ? backupDir : undefined,
          error: message,
        };
      } finally {
        if (locked) active.delete(skillDir);
        if (stage)
          await rm(stage, { recursive: true, force: true }).catch(() => {});
        if (prepared)
          await rm(prepared.temp, { recursive: true, force: true }).catch(
            () => {},
          );
      }
    },
  };
}
