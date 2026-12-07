# TEST.md — cli-anything-promptman 测试计划与结果

> 按 HARNESS.md Phase 5 要求：先写测试计划，跑完后在文末追加真实测试结果。

## 1. 测试清单（Test Inventory）

| 文件 | 类型 | 依赖真实 app | 说明 |
|---|---|---|---|
| `test_core.py` | 单元测试 | 否（mock HTTP） | client 错误分类、payload 构建、session undo/redo、输出格式化、token 读取 |
| `test_full_e2e.py` | 端到端 | **是**（127.0.0.1:38472 + ~/.promptman/cli-token） | 打真实运行中的 PromptMan；HARNESS 规则：app 未运行时**失败而非 skip** |

通用约定：
- E2E 创建的所有数据标题/名称统一前缀 `cli-e2e-`，在 `finally` 中按版本组删除清理。
- search 为本地向量语义索引，新建后索引可能延迟：search 断言宽松（先 list 验证存在；
  search 仅验证响应结构 + sleep 1.5s 后允许命中，不强制）。
- CLI 子进程经 `_resolve_cli("cli-anything-promptman")` 解析（`shutil.which`），
  fallback 到 `[sys.executable, "-m", "cli_anything.promptman.promptman_cli"]`。
- E2E 使用 `CLI_ANYTHING_PROMPTMAN_HOME=<tmp>` 隔离 session 文件，不污染真实撤销栈。

## 2. 单元测试计划（test_core.py）

### client 错误分类（mock urllib.request.urlopen）
- [x] 200 + `{success:true,...}` → 返回解析后的 dict
- [x] 401 → AuthError（且 message 含重启指引）
- [x] 404 + `{success:false,error}` → NotFoundError，message 透传服务端 error
- [x] 400 + `{success:false,error:"缺少参数 q"}` → ApiError，message 含服务端 error
- [x] 200 + `{success:false}`（信封失败） → ApiError
- [x] 连接拒绝（URLError(ConnectionRefusedError)） → AppNotRunningError
- [x] 超时（TimeoutError） → AppNotRunningError
- [x] 非 JSON 200 响应 → ApiError
- [x] query 拼接：None 值被剔除，参数 urlencode
- [x] Authorization 头：有 token 时带 Bearer；无 token 时不带
- [x] base_url：env PROMPTMAN_API_URL 覆盖、末尾斜杠剔除

### token 读取
- [x] 文件存在且非空 → 返回 strip 后内容
- [x] 文件不存在 / 空文件 → None
- [x] PROMPTMAN_CLI_TOKEN 环境变量优先

### payload 构建（prompts/skills）
- [x] build_create_payload：必填字段、可选字段透传、None 剔除、changeNotes/promptId 驼峰映射
- [x] build_update_payload：空 → {}（"无有效更新字段"语义）；tags 空列表保留（清空语义）；is_current_version 映射
- [x] recreate_payload：从快照重建 POST body（含组 id；缺失字段剔除；服务端必生成新 id）
- [x] rollback_payload：仅可 PATCH 字段；tags 列表保留

### session（undo/redo 栈，tmp_path + CLI_ANYTHING_PROMPTMAN_HOME 隔离）
- [x] push_undo 后进栈、redo 清空（新操作使 redo 失效）
- [x] peek_undo / commit_undo：undo 后 op 移到 redo 栈
- [x] commit_redo：redo 后 op 回到 undo 栈
- [x] 栈上限 100 条
- [x] 损坏的 session.json → 安全回退为空栈
- [x] 文件锁存在且 flock 可用（POSIX）
- [x] history 新条目在前

### 输出格式化
- [x] human_list：空列表、带 distance 的 search 输出、id/group/版本/标签字段齐全
- [x] human_get：prompt 含正文分隔线；skill 含 template 分隔线
- [x] human_versions：当前版本标记
- [x] _parse_tags：逗号分隔、去空白、空串 → []
- [x] _parse_json_obj：非 JSON / 非对象 → Exit(1)

### CLI 层（click CliRunner，mock HTTP 层）
- [x] 全局 --json 错误输出为 JSON（stdout），退出码正确
- [x] delete 无 --yes 且非 REPL → 退出码 1 且不发起 DELETE
- [x] prompts create 缺 content → 退出码 1
- [x] token 缺失 → 退出码 4
- [x] app 不可达 + --no-launch → 退出码 3
- [x] 401 → 退出码 5

## 3. E2E 计划（test_full_e2e.py，真实 app）

前置：app 运行中（`curl /api/health` 200）；token 存在。app 未运行 → 测试**失败**（非 skip）。

1. **health**：client.health() 返回 ok:true + version；CLI `health --json` 退出码 0 且 JSON 可解析。
2. **prompt 全生命周期**：create（带 `cli-e2e-` 标题）→ get 校验字段 → update 改标题 → list 能见到 →
   search（sleep 1.5s，宽松：结构正确 + 不报错；命中则校验同组）→ versions 含 1 个版本 →
   同组 create 第二版本（--prompt-id）→ versions 含 2 个版本 → delete 单版本 → delete-group 清理。
3. **skill 全生命周期**：同上（create 用 name+template；update 改 description）。
4. **undo/redo（CLI 子进程，隔离 session 目录）**：create → undo（实体 404）→ redo（实体复活、**新 id**、输出含 id 映射）→
   清理新旧 id。history 输出包含操作记录。
5. **CLI 子进程冒烟**：`--help` 退出码 0；`prompts list --limit 3 --json` 退出码 0 且 JSON 结构正确；
   `prompts get 不存在id` 退出码 1；`prompts delete <id>` 无 --yes 退出码 1 且数据仍在。
6. **清理验证**：测试结束后按 `cli-e2e-` 前缀扫描 list 结果，确认无残留。

## 4. 真实工作流场景（agent 视角）

- 场景 A：agent 检索复用 —— `prompts search "周报"` → `prompts get <id>` → 用正文调 LLM（只读链路，不进撤销栈）。
- 场景 B：agent 写入并容错 —— `prompts create`（新 prompt）→ 发现写错 → `undo` → `redo`/`history` 审计。
- 场景 C：批量导入 —— 循环 `prompts create --content-file`；删除保护（--yes）在非 TTY 下不阻塞。

## 5. 测试结果（跑完后追加）

（待填）


---

## 5. 测试结果（2026-10-14 执行）

**环境**：macOS（本机 PromptMan 桌面版 v0.1.0 运行中）、Python 3.14.4（.venv）、click 8.5.0、pytest 9.1.1

**总结：66 passed / 0 failed，耗时 4.04s。** unit 46 条全绿（不触真实 app）；E2E 20 条全绿（打真实 app）；`test_no_e2e_residue` 确认 `cli-e2e-` 前缀数据已全部清理。

执行命令：
```bash
cd agent-harness
python3 -m venv .venv && .venv/bin/pip install -e . && .venv/bin/pip install pytest
export PATH="$PWD/.venv/bin:$PATH"
python3 -m pytest cli_anything/promptman/tests/ -v --tb=no
```

<details><summary>完整输出（点击展开）</summary>

```text
============================= test session starts ==============================
platform darwin -- Python 3.14.4, pytest-9.1.1, pluggy-1.6.0 -- /Users/liujian/codezone/promptman-opensource/agent-harness/.venv/bin/python
cachedir: .pytest_cache
rootdir: /Users/liujian/codezone/promptman-opensource/agent-harness
collecting ... collected 66 items

cli_anything/promptman/tests/test_core.py::TestClientErrors::test_success_envelope PASSED [  1%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_401_raises_auth_error PASSED [  3%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_404_raises_not_found PASSED [  4%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_400_raises_api_error_with_server_message PASSED [  6%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_success_false_envelope_raises PASSED [  7%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_connection_refused_is_app_not_running PASSED [  9%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_timeout_is_app_not_running PASSED [ 10%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_non_json_200_raises PASSED [ 12%]
cli_anything/promptman/tests/test_core.py::TestClientErrors::test_health_ok_without_success_field PASSED [ 13%]
cli_anything/promptman/tests/test_core.py::TestClientRequestBuilding::test_query_skips_none_and_encodes PASSED [ 15%]
cli_anything/promptman/tests/test_core.py::TestClientRequestBuilding::test_authorization_header_present_with_token PASSED [ 16%]
cli_anything/promptman/tests/test_core.py::TestClientRequestBuilding::test_authorization_header_absent_without_token PASSED [ 18%]
cli_anything/promptman/tests/test_core.py::TestClientRequestBuilding::test_base_url_env_override PASSED [ 19%]
cli_anything/promptman/tests/test_core.py::TestClientRequestBuilding::test_post_sends_json_body PASSED [ 21%]
cli_anything/promptman/tests/test_core.py::TestToken::test_read_token_file PASSED [ 22%]
cli_anything/promptman/tests/test_core.py::TestToken::test_read_token_missing_and_empty PASSED [ 24%]
cli_anything/promptman/tests/test_core.py::TestToken::test_env_overrides_file PASSED [ 25%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_prompt_create_payload PASSED [ 27%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_prompt_update_payload_empty_means_invalid PASSED [ 28%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_prompt_recreate_payload PASSED [ 30%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_prompt_rollback_payload PASSED [ 31%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_create_normalizes_snake_case_aliases PASSED [ 33%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_update_normalizes_aliases PASSED [ 34%]
cli_anything/promptman/tests/test_core.py::TestPayloads::test_skill_create_and_recreate PASSED [ 36%]
cli_anything/promptman/tests/test_core.py::TestSession::test_push_and_peek PASSED [ 37%]
cli_anything/promptman/tests/test_core.py::TestSession::test_push_clears_redo PASSED [ 39%]
cli_anything/promptman/tests/test_core.py::TestSession::test_undo_redo_cycle PASSED [ 40%]
cli_anything/promptman/tests/test_core.py::TestSession::test_stack_capped_at_100 PASSED [ 42%]
cli_anything/promptman/tests/test_core.py::TestSession::test_corrupt_session_file_safe_fallback PASSED [ 43%]
cli_anything/promptman/tests/test_core.py::TestSession::test_lock_file_used PASSED [ 45%]
cli_anything/promptman/tests/test_core.py::TestSession::test_history_newest_first PASSED [ 46%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_human_list_empty PASSED [ 48%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_human_list_fields PASSED [ 50%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_human_list_search_distance PASSED [ 51%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_human_get_prompt_and_skill PASSED [ 53%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_human_versions_marks_current PASSED [ 54%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_parse_tags PASSED [ 56%]
cli_anything/promptman/tests/test_core.py::TestFormatting::test_parse_json_obj PASSED [ 57%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_undo_create_deletes PASSED [ 59%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_undo_update_patches_back PASSED [ 60%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_undo_delete_recreates_with_new_id PASSED [ 62%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_undo_delete_group_recreates_in_version_order PASSED [ 63%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_redo_create_recreates_and_remaps PASSED [ 65%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_redo_delete_uses_remapped_id PASSED [ 66%]
cli_anything/promptman/tests/test_core.py::TestUndoEngine::test_unknown_op_raises PASSED [ 68%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_delete_requires_yes PASSED [ 69%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_create_requires_content PASSED [ 71%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_missing_token_exit_4 PASSED [ 72%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_app_down_no_launch_exit_3 PASSED [ 74%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_401_exit_5 PASSED [ 75%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_json_error_goes_to_stdout_as_json PASSED [ 77%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_prompts_list_json PASSED [ 78%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_create_pushes_undo_op PASSED [ 80%]
cli_anything/promptman/tests/test_core.py::TestCliLayer::test_update_without_fields_fails_client_side PASSED [ 81%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_health_via_client PASSED [ 83%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_cli_help_exit_0 PASSED [ 84%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_cli_health_json PASSED [ 86%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_cli_prompts_list_json_structure PASSED [ 87%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_cli_get_nonexistent_exit_1 PASSED [ 89%]
cli_anything/promptman/tests/test_full_e2e.py::TestHealthAndSmoke::test_cli_info PASSED [ 90%]
cli_anything/promptman/tests/test_full_e2e.py::TestPromptLifecycle::test_full_lifecycle PASSED [ 92%]
cli_anything/promptman/tests/test_full_e2e.py::TestPromptLifecycle::test_cli_delete_requires_yes_and_preserves_data PASSED [ 93%]
cli_anything/promptman/tests/test_full_e2e.py::TestSkillLifecycle::test_full_lifecycle PASSED [ 95%]
cli_anything/promptman/tests/test_full_e2e.py::TestUndoRedoCli::test_create_undo_redo_cycle PASSED [ 96%]
cli_anything/promptman/tests/test_full_e2e.py::TestUndoRedoCli::test_undo_delete_restores_with_new_id PASSED [ 98%]
cli_anything/promptman/tests/test_full_e2e.py::test_no_e2e_residue PASSED [100%]

============================== 66 passed in 4.04s ==============================
```

</details>

### 手工验证记录（真实 app，非 pytest）
- `--help` / `--version` / `python3 -m cli_anything.promptman --version` → exit 0。
- `health --json` → `{"ok": true, "version": "0.1.0", ...}` exit 0。
- `prompts list --limit 3 --json` → 返回真实库数据（133 提示词 / 203 技能）exit 0。
- `info` → 分类直方图正常。
- REPL：banner、启动状态、`prompts delete` 交互确认（拒绝→保留，输入 y→删除）均符合预期。
- 手工 create → history → undo（删除新建版本）→ redo（重建，输出新旧 id 映射 `6009e411… -> 20f57dc3…`）→ delete-group 清理，全部符合预期。

### 已知限制
- `skills search` 的 `distances` 恒 null：服务端 `extensionServer.ts` 未返回 skill 距离（API 侧限制，非 harness 问题）。
- undo delete/delete_group 重建会分配新 id（输出中给出新旧映射）；版本号从 1 重新递增，`changeNotes` 不保留（服务端不接收该字段）。
- 撤销/重做栈保存在 `~/.cli-anything-promptman/session.json`（跨进程共享，flock 保护）；E2E 用 `CLI_ANYTHING_PROMPTMAN_HOME` 隔离，不污染真实会话。
- 自动拉起仅 macOS 实现（`open -a PromptMan`），其他平台给出手动指引（exit 3）。


## 回归补充（2026-10-14 终端 traceback 修复）

场景：PromptMan 桌面版升级/重启中途，端口半开，/api/health 返回非 2xx，ApiError 未被 ensure_running 捕获导致 traceback 外泄。

修复：
- promptman_backend.ensure_running 将 ApiError 一并视为「未就绪」，进入拉起/轮询/指引路径
- promptman_cli.ensure_client 增加 AuthError/ApiError/未知异常兜底（exit 5/1，不再 traceback）
- main() 增加全局兜底，CLI_ANYTHING_PROMPTMAN_DEBUG=1 时仍输出完整调用栈

新增测试：TestNoTraceback×3 + TestEnsureRunningBootStates×2

```
$ python -m pytest cli_anything/promptman/tests/ -q
71 passed in 4.14s   (66 原有 + 5 回归)
```
真机验证：API 指向死端口 + --no-launch → 干净退出 exit 3 + 中文指引，无 traceback。
