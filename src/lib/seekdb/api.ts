/**
 * SeekDB API 封装（用于前端调用）
 * 通过 Electron IPC 与主进程通信
 */
import { isElectron, getElectronAPI } from '../electron'
import type {
  SkillFileNode,
  SkillPackageImportResult,
  CreateSkillFromZipResult,
} from '../skillPackage'
import type {
  CreateSiteInput,
  CreateComponentInput,
  UpdateSiteInput,
  UpdateComponentInput,
  QueryOptions,
  SiteMetadata,
  ComponentMetadata,
  GetResult,
  QueryResult,
  CreatePromptInput,
  UpdatePromptInput,
  PromptMetadata,
  PromptVersion,
  CreateAgentSkillInput,
  UpdateAgentSkillInput,
  AgentSkillMetadata,
  AgentSkillVersion,
  CreateSubAgentInput,
  UpdateSubAgentInput,
  SubAgentMetadata,
  SubAgentVersion,
  CreateAgentTeamInput,
  UpdateAgentTeamInput,
  AgentTeamMetadata,
  AgentTeamVersion,
  UserOrganization,
  OrgInvitation,
  RegistrySkill,
  RegistryAgent,
  InstalledSkill,
  LibraryItem,
  CreateLibraryInput,
  UpdateLibraryInput,
  TagDefinition,
} from './types'

interface ApiResponse<T = unknown> {
  success: boolean
  data?: T
  error?: string
}

/**
 * 检查是否在 Electron 环境中
 */
function checkElectron(): void {
  if (!isElectron()) {
    throw new Error('SeekDB API 只能在 Electron 环境中使用')
  }
}

// ==================== 站点 API ====================

export const siteAPI = {
  /**
   * 创建站点
   */
  async create(input: CreateSiteInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建站点失败')
    }
  },

  /**
   * 批量创建站点
   */
  async createBatch(inputs: CreateSiteInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建站点失败')
    }
  },

  /**
   * 获取站点
   */
  async get(id: string): Promise<SiteMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:get', id) as ApiResponse<SiteMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取站点失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有站点
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有站点失败')
    }
    return result.data!
  },

  /**
   * 更新站点
   */
  async update(id: string, input: UpdateSiteInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新站点失败')
    }
  },

  /**
   * 删除站点
   */
  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:delete', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除站点失败')
    }
  },

  /**
   * 批量删除站点
   */
  async deleteBatch(ids: string[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:deleteBatch', ids) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除站点失败')
    }
  },

  /**
   * 搜索站点
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索站点失败')
    }
    return result.data!
  },

  /**
   * 获取站点数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:site:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取站点数量失败')
    }
    return result.data!
  },
}

// ==================== 组件 API ====================

export const componentAPI = {
  /**
   * 创建组件
   */
  async create(input: CreateComponentInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建组件失败')
    }
  },

  /**
   * 批量创建组件
   */
  async createBatch(inputs: CreateComponentInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建组件失败')
    }
  },

  /**
   * 获取组件
   */
  async get(id: string): Promise<ComponentMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:get', id) as ApiResponse<ComponentMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取组件失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有组件
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有组件失败')
    }
    return result.data!
  },

  /**
   * 根据站点 ID 获取组件
   */
  async getBySiteId(siteId: string): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:getBySiteId', siteId) as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取组件失败')
    }
    return result.data!
  },

  /**
   * 更新组件
   */
  async update(id: string, input: UpdateComponentInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新组件失败')
    }
  },

  /**
   * 删除组件
   */
  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:delete', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除组件失败')
    }
  },

  /**
   * 批量删除组件
   */
  async deleteBatch(ids: string[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:deleteBatch', ids) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除组件失败')
    }
  },

  /**
   * 根据站点 ID 删除所有组件
   */
  async deleteBySiteId(siteId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:deleteBySiteId', siteId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除组件失败')
    }
  },

  /**
   * 搜索组件
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索组件失败')
    }
    return result.data!
  },

  /**
   * 获取组件数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:component:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取组件数量失败')
    }
    return result.data!
  },
}

// ==================== Prompt API ====================

export const promptAPI = {
  /**
   * 创建prompt（或新版本）
   */
  async create(input: CreatePromptInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建prompt失败')
    }
  },

  /**
   * 批量创建prompt
   */
  async createBatch(inputs: CreatePromptInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建prompt失败')
    }
  },

  /**
   * 获取prompt
   */
  async get(id: string): Promise<PromptMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:get', id) as ApiResponse<PromptMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取prompt失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有prompt
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有prompt失败')
    }
    return result.data!
  },

  /**
   * 获取当前版本的prompt（每个promptId只返回一个）
   */
  async getCurrent(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:getCurrent') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取当前版本prompt失败')
    }
    return result.data!
  },

  /**
   * 获取prompt的所有版本
   */
  async getVersions(promptId: string): Promise<PromptVersion[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:getVersions', promptId) as ApiResponse<PromptVersion[]>
    if (!result.success) {
      throw new Error(result.error || '获取prompt版本失败')
    }
    return result.data!
  },

  /**
   * 更新prompt
   */
  async update(id: string, input: UpdatePromptInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新prompt失败')
    }
  },

  /**
   * 设置某个版本为当前版本
   */
  async setCurrentVersion(promptId: string, versionId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:setCurrentVersion', promptId, versionId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '设置当前版本失败')
    }
  },

  /**
   * 删除prompt（单个版本）
   */
  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:delete', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除prompt失败')
    }
  },

  /**
   * 删除prompt的所有版本
   */
  async deleteAllVersions(promptId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:deleteAllVersions', promptId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除prompt所有版本失败')
    }
  },

  /**
   * 批量删除prompt
   */
  async deleteBatch(ids: string[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:deleteBatch', ids) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除prompt失败')
    }
  },

  /**
   * 搜索prompt
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索prompt失败')
    }
    return result.data!
  },

  /**
   * 获取prompt数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取prompt数量失败')
    }
    return result.data!
  },

  async toggleStar(id: string): Promise<boolean> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:toggleStar', id) as ApiResponse<boolean>
    if (!result.success) throw new Error(result.error || '切换星标失败')
    return result.data!
  },

  async incrementUses(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:prompt:incrementUses', id) as ApiResponse
    if (!result.success) throw new Error(result.error || '增加使用计数失败')
  },

  async listCloud(): Promise<unknown[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompthub:prompt:listCloud') as ApiResponse<unknown[]>
    if (!result.success) return []
    return result.data || []
  },

  /**
   * 将本地 prompt 上传到云端（需要已登录 PromptHub），返回 cloudId
   */
  async uploadToCloud(localId: string): Promise<{ cloudId: string }> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompthub:prompt:uploadLocal', localId) as ApiResponse<{ cloudId: string }>
    if (!result.success) {
      throw new Error(result.error || '上传到云端失败')
    }
    return result.data!
  },
}

// ==================== Agent Skills API ====================

// ==================== MCP 服务视图类型 ====================

export type McpConfigFormatView = 'json' | 'jsonc' | 'toml'

export interface McpServerEntryView {
  name: string
  /** 体检状态：'' 未校验 / clean / drifted / missing */
  driftState?: string
  /** 登记基线时记录的版本（registry 版本或空） */
  version?: string
  /** 来源，registry 全名或 manual */
  sourceRef?: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export interface McpTargetView {
  agentId: string
  agentName: string
  configPath: string
  absolutePath: string
  format: McpConfigFormatView
  key: string
  writable: boolean
  note?: string
  exists: boolean
  agentInstalled: boolean
  servers: McpServerEntryView[]
  error?: string
}

export interface McpServerSpecInput {
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export interface RegistryEnvVarView {
  name: string
  description: string
  required: boolean
  secret: boolean
  defaultValue?: string
}

export interface RegistryServerCandidateView {
  name: string
  title: string
  description: string
  version: string
  repository?: string
  suggestedName: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  envVars: RegistryEnvVarView[]
  source: string
}

export interface RegistrySearchView {
  items: RegistryServerCandidateView[]
  nextCursor?: string
  total?: number
}

export interface McpPreviewView {
  agentId: string
  configPath: string
  format: string
  fragment: string
  exists: boolean
}

export interface McpInstallResultItem {
  agentId: string
  agentName: string
  ok: boolean
  action?: string
  configPath?: string
  backupPath?: string | null
  verified?: boolean
  error?: string
}

export interface McpDriftDetailView {
  agentId: string
  agentName: string
  name: string
  configPath: string
  state: 'drifted' | 'missing'
  expected: string
  actual: string
}

export interface McpDriftResultView {
  checked: number
  clean: number
  drifted: number
  missing: number
  details: McpDriftDetailView[]
  verifiedAt: string
}

export interface RollbackOutcomeView {
  ok: boolean
  agentId: string
  name: string
  toolType: string
  targetPath: string
  backupPath: string | null
  restoredFrom: string
  expected: string
  actual: string
  matchesBaseline: boolean
  message: string
}

export interface McpInstallOutcome {
  results: McpInstallResultItem[]
  succeeded: number
  failed: number
}

export const agentSkillAPI = {
  /**
   * 创建 Agent Skill（或新版本）
   */
  async create(input: CreateAgentSkillInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建 Agent Skill 失败')
    }
  },

  /**
   * 批量创建 Agent Skill
   */
  async createBatch(inputs: CreateAgentSkillInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建 Agent Skill 失败')
    }
  },

  /**
   * 获取 Agent Skill
   */
  async get(id: string): Promise<AgentSkillMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:get', id) as ApiResponse<AgentSkillMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Skill 失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有 Agent Skills
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有 Agent Skills 失败')
    }
    return result.data!
  },

  /**
   * 获取当前版本的 Agent Skills（每个skillId只返回一个）
   */
  async getCurrent(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:getCurrent') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取当前版本 Agent Skills 失败')
    }
    return result.data!
  },

  /**
   * 获取 Agent Skill 的所有版本
   */
  async getVersions(skillId: string): Promise<AgentSkillVersion[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:getVersions', skillId) as ApiResponse<AgentSkillVersion[]>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Skill 版本失败')
    }
    return result.data!
  },

  /**
   * 更新 Agent Skill
   */
  async update(id: string, input: UpdateAgentSkillInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新 Agent Skill 失败')
    }
  },

  /**
   * 设置某个版本为当前版本
   */
  async setCurrentVersion(skillId: string, versionId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:setCurrentVersion', skillId, versionId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '设置当前版本失败')
    }
  },

  /**
   * 删除 Agent Skill（单个版本）
   * @param options.confirmDisk 外部 fs-scan 技能（sourcePath 命中磁盘文件）删除时的磁盘删除确认；
   *   未确认时主进程拒绝删除（needsDiskConfirm）
   */
  async delete(id: string, options?: { confirmDisk?: boolean }): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:delete', id, options) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 Agent Skill 失败')
    }
  },

  /**
   * 删除 Agent Skill 的所有版本
   * @param options.confirmDisk 同 delete：外部技能删除磁盘文件的二次确认
   */
  async deleteAllVersions(skillId: string, options?: { confirmDisk?: boolean }): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:deleteAllVersions', skillId, options) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 Agent Skill 所有版本失败')
    }
  },

  /**
   * 批量删除 Agent Skill
   * @param options.confirmDisk 同 delete：外部技能删除磁盘文件的二次确认
   */
  async deleteBatch(ids: string[], options?: { confirmDisk?: boolean }): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:deleteBatch', ids, options) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除 Agent Skill 失败')
    }
  },

  /**
   * 搜索 Agent Skills
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索 Agent Skills 失败')
    }
    return result.data!
  },

  /**
   * 获取 Agent Skills 数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Skills 数量失败')
    }
    return result.data!
  },

  async toggleStar(id: string): Promise<boolean> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:toggleStar', id) as ApiResponse<boolean>
    if (!result.success) throw new Error(result.error || '切换星标失败')
    return result.data!
  },

  async incrementUses(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentSkill:incrementUses', id) as ApiResponse
    if (!result.success) throw new Error(result.error || '增加使用计数失败')
  },

  async listCloud(): Promise<unknown[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompthub:skill:listCloud') as ApiResponse<unknown[]>
    if (!result.success) return []
    return result.data || []
  },

  // ==================== 多文件技能包 ====================

  /**
   * 从 ZIP 导入技能包；不传 filePath 时由主进程弹出文件选择框
   * @returns 导入结果，用户取消时返回 null
   */
  async importPackageZip(args: {
    skillId: string
    filePath?: string
  }): Promise<SkillPackageImportResult | null> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:importZip',
      args,
    ) as ApiResponse<SkillPackageImportResult | null>
    if (!result.success) throw new Error(result.error || '导入技能包失败')
    return result.data ?? null
  },

  /**
   * 从 ZIP 直接新建技能（一步完成：读包内 SKILL.md 定名 → 建记录 → 落包）
   * @returns 新建结果，用户取消时返回 null
   */
  async createSkillFromZip(args: {
    filePath?: string
    libraryId?: string | null
  }): Promise<CreateSkillFromZipResult | null> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:createFromZip',
      args,
    ) as ApiResponse<CreateSkillFromZipResult | null>
    if (!result.success) throw new Error(result.error || '从 ZIP 创建技能失败')
    return result.data ?? null
  },

  /**
   * 从本地文件夹导入技能包；不传 sourceDir 时由主进程弹出目录选择框
   * @returns 导入结果，用户取消时返回 null
   */
  async importPackageFolder(args: {
    skillId: string
    sourceDir?: string
  }): Promise<SkillPackageImportResult | null> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:importFolder',
      args,
    ) as ApiResponse<SkillPackageImportResult | null>
    if (!result.success) throw new Error(result.error || '导入技能包失败')
    return result.data ?? null
  },

  /** 读取技能包文件树（以磁盘为准，顺便刷新 DB 索引） */
  async getPackageTree(skillId: string): Promise<SkillFileNode[]> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:tree',
      { skillId },
    ) as ApiResponse<SkillFileNode[]>
    if (!result.success) throw new Error(result.error || '读取技能包失败')
    return result.data ?? []
  },

  /** 读取技能包内单个文本文件（用于预览） */
  async readPackageFile(
    skillId: string,
    path: string,
  ): Promise<{ content: string; truncated: boolean }> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:readFile',
      { skillId, path },
    ) as ApiResponse<{ content: string; truncated: boolean }>
    if (!result.success) throw new Error(result.error || '读取文件失败')
    return result.data!
  },

  /** 写入技能包内文本文件（会同步刷新索引；SKILL.md 会回写技能正文） */
  async writePackageFile(args: {
    skillId: string
    path: string
    content: string
  }): Promise<{ fileCount: number; packageSize: number }> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:writeFile',
      args,
    ) as ApiResponse<{ fileCount: number; packageSize: number }>
    if (!result.success) throw new Error(result.error || '写入文件失败')
    return result.data!
  },

  /** 导出技能包 ZIP；用户取消时返回 null */
  async exportPackageZip(args: {
    skillId: string
    suggestedName?: string
  }): Promise<string | null> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:exportZip',
      args,
    ) as ApiResponse<string | null>
    if (!result.success) throw new Error(result.error || '导出 ZIP 失败')
    return result.data ?? null
  },

  async previewRemoteSkills(source: string): Promise<RemoteSkillPreview> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:remote:preview',
      { source },
    ) as ApiResponse<RemoteSkillPreview>
    if (!result.success) throw new Error(result.error || '探测远程技能失败')
    return result.data!
  },

  async installRemoteSkills(args: {
    source: string
    rootPaths?: string[] | null
    strategy?: 'skip' | 'overwrite' | 'copy'
    libraryId?: string | null
  }): Promise<RemoteSkillInstallPayload> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:remote:install',
      args,
    ) as ApiResponse<RemoteSkillInstallPayload>
    if (!result.success) throw new Error(result.error || '安装远程技能失败')
    return result.data!
  },

  /** 移除技能包（保留技能本身） */
  async clearPackage(skillId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:clear',
      { skillId },
    ) as ApiResponse
    if (!result.success) throw new Error(result.error || '移除技能包失败')
  },

  /** 在系统文件管理器中显示技能包目录 */
  async revealPackage(skillId: string): Promise<string> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:package:reveal',
      { skillId },
    ) as ApiResponse<string>
    if (!result.success) throw new Error(result.error || '打开目录失败')
    return result.data!
  },

  /**
   * 导出 Skill 为文件夹 (SKILL.md 标准结构)
   * 传 skillId 且该技能有多文件包时，导出完整目录树
   * @returns 导出的目录路径，如果用户取消则返回 null
   */
  async exportToFolder(args: {
    folderName: string
    files: Array<{ filename: string; content: string }>
    skillId?: string
  }): Promise<string | null> {
    checkElectron()

    // 1. 选择目录
    const dirResult = await getElectronAPI().invoke('dialog:selectDirectory') as ApiResponse<string | null>
    if (!dirResult.success) {
      throw new Error(dirResult.error || '选择目录失败')
    }
    if (!dirResult.data) {
      return null // 用户取消
    }

    // 2. 写入文件
    const exportResult = await getElectronAPI().invoke('skill:exportToFolder', {
      targetDir: dirResult.data,
      folderName: args.folderName,
      files: args.files,
      skillId: args.skillId,
    }) as ApiResponse<string>
    if (!exportResult.success) {
      throw new Error(exportResult.error || '导出失败')
    }

    return exportResult.data!
  },

  /**
   * 查询本机已知 AI Agent 的安装信息（用于「安装 Skill」弹层）
   */
  async previewBatchInstall(source: import('../../../electron/shared/skillInstall').SkillInstallSource, agentIds: string[]) {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:previewBatchInstall', { source, agentIds }) as ApiResponse<import('../../../electron/shared/skillInstall').SkillInstallPreview>
    if (!result.success || !result.data) throw new Error(result.error || 'Installation preview failed')
    return result.data
  },

  async applyBatchTarget(request: import('../../../electron/shared/skillInstall').SkillInstallRequest) {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:applyBatchTarget', request) as ApiResponse<import('../../../electron/shared/skillInstall').SkillInstallResult>
    if (!result.success || !result.data) throw new Error(result.error || 'Installation failed')
    return result.data
  },

  async listInstallableAgents(includeConfig = false): Promise<InstallableAgentInfo[]> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:listInstallableAgents', includeConfig,
    ) as ApiResponse<InstallableAgentInfo[]>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent 列表失败')
    }
    return result.data ?? []
  },

  /**
   * 将 Skill 安装到指定 Agent 的默认 skills 目录
   * 传 skillId 且该技能有多文件包时，安装完整目录树
   * 目录冲突时不覆盖：返回 conflicted 现场，前端确认后带 force 重试（强制覆盖会先备份原目录并落分发基线）
   * @returns 最终写入的 skill 目录绝对路径
   */
  async installToAgent(args: {
    agentId: string
    folderName: string
    files: Array<{ filename: string; content: string }>
    skillId?: string
    force?: boolean
  }): Promise<{ skillDir: string; conflicted: boolean; existing?: string[]; backupDir?: string | null }> {
    checkElectron()
    const result = await getElectronAPI().invoke(
      'skill:installToAgent',
      args,
    ) as ApiResponse<string> & { conflicted?: boolean; backupDir?: string | null } & {
      data?: { skillDir: string; existing?: string[] }
    }
    if (!result.success) {
      throw new Error(result.error || '安装 Skill 失败')
    }
    if (result.conflicted) {
      // 冲突：data 为 { skillDir, existing }
      const ctx = result.data as { skillDir: string; existing?: string[] } | undefined
      return { skillDir: ctx?.skillDir ?? '', conflicted: true, existing: ctx?.existing }
    }
    // 成功：data 为 skillDir 字符串；backupDir 在顶层
    return { skillDir: (result.data as string) ?? '', conflicted: false, backupDir: result.backupDir ?? null }
  },

  /**
   * 查询某 Agent 的分发基线（本次安装的历史记录，供分发对账）
   */
  async listDistributions(agentId: string): Promise<
    Array<{
      id: string
      agentId: string
      skillId: string
      folderName: string
      skillDir: string
      status: string
      sourceRef: string
      backupDir: string | null
      /** v8：工具类型 skill / mcp / cli / plugin / bundle */
      toolType: string
      /** v8：分发时的工具版本，空串表示未知 */
      version: string
      /** v8：写入内容指纹，用于漂移检测 */
      checksum: string
      /** v8：global / project */
      targetScope: string
      /** v8：最近一次体检时间 */
      lastCheckedAt: string | null
      /** v9：体检状态 '' / clean / drifted / missing */
      driftState?: string
      installedAt: string
      updatedAt: string
      removedAt: string | null
    }>
  > {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:listDistributions', { agentId }) as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '查询分发基线失败')
    }
    return (result.data ?? []) as never
  },

  /**
   * 补齐历史分发记录的 checksum（v8 迁移）：按批处理，返回本次扫描与补齐条数
   */
  async backfillDistributionChecksums(limit = 30): Promise<{ scanned: number; filled: number }> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:backfillDistributionChecksums', { limit }) as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '回填分发指纹失败')
    }
    return (result.data ?? { scanned: 0, filled: 0 }) as { scanned: number; filled: number }
  },

  /** 跨 Agent 的全部分发记录（矩阵视图数据源） */
  async listAllDistributions(): Promise<DistributionRow[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:listAllDistributions') as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '查询分发记录失败')
    }
    return (result.data ?? []) as DistributionRow[]
  },

  /** 反向对账：把本机已存在但未登记的技能补进分发基线 */
  async reconcileDistributions(): Promise<ReconcileDistributionResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:reconcileDistributions') as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '对账失败')
    }
    return (result.data ?? { agentsScanned: 0, dirsScanned: 0, registered: 0, alreadyTracked: 0, skipped: 0 }) as ReconcileDistributionResult
  },

  /** 体检：重算每个分发目录的内容指纹，与基线对比，返回漂移与丢失明细 */
  async verifyDistributions(): Promise<VerifyDistributionResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:verifyDistributions') as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '体检失败')
    }
    return (result.data ?? {
      checked: 0, clean: 0, drifted: 0, missing: 0, unbaselined: 0, details: [], verifiedAt: '',
    }) as VerifyDistributionResult
  },

  // ==================== MCP 服务管理 ====================

  /** 查询 MCP 官方注册表 */
  async searchMcpRegistry(query: string, limit = 20): Promise<RegistrySearchView> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:searchRegistry', { query, limit }) as ApiResponse<RegistrySearchView>
    if (!result.success || !result.data) {
      throw new Error(result.error || '查询 MCP 注册表失败')
    }
    return result.data
  },

  /** 列出所有已知 Agent 的 MCP 配置目标与已装服务 */
  async listMcpTargets(): Promise<McpTargetView[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:listTargets') as ApiResponse<{ targets: McpTargetView[] }>
    if (!result.success) {
      throw new Error(result.error || '读取 MCP 配置失败')
    }
    return result.data?.targets ?? []
  },

  /** 预览写入片段 */
  async previewMcpInstall(agentId: string, spec: McpServerSpecInput): Promise<McpPreviewView> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:preview', { agentId, spec }) as ApiResponse<McpPreviewView>
    if (!result.success || !result.data) {
      throw new Error(result.error || '预览失败')
    }
    return result.data
  },

  /** 安装到多个 Agent */
  async installMcp(
    agentIds: string[],
    spec: McpServerSpecInput,
    meta?: { sourceRef?: string; version?: string },
  ): Promise<McpInstallOutcome> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:install', {
      agentIds,
      spec,
      sourceRef: meta?.sourceRef,
      version: meta?.version,
    }) as ApiResponse<McpInstallOutcome>
    if (!result.data) {
      throw new Error(result.error || '安装失败')
    }
    return result.data
  },

  /** 校验 MCP 配置是否被手工改过 / 删掉 */
  async verifyMcp(): Promise<McpDriftResultView> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:verify') as ApiResponse<McpDriftResultView>
    if (!result.success || !result.data) {
      throw new Error(result.error || '校验 MCP 配置失败')
    }
    return result.data
  },

  /** 把一条分发还原到基线内容（技能从库里重新分发，MCP 从写入快照写回） */
  async rollbackDistribution(id: string): Promise<RollbackOutcomeView> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:rollbackDistribution', { id }) as ApiResponse<RollbackOutcomeView>
    if (!result.success || !result.data) {
      throw new Error(result.error || '回滚失败')
    }
    return result.data
  },

  /** 移除一条 MCP 服务 */
  async removeMcp(agentId: string, name: string): Promise<{ backupPath: string | null; removed: boolean }> {
    checkElectron()
    const result = await getElectronAPI().invoke('mcp:remove', { agentId, name }) as ApiResponse<{ backupPath: string | null; removed: boolean }>
    if (!result.success) {
      throw new Error(result.error || '移除失败')
    }
    return result.data ?? { backupPath: null, removed: false }
  },

  /** 在系统文件管理器里打开某个分发目录 */
  async openDistributionPath(absolutePath: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('skill:openDistributionPath', { absolutePath }) as ApiResponse<unknown>
    if (!result.success) {
      throw new Error(result.error || '打开目录失败')
    }
  },
}

// ==================== Agent 文件操作 API（配置内容化 + 受控写入） ====================

export interface ConfigFileContentResult {
  absolutePath: string
  content: string
  size: number
  modifiedAt: string
  maxBytes: number
  truncated: boolean
}

export interface ConfigWriteResult {
  absolutePath: string
  backupPath: string
  reverted: boolean
}

export const agentFileAPI = {
  async readConfigFile(absolutePath: string): Promise<ConfigFileContentResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:readConfigFile', { absolutePath }) as ApiResponse<ConfigFileContentResult>
    if (!result.success) {
      throw new Error(result.error || '读取配置文件失败')
    }
    return result.data!
  },
  async backupWriteConfig(absolutePath: string, content: string): Promise<ConfigWriteResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:backupWriteConfig', { absolutePath, content }) as ApiResponse<ConfigWriteResult>
    if (!result.success) {
      throw new Error(result.error || '写入配置文件失败')
    }
    return result.data!
  },
  async revertConfig(backupPath: string, targetPath: string): Promise<ConfigWriteResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:revertConfig', { backupPath, targetPath }) as ApiResponse<ConfigWriteResult>
    if (!result.success) {
      throw new Error(result.error || '还原配置文件失败')
    }
    return result.data!
  },
}

export interface RuleFileInfo {
  label: string
  absolutePath: string
  exists: boolean
  size: number
}

export interface ConfigBackup {
  backupPath: string
  fileName: string
  size: number
  createdAt: string
}

export const ruleFileAPI = {
  async listRules(agentId: string): Promise<RuleFileInfo[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:listRules', { agentId }) as ApiResponse<RuleFileInfo[]>
    if (!result.success) {
      throw new Error(result.error || '查询规则文件失败')
    }
    return result.data!
  },
  async listConfigBackups(absolutePath: string): Promise<ConfigBackup[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:listConfigBackups', { absolutePath }) as ApiResponse<ConfigBackup[]>
    if (!result.success) {
      throw new Error(result.error || '查询备份失败')
    }
    return result.data!
  },
  async polishRules(content: string, agentName: string): Promise<string> {
    checkElectron()
    const result = await getElectronAPI().invoke('agent:polishRules', { content, agentName }) as ApiResponse<string>
    if (!result.success) {
      throw new Error(result.error || '规则优化失败')
    }
    return result.data!
  },
}

// ==================== 网关计量（2a/2b） ====================

export interface GatewaySettings {
  enabled: boolean
  port: number
  allowUnknown: boolean
  keys: Array<{ key: string; agentId: string; label: string; createdAt: string }>
}

export interface GatewayUsageWindow {
  monthStart: number
  weekStart: number
  monthCost: number | null
  weekCost: number | null
  totalTokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  callCount: number
  estimatedCount: number
  errorCount: number
}

export interface GatewayUsageByAgent {
  agentId: string
  model: string
  callCount: number
  costUsd: number | null
  inputTokens: number
  outputTokens: number
}

export interface GatewayUsageSummary {
  enabled: boolean
  port: number
  agentCount: number
  connectedCount: number
  window: GatewayUsageWindow
  byAgent: GatewayUsageByAgent[]
  byModel: Array<{ model: string; callCount: number; costUsd: number | null }>
  daily: Array<{ day: string; callCount: number; costUsd: number | null }>
}

export interface GatewayAgentStatus {
  agentId: string
  name: string
  installed: boolean
  level: "connectable" | "experimental" | "unsupported"
  method: string
}

export const gatewayUsageAPI = {
  async getSettings(): Promise<GatewaySettings> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:getSettings') as ApiResponse<GatewaySettings>
    if (!r.success) throw new Error(r.error || '读取网关设置失败')
    return r.data!
  },
  async updateSettings(patch: Partial<{ enabled: boolean; port: number; allowUnknown: boolean }>): Promise<GatewaySettings> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:updateSettings', patch ?? {}) as ApiResponse<GatewaySettings>
    if (!r.success) throw new Error(r.error || '保存网关设置失败')
    return r.data!
  },
  async usageSummary(agentId?: string): Promise<GatewayUsageSummary> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:usageSummary', { agentId }) as ApiResponse<GatewayUsageSummary>
    if (!r.success) throw new Error(r.error || '查询用量失败')
    return r.data!
  },
  async agentMatrix(): Promise<GatewayAgentStatus[]> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:agentMatrix') as ApiResponse<GatewayAgentStatus[]>
    if (!r.success) throw new Error(r.error || '读取接入矩阵失败')
    return r.data!
  },
  // —— G1 接入面板 ——
  async snippet(agentId: string): Promise<{ key: string; port: number; snippet: string }> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:snippet', { agentId }) as ApiResponse<{ key: string; port: number; snippet: string }>
    if (!r.success) throw new Error(r.error || '生成接入片段失败')
    return r.data!
  },
  async connectClaude(): Promise<{ ok: boolean; key: string; port: number; settingsPath: string; backupPath: string | null }> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:connectClaude') as ApiResponse<{ ok: boolean; key: string; port: number; settingsPath: string; backupPath: string | null }>
    if (!r.success) throw new Error(r.error || '接入失败')
    return r.data!
  },
  async revert(backupPath: string, targetPath: string): Promise<void> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:revert', { backupPath, targetPath }) as ApiResponse<void>
    if (!r.success) throw new Error(r.error || '回退失败')
  },
  async listBackups(agentId: string): Promise<Array<{ path: string; time: string }>> {
    checkElectron()
    const r = await getElectronAPI().invoke('gateway:listBackups', { agentId }) as ApiResponse<Array<{ path: string; time: string }>>
    if (!r.success) throw new Error(r.error || '读取备份失败')
    return r.data!
  },
}

/**
 * 已知 AI Agent 的 Skill 安装信息（从主进程返回）
 */
export interface AgentConfigFileInfo {
  label: string
  relativePath: string
  absolutePath: string
  exists: boolean
}

export interface InstallableAgentInfo {
  custom?: boolean
  id: string
  name: string
  parent: string
  skillsSubdir: string
  parentPath: string
  skillsPath: string
  installed: boolean
  skillsDirExists: boolean
  configFiles?: AgentConfigFileInfo[]
}

export interface RemoteDiscoveredSkill {
  rootPath: string
  name: string
  description: string
  skillMd: string
  fileCount: number
}

export interface RemoteSkillPreview {
  source: {
    display: string
    owner: string
    repo: string
    ref: string | null
    subpath: string | null
    skillHint: string | null
    cliEquivalent: string
  }
  commitSha: string | null
  defaultBranch: string | null
  skills: RemoteDiscoveredSkill[]
  cliEquivalent: string
}

export interface RemoteInstallResultItem {
  status: 'created' | 'updated' | 'skipped' | 'failed'
  name: string
  rootPath: string
  id?: string
  error?: string
  cliEquivalent?: string
}

export interface RemoteSkillInstallPayload {
  results: RemoteInstallResultItem[]
  cliEquivalent: string
  commitSha: string | null
}

// ==================== SubAgent API ====================

export const subAgentAPI = {
  /**
   * 创建 SubAgent（或新版本）
   */
  async create(input: CreateSubAgentInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建 SubAgent 失败')
    }
  },

  /**
   * 批量创建 SubAgent
   */
  async createBatch(inputs: CreateSubAgentInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建 SubAgent 失败')
    }
  },

  /**
   * 获取 SubAgent
   */
  async get(id: string): Promise<SubAgentMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:get', id) as ApiResponse<SubAgentMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取 SubAgent 失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有 SubAgents
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有 SubAgents 失败')
    }
    return result.data!
  },

  /**
   * 获取当前版本的 SubAgents
   */
  async getCurrent(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:getCurrent') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取当前版本 SubAgents 失败')
    }
    return result.data!
  },

  /**
   * 获取 SubAgent 的所有版本
   */
  async getVersions(subAgentId: string): Promise<SubAgentVersion[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:getVersions', subAgentId) as ApiResponse<SubAgentVersion[]>
    if (!result.success) {
      throw new Error(result.error || '获取 SubAgent 版本失败')
    }
    return result.data!
  },

  /**
   * 更新 SubAgent
   */
  async update(id: string, input: UpdateSubAgentInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新 SubAgent 失败')
    }
  },

  /**
   * 设置某个版本为当前版本
   */
  async setCurrentVersion(subAgentId: string, versionId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:setCurrentVersion', subAgentId, versionId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '设置当前版本失败')
    }
  },

  /**
   * 删除 SubAgent（单个版本）
   */
  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:delete', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 SubAgent 失败')
    }
  },

  /**
   * 删除 SubAgent 的所有版本
   */
  async deleteAllVersions(subAgentId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:deleteAllVersions', subAgentId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 SubAgent 所有版本失败')
    }
  },

  /**
   * 批量删除 SubAgent
   */
  async deleteBatch(ids: string[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:deleteBatch', ids) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除 SubAgent 失败')
    }
  },

  /**
   * 搜索 SubAgents
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索 SubAgents 失败')
    }
    return result.data!
  },

  /**
   * 获取 SubAgents 数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:subAgent:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取 SubAgents 数量失败')
    }
    return result.data!
  },

  /**
   * 导出 SubAgent 为文件夹 (AGENT.md 标准结构)
   * @returns 导出的目录路径，如果用户取消则返回 null
   */
  async exportToFolder(args: {
    folderName: string
    files: Array<{ filename: string; content: string }>
  }): Promise<string | null> {
    checkElectron()

    // 1. 选择目录
    const dirResult = await getElectronAPI().invoke('dialog:selectDirectory') as ApiResponse<string | null>
    if (!dirResult.success) {
      throw new Error(dirResult.error || '选择目录失败')
    }
    if (!dirResult.data) {
      return null // 用户取消
    }

    // 2. 写入文件
    const exportResult = await getElectronAPI().invoke('subAgent:exportToFolder', {
      targetDir: dirResult.data,
      folderName: args.folderName,
      files: args.files,
    }) as ApiResponse<string>
    if (!exportResult.success) {
      throw new Error(exportResult.error || '导出失败')
    }

    return exportResult.data!
  },
}

// ==================== Agent Team API ====================

export const agentTeamAPI = {
  /**
   * 创建 Agent Team（或新版本）
   */
  async create(input: CreateAgentTeamInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:create', input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '创建 Agent Team 失败')
    }
  },

  /**
   * 批量创建 Agent Team
   */
  async createBatch(inputs: CreateAgentTeamInput[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:createBatch', inputs) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量创建 Agent Team 失败')
    }
  },

  /**
   * 获取 Agent Team
   */
  async get(id: string): Promise<AgentTeamMetadata | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:get', id) as ApiResponse<AgentTeamMetadata | null>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Team 失败')
    }
    return result.data ?? null
  },

  /**
   * 获取所有 Agent Teams
   */
  async getAll(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:getAll') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取所有 Agent Teams 失败')
    }
    return result.data!
  },

  /**
   * 获取当前版本的 Agent Teams
   */
  async getCurrent(): Promise<GetResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:getCurrent') as ApiResponse<GetResult>
    if (!result.success) {
      throw new Error(result.error || '获取当前版本 Agent Teams 失败')
    }
    return result.data!
  },

  /**
   * 获取 Agent Team 的所有版本
   */
  async getVersions(teamId: string): Promise<AgentTeamVersion[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:getVersions', teamId) as ApiResponse<AgentTeamVersion[]>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Team 版本失败')
    }
    return result.data!
  },

  /**
   * 更新 Agent Team
   */
  async update(id: string, input: UpdateAgentTeamInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:update', id, input) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '更新 Agent Team 失败')
    }
  },

  /**
   * 设置某个版本为当前版本
   */
  async setCurrentVersion(teamId: string, versionId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:setCurrentVersion', teamId, versionId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '设置当前版本失败')
    }
  },

  /**
   * 删除 Agent Team（单个版本）
   */
  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:delete', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 Agent Team 失败')
    }
  },

  /**
   * 删除 Agent Team 的所有版本
   */
  async deleteAllVersions(teamId: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:deleteAllVersions', teamId) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '删除 Agent Team 所有版本失败')
    }
  },

  /**
   * 批量删除 Agent Team
   */
  async deleteBatch(ids: string[]): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:deleteBatch', ids) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '批量删除 Agent Team 失败')
    }
  },

  /**
   * 搜索 Agent Teams
   */
  async search(options: QueryOptions): Promise<QueryResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:search', options) as ApiResponse<QueryResult>
    if (!result.success) {
      throw new Error(result.error || '搜索 Agent Teams 失败')
    }
    return result.data!
  },

  /**
   * 获取 Agent Teams 数量
   */
  async count(): Promise<number> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:agentTeam:count') as ApiResponse<number>
    if (!result.success) {
      throw new Error(result.error || '获取 Agent Teams 数量失败')
    }
    return result.data!
  },

  /**
   * 导出 Agent Team 为文件夹 (TEAM.md 标准结构)
   */
  async exportToFolder(args: {
    folderName: string
    files: Array<{ filename: string; content: string }>
  }): Promise<string | null> {
    checkElectron()

    const dirResult = await getElectronAPI().invoke('dialog:selectDirectory') as ApiResponse<string | null>
    if (!dirResult.success) {
      throw new Error(dirResult.error || '选择目录失败')
    }
    if (!dirResult.data) {
      return null
    }

    const exportResult = await getElectronAPI().invoke('agentTeam:exportToFolder', {
      targetDir: dirResult.data,
      folderName: args.folderName,
      files: args.files,
    }) as ApiResponse<string>
    if (!exportResult.success) {
      throw new Error(exportResult.error || '导出失败')
    }

    return exportResult.data!
  },
}

// ==================== Organization API ====================

export interface OrganizationData {
  currentOrg: UserOrganization | null
  invitations: OrgInvitation[]
  sentInvites: OrgInvitation[]
}

export const orgAPI = {
  /**
   * 获取组织数据（当前组织、邀请等）
   */
  async getData(): Promise<OrganizationData> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:getData') as ApiResponse<OrganizationData>
    if (!result.success) {
      throw new Error(result.error || '获取组织数据失败')
    }
    return result.data!
  },

  /**
   * 设置当前组织（加入组织时调用）
   */
  async setCurrentOrg(org: UserOrganization | null): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:setCurrent', org) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '设置组织失败')
    }
  },

  /**
   * 退出当前组织
   */
  async leaveOrg(): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:leave') as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '退出组织失败')
    }
  },

  /**
   * 发送邀请
   */
  async sendInvite(invitation: OrgInvitation): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:invite:send', invitation) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '发送邀请失败')
    }
  },

  /**
   * 接收邀请（Mock：模拟收到邀请）
   */
  async receiveInvite(invitation: OrgInvitation): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:invite:receive', invitation) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '接收邀请失败')
    }
  },

  /**
   * 接受/拒绝邀请
   */
  async respondInvite(id: string, status: 'accepted' | 'declined'): Promise<OrgInvitation | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('org:invite:respond', id, status) as ApiResponse<OrgInvitation | null>
    if (!result.success) {
      throw new Error(result.error || '处理邀请失败')
    }
    return result.data || null
  },
}

// ==================== Market Registry API ====================

export interface MarketFetchOptions {
  query?: string
  category?: string
  page?: number
  pageSize?: number
  forceRefresh?: boolean
}

export interface MarketFetchResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  cached: boolean
}

export const marketRegistryAPI = {
  /**
   * 获取 Registry Skills
   */
  async fetchSkills(options?: MarketFetchOptions): Promise<MarketFetchResult<RegistrySkill>> {
    checkElectron()
    const result = await getElectronAPI().invoke('market:fetchSkills', options) as ApiResponse<MarketFetchResult<RegistrySkill>>
    if (!result.success) {
      throw new Error(result.error || '获取 Skills 失败')
    }
    return result.data!
  },

  /**
   * 获取 Registry Agents
   */
  async fetchAgents(options?: MarketFetchOptions): Promise<MarketFetchResult<RegistryAgent>> {
    checkElectron()
    const result = await getElectronAPI().invoke('market:fetchAgents', options) as ApiResponse<MarketFetchResult<RegistryAgent>>
    if (!result.success) {
      throw new Error(result.error || '获取 Agents 失败')
    }
    return result.data!
  },

  /**
   * 获取详情（README）
   */
  async getDetail(repoUrl: string): Promise<{ readme: string } | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('market:getDetail', repoUrl) as ApiResponse<{ readme: string } | null>
    if (!result.success) {
      throw new Error(result.error || '获取详情失败')
    }
    return result.data ?? null
  },

  /**
   * 刷新缓存
   */
  async refresh(): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('market:refresh') as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '刷新缓存失败')
    }
  },
}

// ==================== Discovery / Gallery API ====================

export interface GalleryItem {
  id: string
  titleZh: string
  titleEn: string
  descZh: string
  descEn: string
  content: string
  category: string
  tags: string[]
  accent: string
  author: string
  uses: number
  rating: number
  difficulty: string
  platforms: string[]
  createdAt: string
  source: string
  type: string
}

export interface GalleryItemsResponse {
  data: GalleryItem[]
  total: number
  categoryCounts?: Record<string, number>
}

export const discoveryAPI = {
  async fetchGalleryItems(params?: {
    q?: string
    category?: string
    sort?: 'popular' | 'newest' | 'rating'
  }): Promise<GalleryItemsResponse> {
    checkElectron()
    const result = await getElectronAPI().invoke('discovery:gallery:items', params) as ApiResponse<GalleryItemsResponse>
    if (!result.success) {
      throw new Error(result.error || '获取 Gallery 数据失败')
    }
    return result.data!
  },

  async fetchGalleryPrompts(params?: {
    limit?: number
    offset?: number
  }): Promise<{ data: Record<string, unknown>[]; total: number }> {
    checkElectron()
    const result = await getElectronAPI().invoke('discovery:gallery:prompts', params) as ApiResponse<{ data: Record<string, unknown>[]; total: number }>
    if (!result.success) {
      throw new Error(result.error || '获取公开 Prompts 失败')
    }
    return result.data!
  },

  async fetchGallerySkills(params?: {
    limit?: number
    offset?: number
  }): Promise<{ data: Record<string, unknown>[]; total: number }> {
    checkElectron()
    const result = await getElectronAPI().invoke('discovery:gallery:skills', params) as ApiResponse<{ data: Record<string, unknown>[]; total: number }>
    if (!result.success) {
      throw new Error(result.error || '获取公开 Skills 失败')
    }
    return result.data!
  },
}

// ==================== CLI API ====================

export interface CLIInstallOptions {
  command: string
  name: string
  registryId?: string
}

export interface CLIInstallResult {
  success: boolean
  installPath?: string
  error?: string
}

export const cliAPI = {
  /**
   * 安装 skill
   */
  async install(options: CLIInstallOptions): Promise<CLIInstallResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('cli:install', options) as ApiResponse<CLIInstallResult>
    if (!result.success) {
      throw new Error(result.error || '安装失败')
    }
    return result.data!
  },

  /**
   * 卸载 skill
   */
  async uninstall(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('cli:uninstall', id) as ApiResponse
    if (!result.success) {
      throw new Error(result.error || '卸载失败')
    }
  },

  /**
   * 列出已安装的 skills
   */
  async list(): Promise<InstalledSkill[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('cli:list') as ApiResponse<InstalledSkill[]>
    if (!result.success) {
      throw new Error(result.error || '获取已安装列表失败')
    }
    return result.data || []
  },

  /**
   * 扫描并列出已安装的 skills
   */
  async scan(): Promise<InstalledSkill[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('cli:scan') as ApiResponse<InstalledSkill[]>
    if (!result.success) {
      throw new Error(result.error || '扫描失败')
    }
    return result.data || []
  },

  /**
   * 监听 CLI 输出
   */
  onOutput(callback: (data: { type: 'stdout' | 'stderr' | 'status'; message: string }) => void): void {
    if (isElectron()) {
      getElectronAPI().on('cli:output', callback)
    }
  },

  /**
   * 移除 CLI 输出监听
   */
  removeOutputListener(callback: (...args: unknown[]) => void): void {
    if (isElectron()) {
      getElectronAPI().removeListener('cli:output', callback)
    }
  },
}

// ==================== Tag definitions API ====================

export const tagAPI = {
  async getAll(): Promise<TagDefinition[]> {
    checkElectron();
    const result = (await getElectronAPI().invoke("seekdb:tag:getAll")) as ApiResponse<TagDefinition[]>;
    if (!result.success) throw new Error(result.error || "获取标签失败");
    return result.data || [];
  },

  async create(name: string, color?: string, dimension?: string): Promise<TagDefinition> {
    checkElectron();
    const result = (await getElectronAPI().invoke("seekdb:tag:create", name, color, dimension)) as ApiResponse<TagDefinition>;
    if (!result.success) throw new Error(result.error || "创建标签失败");
    return result.data!;
  },

  async update(id: string, input: { name?: string; color?: string; dimension?: string }): Promise<void> {
    checkElectron();
    const result = (await getElectronAPI().invoke("seekdb:tag:update", id, input)) as ApiResponse;
    if (!result.success) throw new Error(result.error || "更新标签失败");
  },

  async delete(id: string): Promise<void> {
    checkElectron();
    const result = (await getElectronAPI().invoke("seekdb:tag:delete", id)) as ApiResponse;
    if (!result.success) throw new Error(result.error || "删除标签失败");
  },
};

// ==================== Library API ====================

export interface CloudLibraryFolder {
  id: string
  name: string
  parent_id: string | null
  share_enabled?: boolean
  share_token?: string | null
}

export interface CloudLibraryItem {
  kind: 'prompt' | 'skill'
  id: string
  name: string
  accent: string
  description: string | null
  library_folder_id: string | null
  updated_at: string
}

export const libraryAPI = {
  async create(input: CreateLibraryInput): Promise<LibraryItem> {
    checkElectron()
    const id = `lib-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    const result = await getElectronAPI().invoke('seekdb:library:create', { ...input, id }) as ApiResponse<LibraryItem>
    if (!result.success) throw new Error(result.error || '创建库失败')
    return result.data!
  },

  async get(id: string): Promise<LibraryItem | null> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:get', id) as ApiResponse<LibraryItem | null>
    if (!result.success) throw new Error(result.error || '获取库失败')
    return result.data ?? null
  },

  async getAll(): Promise<LibraryItem[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:getAll') as ApiResponse<LibraryItem[]>
    if (!result.success) throw new Error(result.error || '获取库列表失败')
    return result.data || []
  },

  async update(id: string, input: UpdateLibraryInput): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:update', id, input) as ApiResponse
    if (!result.success) throw new Error(result.error || '更新库失败')
  },

  async delete(id: string): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:delete', id) as ApiResponse
    if (!result.success) throw new Error(result.error || '删除库失败')
  },

  async movePrompt(promptGroupId: string, libraryId: string | null): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:movePrompt', promptGroupId, libraryId) as ApiResponse
    if (!result.success) throw new Error(result.error || '移动提示词到库失败')
  },

  async moveSkill(skillGroupId: string, libraryId: string | null): Promise<void> {
    checkElectron()
    const result = await getElectronAPI().invoke('seekdb:library:moveSkill', skillGroupId, libraryId) as ApiResponse
    if (!result.success) throw new Error(result.error || '移动技能到库失败')
  },

  async listCloudFolders(): Promise<CloudLibraryFolder[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompthub:library:listCloudFolders') as ApiResponse<CloudLibraryFolder[]>
    return result.data ?? []
  },

  async listCloudItems(folderId: string | null): Promise<CloudLibraryItem[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompthub:library:listCloudItems', folderId) as ApiResponse<CloudLibraryItem[]>
    return result.data ?? []
  },
}

// ==================== 分发矩阵（工具 × Agent） ====================

export interface DistributionRow {
  id: string
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: string
  sourceRef: string
  backupDir: string | null
  toolType: string
  version: string
  checksum: string
  targetScope: string
  lastCheckedAt: string | null
  installedAt: string
  updatedAt: string
  removedAt: string | null
  /** v9 体检状态：'' 未校验 / clean / drifted / missing */
  driftState?: string
  dirExists: boolean
}

export interface ReconcileDistributionResult {
  agentsScanned: number
  dirsScanned: number
  registered: number
  alreadyTracked: number
  skipped: number
}

export interface VerifyDistributionDetail {
  id: string
  agentId: string
  folderName: string
  skillDir: string
  expected: string
  actual: string
  state: 'drifted' | 'missing'
}

export interface VerifyDistributionResult {
  checked: number
  clean: number
  drifted: number
  missing: number
  unbaselined: number
  details: VerifyDistributionDetail[]
  verifiedAt: string
}

// ==================== Skill Path Sync API ====================

export interface PathSyncResult {
  scannedFiles: number
  imported: number
  skippedUnchanged: number
  errors: string[]
}

export const skillPathSyncAPI = {
  /**
   * 手动触发 skill 路径扫描同步（包含自定义路径 + 已知 plugin cache 目录）
   */
  async syncPaths(): Promise<PathSyncResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('skills:syncPaths') as ApiResponse<PathSyncResult>
    if (!result.success) throw new Error(result.error || 'Skill 路径扫描失败')
    return result.data!
  },

  /**
   * 获取本机已存在的内置 skill 路径列表
   */
  async getKnownPaths(): Promise<string[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('skills:getKnownPaths') as ApiResponse<string[]>
    if (!result.success) throw new Error(result.error || '获取内置路径失败')
    return result.data || []
  },
}

// ==================== Prompt Path Sync API ====================

export const promptPathSyncAPI = {
  /**
   * 手动触发 prompt 路径扫描同步（包含自定义路径 + 已知规则目录）
   */
  async syncPaths(): Promise<PathSyncResult> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompts:syncPaths') as ApiResponse<PathSyncResult>
    if (!result.success) throw new Error(result.error || 'Prompt 路径扫描失败')
    return result.data!
  },

  /**
   * 获取本机已存在的内置 prompt 规则路径列表
   */
  async getKnownPaths(): Promise<string[]> {
    checkElectron()
    const result = await getElectronAPI().invoke('prompts:getKnownPaths') as ApiResponse<string[]>
    if (!result.success) throw new Error(result.error || '获取内置 Prompt 路径失败')
    return result.data || []
  },
}

// ==================== AI API ====================

export interface AIPolishParams {
  content: string
  title?: string
  description?: string
  tags?: string[]
  category?: string
}

export const aiAPI = {
  /**
   * AI 润色 Prompt 内容
   */
  async polish(params: AIPolishParams): Promise<string> {
    checkElectron()
    const result = await getElectronAPI().invoke('ai:polish', params) as ApiResponse<string>
    if (!result.success) {
      throw new Error(result.error || 'AI 润色失败')
    }
    return result.data!
  },
}

