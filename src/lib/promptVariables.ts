/**
 * Prompt 变量模板工具（渲染层事实源）。
 *
 * 主进程侧有同逻辑副本：electron/main/sqlitedb/promptVariables.ts
 * 修改本文件时必须同步该副本，scripts/prompt-variables-test.ts 会断言两端行为一致。
 *
 * 语法：`{{变量名}}`，变量名以字母/下划线/中文开头，可含数字/中横线/点/中文。
 * 约束（三端共用契约，见《PromptMan三端能力补充规划.md》批次 1）：
 * - 变量集是 content 的纯函数：保存时由服务层从 content 自动提取合并；
 * - 变量值不落库（语义搜索/版本快照不含变量值），仅填充时临时使用；
 * - 未提供的变量在填充结果中保留原文，便于二次填充。
 */

export interface PromptVariable {
  /** 变量名（提取自 {{name}}），prompt 内唯一 */
  name: string;
  /** 展示名（可选，手动设置的友好名称） */
  label?: string;
  /** 默认值（可选，填充面板预填） */
  defaultValue?: string;
  /** 是否必填（默认 true） */
  required?: boolean;
}

/** 提取正则：负向断言排除三花括号（{{{x}}} 视为代码示例，不提取） */
export const PROMPT_VAR_PATTERN =
  /(?<!\{)\{\{\s*([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5.-]*)\s*\}\}(?!\})/g;

/** 从 content 提取变量名，去重保序 */
export function extractVariables(content: string): string[] {
  if (!content) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const match of content.matchAll(PROMPT_VAR_PATTERN)) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

/** 安全解析 variables JSON 列（脏数据返回 []） */
export function parseVariablesMeta(json: unknown): PromptVariable[] {
  if (typeof json !== "string" || !json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (v): v is PromptVariable =>
          v && typeof v === "object" && typeof (v as PromptVariable).name === "string"
      )
      .map((v) => ({
        name: v.name,
        label: typeof v.label === "string" ? v.label : undefined,
        defaultValue: typeof v.defaultValue === "string" ? v.defaultValue : undefined,
        required: typeof v.required === "boolean" ? v.required : true,
      }));
  } catch {
    return [];
  }
}

/**
 * 合并策略：以新提取的变量名序列为准（变量集跟随 content），
 * 同名变量保留旧元数据（label/defaultValue/required），新增变量给默认元数据。
 */
export function mergeVariablesMeta(
  previous: PromptVariable[],
  names: string[]
): PromptVariable[] {
  const oldByName = new Map(previous.map((v) => [v.name, v]));
  return names.map(
    (name) =>
      oldByName.get(name) ?? { name, required: true }
  );
}

/** 用给定值填充模板；未提供的变量保留原文 */
export function fillTemplate(
  content: string,
  values: Record<string, string>
): string {
  if (!content) return content || "";
  return content.replace(PROMPT_VAR_PATTERN, (whole, name: string) => {
    const v = values[name];
    return typeof v === "string" && v.length > 0 ? v : whole;
  });
}
