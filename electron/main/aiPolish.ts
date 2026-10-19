/**
 * AI 润色共享逻辑：供 IPC（ai:polish）与扩展本地 HTTP 服务（POST /api/ai/polish）共用。
 * 从 ipc.ts 抽出，行为保持一致：读取用户 AI 设置，按 provider 分流调用，返回润色后的 prompt。
 */
import { appendIPCApiLog } from "./appErrorLog";
import {
  resolveEffectiveAiProvider,
  resolveEffectiveModel,
  resolveOpenAiCompatibleBaseUrl,
} from "./aiProviderModels";
import { store } from "./store";

export interface PolishPromptParams {
  content: string;
  title?: string;
  description?: string;
  tags?: string[];
  category?: string;
}

export type PolishPromptResult =
  | { success: true; data: string }
  | { success: false; error: string };

const POLISH_SYSTEM_PROMPT = `你是一个专业的 Prompt 工程师，精通提示词最佳实践。请根据用户提供的原始 prompt 内容及其上下文信息，对 prompt 进行优化润色。

优化要求：
1. **明确性**：确保指令清晰、无歧义，大模型能准确理解意图
2. **结构化**：使用清晰的结构，如角色定义、任务说明、输出格式、约束条件等
3. **完整性**：补充必要的上下文、示例或边界条件
4. **专业性**：使用准确的专业术语，避免模糊表达
5. **可操作性**：确保大模型可以直接执行，而不需要额外猜测
6. **符合上下文**：确保润色后的内容与标题、描述、分类、标签保持一致

只返回润色后的 prompt 内容本身，不要添加任何解释或前缀。`;

/** 润色一条 Prompt：内部读取设置中的 AI 配置，未配置返回 AI_API_KEY_MISSING。 */
export async function polishPrompt(params: PolishPromptParams): Promise<PolishPromptResult> {
  try {
    const settings = await store.getSettings();
    const aiConfig = settings.ai;

    if (!aiConfig || !aiConfig.apiKey) {
      return {
        success: false,
        error: "AI_API_KEY_MISSING",
      };
    }

    const { content, title, description, tags, category } = params;

    const contextParts: string[] = [];
    if (title) contextParts.push(`标题：${title}`);
    if (description) contextParts.push(`描述：${description}`);
    if (category) contextParts.push(`分类：${category}`);
    if (tags && tags.length > 0)
      contextParts.push(`标签：${tags.join("、")}`);

    const userMessage = contextParts.length > 0
      ? `上下文信息：\n${contextParts.join("\n")}\n\n原始 Prompt 内容：\n${content}`
      : `原始 Prompt 内容：\n${content}`;

    const provider = resolveEffectiveAiProvider(aiConfig);
    const model = resolveEffectiveModel(provider, aiConfig.model);
    const baseUrl =
      provider === "anthropic"
        ? "https://api.anthropic.com"
        : resolveOpenAiCompatibleBaseUrl({
            provider,
            customBaseUrl: aiConfig.baseUrl,
            bailianCodingRegion: aiConfig.bailianCodingRegion,
          });

    let polishedContent: string;

    if (provider === "anthropic") {
      // Anthropic API
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/v1/messages`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": aiConfig.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            system: POLISH_SYSTEM_PROMPT,
            messages: [{ role: "user", content: userMessage }],
          }),
        });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        appendIPCApiLog(`[ai:polish] anthropic POST /v1/messages fetch error: ${m}`);
        throw e;
      }

      if (!response.ok) {
        let userFacing = `Anthropic API 错误: ${response.status}`;
        try {
          const err = (await response.json()) as { error?: { message?: string } };
          if (err.error?.message) userFacing = err.error.message;
        } catch {
          // 非 JSON 错误体
        }
        appendIPCApiLog(
          `[ai:polish] anthropic POST /v1/messages HTTP ${response.status} ${userFacing}`,
        );
        throw new Error(userFacing);
      }

      const data = (await response.json()) as {
        content: Array<{ type: string; text: string }>;
      };
      polishedContent = data.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("");
    } else {
      // OpenAI 兼容 API（含自定义端点）
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${aiConfig.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: POLISH_SYSTEM_PROMPT },
              { role: "user", content: userMessage },
            ],
            max_tokens: 4096,
            temperature: 0.7,
          }),
        });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        appendIPCApiLog(
          `[ai:polish] openai-compatible POST ${baseUrl}/v1/chat/completions fetch error: ${m}`,
        );
        throw e;
      }

      if (!response.ok) {
        let userFacing = `OpenAI API 错误: ${response.status}`;
        try {
          const err = (await response.json()) as {
            error?: { message?: string };
          };
          if (err.error?.message) userFacing = err.error.message;
        } catch {
          // 非 JSON 错误体
        }
        appendIPCApiLog(
          `[ai:polish] openai-compatible POST ${baseUrl}/v1/chat/completions HTTP ${response.status} ${userFacing}`,
        );
        throw new Error(userFacing);
      }

      const data = (await response.json()) as {
        choices: Array<{ message: { content: string } }>;
      };
      polishedContent = data.choices[0]?.message?.content || "";
    }

    return { success: true, data: polishedContent.trim() };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "AI 润色失败";
    return { success: false, error: msg };
  }
}

const RULES_SYSTEM_PROMPT = `你是一个专业的 AI Agent 行为规则（Rules）工程师。用户会给出一个 AI 编程助手/Agent 的规则文件内容（如 CLAUDE.md、AGENTS.md、GEMINI.md）。

请优化这份规则文件：
1. **行为指令清晰**：让每条规则明确、无歧义、可执行
2. **结构化**：用 Markdown 组织，分主题小节、使用列表
3. **去冗增实**：删除重复/空话，补充缺失的关键边界与约束
4. **术语准确**：保持原有命名与约定，不要擅自改名
5. **语言一致**：保持原文语言（中文或英文），不要混用

只返回优化后的完整规则文本（Markdown 纯文本），不要添加任何解释、前言、标题包装或 JSON 包裹。`;

/** 优化一份 Agent 规则文件：返回优化后的规则文本（未落盘，由前端交给用户确认后写入）。 */
export async function polishRulesFile(params: {
  content: string
  agentName: string
  language?: string
}): Promise<PolishPromptResult> {
  try {
    const settings = await store.getSettings();
    const aiConfig = settings.ai;
    if (!aiConfig || !aiConfig.apiKey) {
      return { success: false, error: "AI_API_KEY_MISSING" };
    }

    const provider = resolveEffectiveAiProvider(aiConfig);
    const model = resolveEffectiveModel(provider, aiConfig.model);
    const baseUrl =
      provider === "anthropic"
        ? "https://api.anthropic.com"
        : resolveOpenAiCompatibleBaseUrl({
            provider,
            customBaseUrl: aiConfig.baseUrl,
            bailianCodingRegion: aiConfig.bailianCodingRegion,
          });

    const userMessage = `Agent 名称：${params.agentName || "未知"}\n\n规则文件内容：\n${params.content}`;

    let polishedContent: string;

    if (provider === "anthropic") {
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/v1/messages`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": aiConfig.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            system: RULES_SYSTEM_PROMPT,
            messages: [{ role: "user", content: userMessage }],
          }),
        });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        appendIPCApiLog(`[ai:polishRules] anthropic POST fetch error: ${m}`);
        throw e;
      }
      if (!response.ok) {
        let userFacing = `Anthropic API 错误: ${response.status}`;
        try {
          const err = (await response.json()) as { error?: { message?: string } };
          if (err.error?.message) userFacing = err.error.message;
        } catch {
          // 非 JSON 错误体
        }
        appendIPCApiLog(`[ai:polishRules] anthropic POST HTTP ${response.status}`);
        throw new Error(userFacing);
      }
      const data = (await response.json()) as { content: Array<{ type: string; text: string }> };
      polishedContent = data.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("");
    } else {
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${aiConfig.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: RULES_SYSTEM_PROMPT },
              { role: "user", content: userMessage },
            ],
            max_tokens: 4096,
            temperature: 0.3,
          }),
        });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        appendIPCApiLog(`[ai:polishRules] openai-compatible POST fetch error: ${m}`);
        throw e;
      }
      if (!response.ok) {
        let userFacing = `OpenAI API 错误: ${response.status}`;
        try {
          const err = (await response.json()) as { error?: { message?: string } };
          if (err.error?.message) userFacing = err.error.message;
        } catch {
          // 非 JSON 错误体
        }
        appendIPCApiLog(`[ai:polishRules] openai-compatible POST HTTP ${response.status}`);
        throw new Error(userFacing);
      }
      const data = (await response.json()) as { choices: Array<{ message: { content: string } }> };
      polishedContent = data.choices[0]?.message?.content || "";
    }

    return { success: true, data: polishedContent.trim() };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "规则优化失败";
    return { success: false, error: msg };
  }
}
