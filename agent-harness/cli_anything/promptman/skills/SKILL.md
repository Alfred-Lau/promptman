---
name: cli-anything-promptman
description: Agent-native CLI for the PromptMan desktop app (local-first AI prompt & Agent Skill workbench). Drive the real running app over its local HTTP API (127.0.0.1:38472) to search, read, create, update, version, and delete prompts and agent skills, with undo/redo snapshots and JSON output for automation. Use when an agent needs to query or manage a user's local PromptMan prompt/skill library.
---

# cli-anything-promptman

PromptMan 桌面版的 agent-native CLI harness（CLI-Anything 生态）。通过真实运行中的
PromptMan 本地 HTTP API 管理本机提示词与 Agent Skill 库：检索、读取、创建、更新、
版本管理、删除，支持本地快照撤销/重做。所有命令同时支持人类可读输出与 `--json` 机器输出。

## 前置依赖

1. **PromptMan 桌面版运行中**（Electron 应用，macOS/Windows）。CLI 未连接时会自动尝试
   `open -a PromptMan` 拉起并轮询等待（最长 15s）；`--no-launch` 可关闭拉起。
2. **CLI token**：桌面版首次启动自动生成 `~/.promptman/cli-token`（0600）。缺失时命令
   以退出码 4 失败并给出指引（"请先启动一次 PromptMan 桌面版"）。
3. 环境变量：
   - `PROMPTMAN_API_URL` — 覆盖 API 地址（默认 `http://127.0.0.1:38472`）
   - `PROMPTMAN_CLI_TOKEN` — 覆盖 token 文件（测试/CI 用）
   - `CLI_ANYTHING_PROMPTMAN_HOME` — 覆盖 undo 会话目录（默认 `~/.cli-anything-promptman`）

## 安装

```bash
cd agent-harness
pip3 install -e .            # 需要 click>=8.0；HTTP 全部走标准库 urllib
pip3 install -e ".[repl]"    # 可选：prompt_toolkit 增强 REPL（历史/自动补全）
```

验证：`cli-anything-promptman health` → `PromptMan 桌面版: 运行中 (v0.1.0)`。

## 命令总览

```
cli-anything-promptman [--json] [--no-launch] <command>   # 无子命令 → REPL
```

| 命令 | 说明 |
|---|---|
| `health` | app 状态/版本/API 地址（免 token） |
| `info` | 库概况：prompt/skill 数量、星标、使用次数、分类 Top |
| `prompts list [--limit N]` | 当前版本列表（默认 20，上限 500） |
| `prompts get <id>` | 单条完整内容（含正文） |
| `prompts search <query> [--limit N]` | 语义搜索（默认 20，上限 100；本地向量索引，新建内容索引可能延迟 1-2s） |
| `prompts create` | `--content/--content-file` 必填其一；可选 `--title --description --category --tags a,b --change-notes --library-id --prompt-id`（传 prompt-id 则同组新版本） |
| `prompts update <id>` | 可选字段至少一项：`--title --content/--content-file --description --category --tags --library-id --is-current-version/--no-is-current-version` |
| `prompts delete <id> [--yes]` | 删除单个版本 |
| `prompts versions <promptId>` | 版本组全部版本 |
| `prompts delete-group <promptId> [--yes]` | 删除全部版本 |
| `skills ...` | 与 prompts 完全对称；create 必填 `--name` + `--template/--template-file`，另有 `--parameters '<json>' --example X（可多次）` |
| `undo` / `redo` / `history` | 本地快照撤销栈 |
| `repl` | 交互模式（ReplSkin；删除可交互确认；`help`/`quit`） |

**id 辨析**：`id` = 单个版本的 id（get/update/delete 用它）；`promptId`/`skillId` = 版本组 id
（versions/delete-group、create 同组新版本用它）。list/get 输出中两者都带。

## --json 用法

- `--json` 是根选项：`cli-anything-promptman --json prompts list --limit 3`。
- 成功：stdout 输出 API 响应 JSON（mutation 命令补充 id 字段）。
- 失败：stdout 输出 `{"success": false, "error": "...", "exit_code": N}`，退出码不变。
- 人类模式下所有错误走 stderr，方便管道。

## 退出码

| 码 | 含义 | 处理建议 |
|---|---|---|
| 0 | 成功 | — |
| 1 | 一般错误（参数、404、API 错误、删除未加 --yes） | 读 error 字段修正后重试 |
| 3 | app 未运行且拉起失败 | 提示用户手动启动 PromptMan 桌面版 |
| 4 | CLI token 缺失 | 提示用户先启动一次桌面版生成 token |
| 5 | API 401 | token 与桌面版不匹配，提示用户重启一次桌面版 |

## 错误处理

- 删除类操作（delete/delete-group）在非交互环境**必须 `--yes`**，否则退出码 1 且不执行；REPL 内可交互确认。
- `update` 不带任何字段 → 客户端直接报"无有效更新字段"（与 API 语义一致），不产生网络请求。
- `search` 缺 query → 用法错误（退出码 1）。
- app 未运行 → 自动拉起 + 轮询 15s；仍失败给出安装/启动指引（退出码 3）。

## Undo/Redo 语义（本地快照）

- 只读操作（health/info/list/get/search/versions）不进撤销栈；变更操作（create/update/delete/delete-group）自动快照。
- `undo create` = 删除新建版本；`undo update` = PATCH 回操作前快照；
  `undo delete` = 用快照重新 POST——**服务端分配新 id**，输出含 `旧id -> 新id` 映射，版本组保持不变；
  `undo delete_group` = 按版本号升序逐条重建（新 id，版本号可能重排）。
- uses/lastUsedAt/isStarred 等行为数据不可随删除恢复（API 不暴露写入口）。
- 栈持久化 `~/.cli-anything-promptman/session.json`，文件锁 + 原子写，上限 100 条。

## Agent 工作流示例

### 1. 检索复用提示词（只读，不进撤销栈）
```bash
cli-anything-promptman --json prompts search "周报 总结"
cli-anything-promptman --json prompts get <id>
# 取 data.content 直接使用
```

### 2. 把对话成果沉淀为提示词（可容错）
```bash
cli-anything-promptman --json prompts create \
  --title "竞品分析框架" --category "分析" --tags "竞品,框架" \
  --content-file /tmp/framework.md
# 发现写错 → 立即撤销（实体被删除）→ 修正后重新创建
cli-anything-promptman undo
```

### 3. 版本化迭代（同组新版本）
```bash
PID=$(cli-anything-promptman --json prompts get <id> | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['promptId'])")
cli-anything-promptman --json prompts create --prompt-id "$PID" \
  --content-file v2.md --change-notes "强化输出格式约束"
cli-anything-promptman prompts versions "$PID"
```

### 4. 创建 Agent Skill 并验证可检索
```bash
cli-anything-promptman --json skills create --name "pr-review" \
  --template-file SKILL.md --description "代码评审清单" \
  --parameters '{"strictness":"high"}' --example "review 这个 PR" --tags "工程,评审"
sleep 2   # 本地向量索引可能延迟
cli-anything-promptman --json skills search "代码评审"
```

### 5. 库审计与清理
```bash
cli-anything-promptman --json info                       # 概况
cli-anything-promptman --json prompts list --limit 500   # 全量扫描
cli-anything-promptman --json prompts delete <id> --yes  # 脚本内删除必须 --yes
cli-anything-promptman history                           # 审计本次会话变更
```

## 边界与注意

- CLI 不直连数据库，不重新实现存储；所有读写都经过运行中的真实 app。
- 语义搜索命中质量取决于本地向量索引；精确查找请用 list + get。
- 撤销栈是本机文件，跨终端/跨设备各自独立。
