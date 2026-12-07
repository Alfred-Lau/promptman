"""cli-anything-promptman — Click entrypoint, command surface, undo engine, REPL.

Exit codes (aligned with the Node read-only CLI in cli/promptman.js):
    0  success
    1  general error (usage, 404, API error, ...)
    3  PromptMan app not running and auto-launch failed
    4  CLI token missing
    5  API 401 (token stale)
"""

from __future__ import annotations

import contextlib
import json
import os
import shlex
import time
from pathlib import Path

import click

from cli_anything.promptman import __version__
from cli_anything.promptman.core import prompts as prompts_mod
from cli_anything.promptman.core import session
from cli_anything.promptman.core import skills as skills_mod
from cli_anything.promptman.core.client import (
    ApiError,
    AppNotRunningError,
    AuthError,
    PromptManClient,
    TokenMissingError,
)
from cli_anything.promptman.utils import promptman_backend as backend

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_APP_DOWN = 3
EXIT_NO_TOKEN = 4
EXIT_UNAUTHORIZED = 5

ENTITY = {
    "prompt": {
        "mod": prompts_mod,
        "label": "提示词",
        "group_field": "promptId",
        "title_key": "title",
        "empty_title": "(无标题)",
    },
    "skill": {
        "mod": skills_mod,
        "label": "技能",
        "group_field": "skillId",
        "title_key": "name",
        "empty_title": "(未命名)",
    },
}

def _json_flag_cb(ctx, param, value):
    """Leaf-command --json convenience: mirrors the global root flag."""
    if value and isinstance(ctx.obj, dict):
        ctx.obj["json"] = True
    return value


# `--json` is a root-group option, but agents/users naturally also write
# `prompts list --json`; accept it on every leaf command too.
JSON_OPT = click.option(
    "--json", "json_local", is_flag=True, default=False, expose_value=False,
    callback=_json_flag_cb,
    help="机器可读 JSON 输出（等同全局 --json）",
)


# ---------------------------------------------------------------------------
# output / error plumbing
# ---------------------------------------------------------------------------


def emit_json(obj) -> None:
    click.echo(json.dumps(obj, ensure_ascii=False, indent=2))


def fail(ctx, message: str, code: int = EXIT_ERROR) -> None:
    """Print an error (JSON on stdout in --json mode) and exit with `code`."""
    obj = ctx.obj or {}
    if obj.get("json"):
        emit_json({"success": False, "error": message, "exit_code": code})
    else:
        click.echo(f"cli-anything-promptman: {message}", err=True)
    raise click.exceptions.Exit(code)


@contextlib.contextmanager
def api_context(ctx):
    """Map client exceptions to exit codes."""
    try:
        yield
    except TokenMissingError as e:
        fail(ctx, str(e), EXIT_NO_TOKEN)
    except AppNotRunningError as e:
        fail(ctx, str(e), EXIT_APP_DOWN)
    except AuthError as e:
        fail(ctx, str(e), EXIT_UNAUTHORIZED)
    except ApiError as e:
        fail(ctx, str(e), EXIT_ERROR)


def ensure_client(ctx, need_token: bool = True) -> PromptManClient:
    """Build a client, verify token, make sure the app is up (launch if needed)."""
    obj = ctx.obj or {}
    client = PromptManClient()
    if need_token:
        try:
            client.require_token()
        except TokenMissingError as e:
            fail(ctx, str(e), EXIT_NO_TOKEN)

    def _notify(msg: str) -> None:
        # always stderr: never corrupt --json stdout
        click.echo(f"cli-anything-promptman: {msg}", err=True)

    try:
        backend.ensure_running(client, no_launch=obj.get("no_launch", False),
                               notifier=_notify)
    except AppNotRunningError as e:
        fail(ctx, str(e), EXIT_APP_DOWN)
    except AuthError as e:
        fail(ctx, str(e), EXIT_UNAUTHORIZED)
    except ApiError as e:
        fail(ctx, str(e), EXIT_ERROR)
    except Exception as e:
        # environment probes must never leak a raw traceback to the terminal
        fail(ctx, f"检测 PromptMan 运行状态时出现意外错误：{type(e).__name__}: {e}",
             EXIT_ERROR)
    return client


# ---------------------------------------------------------------------------
# human-readable formatting
# ---------------------------------------------------------------------------


def _fmt_tags(meta: dict) -> str:
    tags = meta.get("tags")
    return ", ".join(tags) if isinstance(tags, list) and tags else "-"


def _entity_title(kind: str, meta: dict) -> str:
    cfg = ENTITY[kind]
    return meta.get(cfg["title_key"]) or cfg["empty_title"]


def human_list(kind: str, body: dict, with_distance: bool = False) -> None:
    cfg = ENTITY[kind]
    data = body.get("data") if isinstance(body, dict) else {}
    ids = data.get("ids") or []
    metas = data.get("metadatas") or []
    distances = data.get("distances") or []
    if not ids:
        click.echo(f"{cfg['label']}: (空)")
        return
    click.echo(f"{cfg['label']} ({len(ids)}):")
    for i, meta in enumerate(metas):
        meta = meta if isinstance(meta, dict) else {}
        title = _entity_title(kind, meta)
        gid = meta.get(cfg["group_field"]) or "-"
        ver = meta.get("version", "?")
        cur = " 当前" if meta.get("isCurrentVersion") else ""
        lib = meta.get("libraryId") or "默认"
        dist = ""
        if with_distance and i < len(distances):
            try:
                dist = f"  相似度:{float(distances[i]):.4f}"
            except (TypeError, ValueError):
                dist = ""
        click.echo(
            f"  {i + 1}. {title}  [id: {ids[i]}]  [{cfg['group_field']}: {gid}]"
            f"  [v{ver}{cur}]  [库: {lib}]  [标签: {_fmt_tags(meta)}]{dist}"
        )


def human_get(kind: str, body: dict, requested_id: str | None = None) -> None:
    cfg = ENTITY[kind]
    m = body.get("data") if isinstance(body, dict) else {}
    m = m if isinstance(m, dict) else {}
    gid = m.get(cfg["group_field"]) or ""
    cur = "  [当前]" if m.get("isCurrentVersion") else ""
    click.echo(f"名称: {_entity_title(kind, m) if kind == 'skill' else m.get('title', '')}")
    click.echo(f"id: {requested_id or gid}  {cfg['group_field']}: {gid}  v{m.get('version', '?')}{cur}")
    click.echo(f"库: {m.get('libraryId') or '默认'}  分类: {m.get('category') or '-'}"
               f"  更新: {m.get('updatedAt') or m.get('createdAt') or '-'}"
               f"  使用次数: {m.get('uses', 0)}")
    click.echo(f"标签: {_fmt_tags(m)}")
    if m.get("description"):
        click.echo(f"描述: {m['description']}")
    if m.get("changeNotes"):
        click.echo(f"变更说明: {m['changeNotes']}")
    if kind == "prompt":
        click.echo("--- 正文 ---")
        click.echo(m.get("content") or "(空)")
    else:
        if isinstance(m.get("parameters"), dict) and m["parameters"]:
            click.echo(f"参数: {json.dumps(m['parameters'], ensure_ascii=False)}")
        if isinstance(m.get("examples"), list) and m["examples"]:
            click.echo("--- examples ---")
            for ex in m["examples"]:
                click.echo(f"  · {ex}")
        click.echo("--- SKILL.md / template ---")
        click.echo(m.get("template") or "(空)")


def human_versions(kind: str, body: dict) -> None:
    cfg = ENTITY[kind]
    items = body.get("data") if isinstance(body, dict) else []
    items = items if isinstance(items, list) else []
    if not items:
        click.echo(f"{cfg['label']}版本: (空)")
        return
    click.echo(f"{cfg['label']}版本 ({len(items)}):")
    for i, v in enumerate(items):
        v = v if isinstance(v, dict) else {}
        title = _entity_title(kind, v)
        cur = "  [当前]" if v.get("isCurrentVersion") else ""
        notes = f"  说明: {v['changeNotes']}" if v.get("changeNotes") else ""
        click.echo(
            f"  {i + 1}. v{v.get('version', '?')}{cur}  {title}  id: {v.get('id', '-')}"
            f"  更新: {v.get('updatedAt') or v.get('createdAt') or '-'}{notes}"
        )


def _fmt_ts(ts) -> str:
    try:
        return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(float(ts)))
    except (TypeError, ValueError, OSError):
        return "-"


# ---------------------------------------------------------------------------
# small parsing helpers
# ---------------------------------------------------------------------------


def _resolve_text(ctx, inline: str | None, file_path: str | None, flag: str) -> str | None:
    if inline is not None and file_path:
        fail(ctx, f"{flag} 与 {flag}-file 只能二选一", EXIT_ERROR)
    if file_path:
        try:
            return Path(file_path).read_text(encoding="utf-8")
        except OSError as e:
            fail(ctx, f"读取文件失败（{file_path}）: {e}", EXIT_ERROR)
    return inline


def _parse_tags(raw: str | None) -> list[str] | None:
    if raw is None:
        return None
    return [t.strip() for t in raw.split(",") if t.strip()]


def _parse_json_obj(ctx, raw: str | None, flag: str) -> dict | None:
    if raw is None:
        return None
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError as e:
        fail(ctx, f"{flag} 不是合法 JSON: {e}", EXIT_ERROR)
    if not isinstance(obj, dict):
        fail(ctx, f"{flag} 必须是 JSON 对象", EXIT_ERROR)
    return obj


def _confirm_or_fail(ctx, yes: bool, prompt_text: str) -> None:
    """Delete protection: --yes in scripts, interactive confirm in the REPL."""
    if yes:
        return
    if (ctx.obj or {}).get("repl"):
        if click.confirm(f"  {prompt_text}", default=False):
            return
        click.echo("  已取消")
        raise click.exceptions.Exit(EXIT_OK)
    fail(ctx, "删除类操作需要确认：请加 --yes，或在 repl 交互模式中执行（可交互确认）", EXIT_ERROR)


# ---------------------------------------------------------------------------
# undo / redo engine (local snapshot semantics — see PROMPTMAN.md §3.4)
# ---------------------------------------------------------------------------


def execute_undo(client: PromptManClient, op: dict) -> list[str]:
    kind = op.get("kind", "prompt")
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    notes: list[str] = []
    action = op.get("op")
    if action == "create":
        mod.delete(client, op["current_id"])
        notes.append(f"已删除新建的{cfg['label']}版本 {op['current_id']}")
    elif action == "update":
        body = mod.rollback_payload(op.get("before") or {})
        if body:
            mod.update(client, op["current_id"], **body)
        notes.append(f"已将 {op['current_id']} 恢复到更新前快照")
    elif action == "delete":
        snap = op.get("snapshot") or {}
        resp = mod.create(client, **mod.recreate_payload(snap, op.get("group_id")))
        new_id = resp.get("id")
        new_gid = resp.get(cfg["group_field"]) or op.get("group_id")
        notes.append(
            f"已重建{cfg['label']}（新 id）: {op['current_id']} -> {new_id}"
            f"  版本组 {new_gid}；uses/星标等行为数据不可恢复"
        )
        op["current_id"] = new_id
    elif action == "delete_group":
        snaps = op.get("snapshots") or []
        new_ids = []
        for snap in snaps:
            resp = mod.create(client, **mod.recreate_payload(snap, op.get("group_id")))
            new_ids.append(resp.get("id"))
            notes.append(f"重建 v{snap.get('version', '?')}: {snap.get('id', '?')} -> {resp.get('id')}")
        op["current_ids"] = new_ids
        notes.insert(0, f"已重建版本组 {op.get('group_id')}（{len(new_ids)} 个版本，id 均为服务端新分配）")
    else:
        raise ApiError(f"未知的撤销操作类型: {action}")
    return notes


def execute_redo(client: PromptManClient, op: dict) -> list[str]:
    kind = op.get("kind", "prompt")
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    notes: list[str] = []
    action = op.get("op")
    if action == "create":
        snap = op.get("snapshot") or {}
        resp = mod.create(client, **mod.recreate_payload(snap, op.get("group_id")))
        new_id = resp.get("id")
        notes.append(f"已重新创建{cfg['label']}（新 id）: {op['current_id']} -> {new_id}")
        op["current_id"] = new_id
    elif action == "update":
        body = mod.rollback_payload(op.get("after") or {})
        if body:
            mod.update(client, op["current_id"], **body)
        notes.append(f"已重新应用对 {op['current_id']} 的更新")
    elif action == "delete":
        mod.delete(client, op["current_id"])
        notes.append(f"已重新删除{cfg['label']}版本 {op['current_id']}")
    elif action == "delete_group":
        mod.delete_group(client, op["group_id"])
        notes.append(f"已重新删除版本组 {op['group_id']}")
    else:
        raise ApiError(f"未知的重做操作类型: {action}")
    return notes


def _op_public(op: dict) -> dict:
    """Compact, snapshot-free view of an op for JSON output."""
    return {
        "kind": op.get("kind"),
        "op": op.get("op"),
        "label": op.get("label"),
        "group_id": op.get("group_id"),
        "current_id": op.get("current_id"),
        "ts": op.get("ts"),
    }


# ---------------------------------------------------------------------------
# root group
# ---------------------------------------------------------------------------


@click.group(invoke_without_command=True)
@click.option("--json", "json_mode", is_flag=True, help="机器可读 JSON 输出（agent 模式）")
@click.option("--no-launch", is_flag=True, help="app 未运行时不自动拉起，直接报错")
@click.version_option(__version__, prog_name="cli-anything-promptman")
@click.pass_context
def cli(ctx, json_mode, no_launch):
    """cli-anything-promptman — PromptMan 桌面版的 agent-native CLI。

    驱动真实运行中的 PromptMan（本地 HTTP API, 127.0.0.1:38472），
    无子命令时进入交互模式（REPL）。
    """
    obj = ctx.obj if isinstance(ctx.obj, dict) else {}
    obj["json"] = bool(json_mode or obj.get("json"))
    obj["no_launch"] = bool(no_launch or obj.get("no_launch"))
    obj.setdefault("repl", False)
    ctx.obj = obj
    if ctx.invoked_subcommand is None:
        if obj.get("repl"):
            click.echo("（REPL 中直接输入命令；help 查看命令，quit 退出）")
        else:
            run_repl(ctx)


# ---------------------------------------------------------------------------
# health / info
# ---------------------------------------------------------------------------


@cli.command()
@JSON_OPT
@click.pass_context
def health(ctx):
    """检查 PromptMan 桌面版运行状态、版本与 API 地址"""
    client = ensure_client(ctx, need_token=False)
    with api_context(ctx):
        body = client.health()
    version = body.get("version", "?")
    if ctx.obj["json"]:
        emit_json({"ok": True, "version": version, "api": client.base_url})
    else:
        click.echo(f"PromptMan 桌面版: 运行中 (v{version})  API: {client.base_url}")


@cli.command()
@JSON_OPT
@click.pass_context
def info(ctx):
    """库概况统计（prompt/skill 数量、分类分布等）"""
    client = ensure_client(ctx)
    with api_context(ctx):
        h = client.health()
        pr = prompts_mod.list_current(client, 500)
        sk = skills_mod.list_current(client, 500)
    p_metas = (pr.get("data") or {}).get("metadatas") or []
    s_metas = (sk.get("data") or {}).get("metadatas") or []

    def _stats(metas):
        cats: dict[str, int] = {}
        starred = 0
        uses = 0
        for m in metas:
            if not isinstance(m, dict):
                continue
            c = m.get("category") or "未分类"
            cats[c] = cats.get(c, 0) + 1
            if m.get("isStarred"):
                starred += 1
            try:
                uses += int(m.get("uses") or 0)
            except (TypeError, ValueError):
                pass
        top = sorted(cats.items(), key=lambda kv: kv[1], reverse=True)[:8]
        return {
            "count": len(metas), "starred": starred, "total_uses": uses,
            "top_categories": [{"category": c, "count": n} for c, n in top],
        }

    token_ok, token_path = backend.token_status()
    data = {
        "version": h.get("version", "?"),
        "api": client.base_url,
        "prompts": _stats(p_metas),
        "skills": _stats(s_metas),
        "note": "count 上限 500（API list 上限），达到上限时表示 ≥500",
        "token": {"configured": token_ok, "path": token_path},
    }
    if ctx.obj["json"]:
        emit_json({"success": True, "data": data})
        return
    click.echo("PromptMan 库概况")
    click.echo(f"  桌面版: v{data['version']}  API: {data['api']}")
    click.echo(f"  CLI token: {'已配置' if token_ok else '缺失'} ({token_path})")
    for label, key in (("提示词", "prompts"), ("技能", "skills")):
        s = data[key]
        cats = ", ".join(f"{c['category']}({c['count']})" for c in s["top_categories"]) or "-"
        click.echo(f"  {label}: {s['count']} 条  星标 {s['starred']}  累计使用 {s['total_uses']}")
        click.echo(f"    分类 Top: {cats}")


# ---------------------------------------------------------------------------
# shared entity command implementations
# ---------------------------------------------------------------------------


def _do_list(ctx, kind: str, limit: int) -> None:
    client = ensure_client(ctx)
    with api_context(ctx):
        body = ENTITY[kind]["mod"].list_current(client, limit)
    if ctx.obj["json"]:
        emit_json(body)
    else:
        human_list(kind, body)


def _do_search(ctx, kind: str, query_parts, limit: int) -> None:
    q = " ".join(query_parts).strip()
    if not q:
        fail(ctx, f"用法: cli-anything-promptman {kind}s search <query>", EXIT_ERROR)
    client = ensure_client(ctx)
    with api_context(ctx):
        body = ENTITY[kind]["mod"].search(client, q, limit)
    if ctx.obj["json"]:
        emit_json(body)
    else:
        human_list(kind, body, with_distance=True)


def _do_get(ctx, kind: str, entity_id: str) -> None:
    client = ensure_client(ctx)
    with api_context(ctx):
        body = ENTITY[kind]["mod"].get(client, entity_id)
    if ctx.obj["json"]:
        emit_json(body)
    else:
        human_get(kind, body, requested_id=entity_id)


def _do_versions(ctx, kind: str, group_id: str) -> None:
    client = ensure_client(ctx)
    with api_context(ctx):
        body = ENTITY[kind]["mod"].versions(client, group_id)
    if ctx.obj["json"]:
        emit_json(body)
    else:
        human_versions(kind, body)


def _do_create(ctx, kind: str, payload: dict, label_hint: str) -> None:
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    client = ensure_client(ctx)
    with api_context(ctx):
        resp = mod.create(client, **payload)
    new_id = resp.get("id")
    gid = resp.get(cfg["group_field"])
    snapshot = {}
    try:
        got = mod.get(client, new_id)
        data = got.get("data")
        snapshot = data if isinstance(data, dict) else {}
    except (ApiError, AppNotRunningError):
        snapshot = {}
    title = snapshot.get(cfg["title_key"]) or label_hint
    session.push_undo(session.make_op(
        kind, "create", f"create {kind} 「{title}」({new_id})",
        current_id=new_id, group_id=gid, snapshot=snapshot,
    ))
    if ctx.obj["json"]:
        emit_json(resp)
    else:
        click.echo(f"已创建{cfg['label']}「{title}」  id: {new_id}  {cfg['group_field']}: {gid}"
                   f"  ·  可用 undo 撤销")


def _do_update(ctx, kind: str, entity_id: str, payload: dict) -> None:
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    if not payload:
        fail(ctx, "无有效更新字段：请至少提供一个可更新选项", EXIT_ERROR)
    client = ensure_client(ctx)
    with api_context(ctx):
        before_resp = mod.get(client, entity_id)
    before = before_resp.get("data") or {}
    with api_context(ctx):
        mod.update(client, entity_id, **payload)
    after = {}
    try:
        got = mod.get(client, entity_id)
        data = got.get("data")
        after = data if isinstance(data, dict) else {}
    except (ApiError, AppNotRunningError):
        after = {}
    title = _entity_title(kind, before) if before else entity_id
    session.push_undo(session.make_op(
        kind, "update", f"update {kind} 「{title}」({entity_id})",
        current_id=entity_id, group_id=before.get(cfg["group_field"]),
        before=before, after=after,
    ))
    if ctx.obj["json"]:
        emit_json({"success": True, "id": entity_id})
    else:
        click.echo(f"已更新{cfg['label']}「{title}」(id: {entity_id})  ·  可用 undo 回滚")


def _do_delete(ctx, kind: str, entity_id: str, yes: bool) -> None:
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    client = ensure_client(ctx)
    with api_context(ctx):
        snap_resp = mod.get(client, entity_id)
    snap = snap_resp.get("data") or {}
    title = _entity_title(kind, snap)
    _confirm_or_fail(ctx, yes, f"确认删除{cfg['label']}「{title}」(id {entity_id})？")
    with api_context(ctx):
        mod.delete(client, entity_id)
    session.push_undo(session.make_op(
        kind, "delete", f"delete {kind} 「{title}」({entity_id})",
        current_id=entity_id, group_id=snap.get(cfg["group_field"]), snapshot=snap,
    ))
    if ctx.obj["json"]:
        emit_json({"success": True, "id": entity_id})
    else:
        click.echo(f"已删除{cfg['label']}「{title}」(id: {entity_id})  ·  可用 undo 恢复（将分配新 id）")


def _do_delete_group(ctx, kind: str, group_id: str, yes: bool) -> None:
    cfg = ENTITY[kind]
    mod = cfg["mod"]
    client = ensure_client(ctx)
    with api_context(ctx):
        ver_resp = mod.versions(client, group_id)
    snaps = ver_resp.get("data") or []
    if not snaps:
        fail(ctx, f"版本组 {group_id} 不存在或没有任何版本", EXIT_ERROR)
    snaps = sorted(
        [s for s in snaps if isinstance(s, dict)],
        key=lambda s: (s.get("version") or 0),
    )
    _confirm_or_fail(ctx, yes, f"确认删除{cfg['label']}版本组 {group_id}（{len(snaps)} 个版本全部删除）？")
    with api_context(ctx):
        mod.delete_group(client, group_id)
    session.push_undo(session.make_op(
        kind, "delete_group",
        f"delete-group {kind} {group_id}（{len(snaps)} 个版本）",
        group_id=group_id, snapshots=snaps,
    ))
    if ctx.obj["json"]:
        emit_json({"success": True, cfg["group_field"]: group_id, "deleted_versions": len(snaps)})
    else:
        click.echo(f"已删除{cfg['label']}版本组 {group_id}（{len(snaps)} 个版本）"
                   f"  ·  可用 undo 恢复（将分配新 id）")


# ---------------------------------------------------------------------------
# prompts command group
# ---------------------------------------------------------------------------


@cli.group()
def prompts():
    """提示词（Prompt）管理"""


@prompts.command("list")
@click.option("--limit", default=20, show_default=True, type=click.IntRange(1, 500))
@JSON_OPT
@click.pass_context
def prompts_list(ctx, limit):
    """当前版本提示词列表"""
    _do_list(ctx, "prompt", limit)


@prompts.command("get")
@click.argument("entity_id")
@JSON_OPT
@click.pass_context
def prompts_get(ctx, entity_id):
    """单条提示词完整内容"""
    _do_get(ctx, "prompt", entity_id)


@prompts.command("search")
@click.argument("query", nargs=-1, required=True)
@click.option("--limit", default=20, show_default=True, type=click.IntRange(1, 100))
@JSON_OPT
@click.pass_context
def prompts_search(ctx, query, limit):
    """语义搜索提示词（本地向量索引，新建内容索引可能略有延迟）"""
    _do_search(ctx, "prompt", query, limit)


@prompts.command("create")
@click.option("--content", default=None, help="提示词正文")
@click.option("--content-file", default=None, type=click.Path(exists=True, dir_okay=False),
              help="从文件读取正文（与 --content 二选一）")
@click.option("--title", default=None)
@click.option("--description", default=None)
@click.option("--category", default=None)
@click.option("--tags", default=None, help="逗号分隔，如 '写作,爆款'")
@click.option("--change-notes", default=None)
@click.option("--library-id", default=None)
@click.option("--prompt-id", default=None, help="传入则在同版本组创建新版本")
@JSON_OPT
@click.pass_context
def prompts_create(ctx, content, content_file, title, description, category,
                   tags, change_notes, library_id, prompt_id):
    """创建提示词（或在同组创建新版本）"""
    content_val = _resolve_text(ctx, content, content_file, "--content")
    if content_val is None or not content_val.strip():
        fail(ctx, "缺少正文：--content 或 --content-file 必填其一", EXIT_ERROR)
    payload = prompts_mod.build_create_payload(
        content=content_val, title=title, description=description,
        category=category, tags=_parse_tags(tags), change_notes=change_notes,
        library_id=library_id, prompt_id=prompt_id,
    )
    _do_create(ctx, "prompt", payload, label_hint=title or content_val[:20])


@prompts.command("update")
@click.argument("entity_id")
@click.option("--content", default=None)
@click.option("--content-file", default=None, type=click.Path(exists=True, dir_okay=False))
@click.option("--title", default=None)
@click.option("--description", default=None)
@click.option("--category", default=None)
@click.option("--tags", default=None, help="逗号分隔；传空串清空标签")
@click.option("--library-id", default=None)
@click.option("--is-current-version/--no-is-current-version", default=None,
              help="标记/取消当前版本")
@JSON_OPT
@click.pass_context
def prompts_update(ctx, entity_id, content, content_file, title, description,
                   category, tags, library_id, is_current_version):
    """更新提示词（可选字段至少一项）"""
    content_val = _resolve_text(ctx, content, content_file, "--content")
    payload = prompts_mod.build_update_payload(
        title=title, content=content_val, description=description,
        category=category, tags=_parse_tags(tags), library_id=library_id,
        is_current_version=is_current_version,
    )
    _do_update(ctx, "prompt", entity_id, payload)


@prompts.command("delete")
@click.argument("entity_id")
@click.option("--yes", is_flag=True, help="跳过确认（脚本/agent 场景）")
@JSON_OPT
@click.pass_context
def prompts_delete(ctx, entity_id, yes):
    """删除单个版本"""
    _do_delete(ctx, "prompt", entity_id, yes)


@prompts.command("versions")
@click.argument("prompt_id")
@JSON_OPT
@click.pass_context
def prompts_versions(ctx, prompt_id):
    """查看某提示词版本组的全部版本"""
    _do_versions(ctx, "prompt", prompt_id)


@prompts.command("delete-group")
@click.argument("prompt_id")
@click.option("--yes", is_flag=True, help="跳过确认（脚本/agent 场景）")
@JSON_OPT
@click.pass_context
def prompts_delete_group(ctx, prompt_id, yes):
    """删除该提示词的全部版本"""
    _do_delete_group(ctx, "prompt", prompt_id, yes)


# ---------------------------------------------------------------------------
# skills command group
# ---------------------------------------------------------------------------


@cli.group()
def skills():
    """Agent Skill 管理"""


@skills.command("list")
@click.option("--limit", default=20, show_default=True, type=click.IntRange(1, 500))
@JSON_OPT
@click.pass_context
def skills_list(ctx, limit):
    """当前版本技能列表"""
    _do_list(ctx, "skill", limit)


@skills.command("get")
@click.argument("entity_id")
@JSON_OPT
@click.pass_context
def skills_get(ctx, entity_id):
    """单个技能完整内容"""
    _do_get(ctx, "skill", entity_id)


@skills.command("search")
@click.argument("query", nargs=-1, required=True)
@click.option("--limit", default=20, show_default=True, type=click.IntRange(1, 100))
@JSON_OPT
@click.pass_context
def skills_search(ctx, query, limit):
    """语义搜索技能（本地向量索引，新建内容索引可能略有延迟）"""
    _do_search(ctx, "skill", query, limit)


@skills.command("create")
@click.option("--name", default=None, help="技能名称（必填）")
@click.option("--template", default=None, help="SKILL.md / 模板正文（必填）")
@click.option("--template-file", default=None, type=click.Path(exists=True, dir_okay=False),
              help="从文件读取模板正文（与 --template 二选一）")
@click.option("--description", default=None)
@click.option("--category", default=None)
@click.option("--parameters", default=None, help="JSON 对象字符串")
@click.option("--example", "examples", multiple=True, help="示例，可多次传入")
@click.option("--tags", default=None, help="逗号分隔")
@click.option("--library-id", default=None)
@click.option("--skill-id", default=None, help="传入则在同版本组创建新版本")
@JSON_OPT
@click.pass_context
def skills_create(ctx, name, template, template_file, description, category,
                  parameters, examples, tags, library_id, skill_id):
    """创建技能（或在同组创建新版本）"""
    template_val = _resolve_text(ctx, template, template_file, "--template")
    if not name or not name.strip():
        fail(ctx, "缺少 --name", EXIT_ERROR)
    if template_val is None or not template_val.strip():
        fail(ctx, "缺少模板：--template 或 --template-file 必填其一", EXIT_ERROR)
    payload = skills_mod.build_create_payload(
        name=name.strip(), template=template_val, description=description,
        category=category, parameters=_parse_json_obj(ctx, parameters, "--parameters"),
        examples=list(examples) if examples else None, tags=_parse_tags(tags),
        library_id=library_id, skill_id=skill_id,
    )
    _do_create(ctx, "skill", payload, label_hint=name.strip())


@skills.command("update")
@click.argument("entity_id")
@click.option("--name", default=None)
@click.option("--template", default=None)
@click.option("--template-file", default=None, type=click.Path(exists=True, dir_okay=False))
@click.option("--description", default=None)
@click.option("--category", default=None)
@click.option("--parameters", default=None, help="JSON 对象字符串")
@click.option("--example", "examples", multiple=True, help="示例，可多次传入（整体替换）")
@click.option("--tags", default=None, help="逗号分隔；传空串清空标签")
@click.option("--library-id", default=None)
@click.option("--is-current-version/--no-is-current-version", default=None,
              help="标记/取消当前版本")
@JSON_OPT
@click.pass_context
def skills_update(ctx, entity_id, name, template, template_file, description,
                  category, parameters, examples, tags, library_id, is_current_version):
    """更新技能（可选字段至少一项）"""
    template_val = _resolve_text(ctx, template, template_file, "--template")
    payload = skills_mod.build_update_payload(
        name=name, template=template_val, description=description,
        category=category, parameters=_parse_json_obj(ctx, parameters, "--parameters"),
        examples=list(examples) if examples else None, tags=_parse_tags(tags),
        library_id=library_id, is_current_version=is_current_version,
    )
    _do_update(ctx, "skill", entity_id, payload)


@skills.command("delete")
@click.argument("entity_id")
@click.option("--yes", is_flag=True, help="跳过确认（脚本/agent 场景）")
@JSON_OPT
@click.pass_context
def skills_delete(ctx, entity_id, yes):
    """删除单个版本"""
    _do_delete(ctx, "skill", entity_id, yes)


@skills.command("versions")
@click.argument("skill_id")
@JSON_OPT
@click.pass_context
def skills_versions(ctx, skill_id):
    """查看某技能版本组的全部版本"""
    _do_versions(ctx, "skill", skill_id)


@skills.command("delete-group")
@click.argument("skill_id")
@click.option("--yes", is_flag=True, help="跳过确认（脚本/agent 场景）")
@JSON_OPT
@click.pass_context
def skills_delete_group(ctx, skill_id, yes):
    """删除该技能的全部版本"""
    _do_delete_group(ctx, "skill", skill_id, yes)


# ---------------------------------------------------------------------------
# undo / redo / history
# ---------------------------------------------------------------------------


@cli.command()
@JSON_OPT
@click.pass_context
def undo(ctx):
    """撤销最近一次变更操作（只读操作不进撤销栈）"""
    client = ensure_client(ctx)
    op = session.peek_undo()
    if not op:
        if ctx.obj["json"]:
            emit_json({"success": True, "message": "没有可撤销的操作"})
        else:
            click.echo("没有可撤销的操作")
        return
    with api_context(ctx):
        notes = execute_undo(client, op)
    session.commit_undo(op)
    if ctx.obj["json"]:
        emit_json({"success": True, "undone": op.get("label"), "notes": notes,
                   "op": _op_public(op)})
    else:
        click.echo(f"已撤销: {op.get('label')}")
        for n in notes:
            click.echo(f"  {n}")


@cli.command()
@JSON_OPT
@click.pass_context
def redo(ctx):
    """重做最近一次被撤销的操作"""
    client = ensure_client(ctx)
    op = session.peek_redo()
    if not op:
        if ctx.obj["json"]:
            emit_json({"success": True, "message": "没有可重做的操作"})
        else:
            click.echo("没有可重做的操作")
        return
    with api_context(ctx):
        notes = execute_redo(client, op)
    session.commit_redo(op)
    if ctx.obj["json"]:
        emit_json({"success": True, "redone": op.get("label"), "notes": notes,
                   "op": _op_public(op)})
    else:
        click.echo(f"已重做: {op.get('label')}")
        for n in notes:
            click.echo(f"  {n}")


@cli.command()
@click.option("--limit", default=20, show_default=True, type=click.IntRange(1, 100))
@JSON_OPT
@click.pass_context
def history(ctx, limit):
    """查看撤销/重做栈（本地快照历史）"""
    data = session.history(limit)
    if ctx.obj["json"]:
        emit_json({"success": True, "data": {
            "undo": [_op_public(o) for o in data["undo"]],
            "redo": [_op_public(o) for o in data["redo"]],
        }})
        return
    click.echo(f"撤销栈（{len(data['undo'])} 条，最新在前）:")
    if not data["undo"]:
        click.echo("  (空)")
    for i, op in enumerate(data["undo"]):
        click.echo(f"  {i + 1}. [{op.get('kind')}/{op.get('op')}] {op.get('label')}"
                   f"  ({_fmt_ts(op.get('ts'))})")
    click.echo(f"重做栈（{len(data['redo'])} 条）:")
    if not data["redo"]:
        click.echo("  (空)")
    for i, op in enumerate(data["redo"]):
        click.echo(f"  {i + 1}. [{op.get('kind')}/{op.get('op')}] {op.get('label')}"
                   f"  ({_fmt_ts(op.get('ts'))})")


# ---------------------------------------------------------------------------
# REPL
# ---------------------------------------------------------------------------

REPL_COMMANDS = {
    "health": "检查桌面版状态/版本/API 地址",
    "info": "库概况统计",
    "prompts list [N]": "提示词列表（默认 20 条）",
    "prompts get <id>": "单条提示词完整内容",
    "prompts search <query>": "语义搜索提示词",
    "prompts create --content ...": "创建提示词（支持 --content-file）",
    "prompts update <id> --title ...": "更新提示词",
    "prompts delete <id>": "删除提示词版本（交互确认）",
    "prompts versions <promptId>": "版本历史",
    "prompts delete-group <promptId>": "删除整个版本组",
    "skills ...": "技能命令组，与 prompts 对称（create 用 --name/--template）",
    "undo / redo / history": "撤销 / 重做 / 历史",
    "--json <命令>": "任意命令前加 --json 得机器输出",
    "help": "显示本帮助",
    "quit / exit": "退出",
}


@cli.command()
@click.pass_context
def repl(ctx):
    """进入交互模式（REPL）"""
    if (ctx.obj or {}).get("repl"):
        click.echo("  已在 REPL 中")
        return
    run_repl(ctx)


def run_repl(ctx) -> None:
    from cli_anything.promptman.utils.repl_skin import ReplSkin

    ctx.obj["repl"] = True
    skin = ReplSkin("promptman", version=__version__)
    skin.print_banner()
    pt_session = skin.create_prompt_session()
    try:
        client = ensure_client(ctx, need_token=False)
        skin.success(f"PromptMan 桌面版运行中 · API {client.base_url}")
        ok, token_path = backend.token_status()
        if ok:
            skin.info(f"CLI token 已配置（{token_path}）")
        else:
            skin.warning("CLI token 缺失：只读 health 可用，其余命令需要先启动一次桌面版")
    except click.exceptions.Exit:
        skin.warning("PromptMan 桌面版当前不可用；进入 REPL 后执行 health 可重试拉起")
    while True:
        try:
            line = skin.get_input(pt_session)
        except (EOFError, KeyboardInterrupt):
            skin.print_goodbye()
            return
        line = line.strip()
        if not line:
            continue
        low = line.lower()
        if low in ("quit", "exit"):
            skin.print_goodbye()
            return
        if low == "help":
            skin.help(REPL_COMMANDS)
            continue
        try:
            args = shlex.split(line)
        except ValueError as e:
            skin.error(f"参数解析失败: {e}")
            continue
        try:
            cli.main(args=args, prog_name="cli-anything-promptman",
                     standalone_mode=False, obj=ctx.obj)
        except click.exceptions.Exit:
            pass  # message already printed by fail()/command
        except click.exceptions.Abort:
            skin.warning("已取消")
        except click.ClickException as e:
            e.show()
        except SystemExit:
            pass


# ---------------------------------------------------------------------------
# entrypoint
# ---------------------------------------------------------------------------


def main() -> None:
    try:
        cli(prog_name="cli-anything-promptman")
    except (click.exceptions.Exit, click.Abort, KeyboardInterrupt, SystemExit):
        raise
    except Exception as e:
        # last-resort guard: users should see a clean error, never a traceback
        if os.environ.get("CLI_ANYTHING_PROMPTMAN_DEBUG"):
            raise
        click.echo(
            f"cli-anything-promptman: 未预期的错误：{type(e).__name__}: {e}\n"
            "提示：设置环境变量 CLI_ANYTHING_PROMPTMAN_DEBUG=1 可查看完整调用栈。",
            err=True,
        )
        raise SystemExit(EXIT_ERROR)


if __name__ == "__main__":
    main()
