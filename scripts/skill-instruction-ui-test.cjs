// Optional browser test dependency: @playwright/test (can be supplied via NODE_PATH).
const { chromium } = require('@playwright/test');
const { build } = require('esbuild');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { once } = require('node:events');

(async () => {
  const root = path.resolve(__dirname, '..');
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'promptman-instruction-ui-'));
  let browser;
  const server = http.createServer(async (req, res) => {
    const file = req.url === '/bundle.js' ? 'bundle.js' : req.url === '/bundle.css' ? 'bundle.css' : null;
    if (file) {
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/css');
      res.end(await fs.readFile(path.join(output, file))); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<html><head><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  try {
    await build({ stdin: { contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { LocaleProvider } from './src/lib/i18n';
      import Form from './src/components/AgentSkillForm';
      function Demo() {
        const [open, setOpen] = useState(true);
        return <LocaleProvider>{open ? <Form onCancel={() => setOpen(false)} onSuccess={() => setOpen(false)} /> : <button onClick={() => setOpen(true)}>重新打开</button>}</LocaleProvider>;
      }
      createRoot(document.getElementById('root')).render(<Demo />);
    `, resolveDir: root, loader: 'tsx' }, bundle: true, outfile: path.join(output, 'bundle.js'), platform: 'browser', jsx: 'automatic', tsconfig: path.join(root, 'tsconfig.json') });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.__calls = []; window.__job = null; window.__complete = false; window.__reject = false;
      window.electronAPI = {
        capabilities: { agentInstruction: 1 },
        invoke: async (channel, data) => {
          window.__calls.push({ channel, data });
          if (channel === 'settings:get') return { success: true, data: { language: 'zh', theme: 'light' } };
          if (channel === 'skill:instruction:agents') return { success: true, data: [{ id: 'codex', label: 'Codex' }, { id: 'claude', label: 'Claude Code' }] };
          if (channel === 'skill:instruction:start') {
            if (window.__reject) return { success: false, error: '未找到指定插件' };
            window.__job = { ...data, state: 'running', message: '正在安装完整 Plugin' };
            return { success: true, data: window.__job };
          }
          if (channel === 'skill:instruction:status') {
            if (window.__job && window.__complete) window.__job = { ...window.__job, state: 'completed', result: { verified: true, status: 'installed', name: 'volcengine-core', agent: 'codex', restartRequired: true } };
            return { success: true, data: window.__job };
          }
          return { success: true, data: [] };
        }, on() {}, removeListener() {},
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('heading', { name: '一句话添加技能' }).waitFor();
    assert.equal(await page.getByText('SKILL.md 快速模板', { exact: true }).count(), 0);
    await page.getByLabel('安装指令或仓库链接').fill('请按 https://github.com/volcengine/volcengine-agent-toolkit 的官方说明，为当前 Agent 安装 volcengine-core Plugin');
    assert.equal(await page.getByRole('button', { name: '安装到 Agent', exact: true }).isEnabled(), false);
    await page.getByLabel('安装到', { exact: true }).selectOption('codex');
    // A definitive rejection must allow editing and retrying with a new task ID.
    await page.evaluate(() => { window.__reject = true; });
    await page.getByRole('button', { name: '安装到 Agent', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '未找到指定插件' }).waitFor();
    await page.getByLabel('安装指令或仓库链接').fill('https://github.com/volcengine/volcengine-agent-toolkit volcengine-core Plugin');
    await page.evaluate(() => { window.__reject = false; });
    await page.getByRole('button', { name: '安装到 Agent', exact: true }).click();
    await page.getByRole('button', { name: '后台继续' }).click();
    await page.getByRole('button', { name: '重新打开' }).click();
    await page.getByRole('button', { name: '后台继续' }).waitFor();
    await page.evaluate(() => { window.__complete = true; });
    await page.getByText('安装成功，验证通过', { exact: true }).waitFor();
    const starts = await page.evaluate(() => window.__calls.filter((c) => c.channel === 'skill:instruction:start'));
    assert.equal(starts.length, 2); // rejected first request, then one successful request
    assert.equal(starts[1].data.agent, 'codex');
    assert.notEqual(starts[0].data.id, starts[1].data.id);
    await page.getByRole('button', { name: '手动创建到技能库' }).click();
    await page.getByText('SKILL.md 快速模板', { exact: true }).waitFor();
    console.log('Desktop skill instruction UI: passed (default entry, rejection recovery, native IPC request, background resume, manual fallback)');
  } finally {
    await browser?.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
    await fs.rm(output, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
