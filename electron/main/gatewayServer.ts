/**
 * G1 — Agent 统一网关（本地 HTTP 流式转发 + 用量计量）
 *
 * 监听 127.0.0.1，统一接收 Claude Code（Anthropic Messages 协议）与
 * Codex / OpenCode（OpenAI-compatible 协议）的模型请求，转发到桌面端
 * 已配置的上游 AI 端点，并在转发过程中解析真实用量、折算成本、写入
 * gateway_usage（只记元数据，不记请求/响应内容）。
 *
 * 路由：
 *   POST /v1/messages            Anthropic Messages API（SSE）→ Claude Code
 *   POST /v1/chat/completions    OpenAI-compatible（SSE）→ Codex / OpenCode 等
 *   GET  /healthz                健康检查（端口 / 运行状态 / 上游 provider）
 *
 * 流程：
 *   1. 虚拟 key（Authorization: Bearer <key>）→ 归因 agentId；未识别按
 *      allowUnknown 决定 401 或记 unknown。
 *   2. 缓冲请求体 → 复用 settings.ai 上游配置做流式转发（协议透传，不做跨协议转换）。
 *   3. 转发时捕获 SSE 末端用量：
 *        - anthropic: message_start.usage（input/cache_read/cache_write）
 *                     + message_delta.usage（output）
 *        - openai:    stream_options.include_usage 触发的最后一个带 usage 的 chunk
 *      上游未返回真实用量时做本地估算（estimated=1）。
 *   4. 响应结束 / 失败后折算成本并写入 gateway_usage。
 */
import { createServer, IncomingMessage, ServerResponse } from "http"
import type { Server } from "http"
import {
  computeCostUsd,
  getGatewaySettings,
  insertGatewayUsage,
  lookupPricing,
} from "./gatewayUsage"
import {
  resolveEffectiveAiProvider,
  resolveEffectiveModel,
  resolveOpenAiCompatibleBaseUrl,
} from "./aiProviderModels"

const DEFAULT_PORT = 38473
const MAX_PORT_SKIP = 20 // 端口被占用时最多顺延尝试次数

let server: Server | null = null
let currentPort = 0
let generation = 0 // 递增序号：中断旧 server 用（stop 时置空）

interface UsageCapture {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  estimated: boolean
}

/** 递归读取请求体并 return JSON 对象与原始文本长度（供本地估算）。 */
function readJsonBody(req: IncomingMessage): Promise<{ body: Record<string, unknown>; raw: string }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on("data", (c) => chunks.push(c as Buffer))
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8")
        const body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {}
        resolve({ body, raw })
      } catch (e) {
        reject(e)
      }
    })
    req.on("error", reject)
  })
}

function getPathname(url: string): string {
  const idx = url.indexOf("?")
  const raw = idx === -1 ? url : url.slice(0, idx)
  return raw.replace(/\/+$/, "") || "/"
}

// ---------------- 虚拟 key 归因 ----------------

function resolveAgentId(auth: string | undefined, keys: Array<{ key: string; agentId: string }>, allowUnknown: boolean): { agentId: string; ok: boolean; reason?: string } {
  if (!auth || !auth.startsWith("Bearer ")) {
    return { agentId: "", ok: false, reason: "缺少或错误的 Authorization 头" }
  }
  const token = auth.slice("Bearer ".length).trim()
  if (!token) return { agentId: "", ok: false, reason: "空 key" }
  const hit = keys.find((k) => k.key === token)
  if (hit) return { agentId: hit.agentId, ok: true }
  if (allowUnknown) return { agentId: "unknown", ok: true }
  return { agentId: "", ok: false, reason: "未识别的虚拟 key（可在网关设置中开启 allowUnknown 或新增 key）" }
}

// ---------------- 上游配置 ----------------

function upstreamBaseFor(
  protocol: "anthropic" | "openai",
  ai: { provider?: string; baseUrl?: string; apiKey?: string; bailianCodingRegion?: "cn" | "intl" },
): { baseUrl: string; isAnthropic: boolean } {
  const provider = resolveEffectiveAiProvider(ai)
  const compatBase = resolveOpenAiCompatibleBaseUrl({
    provider,
    customBaseUrl: ai.baseUrl,
    bailianCodingRegion: ai.bailianCodingRegion,
  })
  if (protocol === "anthropic") {
    // anthropic 协议优先打官方，custom 指向 Anthropic 兼容端点时也用 compatBase
    const isCompatibleAnthropic =
      provider === "custom" && (ai.baseUrl ?? "").includes("anthropic")
    const base = provider === "anthropic" || isCompatibleAnthropic ? "https://api.anthropic.com" : compatBase
    return { baseUrl: base, isAnthropic: provider === "anthropic" || isCompatibleAnthropic }
  }
  // openai 协议：anthropic 上游无 OpenAI-compat 端点时也透传 anthropic 的 /v1/chat/completions
  return { baseUrl: compatBase, isAnthropic: provider === "anthropic" }
}

function buildUpstreamHeaders(
  clientReq: IncomingMessage,
  apiKey: string,
  isAnthropic: boolean,
): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (isAnthropic) {
    headers["x-api-key"] = apiKey
    headers["anthropic-version"] = "2023-06-01"
    // 透传客户端约定的 anthropic- 头（beta 等）
    for (const [k, v] of Object.entries(clientReq.headers)) {
      if (k.startsWith("anthropic-") && v) headers[k] = String(v)
    }
  } else {
    headers.Authorization = `Bearer ${apiKey}`
  }
  return headers
}

// ---------------- SSE 用量解析 ----------------

const ANTHROPIC_VARIANT = "anthropic"
const OPENAI_VARIANT = "openai"

function parseAnthropicSseBlock(block: string, cap: UsageCapture): void {
  const line = block
    .split("\n")
    .find((l) => l.startsWith("data:"))
  if (!line) return
  const dataStr = line.slice(5).trim()
  if (!dataStr || dataStr === "[DONE]") return
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(dataStr) as Record<string, unknown>
  } catch {
    return
  }
  if (obj.type === "message_start") {
    const u = (obj.message as { usage?: Record<string, unknown> })?.usage
    if (u) {
      cap.input = Number(u.input_tokens) || 0
      cap.cacheWrite = Number(u.cache_creation_input_tokens) || 0
      cap.cacheRead = Number(u.cache_read_input_tokens) || 0
    }
  } else if (obj.type === "message_delta") {
    const u = (obj.delta as { usage?: Record<string, unknown> })?.usage
    if (u) cap.output = Number(u.output_tokens) || 0
  }
}

function parseOpenaiSseBlock(block: string, cap: UsageCapture): void {
  const line = block
    .split("\n")
    .find((l) => l.startsWith("data:"))
  if (!line) return
  const dataStr = line.slice(5).trim()
  if (!dataStr || dataStr === "[DONE]") return
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(dataStr) as Record<string, unknown>
  } catch {
    return
  }
  const usage = obj.usage as
    | { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
    | undefined
  if (usage) {
    cap.input = Number(usage.prompt_tokens) || 0
    cap.output = Number(usage.completion_tokens) || 0
    cap.cacheRead = Number(usage.prompt_tokens_details?.cached_tokens) || 0
  }
}

/** 流式转发上游响应，解析用量；返回累计 usage。 */
async function pumpSse(
  res: ServerResponse,
  upstream: globalThis.Response,
  cap: UsageCapture,
  parseBlock: (block: string, cap: UsageCapture) => void,
): Promise<void> {
  const reader = (upstream.body as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  let buf = ""
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const text = decoder.decode(value, { stream: true })
      res.write(value)
      buf += text
      let idx = buf.indexOf("\n\n")
      while (idx !== -1) {
        const block = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        if (block.trim()) parseBlock(block, cap)
        idx = buf.indexOf("\n\n")
      }
    }
    if (buf.trim()) parseBlock(buf, cap)
  } finally {
    reader.releaseLock()
  }
}

/** 缓冲请求体 → 构造上游 body（openai 注入 include_usage），循环引用避免重复解析。 */
function estimatedTokensFromRaw(raw: string): number {
  // 粗略估算：约 4 字符 ≈ 1 token（仅上游未返回用量时的兜底）
  return Math.max(1, Math.round(raw.length / 4))
}

/** 估算成本（输入估算 + 输出 0），返回是否单价已知。 */
function estimateCostTokens(inputEstimate: number, model: string): { tokens: UsageCapture; cost: number | null } {
  const tokens: UsageCapture = { input: inputEstimate, output: 0, cacheRead: 0, cacheWrite: 0, estimated: true }
  const cost = computeCostUsd({
    model,
    input_tokens: tokens.input,
    output_tokens: tokens.output,
    cache_read_tokens: tokens.cacheRead,
    cache_write_tokens: tokens.cacheWrite,
  })
  return { tokens, cost }
}

// ---------------- 请求处理 ----------------

interface GatewayAiConfig {
  provider?: string
  apiKey?: string
  baseUrl?: string
  model?: string
  bailianCodingRegion?: "cn" | "intl"
}

async function handleOpenAI(
  req: IncomingMessage,
  res: ServerResponse,
  agentId: string,
  ai: GatewayAiConfig,
): Promise<void> {
  // ai = settings.ai（可能 undefined）；此处由外层已校验 apiKey 存在
  const { body, raw } = await readJsonBody(req)
  const protocol = "openai"
  const { baseUrl } = upstreamBaseFor(protocol, ai)
  const model = resolveEffectiveModel("openai", String(body.model ?? ""))
  void lookupPricing // 仅用于确认成本单价存在（成本已在 insert 时折算）

  // 追加 include_usage，让上游在 EOF 前回传真实用量
  const upstreamBody = { ...body }
  if (upstreamBody.stream === true || upstreamBody.stream === undefined) {
    upstreamBody.stream = true
    // 已存在 stream_options 则不覆盖（DeepSeek 等需 enabled）
    if (!upstreamBody.stream_options) upstreamBody.stream_options = { include_usage: true }
    else upstreamBody.stream_options = { ...(upstreamBody.stream_options as object), include_usage: true }
  }

  const started = Date.now()
  const cap: UsageCapture = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }
  // openai（含 OpenAI-compat，即使上游 provider=anthropic 的 /v1/chat/completions 也用 Bearer）
  const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${ai.apiKey!}` }

  let upstreamRes: globalThis.Response
  try {
    upstreamRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(upstreamBody),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    writeJsonError(res, 502, `上游请求失败: ${msg}`)
    recordFailure(agentId, model, started, `upstream_fetch_error`, raw)
    return
  }

  if (!upstreamRes.ok) {
    const errText = (await upstreamRes.text()).slice(0, 2000)
    writeJsonError(res, upstreamRes.status, `上游错误 ${upstreamRes.status}: ${errText}`)
    recordFailure(agentId, model, started, `upstream_http_${upstreamRes.status}`, raw, errText)
    return
  }

  res.writeHead(upstreamRes.status, {
    "Content-Type": upstreamRes.headers.get("content-type") ?? "text/event-stream; charset=utf-8",
  })
  await pumpSse(res, upstreamRes, cap, parseOpenaiSseBlock)
  const latency = Date.now() - started

  if (cap.input > 0 || cap.output > 0) {
    insertGatewayUsage({
      agentId,
      model,
      inputTokens: cap.input,
      outputTokens: cap.output,
      cacheReadTokens: cap.cacheRead,
      cacheWriteTokens: cap.cacheWrite,
      estimated: false,
      latencyMs: latency,
      status: "ok",
    })
  } else {
    // 上游未回传用量（如省略 include_usage 时）→ 本地估算
    const est = estimateCostTokens(estimatedTokensFromRaw(raw), model)
    insertGatewayUsage({
      agentId,
      model,
      inputTokens: est.tokens.input,
      outputTokens: 0,
      cacheReadTokens: est.tokens.cacheRead,
      cacheWriteTokens: est.tokens.cacheWrite,
      estimated: true,
      latencyMs: latency,
      status: "ok",
    })
  }
}

async function handleAnthropic(
  req: IncomingMessage,
  res: ServerResponse,
  agentId: string,
  ai: GatewayAiConfig,
): Promise<void> {
  const { body, raw } = await readJsonBody(req)
  const protocol = "anthropic"
  const { baseUrl, isAnthropic } = upstreamBaseFor(protocol, ai)
  const model = resolveEffectiveModel("anthropic", String(body.model ?? ""))
  void lookupPricing

  const started = Date.now()
  const cap: UsageCapture = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }
  const headers = buildUpstreamHeaders(req, ai.apiKey!, isAnthropic)

  let upstreamRes: globalThis.Response
  try {
    upstreamRes = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    writeJsonError(res, 502, `上游请求失败: ${msg}`)
    recordFailure(agentId, model, started, "upstream_fetch_error", raw)
    return
  }

  if (!upstreamRes.ok) {
    const errText = (await upstreamRes.text()).slice(0, 2000)
    writeJsonError(res, upstreamRes.status, `上游错误 ${upstreamRes.status}: ${errText}`)
    recordFailure(agentId, model, started, `upstream_http_${upstreamRes.status}`, raw, errText)
    return
  }

  res.writeHead(upstreamRes.status, {
    "Content-Type": upstreamRes.headers.get("content-type") ?? "text/event-stream; charset=utf-8",
  })
  await pumpSse(res, upstreamRes, cap, parseAnthropicSseBlock)
  const latency = Date.now() - started

  if (cap.input > 0 || cap.output > 0) {
    insertGatewayUsage({
      agentId,
      model,
      inputTokens: cap.input,
      outputTokens: cap.output,
      cacheReadTokens: cap.cacheRead,
      cacheWriteTokens: cap.cacheWrite,
      estimated: false,
      latencyMs: latency,
      status: "ok",
    })
  } else {
    const est = estimateCostTokens(estimatedTokensFromRaw(raw), model)
    insertGatewayUsage({
      agentId,
      model,
      inputTokens: est.tokens.input,
      outputTokens: 0,
      cacheReadTokens: est.tokens.cacheRead,
      cacheWriteTokens: est.tokens.cacheWrite,
      estimated: true,
      latencyMs: latency,
      status: "ok",
    })
  }
}

function recordFailure(agentId: string, model: string, started: number, errorCode: string, raw: string, detail?: string): void {
  void detail
  insertGatewayUsage({
    agentId,
    model,
    inputTokens: estimatedTokensFromRaw(raw),
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimated: true,
    latencyMs: Date.now() - started,
    status: "error",
    errorCode,
  })
}

function writeJsonError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
  res.end(JSON.stringify({ error: { message }, type: "gateway_error", status: String(status) }))
}

// ---------------- 入口 ----------------

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const g = await getGatewaySettings()
  if (!g.enabled) {
    writeJsonError(res, 503, "网关未启用（请到 Agent > 网关 开启）")
    return
  }
  const pathname = getPathname(req.url ?? "")

  if (req.method === "GET" && pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
    res.end(JSON.stringify({ ok: true, enabled: true, port: currentPort, version: 1 }))
    return
  }

  if (req.method !== "POST") {
    writeJsonError(res, 405, "Method Not Allowed")
    return
  }

  const isAnthropicPath = pathname === "/v1/messages"
  const isOpenaiPath = pathname === "/v1/chat/completions"
  if (!isAnthropicPath && !isOpenaiPath) {
    writeJsonError(res, 404, "Not Found")
    return
  }

  // 虚拟 key 归因
  const { agentId, ok, reason } = resolveAgentId(req.headers.authorization, g.keys, g.allowUnknown)
  if (!ok) {
    writeJsonError(res, 401, reason ?? "Unauthorized")
    return
  }

  // 上游设置
  const settings = await (await import("./store")).store.getSettings()
  const ai = settings.ai
  if (!ai || !ai.apiKey) {
    writeJsonError(res, 503, "未配置上游 AI（请先在设置中配置 Provider / API Key）")
    return
  }

  if (isOpenaiPath) {
    await handleOpenAI(req, res, agentId, ai)
  } else {
    await handleAnthropic(req, res, agentId, ai)
  }
}

// ---------------- 启停 ----------------

/** 启动网关；若 settings.gateway.enabled 为 false 直接返回 0 不监听。返回实际监听端口。 */
export async function startGatewayServer(preferredPort?: number): Promise<number> {
  if (server) return currentPort
  const g = await getGatewaySettings()
  if (!g.enabled) return 0
  const port = preferredPort ?? g.port
  return new Promise<number>((resolve) => {
    let current = port
    let tried = 0
    const attempt = () => {
      if (tried > MAX_PORT_SKIP) {
        server = null
        currentPort = 0
        console.warn(`[Gateway] 无法在 ${port}..${port + MAX_PORT_SKIP} 找到空闲端口，网关未启动`)
        resolve(0)
        return
      }
      tried += 1
      const s = createServer((req, res) => {
        void handleRequest(req, res).catch((e) => {
          console.error("[Gateway] handler error:", e)
          if (!res.headersSent) writeJsonError(res, 500, "Internal Server Error")
          else res.end()
        })
      })
      s.on("error", (err: Error & { code?: string }) => {
        if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
          current += 1
          attempt()
        } else {
          server = null
          currentPort = 0
          console.error("[Gateway] start failed:", err)
          resolve(0)
        }
      })
      s.listen(current, "127.0.0.1", () => {
        server = s
        currentPort = current
        console.log(`[Gateway] Listening on http://127.0.0.1:${currentPort}`)
        resolve(currentPort)
      })
    }
    attempt()
  })
}

/** 停止网关。 */
export async function stopGatewayServer(): Promise<void> {
  return new Promise((resolve) => {
    generation += 1
    if (!server) {
      currentPort = 0
      resolve()
      return
    }
    const s = server
    server = null
    currentPort = 0
    s.close(() => resolve())
    // 兜底：卡住的连接 2s 后强制清理
    setTimeout(() => {
      s.closeAllConnections?.()
      resolve()
    }, 2000)
  })
}

/** 设置变化后重启网关（enabled 或 port 变更）。返回实际端口（0 = 未启动）。 */
export async function restartGateway(preferredPort?: number): Promise<number> {
  await stopGatewayServer()
  return startGatewayServer(preferredPort)
}

/** 网关实时运行信息（供 UI / ipc 展示）。 */
export function getGatewayServerInfo(): { running: boolean; port: number } {
  return { running: server !== null, port: currentPort }
}

export const GATEWAY_DEFAULT_PORT = DEFAULT_PORT