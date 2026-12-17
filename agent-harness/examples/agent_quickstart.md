# Agent Quickstart — cli-anything-promptman

面向 AI agent 的典型工作流。约定：所有机器消费场景都加 `--json`（根选项，放子命令前），
错误也以 JSON 输出到 stdout，退出码语义：0 成功 / 1 一般错误 / 3 app 未运行 / 4 token 缺失 / 5 401。

新版桌面端默认仅允许 CLI 读取。写入、撤销和重做前，请用户在 Agent → CLI 中授权 15 分钟。所有使用本机令牌的客户端共享授权，到期、撤销或重启后恢复只读。遇到 HTTP 403 时请停止写入并提示用户。

## 0. 前置自检（每个会话开始时做一次）

```bash
cli-anything-promptman --json health
# {"ok": true, "version": "0.1.0", "api": "http://127.0.0.1:38472"}
```

- 退出码 3 → 提示用户启动 PromptMan 桌面版后重试（CLI 已自动尝试拉起 15s）。
- 退出码 4/5 → 提示用户启动/重启一次桌面版以生成/刷新 `~/.promptman/cli-token`。

## 1. 检索并复用提示词（只读链路）

```bash
# 语义搜索（本地向量索引）
cli-anything-promptman --json prompts search "小红书 爆款标题"
# 取第一条命中，读完整正文
ID=$(cli-anything-promptman --json prompts search "小红书 爆款标题" \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['data']; print(d['ids'][0] if d['ids'] else '')")
[ -n "$ID" ] && cli-anything-promptman --json prompts get "$ID"
```

要点：只读操作不进撤销栈，可随意调用；search 无命中时回退 `prompts list` 全量扫描。

## 2. 把产出沉淀进库（写入 + 可撤销）

```bash
cat > /tmp/new_prompt.md <<'EOF'
你是资深内容编辑。请基于以下素材输出 3 个标题候选……
EOF
cli-anything-promptman --json prompts create \
  --content-file /tmp/new_prompt.md \
  --title "爆款标题生成器" --category "自媒体" --tags "标题,小红书"
# => {"success": true, "id": "...", "promptId": "..."}
```

写错了？立即回滚：

```bash
cli-anything-promptman --json undo     # 删除刚创建的版本
cli-anything-promptman --json redo     # 又想要了 → 以新 id 重建（输出含 旧id -> 新id）
```

## 3. 版本化迭代（同组新版本，保留历史）

```bash
# 先从已有 prompt 拿版本组 id（promptId）
PID=$(cli-anything-promptman --json prompts get "$ID" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['promptId'])")
cli-anything-promptman --json prompts create --prompt-id "$PID" \
  --content-file /tmp/new_prompt_v2.md --change-notes "增加约束：标题不超过 20 字"
cli-anything-promptman --json prompts versions "$PID"   # 审计版本历史
```

## 4. 维护 Agent Skill 库

```bash
cli-anything-promptman --json skills create --name "weekly-report" \
  --template-file ./weekly_report_SKILL.md \
  --description "把散乱输入整理成结构化周报" \
  --parameters '{"audience":"管理层","tone":"简洁"}' \
  --example "把这堆聊天记录整理成周报" --tags "周报,结构化"
sleep 2   # 向量索引延迟
cli-anything-promptman --json skills search "周报"
```

## 5. 清理与审计（批量/脚本场景）

```bash
# 全量扫描（上限 500）
cli-anything-promptman --json prompts list --limit 500 > /tmp/all_prompts.json
# 脚本内删除必须 --yes（非交互保护）
cli-anything-promptman --json prompts delete <id> --yes
# 整组删除（含全部版本，危险；undo 可按版本升序重建，id 全部更新）
cli-anything-promptman --json prompts delete-group <promptId> --yes
# 本次会话变更审计
cli-anything-promptman --json history
```

## 6. REPL（人在环场景）

```bash
cli-anything-promptman            # 无子命令直接进 REPL
# REPL 内：help 查看命令；删除类操作会交互确认（无需 --yes）；
# --json <命令> 仍可用；quit 退出。
```

## 常见坑

- `update` 不传任何字段 → 退出码 1「无有效更新字段」（客户端预检，未发请求）。
- 删除不加 `--yes` → 退出码 1 且数据未被触碰。
- search 刚建完就搜可能搜不到 → sleep 1-2s 重试，或用 list 校验存在性。
- `get` 用单版本 id；`versions`/`delete-group` 用版本组 id（promptId/skillId）——混用会 404。
