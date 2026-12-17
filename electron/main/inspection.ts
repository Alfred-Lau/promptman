import { createHash } from 'crypto';
import { join } from 'path';
import { lstat, readdir, readFile } from 'fs/promises';
import { checkPath, skillDirectoryFingerprint } from './skillBatchInstall';

export interface Finding {
  reason?:
    | 'link'
    | 'permission'
    | 'missingEntry'
    | 'invalidEntry'
    | 'notDirectory'
    | 'unsupported'
    | 'invalidJson'
    | 'scanLimit'
    | 'packageLimit'
    | 'gone'
    | 'unreadable';
  problemPath?: string;
  path: string;
  scope: string;
  name: string;
  hash?: string;
  version?: string;
  status: string;
  comparison?: string;
  aliases?: string[];
  files?: string[];
  differences?: string[];
}
// Send structured diagnostics only. Native errors can include private MCP configuration.
export function inspectionProblem(
  error: unknown,
): Pick<Finding, 'reason' | 'problemPath'> {
  const { code, path, message } = error as NodeJS.ErrnoException;
  const reasons: Record<string, Finding['reason']> = {
    SYMLINK: 'link',
    ELOOP: 'link',
    EACCES: 'permission',
    EPERM: 'permission',
    UNSUPPORTED_FILE: 'unsupported',
    INVALID_JSON: 'invalidJson',
    ENOTDIR: 'notDirectory',
    ENOENT: 'gone',
  };
  return {
    reason:
      message === 'SIZE_LIMIT'
        ? 'packageLimit'
        : (reasons[code ?? ''] ?? 'unreadable'),
    problemPath: path,
  };
}
export async function inspectSkills(
  roots: { path: string; scope: string }[],
  signal: AbortSignal,
  baseline: (
    path: string,
    hash: string,
  ) => Promise<{ status: string; version?: string }>,
) {
  const rows: Finding[] = [];
  const indexes = new Map<Finding, Map<string, string>>();
  const visited = new Map<string, Finding>();
  for (const root of roots) {
    signal.throwIfAborted();
    let names: string[];
    try {
      await checkPath(root.path);
      names = await readdir(root.path);
    } catch (e) {
      rows.push({
        ...root,
        ...inspectionProblem(e),
        name: '—',
        status:
          (e as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'missing'
            : 'unavailable',
      });
      continue;
    }
    const visible = names
      .filter((name) => !name.startsWith('.') && !name.includes('.pmbak-'))
      .sort();
    const found: Finding[] = [];
    let cursor = 0;
    // Reserve a slot before asynchronous work. Aliases return their slot.
    let remaining = Math.max(0, 2000 - rows.length);
    async function worker() {
      while (cursor < visible.length && remaining > 0) {
        signal.throwIfAborted();
        remaining--;
        const index = cursor++;
        const name = visible[index];
        const path = join(root.path, name);
        const row: Finding = {
          name,
          path,
          scope: root.scope,
          status: 'untracked',
        };

        try {
          await checkPath(path);
          const info = await lstat(path, { bigint: true });
          if (!info.isDirectory())
            throw Object.assign(new Error(), { code: 'ENOTDIR', path });
          const identity = info.ino === 0n ? path : info.dev + ':' + info.ino;
          const previous = visited.get(identity);
          if (previous) {
            remaining++;
            previous.aliases = [...(previous.aliases ?? []), root.scope];
            continue;
          }
          visited.set(identity, row);
          const entry = join(path, 'SKILL.md');
          const stat = await lstat(entry);
          if (stat.isSymbolicLink())
            throw Object.assign(new Error(), { code: 'SYMLINK', path: entry });
          if (!stat.isFile()) {
            row.reason = 'invalidEntry';
            row.problemPath = entry;
            throw new Error();
          }
          const files = new Map<string, string>();
          const hash = await skillDirectoryFingerprint(path, signal, files);
          indexes.set(row, files);
          if (!hash) throw new Error();
          if (stat.size <= 262144)
            row.version = (await readFile(entry, 'utf8')).match(
              /^version:\s*([\w.\-]+)/m,
            )?.[1];
          row.hash = hash;
          row.files = (await readdir(path)).sort().slice(0, 80);
          if (root.scope === 'global') {
            const info = await baseline(path, hash);
            row.status = info.status;
            if (!row.version) row.version = info.version;
          }
        } catch (e) {
          signal.throwIfAborted();
          if (!row.reason) Object.assign(row, inspectionProblem(e));
          if (
            row.reason === 'gone' &&
            row.problemPath === join(path, 'SKILL.md')
          )
            row.reason = 'missingEntry';
          row.status = row.reason === 'packageLimit' ? 'limit' : 'unavailable';
        }
        found[index] = row;
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    rows.push(...found.filter(Boolean));
    if (cursor < visible.length) {
      rows.push({ ...root, name: '…', status: 'limit', reason: 'scanLimit' });
      break;
    }
  }
  const groups = new Map<string, Finding[]>();
  for (const row of rows) {
    if (row.name === '—' || row.name === '…') continue;
    const key = row.name.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values())
    if (group.length > 1) {
      const comparison = group.some((r) => !r.hash)
        ? 'unknown'
        : new Set(group.map((r) => r.hash)).size === 1
          ? 'same'
          : 'different';
      for (const row of group) {
        row.comparison = comparison;
        if (comparison !== 'different') continue;
        const current = indexes.get(row)!;
        const all = new Set(group.flatMap((r) => [...indexes.get(r)!.keys()]));
        const changed = [...all].filter((path) =>
          group.some((r) => indexes.get(r)?.get(path) !== current.get(path)),
        );
        row.differences = changed
          .slice(0, 80)
          .map(
            (path) => path + ' · ' + (current.get(path)?.slice(0, 12) ?? '—'),
          );
        if (changed.length > 80) row.differences.push('…');
      }
    }
  return rows.sort(
    (a, b) =>
      Number(b.comparison === 'different') -
      Number(a.comparison === 'different'),
  );
}

export async function compareSkills(
  a: Finding,
  b: Finding,
  signal: AbortSignal,
) {
  if (
    !a ||
    !b ||
    a.path === b.path ||
    a.name.toLowerCase() !== b.name.toLowerCase()
  )
    throw new Error('INVALID_PAIR');
  return Promise.all(
    [a, b].map(async (row) => {
      if (row.scope === 'MCP' || !row.hash || row.comparison !== 'different')
        throw new Error('INVALID_PAIR');
      const entry = join(row.path, 'SKILL.md');
      await checkPath(entry);
      const stat = await lstat(entry);
      if (!stat.isFile() || stat.size > 262144) throw new Error('SIZE_LIMIT');
      const files = new Map<string, string>();
      if (
        (await skillDirectoryFingerprint(row.path, signal, files)) !== row.hash
      )
        throw new Error('STALE');
      await checkPath(entry);
      const data = await readFile(entry, { signal });
      if (
        createHash('sha256').update(data).digest('hex') !==
        files.get('/SKILL.md')
      )
        throw new Error('STALE');
      signal.throwIfAborted();
      return data.toString('utf8');
    }),
  );
}
