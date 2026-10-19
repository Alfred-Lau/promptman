/**
 * Prompt 变量模板工具（主进程版，写库时兜底提取的唯一事实源）。
 *
 * 与渲染层 src/lib/promptVariables.ts 为同逻辑副本——主进程不 import src/，
 * 两处必须同步维护；scripts/prompt-variables-test.ts 断言两端行为一致。
 */

export interface PromptVariable {
  name: string;
  label?: string;
  defaultValue?: string;
  required?: boolean;
}

export const PROMPT_VAR_PATTERN =
  /(?<!\{)\{\{\s*([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5.-]*)\s*\}\}(?!\})/g;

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

export function mergeVariablesMeta(
  previous: PromptVariable[],
  names: string[]
): PromptVariable[] {
  const oldByName = new Map(previous.map((v) => [v.name, v]));
  return names.map((name) => oldByName.get(name) ?? { name, required: true });
}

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
