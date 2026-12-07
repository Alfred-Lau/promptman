'use strict';

// Standalone local executor. No Electron, cloud credentials or shell evaluation.
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const os = require('node:os');
const { existsSync } = require('node:fs');

const AGENTS = { codex: { label: 'Codex', skillAgent: 'codex' }, claude: { label: 'Claude Code', skillAgent: 'claude-code' } };
const PORT = 38473;
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const REPO = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

function validateTarget(input) {
  if (!input || !AGENTS[input.agent] || !REPO.test(input.repo || '') || input.repo.length > 200 ||
      !NAME.test(input.name || '') || !['plugin', 'skill'].includes(input.kind)) {
    throw new Error('请指定 GitHub owner/repo、一个 Skill / Plugin 名称及 Codex 或 Claude Code。');
  }
  return { agent: input.agent, repo: input.repo, name: input.name, kind: input.kind };
}

function parseRequest(text, agent) {
  if (typeof text !== 'string' || text.length > 4000) throw new Error('安装指令无效');
  text = text.replace(/\\:/g, ':');
  const urls = text.match(/https?:\/\/[^\s<>`"'，。；、“”‘’（）()]+/g) || [];
  if (urls.length !== 1) throw new Error('请提供一个 GitHub 仓库链接及明确的 Skill / Plugin 名称');
  const url = new URL(urls[0]);
  if (url.origin !== 'https://github.com' || url.search || url.username || url.password || !/^\/[^/]+\/[^/]+\/?$/.test(url.pathname)) {
    throw new Error('本地安装目前支持 GitHub 仓库根链接');
  }
  const rest = text.replace(urls[0], ' ');
  const matches = new Map();
  for (const [pattern, reversed] of [
    [/([\w-]+)\s*[`"'”’]?\s+(plugin|skill)\b/gi, false],
    [/\b(plugin|skill)\s*[:：]?\s*[`"'“‘]?([\w-]+)/gi, true],
    [/(插件|技能)\s*[:：]?\s*[`"'“‘「]?([\w-]+)/g, true],
    [/([\w-]+)\s*[`"'”’」]?\s*(插件|技能)/g, false],
  ]) {
    for (const match of rest.matchAll(pattern)) {
      const name = match[reversed ? 2 : 1];
      if (/^(the|a|this|current|for|to|from|install|add)$/i.test(name)) continue;
      const kind = /^(plugin|插件)$/i.test(match[reversed ? 1 : 2]) ? 'plugin' : 'skill';
      matches.set(`${kind}:${name}`, { name, kind });
    }
  }
  if (matches.size !== 1) throw new Error('请明确指定一个 Skill 或 Plugin，不能自动猜测多个目标');
  return validateTarget({ ...[...matches.values()][0], repo: url.pathname.replace(/^\/|\/$/g, '').replace(/\.git$/, ''), agent });
}

function run(command, args, timeout = 120000, environment = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, cwd: os.homedir(), windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...environment, GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' } });
    let stdout = ''; let size = 0; let failure;
    function stop(message) {
      failure = new Error(message);
      try { if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill(); } catch { child.kill(); }
    }
    const timer = setTimeout(() => stop(`${command} 执行超时；请检查宿主 CLI、网络或登录状态后重试`), timeout);
    child.stdout.on('data', (chunk) => { size += chunk.length; if (size > 2 * 1024 * 1024) stop('命令输出过大'); else stdout += chunk; });
    child.stderr.on('data', (chunk) => { size += chunk.length; if (size > 2 * 1024 * 1024) stop('命令输出过大'); });
    child.on('error', () => { clearTimeout(timer); reject(new Error(`无法启动 ${command}；请先安装 CLI 并将其加入 PATH`)); });
    child.on('close', (code) => { clearTimeout(timer); if (failure) reject(failure); else if (code !== 0) reject(new Error(`${command} 执行失败（退出码 ${code}）；请在终端检查该 CLI 的插件命令与网络状态`)); else resolve(stdout); });
  });
}

async function detectAgents(execute = run) {
  const results = await Promise.all(Object.entries(AGENTS).map(async ([id, info]) => {
    try { await execute(id, ['plugin', '--help'], 5000); return { id, label: info.label }; } catch { return null; }
  }));
  return results.filter(Boolean);
}

async function githubJson(repo, path, fetcher = fetch) {
  const response = await fetcher(`https://api.github.com/repos/${repo}/contents/${path}`, {
    headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'PromptMan-LocalInstaller' }, signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`无法读取官方插件清单（HTTP ${response.status}）：${path}`);
  const text = await response.text();
  if (text.length > 1024 * 1024) throw new Error('插件清单过大');
  return JSON.parse(text);
}

function sourceRepo(row) {
  const value = row?.marketplaceSource?.source ||
    (row?.source === 'github' ? row.repo : ['git', 'url'].includes(row?.source) ? row.url : null) ||
    row?.source?.repo || row?.source?.url || row?.source;
  if (typeof value !== 'string') return null;
  return value.replace(/^https:\/\/github.com\//, '').replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
}
function installedPlugin(raw, target, marketplace) {
  const parsed = JSON.parse(raw);
  const rows = Array.isArray(parsed) ? parsed : parsed.installed;
  if (!Array.isArray(rows)) throw new Error('宿主返回了不支持的插件清单格式，请升级 PromptMan CLI');
  const id = `${target.name}@${marketplace}`;
  return rows.find((row) => {
    if ((row.pluginId !== id && row.id !== id) || row.enabled !== true || row.installed === false || row.errors?.length) return false;
    if (target.agent === 'claude' && !['user', 'managed'].includes(row.scope)) return false;
    const path = row.readFromFolder || row.installPath || (row.source?.source === 'local' ? row.source.path : null);
    if (target.agent === 'claude' && !path) return false;
    return path ? typeof path === 'string' && existsSync(path) : true;
  });
}

async function installTarget(input, { execute = run, readManifest = githubJson, progress = () => {} } = {}) {
  const target = validateTarget(input);
  progress('正在检查本地 Agent');
  await execute(target.agent, ['plugin', '--help'], 5000);
  if (target.kind === 'skill') {
    const listArgs = ['--yes', 'skills', 'list', '--global', '--agent', AGENTS[target.agent].skillAgent, '--json'];
    const readSkills = async () => {
      const rows = JSON.parse(await execute('npx', listArgs));
      if (!Array.isArray(rows)) throw new Error('技能清单格式不受支持');
      return rows;
    };
    const find = (rows) => rows.find((r) => r.name === target.name && r.scope === 'global' && r.path && r.status !== 'missing');
    const existing = find(await readSkills());
    if (existing && sourceRepo(existing) !== target.repo.toLowerCase()) throw new Error('已有其他来源的同名技能，请先在宿主中处理冲突');
    if (!existing) {
      progress('正在安装 Skill');
      await execute('npx', ['--yes', 'skills', 'add', `https://github.com/${target.repo}`, '--skill', target.name,
        '--agent', AGENTS[target.agent].skillAgent, '--global', '--yes', '--copy', '--full-depth']);
    }
    progress('正在验证技能清单');
    const item = find(await readSkills());
    if (!item || sourceRepo(item) !== target.repo.toLowerCase()) throw new Error('命令已结束，但未能验证目标技能及来源；请检查本地安装清单');
    return { ...target, verified: true, status: existing ? 'already-installed' : 'installed', restartRequired: true };
  }

  progress('正在读取官方 marketplace 清单');
  const manifest = await readManifest(target.repo, target.agent === 'codex' ? '.agents/plugins/marketplace.json' : '.claude-plugin/marketplace.json');
  if (!NAME.test(manifest.name || '') || !Array.isArray(manifest.plugins) || !manifest.plugins.some((p) => p.name === target.name)) {
    throw new Error('官方 marketplace 清单中未找到指定插件');
  }
  const marketplace = manifest.name;
  const readMarketplaces = async () => {
    const value = JSON.parse(await execute(target.agent, ['plugin', 'marketplace', 'list', '--json']));
    const rows = Array.isArray(value) ? value : value.marketplaces;
    if (!Array.isArray(rows)) throw new Error('marketplace 清单格式不受支持');
    return rows;
  };
  const existingMarket = (await readMarketplaces()).find((r) => r.name === marketplace);
  if (existingMarket && sourceRepo(existingMarket) !== target.repo.toLowerCase()) throw new Error('已有其他来源的同名 marketplace，未覆盖本地配置');
  if (!existingMarket) {
    progress('正在注册官方 marketplace');
    await execute(target.agent, ['plugin', 'marketplace', 'add', `https://github.com/${target.repo}.git`]);
  }
  const registered = (await readMarketplaces()).find((r) => r.name === marketplace);
  if (!registered || sourceRepo(registered) !== target.repo.toLowerCase()) throw new Error('无法验证已注册 marketplace 的来源');
  const list = () => execute(target.agent, ['plugin', 'list', '--json']);
  const existing = installedPlugin(await list(), target, marketplace);
  if (!existing) {
    progress('正在安装完整 Plugin');
    await execute(target.agent, ['plugin', target.agent === 'codex' ? 'add' : 'install', `${target.name}@${marketplace}`,
      ...(target.agent === 'claude' ? ['--scope', 'user'] : [])]);
  }
  progress('正在验证宿主安装清单');
  if (!installedPlugin(await list(), target, marketplace)) throw new Error('命令已结束，但宿主未确认插件已安装且启用；请检查本地插件清单');
  return { ...target, marketplace, verified: true, status: existing ? 'already-installed' : 'installed', restartRequired: true };
}

function validSite(site) {
  const url = new URL(site);
  if (url.username || url.password || !((url.protocol === 'https:' && ['prompt.solokit.run', 'www.prompt.solokit.run'].includes(url.hostname)) ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('仅支持 PromptMan 官方站点或本地开发站点');
  return url.origin;
}

function createBridge({ origin, token = randomBytes(32).toString('hex'), install = installTarget, detect = detectAgents, ttl = 2 * 60 * 60 * 1000 } = {}) {
  origin = validSite(origin);
  const jobs = new Map(); let active = false;
  const expiresAt = Date.now() + ttl;
  const server = createServer(async (req, res) => {
    const port = server.address()?.port;
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== origin) return send(403, { error: '来源未连接' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.writeHead(204); return res.end();
    }
    const provided = Buffer.from((req.headers.authorization || '').replace(/^Bearer /, ''));
    const expected = Buffer.from(token);
    if (Date.now() > expiresAt || provided.length !== expected.length || !timingSafeEqual(provided, expected)) return send(401, { error: '本地连接已失效，请重新运行连接命令' });
    try {
      if (req.method === 'GET' && req.url === '/status') return send(200, { agents: await detect(), expiresAt });
      if (req.method === 'GET' && req.url?.startsWith('/jobs/')) {
        const job = jobs.get(req.url.slice(6));
        return send(job ? 200 : 404, job || { error: '任务不存在' });
      }
      if (req.method !== 'POST' || req.url !== '/install') return send(404, { error: '接口不存在' });
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: '需要 JSON 请求' });
      let raw = ''; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 8192) return send(413, { error: '请求过大' }); }
      const body = JSON.parse(raw);
      if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId)) return send(400, { error: '无效任务 ID' });
      const target = validateTarget(body.target);
      if (jobs.has(body.requestId)) {
        const job = jobs.get(body.requestId);
        return send(JSON.stringify(job.target) === JSON.stringify(target) ? 200 : 409, job);
      }
      if (active || jobs.size >= 100) return send(409, { error: active ? '已有安装任务运行中，请等待完成' : '请重新启动连接服务' });
      active = true;
      const job = { id: body.requestId, target, state: 'running', message: '准备安装' };
      jobs.set(job.id, job); send(202, job);
      // Retained independently of the browser's request lifetime; polling can resume.
      Promise.resolve().then(() => install(target, { progress: (message) => { job.message = message; } }))
        .then((result) => { job.state = 'completed'; job.result = result; job.message = '安装已验证'; })
        .catch((error) => { job.state = 'failed'; job.error = error.message; job.message = '安装失败'; })
        .finally(() => { active = false; });
    } catch (error) { if (!res.headersSent) send(400, { error: error.message }); }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return { server, token, expiresAt };
}

async function main(args) {
  if (args[0] === 'connect') {
    const siteIndex = args.indexOf('--site');
    const origin = validSite(siteIndex < 0 ? 'https://prompt.solokit.run' : args[siteIndex + 1]);
    const { server, token } = createBridge({ origin });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
    console.log(`本地 Agent 连接已启动（2 小时有效，Ctrl+C 断开）。打开以下链接：\n${origin}/zh/dashboard/skills#local-agent=${token}`);
    return;
  }
  if (args[0] === 'install') {
    const index = args.indexOf('--agent');
    const agent = index < 0 ? null : args[index + 1];
    const available = agent ? [] : await detectAgents();
    const selected = agent || (available.length === 1 ? available[0].id : null);
    if (!selected) throw new Error('请使用 --agent codex 或 --agent claude 指定宿主');
    const result = await installTarget(parseRequest(args[1], selected), { progress: (message) => console.error(message) });
    console.log(JSON.stringify(result, null, 2)); return;
  }
  console.log('promptman agent connect [--site https://prompt.solokit.run]\npromptman agent install "请按 https://github.com/owner/repo 安装 example Plugin" --agent codex');
}

module.exports = { validateTarget, parseRequest, run, detectAgents, installedPlugin, installTarget, createBridge, main, validSite };
