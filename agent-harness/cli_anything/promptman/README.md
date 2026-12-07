# cli-anything-promptman

PromptMan 桌面版的 **agent-native CLI harness**（[HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) 生态）。
通过真实运行中的 PromptMan 本地 HTTP API（`127.0.0.1:38472`，由 `electron/main/extensionServer.ts` 提供）
管理本机提示词与 Agent Skill 库——不直连数据库、不重新实现存储，后端就是真实软件。

## 功能

- `health` / `info`：app 状态、版本、库概况统计
- `prompts` / `skills` 对称命令组：`list` `get` `search` `create` `update` `delete` `versions` `delete-group`
- 语义搜索（本地向量索引）、版本组管理（同组新版本、版本历史、整组删除）
- `undo` / `redo` / `history`：变更操作本地快照撤销（删除恢复会分配新 id 并输出映射）
- 全局 `--json` 机器输出；删除类操作 `--yes` 确认保护；app 未运行自动拉起（macOS）
- `repl` 交互模式（ReplSkin 统一界面，无子命令时默认进入）

## 安装

```bash
cd agent-harness
pip3 install -e .             # 依赖仅 click>=8.0；HTTP 用标准库 urllib
pip3 install -e ".[repl]"     # 可选：prompt_toolkit 增强 REPL
```

> 若系统 Python 受 PEP 668 管理（如 Homebrew），建议使用 venv：
> `python3 -m venv .venv && .venv/bin/pip install -e .`

打包说明：PEP 420 namespace 包——`cli_anything/` 目录**没有也不能有** `__init__.py`；
`pip install -e .` 报 namespace 相关错误时先检查这一点。

## 前置条件

1. PromptMan 桌面版已安装并**运行中**（未运行时 CLI 自动 `open -a PromptMan` 并等待 15s）。
2. `~/.promptman/cli-token` 存在（桌面版首次启动自动生成，0600 权限）。

环境变量：`PROMPTMAN_API_URL`（API 地址）、`PROMPTMAN_CLI_TOKEN`（token 覆盖）、
`CLI_ANYTHING_PROMPTMAN_HOME`（undo 会话目录，默认 `~/.cli-anything-promptman`）。

## 用法速查

```bash
cli-anything-promptman health
cli-anything-promptman info
cli-anything-promptman prompts list --limit 20
cli-anything-promptman prompts search "周报 总结"
cli-anything-promptman prompts get <id>
cli-anything-promptman prompts create --content-file p.md --title "标题" --tags "a,b"
cli-anything-promptman prompts create --prompt-id <promptId> --content-file v2.md --change-notes "v2"
cli-anything-promptman prompts update <id> --title "新标题"
cli-anything-promptman prompts delete <id> --yes
cli-anything-promptman prompts versions <promptId>
cli-anything-promptman prompts delete-group <promptId> --yes
cli-anything-promptman skills create --name "pr-review" --template-file SKILL.md \
  --parameters '{"strictness":"high"}' --example "review 这个 PR"
cli-anything-promptman undo && cli-anything-promptman redo && cli-anything-promptman history
cli-anything-promptman --json prompts list --limit 3     # 机器输出
cli-anything-promptman repl                               # 交互模式（或直接不带子命令运行）
```

**id 辨析**：`id` = 单版本 id（get/update/delete）；`promptId`/`skillId` = 版本组 id
（versions/delete-group、create 同组新版本）。

**退出码**：0 成功 / 1 一般错误 / 3 app 未运行且拉起失败 / 4 token 缺失 / 5 API 401。

## 测试

```bash
cd agent-harness
python3 -m pytest cli_anything/promptman/tests/ -v --tb=no
```

- `test_core.py`：单元测试，mock HTTP，不依赖真实 app。
- `test_full_e2e.py`：打真实运行中的 PromptMan（app 未运行时**失败而非 skip**）；
  测试数据统一 `cli-e2e-` 前缀并在 finally 中清理；undo 会话经
  `CLI_ANYTHING_PROMPTMAN_HOME` 隔离，不污染真实撤销栈。

测试计划与最近一次结果见 `tests/TEST.md`。

## 目录结构

```
cli_anything/promptman/
├── __main__.py           # python3 -m cli_anything.promptman
├── promptman_cli.py      # Click 入口 + 命令面 + undo 引擎 + REPL
├── core/
│   ├── client.py         # HTTP client（urllib；401/404/网络错误分类）
│   ├── prompts.py        # prompt 操作 + payload 构建
│   ├── skills.py         # skill 操作 + payload 构建
│   └── session.py        # undo/redo 栈（文件锁 + 原子写）
├── utils/
│   ├── promptman_backend.py  # 找 app / 健康检查 / 自动拉起 / token 定位
│   └── repl_skin.py      # CLI-Anything 统一 REPL skin（官方文件，勿改）
├── skills/SKILL.md       # agent 技能说明（自包含）
└── tests/                # TEST.md + 单元测试 + E2E
```

更多 agent 工作流示例见 `../../examples/agent_quickstart.md` 与 `skills/SKILL.md`。
