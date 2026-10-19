/**
 * 云端 / 桌面同步字段声明表（桌面端副本）。
 *
 * 与云端 `prompthub-website/app/lib/skill-sync-fields.ts` 的 SKILL_SYNC_FIELD_NAMES_V2
 * 通过契约测试 `skill-sync-contract-test.ts` 对齐；两端漂移会导致该测试失败。
 *
 * v2 硬规则：**缺省 = 不覆盖**。老客户端一次 sync 不许清空服务端字段。
 * - `wire`：线上传输字段名（snake_case）
 * - `since`：该字段从协议 v 几开始；声明 ≠ 必推（如 pinned 本地暂无对应列，默认不推）
 *
 * 新增字段时：先升云端声明表与 protocol.ts，再同步本文件，保持 since 单调递增。
 */

export interface SkillSyncField {
  wire: string;
  since: number;
}

export const SKILL_SYNC_FIELDS: readonly SkillSyncField[] = [
  { wire: 'name', since: 1 },
  { wire: 'description', since: 1 },
  { wire: 'version', since: 1 },
  { wire: 'accent', since: 1 },
  { wire: 'skill_md', since: 1 },
  { wire: 'is_active', since: 1 },
  { wire: 'is_public', since: 1 },
  { wire: 'platforms', since: 1 },
  { wire: 'tags', since: 1 },
  { wire: 'client_updated_at', since: 1 },
  // v2：缺省 = 不覆盖；本地 agent_skills 暂无 pinned 列（is_starred 是本地语义），默认不推送
  { wire: 'pinned', since: 2 },
] as const;

/** 字段是否出现在本轮 payload 中（未传即不改）——与服务端 hasField 同语义。 */
export function hasSyncField(item: unknown, name: string): boolean {
  return typeof item === 'object' && item !== null && name in item;
}
