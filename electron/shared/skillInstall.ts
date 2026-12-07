export interface SkillInstallSource {
  folderName: string;
  files: Array<{ filename: string; content: string }>;
  skillId?: string;
  version?: string;
}

export interface SkillInstallTarget {
  agentId: string;
  skillDir: string;
  state: 'new' | 'same' | 'conflict' | 'error';
  fingerprint: string | null;
  error?: string;
}

export interface SkillInstallPreview {
  sourceFingerprint: string;
  targets: SkillInstallTarget[];
}

export interface SkillInstallRequest {
  source: SkillInstallSource;
  sourceFingerprint: string;
  target: SkillInstallTarget;
  decision?: 'keep' | 'replace';
}

export interface SkillInstallResult {
  agentId: string;
  skillDir: string;
  status: 'installed' | 'updated' | 'same' | 'kept' | 'error';
  backupDir?: string;
  error?: string;
}
