# PROMPTMAN.md — cli-anything-promptman 项目分析记录（HARNESS Phase 1）

> 按 HKUDS/CLI-Anything 的 HARNESS.md 方法论完成的 Phase 1 调研记录。
> 本文件是后续设计/实现的事实依据，随实现演进同步更新。

## 1. 软件概况

| 项 | 内容 |
|---|---|
| 软件 | PromptMan —— 本地优先的 AI 提示词 & Agent Skill 工作台 |
| 形态 | Electron + Next.js 桌面应用（macOS / Windows） |
| 可编程面 | 本地 HTTP API（`electron/main/extensionServer.ts`），仅监听 `127.0.0.1:38472` |
| 数据存储 | 本地 SQLite + 本地向量语义索引（应用私有，**harness 不直接读写**） |
| 现有 CLI | `cli/promptman.js`（Node，只读）——本 harness 为 Python Click 全功能版，参考其 token/拉起/退出码设计 |

HARNESS 类型：**API-wrapper harness**（同官方 Zoom/Exa/Obsidian 一类）。后端是真实运行中的
PromptMan 桌面应用，CLI 通过 HTTP 调用真实软件；不重新实现存储、不直连 SQLite。

## 2. API 映射（实测 + 源码双重确认）

- 鉴权：除 `/api/health` 外全部需要 `Authorization: Bearer <token>`；
  token 文件 `~/.promptman/cli-token`（0600，桌面版首次启动生成）。缺失 → 退出码 4；401 → 退出码 5。
- 响应信封：成功 `{success:true, data:...}` 或 `{success:true, id, promptId/skillId}`；失败 `{success:false, error}`。
- 错误码语义（源码确认）：GET/DELETE 单条不存在 → 404；POST/PATCH 参数错误 → 400；search 缺 `q` → 400；未鉴权 → 401。

| 方法 | 路径 | 说明 | 实测要点 |
|---|---|---|---|
| GET | `/api/health` | 免鉴权 | 返回 `{ok:true, version:"0.1.0"}`（无 success 字段，解析时特判） |
| GET | `/api/prompts/current?limit=N` | 当前版本列表 | 默认100/上限500；返回 `{ids[], metadatas[]}`，metadatas 含完整 content |
| GET | `/api/prompts/search?q=&limit=N` | 语义搜索 | 默认20/上限100；返回 `{ids[], metadatas[], distances[]}`；本地向量索引，新建后可能有索引延迟 |
| GET | `/api/prompts/{id}` | 单条 metadata | 404 `提示词不存在` |
| GET | `/api/prompts/versions/{promptId}` | 版本组全部版本 | 返回 `{success:true, data:[...]}` |
| POST | `/api/prompts` | 创建 | content 必填；title 缺省自动取 content 前50字；传 promptId 则在同组创建新版本；返回 `{success,id,promptId}` |
| PATCH | `/api/prompts/{id}` | 更新 | 可选 title/content/description/category/libraryId/tags[]/isCurrentVersion；空 body → 400 `无有效更新字段` |
| DELETE | `/api/prompts/{id}` | 删除单版本 | 404 不存在 |
| DELETE | `/api/prompts/group/{promptId}` | 删除整组 | 始终 200（幂等） |
| GET/POST/PATCH/DELETE | `/api/skills/...` | 与 prompts 完全对称 | POST 必填 name+template；PATCH 可选 name/description/category/template/libraryId/parameters(对象)/examples[]/tags[]/isCurrentVersion |

### 数据模型（metadata 实测字段）

- **PromptMetadata**：title, content, description?, category?, tags?[], createdAt, updatedAt, version, promptId,
  isCurrentVersion?, changeNotes?, libraryId?, isStarred?, uses?, lastUsedAt?（实测还见 accent/cloudId/isPublic/tagIds 等扩展字段，透传不解释）
- **AgentSkillMetadata**：name, description, category, template, parameters?, examples?[], tags?[], createdAt,
  updatedAt, version, skillId, isCurrentVersion?, libraryId?, isStarred?, uses?, lastUsedAt?（实测还见 platforms/fileTree/packageDir 等扩展字段）

### id 与 promptId/skillId 的关系

- `id` = 单个**版本**的 id（GET/PATCH/DELETE 单条都用它）。
- `promptId` / `skillId` = **版本组** id（versions/delete-group、create 同组新版本用它）。
- 实测：prompt 的 id 形如 `p_<ts>_<rand>`，skill 的 id 为 UUID；新建 prompt 的 id 为 UUID（服务端 randomUUID）。

## 3. 关键设计决策

1. **纯标准库 HTTP**：`urllib.request`，不引 requests。依赖只有 `click>=8.0`；`prompt_toolkit` 为可选 extras（REPL 增强）。
2. **错误分类**（client 层抛异常，CLI 层映射退出码）：
   - 连接拒绝/超时/DNS → `AppNotRunningError` → 触发拉起流程，最终失败退 3；
   - 401 → `AuthError` → 退 5；404 → `NotFoundError` → 退 1；`success:false`/其他 4xx/5xx → `ApiError` → 退 1。
   - `/api/health` 无 `success` 字段，成功判定只看 HTTP 200 + `ok:true`。
3. **自动拉起**：请求遇网络错误 → macOS `open -a PromptMan` → 轮询 health（500ms×最长15s）→
   失败时给出安装/启动指引（/Applications 检测）。`--no-launch` 跳过拉起直接退 3。非 macOS 平台不支持自动拉起，直接给指引。
4. **undo/redo（本地快照语义）**：只读操作（list/get/search/versions/health/info）不进栈；变更操作先取快照再执行：
   - create：执行后 GET 全量快照入栈；undo = DELETE 该版本 id；
   - update：执行前 GET 快照；undo = PATCH 回 before（仅可 PATCH 字段）；
   - delete：执行前 GET 快照；undo = 用快照重新 POST（**服务端生成新 id**，输出新旧 id 映射，组 id 保持）；
   - delete_group：执行前 GET versions 全部快照；undo = 按 version 升序逐条 POST 回同组（新 id，尽力恢复，版本号可能重排）。
   - 栈持久化 `~/.cli-anything-promptman/session.json`（可用 `CLI_ANYTHING_PROMPTMAN_HOME` 覆盖，测试用），
     锁文件 + fcntl flock 防并发写坏，原子写（tmp+rename），栈上限 100 条。
   - 执行 undo/redo 采用 peek → 执行 → commit 流程，执行失败不动栈。
5. **双输出**：所有命令人类可读输出为默认；全局 `--json` 输出机器可读 JSON（API 响应原样透传为主）。
   `--json` 模式下错误也以 JSON 形式输出到 stdout（agent 友好），退出码不变。
   `--json` 同时接受两种位置：根组（`--json prompts list`）与任意叶子命令末尾（`prompts list --json`，
   通过每个叶子命令上的 eager flag 回写 `ctx.obj["json"]` 实现，agent 拼接命令更不容易出错）。
6. **删除保护**：delete/delete-group 非交互环境必须 `--yes`；REPL 内可交互确认。
7. **E2E 数据隔离**：测试数据标题统一 `cli-e2e-` 前缀，finally 中按组删除清理；search 断言容忍索引延迟
   （先 list 验证存在，search 仅验证结构 + sleep 后宽松匹配）。

## 4. 命令面设计（Phase 2 结论）

```
cli-anything-promptman [--json] [--no-launch] <command>   # 无子命令 → REPL
├── health                          app 状态/版本/API 地址
├── info                            库概况统计
├── prompts  list|get|search|create|update|delete|versions|delete-group
├── skills   list|get|search|create|update|delete|versions|delete-group
├── undo | redo | history           本地快照撤销栈
└── repl                            交互模式（ReplSkin）
```

退出码：0 成功 / 1 一般错误 / 3 app 未运行且拉起失败 / 4 token 缺失 / 5 API 401（与 Node CLI 对齐）。

## 5. 风险与边界

- 语义搜索是本地向量索引，新建内容索引有延迟 → 文档与测试均已按"宽松断言"处理。
- undo delete/delete_group 重建会生成新 id，不能恢复 uses/lastUsedAt/isStarred 等行为数据 → 输出中明确提示。
- 向量索引在 delete 后可能有残留延迟，不影响正确性（id 已失效）。
- 会话栈是本地文件，多设备/多终端各自独立；flock 仅防同机并发写坏，不保证跨进程 undo 执行的原子性（尽力而为）。
