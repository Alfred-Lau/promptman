'use client';
import { useState } from 'react';
import type { Finding } from '../../electron/main/inspection';
import { Copy, RefreshCw, FolderOpen } from 'lucide-react';
import { getElectronAPI } from '@/lib/electron';

export function diagnosis(row: Finding, zh: boolean) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const reason =
    row.status === 'missing'
      ? 'missing'
      : (row.reason ??
        (row.comparison === 'different' ? 'different' : row.status));
  switch (reason) {
    case 'link':
      return [
        t('含符号链接', 'Symbolic link'),
        t(
          '检查已在链接处停止。若是有意共享的技能，可保留链接并在宿主中核对。若要完整检查，请先备份，再将可信来源的实际文件复制到此处，替换链接。不要删除链接指向的原文件。',
          'Inspection stops at links. For intentionally shared skills, keep the link and verify in the host. For a full check, back up first and replace the link with a trusted copy. Keep the original target.',
        ),
      ];
    case 'permission':
      return [
        t('无读取权限', 'Permission denied'),
        t(
          '在系统文件管理器中检查当前用户对该路径的读取权限和父目录的访问权限。若系统限制了 PromptMan，请仅授权所需目录后重试。',
          'Check read access and parent folder permissions. If the OS limits PromptMan, grant access only to the required folder and retry.',
        ),
      ];
    case 'missingEntry':
      return [
        t('缺少 SKILL.md', 'Missing SKILL.md'),
        t(
          '确认技能目录下直接包含 SKILL.md，检查文件名大小写和是否多套了一层文件夹。缺失时从原始技能包恢复该文件。',
          'Check spelling and nested folders. Restore SKILL.md from the original package directly inside the skill folder.',
        ),
      ];
    case 'invalidEntry':
      return [
        t('入口文件异常', 'Invalid SKILL.md'),
        t(
          'SKILL.md 必须是普通文件。先备份同名目录或特殊文件，再从可信技能包恢复入口文件。',
          'Back up the conflicting directory or special file and restore a regular SKILL.md file from a trusted package.',
        ),
      ];
    case 'notDirectory':
      return [
        t('需要文件夹', 'Expected a folder'),
        t(
          '该位置需要技能目录。将无关文件移到技能目录之外，再按「技能名/SKILL.md」整理。',
          'Move unrelated files outside the skills folder and use the structure name/SKILL.md.',
        ),
      ];
    case 'unsupported':
      return [
        t('特殊文件', 'Special file'),
        t(
          '备份后将管道、套接字等特殊文件移出技能目录，仅保留普通文件和文件夹。',
          'After backup, move special files such as pipes or sockets outside the skill folder.',
        ),
      ];
    case 'missing':
      return [
        t('目录不存在', 'Folder missing'),
        t(
          '若尚未安装技能，可忽略此项。否则请核对项目根目录，或在对应宿主中重新安装技能以创建该目录。',
          'Ignore if no skills are installed. Otherwise verify the project root or reinstall skills in the host to create the folder.',
        ),
      ];
    case 'gone':
      return [
        t('文件已移动或缺失', 'File missing'),
        t(
          '检查路径是否被移动或同步工具占用。等待同步完成后重试，必要时从备份恢复。',
          'Check for moved files. Wait for sync to finish, retry and restore from backup if needed.',
        ),
      ];
    case 'invalidJson':
      return [
        t('配置格式错误', 'Invalid JSON'),
        t(
          '先备份 MCP 配置，再用编辑器检查引号、逗号和括号。保存有效的 JSON 后重新检查。',
          'Back up the MCP configuration, check quotes, commas and brackets, and save valid JSON before retrying.',
        ),
      ];
    case 'scanLimit':
      return [
        t('检查数量超限', 'Scan limit'),
        t(
          '本次只检查前 2,000 项。移除所选项目或将不用的技能归档到扫描目录之外，再重新检查。',
          'Only the first 2,000 items were checked. Deselect the project or archive unused skills outside the scanned folders.',
        ),
      ];
    case 'limit':
    case 'packageLimit':
      return [
        t('技能包超限', 'Package limit'),
        t(
          '单个技能最多 5,000 个文件和目录，合计不超过 128 MiB。将缓存、构建产物或大型附件移到技能目录之外。',
          'Keep the skill within 5,000 entries and 128 MiB. Move caches, build outputs or large attachments outside the folder.',
        ),
      ];
    case 'different':
      return [
        t('同名内容不同', 'Conflicting copies'),
        t(
          '对比下方差异文件和 SKILL.md，确认要保留的版本。备份后，将重复版本移出扫描目录，或统一两处内容。',
          'Compare the files and SKILL.md below. Back up first, then move redundant copies out of the scanned folders or synchronize them.',
        ),
      ];
    case 'changed':
      return [
        t('与基线不同', 'Modified'),
        t(
          '当前内容与上次分发记录不一致。若改动需要保留，请先备份。若要撤销，在分发矩阵中核对来源和恢复预览后再还原。',
          'Content differs from the distribution record. Back up local edits first. To revert, review the source and recovery preview in Distributions.',
        ),
      ];
    case 'unknown':
      return [
        t('待核对', 'Needs review'),
        t(
          '请在分发矩阵核对宿主和目标路径。若记录缺失或重复，先备份现有内容，再从技能库重新预览安装。',
          'Check the host and destination in Distributions. For missing or duplicate records, back up and preview a fresh installation.',
        ),
      ];
    case 'unavailable':
    case 'unreadable':
      return [
        t('无法读取', 'Unreadable'),
        t(
          '请确认路径仍存在、磁盘已连接且文件可读。等待同步完成后重试，持续失败时请从可信备份核对文件。',
          'Check the path, disk connection and read access. Retry after syncing, then compare against a trusted backup if needed.',
        ),
      ];
  }
}

export function InspectionHelp({
  tip,
  path,
  zh,
  checking,
  retry,
  scanId,
  index,
}: {
  tip: string[];
  path: string;
  zh: boolean;
  checking: boolean;
  retry: () => void;
  scanId: string;
  index: number;
}) {
  const [message, setMessage] = useState('');
  async function locate() {
    try {
      await getElectronAPI().invoke('inspection:reveal', scanId, index);
      setMessage('');
    } catch {
      setMessage(
        zh
          ? '无法定位，请复制路径手动查找。'
          : 'Cannot locate. Copy the path to find it manually.',
      );
    }
  }
  return (
    <div className="pm-help">
      <strong>{zh ? '处理建议' : 'Suggested fix'}</strong>
      <p>{tip[1]}</p>
      <code>{path}</code>
      <div className="pm-bar">
        {scanId && (
          <button disabled={checking} onClick={() => void locate()}>
            <FolderOpen size={14} />
            {zh ? '定位文件' : 'Show in folder'}
          </button>
        )}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(path);
              setMessage(zh ? '路径已复制' : 'Path copied');
            } catch {
              setMessage(
                zh ? '请手动复制上方路径' : 'Copy the path above manually',
              );
            }
          }}
        >
          <Copy size={14} />
          {zh ? '复制路径' : 'Copy path'}
        </button>
        <button disabled={checking} onClick={retry}>
          <RefreshCw size={14} />
          {zh ? '修复后重新检查' : 'Recheck after fixing'}
        </button>
        <span role="status">{message}</span>
      </div>
    </div>
  );
}
