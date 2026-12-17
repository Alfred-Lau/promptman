#!/usr/bin/env node
'use strict';

/**
 * promptman —— PromptMan 桌面版 CLI(本地 Prompt / Skill 库访问)
 *
 * 通过 PromptMan 桌面应用的本地 HTTP API(http://127.0.0.1:38472,由
 * electron/main/extensionServer.ts 提供)访问本机提示词与 Agent Skills,
 * 不直连数据库。AI agent(Claude Code / Codex / 脚本)可直接调用。
 *
 * 用法:
 *   promptman health                          桌面应用是否运行(未运行默认尝试拉起并等待)
 *   promptman prompts list [--limit N] [--tag T]... [--library L]   当前提示词列表(默认 20 条)
 *   promptman prompts get <id>                单条提示词(含正文)
 *   promptman prompts search <query>          语义搜索提示词(默认 10 条)
 *   promptman prompts versions <id>           指定提示词的版本历史(<id> 为 promptId/版本组 id)
 *   promptman prompts use <id>                使用计数上报(uses +1,幂等)
 *   promptman prompts rollback <id> --to <v>  回滚到指定版本
 *   promptman skills list|get|search|versions|rollback ...   同上,资源为 Agent Skills
 *   promptman ai polish --content "文本"      调用桌面版已配置的 AI 润色 prompt
 *
 * 选项:
 *   --json         机器可读:原样输出 API 的 JSON 响应
 *   --no-launch    app 未运行时跳过自动拉起,直接报错退出
 *   --limit N      仅 list 生效,默认 20
 *   --tag T        仅 list 生效,按标签本地筛选(可重复,逗号分隔,多标签为「且」)
 *   --library L    仅 list 生效,按库本地筛选("默认" 表示未分组库)
 *   --to V         rollback 目标版本号
 *   --content / --content-file / --title / --description / --tags / --category   仅 ai polish 生效
 *   -v, --version  显示 CLI 版本
 *   环境变量 PROMPTMAN_API_URL 可覆盖 API 地址(默认 http://127.0.0.1:38472,本地开发/测试用)
 *
 * 鉴权:自动读取 ~/.promptman/cli-token 并附加 `Authorization: Bearer <token>`。
 *       token 由桌面版首次启动时生成(0600 权限);缺失时请先启动一次 PromptMan 桌面版。
 *
 * 退出码:0 成功 / 1 其他错误 / 3 app 未运行且拉起失败或超时 / 4 CLI token 缺失 / 5 API 401
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CLI_VERSION = (() => {
  try {
    return require('./package.json').version;
  } catch {
    return '0.0.0';
  }
})();

const DEFAULT_API_URL = 'http://127.0.0.1:38472';
const LAUNCH_WAIT_MS = 15000; // 拉起后轮询 health 的最长等待
const LAUNCH_POLL_MS = 500;
const REQUEST_TIMEOUT_MS = 10000;
const DEFAULT_LIST_LIMIT = 20;
const SEARCH_LIMIT = 10;
const FILTER_SCAN_LIMIT = 500; // 本地筛选时单次扫描上限

const API_BASE = (process.env.PROMPTMAN_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
const TOKEN_PATH = path.join(os.homedir(), '.promptman', 'cli-token');

// ---------------------------------------------------------------- 基础工具

class UsageError extends Error {}

function err(msg) {
  process.stderr.write(`promptman: ${msg}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readCliToken() {
  try {
    const token = fs.readFileSync(TOKEN_PATH, 'utf8').trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

function ensureToken() {
  if (readCliToken()) return true;
  err(`CLI token 不存在(${TOKEN_PATH}):请先启动一次 PromptMan 桌面版生成 CLI token,再运行本命令`);
  return false;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** stdout 输出且确保结尾换行(供管道/机器读取) */
function emit(text) {
  const out = text.endsWith('\n') ? text : text + '\n';
  process.stdout.write(out);
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => {
      buf += d;
    });
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf));
  });
}

// ---------------------------------------------------------------- HTTP 请求

/**
 * 请求本地 API。网络层错误(连接拒绝/超时等)通过 netError 返回,由调用方
 * 决定是否尝试拉起桌面应用;HTTP 状态码始终透传。
 * opts: { method?: 'GET'|'POST'|'PATCH'|'DELETE', body?: object }
 */
function apiRequest(pathname, query, opts) {
  const method = (opts && opts.method) || 'GET';
  const payload =
    opts && opts.body !== undefined ? Buffer.from(JSON.stringify(opts.body), 'utf8') : null;

  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(API_BASE + pathname);
    } catch (e) {
      resolve({ status: 0, text: '', netError: e });
      return;
    }
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) {
      resolve({ status: 400, text: 'PROMPTMAN_API_URL 必须指向本机回环地址' });
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      resolve({ status: 0, text: '', netError: new Error(`不支持的协议: ${url.protocol}(仅支持 http/https)`) });
      return;
    }
    const mod = url.protocol === 'https:' ? https : http;
    const headers = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const token = pathname === '/api/health' ? null : readCliToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const req = mod.request(
      url,
      { method, headers, timeout: REQUEST_TIMEOUT_MS },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8'), netError: null })
        );
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', (e) => resolve({ status: 0, text: '', netError: e }));
    req.end(payload || undefined);
  });
}

/**
 * 带「app 未运行 → 拉起重试一次」的请求封装。
 * 返回 response;网络层最终失败返回 null(已打印原因)。
 */
async function requestWithRecovery(cfg, pathname, query, opts) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await apiRequest(pathname, query, opts);
    if (r.netError) {
      // A timeout can occur after a mutation has already committed.
      if (opts?.method && opts.method !== 'GET' && r.netError.code !== 'ECONNREFUSED') {
        err('写入结果未知，请先查询记录再重试');
        return null;
      }
      if (attempt === 0 && (await recoverApp(cfg))) continue;
      return null;
    }
    return r;
  }
  return null;
}

/** 统一的非 200 处理:返回退出码(0 表示成功可继续) */
function checkStatus(r) {
  if (r.status === 401) {
    err('鉴权失败(401):本机 CLI token 与桌面版不匹配,请重启一次 PromptMan 桌面版后重试');
    return 5;
  }
  if (r.status !== 200) {
    emitServerError(r);
    return 1;
  }
  return 0;
}

// ---------------------------------------------------------------- 拉起与轮询

function launchApp() {
  if (process.platform === 'darwin') {
    try {
      const child = spawn('open', ['-a', 'PromptMan'], { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    } catch {
      /* 忽略 */
    }
    return true;
  }
  return false; // 非 macOS 不支持自动拉起
}

async function waitForApp(ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const r = await apiRequest('/api/health');
    if (!r.netError && r.status === 200) return true;
    await sleep(LAUNCH_POLL_MS);
  }
  return false;
}

/**
 * app 未响应时的恢复:打印提示 → 尝试拉起(macOS open -a PromptMan)→ 轮询
 * health 最多 15s。返回 true 表示 app 已就绪;false 表示失败(调用方退出码 3)。
 */
async function recoverApp(cfg) {
  if (cfg.noLaunch) {
    err('PromptMan 桌面版未运行(已指定 --no-launch,跳过拉起),请先启动桌面版再重试');
    return false;
  }
  if (!launchApp()) {
    err('PromptMan 桌面版未运行,且当前平台不支持自动拉起,请手动启动后重试');
    return false;
  }
  process.stderr.write('promptman: PromptMan 桌面版未运行,正在尝试拉起并等待就绪…\n');
  if (await waitForApp(LAUNCH_WAIT_MS)) return true;
  err(`PromptMan 桌面版拉起后 ${Math.round(LAUNCH_WAIT_MS / 1000)}s 内仍未就绪`);
  return false;
}

/** 统一处理服务端错误响应(非 200) */
function emitServerError(r) {
  const body = tryParse(r.text);
  const msg =
    body && typeof body.error === 'string' ? body.error : r.text ? r.text.slice(0, 300) : '无响应内容';
  err(`API 返回 ${r.status}: ${msg}`);
}

// ---------------------------------------------------------------- 子命令

async function cmdHealth(cfg) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await apiRequest('/api/health');
    if (r.netError) {
      if (attempt === 0 && (await recoverApp(cfg))) continue;
      return 3; // app 未运行(拉起失败/超时/已跳过拉起)
    }
    if (r.status === 401) {
      err('鉴权失败(401):请重启一次 PromptMan 桌面版后重试');
      return 5;
    }
    if (r.status !== 200) {
      emitServerError(r);
      return 1;
    }
    const body = tryParse(r.text);
    const version = body && typeof body.version === 'string' ? body.version : '?';
    if (cfg.json) {
      emit(r.text);
    } else {
      emit(`PromptMan 桌面版: 运行中 (v${version})`);
    }
    return 0;
  }
  return 3;
}

// ---- 人类可读打印(字段以 extensionServer / sqlitedb 实际响应为准)----

function fmtTags(meta) {
  return Array.isArray(meta.tags) && meta.tags.length ? meta.tags.join(', ') : '-';
}

function humanList(kind, body, withDistance) {
  const data = body && typeof body.data === 'object' && body.data ? body.data : {};
  const ids = Array.isArray(data.ids) ? data.ids : [];
  const metadatas = Array.isArray(data.metadatas) ? data.metadatas : [];
  const distances = Array.isArray(data.distances) ? data.distances : [];
  const label = kind === 'prompts' ? '提示词' : '技能';
  if (ids.length === 0) {
    emit(`${label}: (空)`);
    return;
  }
  emit(`${label} (${ids.length}):`);
  metadatas.forEach((m, i) => {
    const meta = m && typeof m === 'object' ? m : {};
    const title =
      kind === 'prompts' ? meta.title || '(无标题)' : meta.name || '(未命名)';
    const lib = typeof meta.libraryId === 'string' && meta.libraryId ? meta.libraryId : '默认';
    const tags = fmtTags(meta);
    const distance =
      withDistance && distances[i] !== undefined ? `  相似度:${Number(distances[i]).toFixed(4)}` : '';
    const desc = kind === 'skills' && meta.description ? `  ${meta.description}` : '';
    emit(`  ${i + 1}. ${title}${desc}  [id: ${ids[i]}]  [库: ${lib}]  [标签: ${tags}]${distance}`);
  });
}

function humanGet(kind, body, requestedId) {
  const m = body && typeof body.data === 'object' && body.data ? body.data : {};
  if (kind === 'prompts') {
    emit(`标题: ${m.title || ''}`);
    emit(`id: ${requestedId || m.promptId || ''}  promptId: ${m.promptId || ''}  v${m.version ?? '?'}${m.isCurrentVersion ? '  [当前]' : ''}`);
    emit(`库: ${m.libraryId || '默认'}  分类: ${m.category || '-'}  更新: ${m.updatedAt || m.createdAt || '-'}`);
    emit(`标签: ${fmtTags(m)}`);
    if (m.description) emit(`描述: ${m.description}`);
    if (m.changeNotes) emit(`变更说明: ${m.changeNotes}`);
    emit('--- 正文 ---');
    emit(`${m.content || '(空)'}`);
  } else {
    emit(`名称: ${m.name || ''}`);
    emit(`id: ${requestedId || m.skillId || ''}  skillId: ${m.skillId || ''}  v${m.version ?? '?'}${m.isCurrentVersion ? '  [当前]' : ''}`);
    emit(`库: ${m.libraryId || '默认'}  分类: ${m.category || '-'}  更新: ${m.updatedAt || m.createdAt || '-'}`);
    emit(`标签: ${fmtTags(m)}${Array.isArray(m.platforms) && m.platforms.length ? `  平台: ${m.platforms.join(', ')}` : ''}`);
    if (m.description) emit(`描述: ${m.description}`);
    if (m.changeNotes) emit(`变更说明: ${m.changeNotes}`);
    emit('--- SKILL.md / template ---');
    emit(`${m.template || '(空)'}`);
  }
}

function humanVersions(kind, body) {
  const list = Array.isArray(body && body.data) ? body.data : [];
  const label = kind === 'prompts' ? '提示词' : '技能';
  if (list.length === 0) {
    emit(`${label}版本: (空)`);
    return;
  }
  emit(`${label}版本 (${list.length}):`);
  list.forEach((v, i) => {
    const title = kind === 'prompts' ? v.title || '' : v.name || '';
    const notes = v.changeNotes ? `  说明: ${v.changeNotes}` : '';
    emit(`  ${i + 1}. v${v.version}${v.isCurrentVersion ? '  [当前]' : ''}  ${title}  id: ${v.id}  更新: ${v.updatedAt || v.createdAt || '-'}${notes}`);
  });
}

function humanResult(kind, sub, body, requestedId) {
  if (sub === 'list' || sub === 'search') humanList(kind, body, sub === 'search');
  else if (sub === 'get') humanGet(kind, body, requestedId);
  else humanVersions(kind, body);
}

// ---- list 的本地筛选(tag / library)----

function filterList(body, cfg) {
  const data = (body && typeof body.data === 'object' && body.data) || {};
  const ids = Array.isArray(data.ids) ? data.ids : [];
  const metas = Array.isArray(data.metadatas) ? data.metadatas : [];
  const dists = Array.isArray(data.distances) ? data.distances : [];
  const wantTags = cfg.tags.map((t) => t.toLowerCase());
  const wantLib = cfg.library;

  const keep = [];
  metas.forEach((m, i) => {
    const meta = m && typeof m === 'object' ? m : {};
    if (wantLib !== null) {
      const lib = typeof meta.libraryId === 'string' && meta.libraryId ? meta.libraryId : '默认';
      if (lib !== wantLib) return;
    }
    if (wantTags.length) {
      const tags = Array.isArray(meta.tags) ? meta.tags.map((t) => String(t).toLowerCase()) : [];
      if (!wantTags.every((t) => tags.includes(t))) return;
    }
    keep.push(i);
  });

  const sliced = keep.slice(0, cfg.limit);
  return {
    scanned: metas.length,
    matched: keep.length,
    body: {
      ...body,
      data: {
        ids: sliced.map((i) => ids[i]),
        metadatas: sliced.map((i) => metas[i]),
        distances: sliced.map((i) => dists[i]),
      },
    },
  };
}

// ---- 资源子命令(prompts / skills 同构)----

async function cmdUse(cfg, apiRoot) {
  const { group, args } = cfg;
  if (group === 'skills' && !cfg.agent) throw new UsageError('skills use <id> --agent <agent-id>');
  const id = (args[0] || '').trim();
  if (!id || args.length !== 1) throw new UsageError(`用法: promptman ${group} use <id>`);

  const r = await requestWithRecovery(cfg, `${apiRoot}/${encodeURIComponent(id)}/use`, null, {
    body: group === 'skills' ? { agent: cfg.agent } : undefined,
    method: 'POST',
  });
  if (!r) return 3;
  const code = checkStatus(r);
  if (code) return code;
  if (cfg.json) {
    emit(r.text);
    return 0;
  }
  emit(`已记录使用: ${id}  (uses +1)`);
  return 0;
}

async function cmdRollback(cfg, apiRoot) {
  const { group, args } = cfg;
  const id = (args[0] || '').trim();
  if (!id) throw new UsageError(`用法: promptman ${group} rollback <id> --to <version>`);
  if (cfg.to === null || !/^\d+$/.test(String(cfg.to))) {
    throw new UsageError(`rollback 需要 --to <version>(整数版本号),例如: promptman ${group} rollback ${id} --to 2`);
  }
  const targetVersion = parseInt(cfg.to, 10);

  const vr = await requestWithRecovery(cfg, `${apiRoot}/versions/${encodeURIComponent(id)}`);
  if (!vr) return 3;
  const vcode = checkStatus(vr);
  if (vcode) return vcode;

  const vbody = tryParse(vr.text);
  const versions = Array.isArray(vbody && vbody.data) ? vbody.data : [];
  if (versions.length === 0) {
    err(`未找到 ${id} 的版本历史`);
    return 1;
  }
  const target = versions.find((v) => Number(v.version) === targetVersion);
  if (!target) {
    err(`版本 v${targetVersion} 不存在,可选: ${versions.map((v) => `v${v.version}`).join(', ')}`);
    return 1;
  }
  if (target.isCurrentVersion) {
    if (cfg.json) {
      emit(JSON.stringify({ success: true, alreadyCurrent: true, id, version: targetVersion }));
      return 0;
    }
    emit(`${id} 已经是 v${targetVersion}(当前版本),无需回滚`);
    return 0;
  }

  const pr = await requestWithRecovery(cfg, `${apiRoot}/${encodeURIComponent(target.id)}`, null, {
    method: 'PATCH',
    body: { isCurrentVersion: true },
  });
  if (!pr) return 3;
  const pcode = checkStatus(pr);
  if (pcode) return pcode;

  if (cfg.json) {
    emit(JSON.stringify({ success: true, id, version: targetVersion, versionId: target.id }));
    return 0;
  }
  emit(`已回滚: ${id} → v${targetVersion}  (当前版本记录 id: ${target.id})`);
  return 0;
}

async function cmdMutation(cfg, root) {
  const create = cfg.sub === 'create';
  const remove = cfg.sub === 'delete';
  const id = cfg.args[0];
  const validTarget = cfg.args.length === 1 && /^[a-zA-Z0-9_-]+$/.test(id);
  if (create ? cfg.args.length !== 0 : !validTarget) {
    throw new UsageError(create ? 'create 不接受位置参数' : '请指定单条记录 ID');
  }
  if (cfg.library !== null) throw new UsageError('--library 仅支持 list');
  if (cfg.title !== null && !cfg.title.trim()) throw new UsageError('标题不能为空');
  const body = {};
  if (remove) {
    if (!cfg.yes) throw new UsageError('删除单条记录需要 --yes 确认');
  } else {
    const skill = cfg.group === 'skills';
    if (cfg.title !== null) body[skill ? 'name' : 'title'] = cfg.title.trim();
    if (cfg.content !== null && cfg.contentFile !== null) throw new UsageError('只能指定一个内容来源');
    if (cfg.content !== null || cfg.contentFile !== null) {
      const content = await resolvePolishContent(cfg);
      if (!content.trim()) throw new UsageError('内容不能为空');
      body[skill ? 'template' : 'content'] = content;
    }
    if (cfg.description !== null) body.description = cfg.description;
    if (cfg.category !== null) body.category = cfg.category;
    if (cfg.tags.length) body.tags = cfg.tags;
    if (create && (!cfg.title?.trim() || !(body.template || body.content))) {
      throw new UsageError('create 需要 --title 和 --content 或 --content-file');
    }
    if (!Object.keys(body).length) throw new UsageError('请指定要更新的字段');
  }
  const r = await requestWithRecovery(cfg, create ? root : root + '/' + id, null, {
    method: create ? 'POST' : remove ? 'DELETE' : 'PATCH',
    body: remove ? undefined : body,
  });
  if (!r) return 3;
  const code = checkStatus(r);
  if (!code) emit(r.text);
  return code;
}

async function cmdEntity(cfg) {
  const { group, sub, args } = cfg;
  const isPrompts = group === 'prompts';
  const apiRoot = isPrompts ? '/api/prompts' : '/api/skills';

  if (!ensureToken()) return 4;
  if (['create', 'update', 'delete'].includes(sub)) return cmdMutation(cfg, apiRoot);
  if (sub === 'use') return cmdUse(cfg, apiRoot);
  if (sub === 'rollback') return cmdRollback(cfg, apiRoot);

  const filtering = cfg.tags.length > 0 || cfg.library !== null;

  let pathname;
  let query;
  let requestedId;
  switch (sub) {
    case 'list':
      pathname = `${apiRoot}/current`;
      query = { limit: filtering ? Math.max(cfg.limit, FILTER_SCAN_LIMIT) : cfg.limit };
      break;
    case 'search': {
      const q = args.join(' ').trim();
      if (!q) throw new UsageError(`用法: promptman ${group} search <query>`);
      pathname = `${apiRoot}/search`;
      query = { q, limit: SEARCH_LIMIT };
      break;
    }
    case 'get': {
      const id = (args[0] || '').trim();
      if (!id) throw new UsageError(`用法: promptman ${group} get <id>`);
      requestedId = id;
      pathname = `${apiRoot}/${encodeURIComponent(id)}`;
      break;
    }
    case 'versions': {
      const id = (args[0] || '').trim();
      if (!id) throw new UsageError(`用法: promptman ${group} versions <id>`);
      pathname = `${apiRoot}/versions/${encodeURIComponent(id)}`;
      break;
    }
    default:
      throw new UsageError(`未知子命令: ${group} ${sub || ''}\n\n${USAGE}`);
  }

  const r = await requestWithRecovery(cfg, pathname, query);
  if (!r) return 3;
  const code = checkStatus(r);
  if (code) return code;

  let body = tryParse(r.text);
  let filtered = null;
  if (sub === 'list' && filtering) {
    filtered = filterList(body, cfg);
    body = filtered.body;
    if (filtered.scanned >= FILTER_SCAN_LIMIT) {
      err(`提示:本地筛选基于前 ${FILTER_SCAN_LIMIT} 条记录,若库更大请提高 --limit 或改用 search`);
    }
  }

  if (cfg.json) {
    emit(filtered ? JSON.stringify(body) : r.text);
    return 0;
  }
  if (filtered && filtered.matched === 0) {
    emit(`${group === 'prompts' ? '提示词' : '技能'}: (无匹配,已扫描 ${filtered.scanned} 条)`);
    return 0;
  }
  humanResult(group, sub, body, requestedId);
  return 0;
}

// ---- AI 润色 ----

async function resolvePolishContent(cfg) {
  if (cfg.content !== null) return cfg.content;
  if (cfg.contentFile !== null) {
    try {
      return fs.readFileSync(cfg.contentFile, 'utf8');
    } catch (e) {
      throw new UsageError(`读取 --content-file 失败: ${e.message}`);
    }
  }
  if (cfg.args.length) return cfg.args.join(' ');
  return await readStdin();
}

async function cmdPolish(cfg) {
  if (!ensureToken()) return 4;
  const content = await resolvePolishContent(cfg);
  if (!content || !content.trim()) {
    throw new UsageError(
      `用法: promptman ai polish --content "文本" | --content-file <路径> | 管道输入\n\n${USAGE}`
    );
  }

  const body = { content };
  if (cfg.title !== null) body.title = cfg.title;
  if (cfg.description !== null) body.description = cfg.description;
  if (cfg.tags.length) body.tags = cfg.tags;
  if (cfg.category !== null) body.category = cfg.category;

  const r = await requestWithRecovery(cfg, '/api/ai/polish', null, { method: 'POST', body });
  if (!r) return 3;

  if (r.status === 401) {
    err('鉴权失败(401):本机 CLI token 与桌面版不匹配,请重启一次 PromptMan 桌面版后重试');
    return 5;
  }
  if (r.status !== 200) {
    const b = tryParse(r.text);
    const msg = b && typeof b.error === 'string' ? b.error : r.text ? r.text.slice(0, 300) : '无响应内容';
    if (msg === 'AI_API_KEY_MISSING') {
      err('桌面版未配置 AI:请在 PromptMan 设置中填写 AI API Key 后重试(AI_API_KEY_MISSING)');
    } else {
      err(`AI 润色失败(${r.status}): ${msg}`);
    }
    return 1;
  }

  if (cfg.json) {
    emit(r.text);
    return 0;
  }
  const b = tryParse(r.text);
  const data = b && typeof b.data === 'string' ? b.data : '';
  emit(data);
  return 0;
}

// ---------------------------------------------------------------- 参数解析

const USAGE = `promptman ${CLI_VERSION} —— PromptMan 桌面版 CLI

用法:
  promptman agent connect [--site URL]           连接网页到本机 Agent
  promptman agent install "安装指令" --agent codex|claude
  promptman health [--no-launch] [--json]
  promptman prompts list [--limit N] [--tag T]... [--library L] [--json]
  promptman prompts get <id> [--json]
  promptman prompts search <query> [--json]
  promptman prompts versions <id> [--json]
  promptman prompts use <id> [--json]
  promptman prompts rollback <id> --to <version> [--json]
  promptman skills list|get|search|versions|rollback ...   (与 prompts 同构)
  promptman skills use <id> --agent <agent-id> [--json]  仅在实际使用后上报
  promptman prompts|skills create --title T --content TEXT [--json]
  promptman prompts|skills update <id> [--title T] [--content-file FILE] [--tags a,b]
  promptman prompts|skills delete <id> --yes
  写入和 AI 润色需先在桌面端 Agent → CLI 临时授权。
  promptman ai polish --content "文本" [--title T] [--description D] [--tags a,b] [--category C] [--json]

选项:
  --json         机器可读输出(原样输出 API JSON)
  --no-launch    app 未运行时跳过自动拉起,直接报错
  --limit N      仅 list 生效,默认 ${DEFAULT_LIST_LIMIT}
  --tag T        仅 list 生效,按标签筛选(可重复/逗号分隔,多标签为「且」)
  --library L    仅 list 生效,按库筛选("默认" 表示未分组库)
  --to V         rollback 目标版本号
  --content / --content-file / --title / --description / --tags / --category   仅 ai polish 生效
  -v, --version  显示 CLI 版本
  PROMPTMAN_API_URL 环境变量可覆盖 API 地址(默认 ${DEFAULT_API_URL})

退出码: 0 成功 | 1 其他错误 | 3 app 未运行(拉起失败/超时) | 4 CLI token 缺失 | 5 API 401
`;

function parseArgs(argv) {
  const cfg = {
    group: null,
    sub: null,
    args: [],
    json: false,
    noLaunch: false,
    limit: DEFAULT_LIST_LIMIT,
    tags: [],
    library: null,
    to: null,
    content: null,
    contentFile: null,
    title: null,
    description: null,
    category: null,
    showVersion: false,
    help: false,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    const inline = eq > 0 ? a.slice(eq + 1) : null;
    const takeValue = () => {
      if (inline !== null) return inline;
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${name} 需要一个参数`);
      return v;
    };

    switch (name) {
      case '--agent':
        cfg.agent = takeValue();
        break;
      case '--yes':
        if (inline !== null) throw new UsageError('请单独使用 --yes 确认删除');
        cfg.yes = true;
        break;
      case '--json':
        cfg.json = true;
        break;
      case '--no-launch':
        cfg.noLaunch = true;
        break;
      case '--help':
      case '-h':
        cfg.help = true;
        break;
      case '--version':
      case '-v':
        cfg.showVersion = true;
        break;
      case '--limit': {
        const v = takeValue();
        if (!/^\d+$/.test(v)) throw new UsageError('--limit 需要一个数字参数');
        cfg.limit = Math.min(Math.max(parseInt(v, 10), 1), 500);
        break;
      }
      case '--tag':
      case '--tags': {
        const v = takeValue();
        v.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((t) => cfg.tags.push(t));
        break;
      }
      case '--library':
        cfg.library = takeValue();
        break;
      case '--to':
        cfg.to = takeValue();
        break;
      case '--content':
        cfg.content = takeValue();
        break;
      case '--content-file':
        cfg.contentFile = takeValue();
        break;
      case '--title':
        cfg.title = takeValue();
        break;
      case '--description':
        cfg.description = takeValue();
        break;
      case '--category':
        cfg.category = takeValue();
        break;
      default:
        if (a.startsWith('-') && a !== '-') throw new UsageError(`未知参数: ${a}`);
        positional.push(a);
    }
  }

  if (cfg.help || cfg.showVersion) return cfg;
  if (positional.length === 0) {
    cfg.help = true;
    return cfg;
  }
  cfg.group = positional[0];
  cfg.sub = positional[1] || null;
  cfg.args = positional.slice(2);
  return cfg;
}

// ---------------------------------------------------------------- 入口

async function main() {
  if (process.argv[2] === 'agent') {
    try { await require('./agent-install.js').main(process.argv.slice(3)); }
    catch (error) { err(error.message); process.exitCode = 1; }
    return;
  }
  let cfg;
  try {
    cfg = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof UsageError) {
      err(e.message);
      process.exitCode = 1;
      return;
    }
    throw e;
  }

  if (cfg.showVersion) {
    emit(`promptman ${CLI_VERSION}`);
    return;
  }
  if (cfg.help) {
    process.stdout.write(USAGE);
    return; // 无参数/--help → 帮助,退出码 0
  }

  let code = 1;
  try {
    if (cfg.group === 'health') {
      code = await cmdHealth(cfg);
    } else if (cfg.group === 'prompts' || cfg.group === 'skills') {
      if (!cfg.sub) {
        throw new UsageError(`用法: promptman ${cfg.group} <list|get|search|versions|use|rollback> …\n\n${USAGE}`);
      }
      code = await cmdEntity(cfg);
    } else if (cfg.group === 'ai') {
      if (cfg.sub !== 'polish') {
        throw new UsageError(`未知子命令: ai ${cfg.sub || ''}(可用: polish)\n\n${USAGE}`);
      }
      code = await cmdPolish(cfg);
    } else {
      throw new UsageError(`未知命令: ${cfg.group}\n\n${USAGE}`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      err(e.message);
      code = 1;
    } else {
      err(`意外错误: ${e && e.stack ? e.stack : String(e)}`);
      code = 1;
    }
  }
  process.exitCode = code;
}

main();
