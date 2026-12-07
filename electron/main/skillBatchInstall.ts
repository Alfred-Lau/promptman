import { createHash, randomUUID } from 'crypto';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'fs/promises';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import type { SkillInstallPreview, SkillInstallRequest, SkillInstallResult, SkillInstallSource, SkillInstallTarget } from '../shared/skillInstall';

interface Dependencies {
  getAgent: (id: string) => { skillsPath: string } | null;
  writeSource: (dir: string, source: SkillInstallSource) => Promise<void>;
  record: (result: SkillInstallResult, source: SkillInstallSource) => Promise<void>;
}

/** Full content hash: never silently treat unreadable / truncated content as equal. */
export async function skillDirectoryFingerprint(dir: string): Promise<string | null> {
  try { await lstat(dir); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const hash = createHash('sha256');
  async function walk(path: string, relative: string): Promise<void> {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error('Symbolic links require manual installation.');
    if (stat.isDirectory()) {
      hash.update(JSON.stringify(['directory', relative]));
      for (const name of (await readdir(path)).sort()) {
        if (name !== '.DS_Store') await walk(join(path, name), `${relative}/${name}`);
      }
    } else if (stat.isFile()) {
      hash.update(JSON.stringify(['file', relative, stat.size]));
      hash.update(await readFile(path));
    } else throw new Error('Unsupported file type.');
  }
  await walk(dir, '');
  return hash.digest('hex');
}

function validateSource(source: SkillInstallSource) {
  if (!source || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(source.folderName)) throw new Error('Invalid skill folder name.');
  if (!Array.isArray(source.files)) throw new Error('Invalid skill files.');
  for (const file of source.files) {
    if (typeof file.filename !== 'string' || typeof file.content !== 'string' ||
      file.filename.includes('\\') || file.filename.includes(':') ||
      file.filename.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('Invalid skill file path.');
    }
  }
}

export function createSkillBatchInstaller(deps: Dependencies) {
  const active = new Set<string>();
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
  async function inspect(agentId: string, source: SkillInstallSource, sourceFingerprint: string): Promise<SkillInstallTarget> {
    let skillDir = '';
    try {
      skillDir = targetPath(agentId, source.folderName);
      const fingerprint = await skillDirectoryFingerprint(skillDir);
      return { agentId, skillDir, fingerprint, state: fingerprint === null ? 'new' : fingerprint === sourceFingerprint ? 'same' : 'conflict' };
    } catch (error) {
      return { agentId, skillDir, fingerprint: null, state: 'error', error: String(error) };
    }
  }
  return {
    async preview(source: SkillInstallSource, agentIds: string[]): Promise<SkillInstallPreview> {
      const prepared = await prepare(source);
      try {
        const targets = await Promise.all([...new Set(agentIds)].map((id) => inspect(id, source, prepared.fingerprint)));
        return { sourceFingerprint: prepared.fingerprint, targets };
      } finally { await rm(prepared.temp, { recursive: true, force: true }); }
    },
    async install(request: SkillInstallRequest): Promise<SkillInstallResult> {
      const { source, target, decision } = request;
      let skillDir = '';
      let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
      let stage: string | undefined;
      let backupDir: string | undefined;
      let committed = false;
      let locked = false;
      try {
        validateSource(source);
        skillDir = targetPath(target.agentId, source.folderName);
        if (active.has(skillDir)) throw new Error('Another installation is using this directory.');
        active.add(skillDir);
        locked = true;
        if (decision === 'keep') return { agentId: target.agentId, skillDir, status: 'kept' };
        prepared = await prepare(source);
        if (prepared.fingerprint !== request.sourceFingerprint) throw new Error('Skill changed. Refresh the preview before installing.');
        const current = await skillDirectoryFingerprint(skillDir);
        if (current !== target.fingerprint) throw new Error('Target changed. Refresh the preview before installing.');
        if (current === prepared.fingerprint) return { agentId: target.agentId, skillDir, status: 'same' };
        if (current !== null && decision !== 'replace') throw new Error('Choose keep or backup and replace first.');
        const root = dirname(skillDir);
        await mkdir(root, { recursive: true });
        if ((await lstat(root)).isSymbolicLink()) throw new Error('Linked skills directories require manual installation.');
        stage = await mkdtemp(join(dirname(root), '.promptman-install-'));
        const stagedContent = join(stage, 'content');
        await cp(prepared.content, stagedContent, { recursive: true, errorOnExist: true, force: false });
        // Recheck after staging so a changed target is never silently replaced.
        if (await skillDirectoryFingerprint(skillDir) !== current) throw new Error('Target changed. Refresh the preview before installing.');
        if (current !== null) {
          const backupRoot = join(dirname(root), '.promptman-backups');
          await mkdir(backupRoot, { recursive: true });
          backupDir = join(backupRoot, `${source.folderName}-${randomUUID()}`);
          await rename(skillDir, backupDir);
        }
        await rename(stagedContent, skillDir);
        committed = true;
        const result: SkillInstallResult = { agentId: target.agentId, skillDir, status: current === null ? 'installed' : 'updated', backupDir };
        await deps.record(result, source);
        return result;
      } catch (error) {
        let message = error instanceof Error ? error.message : String(error);
        try {
          if (committed) await rm(skillDir, { recursive: true, force: true });
          if (backupDir) await rename(backupDir, skillDir);
        } catch (restoreError) { message += ` Recovery failed: ${String(restoreError)}. Backup: ${backupDir}`; }
        return { agentId: target.agentId, skillDir, status: 'error', error: message };
      } finally {
        if (locked) active.delete(skillDir);
        if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
        if (prepared) await rm(prepared.temp, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}
