# 桌面端一句话添加技能

桌面应用进入「技能 → 新建技能」，默认显示「一句话添加技能」，不再先打开元数据表单。

可以直接粘贴：

```text
请按 https://github.com/volcengine/volcengine-agent-toolkit 的官方说明，为当前 Agent 安装 volcengine-core Plugin
```

1. 自动检测本机 Codex / Claude Code CLI；只有一个宿主时自动选择，多个时选择目标。
2. 点击「安装到 Agent」。Plugin 使用宿主原生 marketplace / plugin 命令完整安装；单个 Skill 使用 skills CLI。
3. 等待安装清单校验，查看成功、已安装或失败结果。完成后在目标 Agent 中新开对话。

不需要运行 `promptman agent connect`，也不需要打开网站。桌面渲染进程通过已有 preload IPC
调用主进程安装服务，主进程复用随应用打包的 `cli/agent-install.js`。

只粘贴公开 GitHub 仓库根链接时，会先探测技能；单个直接安装，多个显示目标选择。
带明确 Skill / Plugin 名称的指令不需要再次选择技能。当前仅支持 GitHub 根链接，非根目录链接、
未知插件格式或宿主会明确报错，不会执行 README 中任意 shell 指令。

「手动创建到技能库」保留原来的模板、编辑与保存流程；编辑已有技能和新建版本继续使用原表单。
这里的安装目标是所选 Agent 的用户级安装位置。PromptMan 现有的目录扫描/监听仍按原设置工作。

## 任务与故障处理

- 主进程持有安装任务，选择「后台继续」后可离开输入界面，重新打开将恢复运行中的任务。
- 重复提交同一任务 ID 不会重复执行；不同窗口不能读取其他窗口的任务。
- 安装命令退出后，校验宿主清单中的目标、来源和启用状态。无法校验时不显示成功。
- 来源冲突不覆盖本地配置；安装失败可修改指令后重试。
- 应用关闭会丢失内存任务记录，重新尝试前应查看宿主安装清单。
- GUI 启动时补充 `~/.local/bin`、Homebrew 和 nvm 的常用 PATH，避免 Finder 启动时找不到 CLI。
- 需要系统已安装宿主 CLI；单个 Skill 安装还需要 npm/npx。当前验证环境为 macOS。

## 开发验证

```sh
pnpm exec tsc -p electron/tsconfig.json --noEmit
pnpm exec tsc --noEmit
node --test scripts/agent-install-test.cjs
node --import tsx --test scripts/agent-instruction-jobs-test.ts
```

可选渲染层浏览器测试需要 `esbuild` 与 `@playwright/test`（可通过工作区 `NODE_PATH` 提供后者）：

```sh
node scripts/skill-instruction-ui-test.cjs
```

浏览器测试打包真实 `AgentSkillForm`，模拟 Electron IPC，验证默认入口、目标选择、拒绝后的修改重试、
后台任务恢复与手动创建回退，不访问真实资料库，也不安装真实插件。

## 升级后提示 No handler registered

Next.js 界面会热更新，Electron 主进程不会。源码和 dist-electron 已包含新 handler，
也不代表正在运行的旧主进程已加载它。兼容检查会阻止旧 preload 发起新安装请求，并提示完整重启。

保存未完成的内容后，在 macOS 用 Cmd+Q 完整退出 PromptMan（仅关窗口可能仍驻留托盘），
停止原开发命令，在仓库重新运行 `pnpm dev`。不要只刷新界面。
安装版需要重新打包安装含新主进程的版本，重启旧安装包不会新增接口。
