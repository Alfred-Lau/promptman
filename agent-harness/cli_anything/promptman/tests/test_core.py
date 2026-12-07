"""Unit tests for cli-anything-promptman core — HTTP is fully mocked.

No dependency on a running PromptMan app. Covers: client error classification,
token reading, payload builders, session undo/redo stacks, output formatting,
and CLI-level exit-code/confirmation behaviour (CliRunner + mocked urlopen).
"""

from __future__ import annotations

import io
import json
import types
import urllib.error
from unittest import mock

import click
import pytest
from click.testing import CliRunner

from cli_anything.promptman.core import prompts as prompts_mod
from cli_anything.promptman.core import session
from cli_anything.promptman.core import skills as skills_mod
from cli_anything.promptman.core.client import (
    ApiError,
    AppNotRunningError,
    AuthError,
    NotFoundError,
    PromptManClient,
    read_token,
    resolve_base_url,
)
from cli_anything.promptman.core import client as client_mod
from cli_anything.promptman import promptman_cli as cli_mod


# ---------------------------------------------------------------------------
# fake urllib layer
# ---------------------------------------------------------------------------


class FakeResp:
    def __init__(self, status: int, obj):
        self.status = status
        self._data = b"" if obj is None else json.dumps(obj).encode("utf-8")

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeHTTP:
    """urlopen replacement: routes by (method, path-prefix); records calls."""

    def __init__(self):
        self.calls: list[tuple[str, str, str | None, object]] = []
        self.routes: dict[tuple[str, str], object] = {}
        self.default = (200, {"ok": True, "version": "0.1.0"})

    def add(self, method: str, prefix: str, status: int, obj):
        self.routes[(method, prefix)] = (status, obj)

    def __call__(self, req, timeout=None):
        method = req.get_method()
        url = req.full_url
        body = req.data.decode("utf-8") if req.data else None
        self.calls.append((method, url, body, req))
        path = url.split("?", 1)[0]
        # strip scheme+host
        path = path[path.find("/", path.find("//") + 2):]
        for (m, prefix), route in self.routes.items():
            if m == method and path.startswith(prefix):
                status, obj = route
                break
        else:
            status, obj = self.default
        if 200 <= status < 300:
            return FakeResp(status, obj)
        raise urllib.error.HTTPError(
            url, status, "error", None,
            io.BytesIO(json.dumps(obj).encode("utf-8")),
        )


@pytest.fixture()
def fake_http():
    fake = FakeHTTP()
    with mock.patch("urllib.request.urlopen", fake):
        yield fake


def make_client(token: str = "t0ken") -> PromptManClient:
    return PromptManClient(base_url="http://127.0.0.1:38472", token=token)


# ---------------------------------------------------------------------------
# client: error classification
# ---------------------------------------------------------------------------


class TestClientErrors:
    def test_success_envelope(self, fake_http):
        fake_http.add("GET", "/api/prompts/current", 200,
                      {"success": True, "data": {"ids": ["a"], "metadatas": [{}]}})
        out = make_client().get("/api/prompts/current")
        assert out["success"] is True
        assert out["data"]["ids"] == ["a"]

    def test_401_raises_auth_error(self, fake_http):
        fake_http.add("GET", "/api/prompts/current", 401,
                      {"ok": False, "error": "Unauthorized"})
        with pytest.raises(AuthError) as ei:
            make_client().get("/api/prompts/current")
        assert ei.value.status == 401
        assert "重启" in str(ei.value)

    def test_404_raises_not_found(self, fake_http):
        fake_http.add("GET", "/api/prompts/nope", 404,
                      {"success": False, "error": "提示词不存在"})
        with pytest.raises(NotFoundError) as ei:
            make_client().get("/api/prompts/nope")
        assert ei.value.status == 404
        assert "提示词不存在" in str(ei.value)

    def test_400_raises_api_error_with_server_message(self, fake_http):
        fake_http.add("GET", "/api/prompts/search", 400,
                      {"success": False, "error": "缺少参数 q"})
        with pytest.raises(ApiError) as ei:
            make_client().get("/api/prompts/search")
        assert "缺少参数 q" in str(ei.value)
        assert ei.value.status == 400

    def test_success_false_envelope_raises(self, fake_http):
        fake_http.add("POST", "/api/prompts", 200, {"success": False, "error": "创建失败"})
        with pytest.raises(ApiError):
            make_client().post("/api/prompts", {"content": "x"})

    def test_connection_refused_is_app_not_running(self):
        def boom(req, timeout=None):
            raise urllib.error.URLError(ConnectionRefusedError("refused"))
        with mock.patch("urllib.request.urlopen", boom):
            with pytest.raises(AppNotRunningError):
                make_client().health()

    def test_timeout_is_app_not_running(self):
        def boom(req, timeout=None):
            raise TimeoutError("timed out")
        with mock.patch("urllib.request.urlopen", boom):
            with pytest.raises(AppNotRunningError):
                make_client().health()

    def test_non_json_200_raises(self, fake_http):
        fake = fake_http
        fake.add("GET", "/api/health", 200, None)
        # None serializes to empty body -> non-JSON
        with pytest.raises(ApiError):
            make_client().health()

    def test_health_ok_without_success_field(self, fake_http):
        out = make_client().health()
        assert out["ok"] is True and out["version"] == "0.1.0"


class TestClientRequestBuilding:
    def test_query_skips_none_and_encodes(self, fake_http):
        fake_http.add("GET", "/api/prompts/search", 200,
                      {"success": True, "data": {"ids": [], "metadatas": [], "distances": []}})
        make_client().get("/api/prompts/search", query={"q": "你好 world", "limit": 5, "x": None})
        _, url, _, _ = fake_http.calls[0]
        assert "q=%E4%BD%A0%E5%A5%BD+world" in url or "q=%E4%BD%A0%E5%A5%BD%20world" in url
        assert "limit=5" in url
        assert "x=" not in url

    def test_authorization_header_present_with_token(self, fake_http):
        make_client(token="secret").health()
        req = fake_http.calls[0][3]
        assert req.get_header("Authorization") == "Bearer secret"

    def test_authorization_header_absent_without_token(self, fake_http):
        make_client(token="").health()  # token="" forces anonymous
        req = fake_http.calls[0][3]
        assert req.get_header("Authorization") is None

    def test_base_url_env_override(self, monkeypatch):
        monkeypatch.setenv("PROMPTMAN_API_URL", "http://127.0.0.1:9999/")
        assert resolve_base_url() == "http://127.0.0.1:9999"
        monkeypatch.delenv("PROMPTMAN_API_URL")
        assert resolve_base_url("http://a/") == "http://a"

    def test_post_sends_json_body(self, fake_http):
        fake_http.add("POST", "/api/prompts", 200,
                      {"success": True, "id": "i1", "promptId": "g1"})
        make_client().post("/api/prompts", {"content": "正文"})
        method, _, body, req = fake_http.calls[0]
        assert method == "POST"
        assert json.loads(body) == {"content": "正文"}
        assert "application/json" in (req.get_header("Content-type") or "")


# ---------------------------------------------------------------------------
# token reading
# ---------------------------------------------------------------------------


class TestToken:
    def test_read_token_file(self, tmp_path, monkeypatch):
        monkeypatch.delenv("PROMPTMAN_CLI_TOKEN", raising=False)
        p = tmp_path / "cli-token"
        p.write_text("  abc123\n", encoding="utf-8")
        assert read_token(p) == "abc123"

    def test_read_token_missing_and_empty(self, tmp_path, monkeypatch):
        monkeypatch.delenv("PROMPTMAN_CLI_TOKEN", raising=False)
        assert read_token(tmp_path / "nope") is None
        p = tmp_path / "empty"
        p.write_text("   \n", encoding="utf-8")
        assert read_token(p) is None

    def test_env_overrides_file(self, tmp_path, monkeypatch):
        monkeypatch.setenv("PROMPTMAN_CLI_TOKEN", "env-token")
        assert read_token(tmp_path / "nope") == "env-token"


# ---------------------------------------------------------------------------
# payload builders
# ---------------------------------------------------------------------------


class TestPayloads:
    def test_prompt_create_payload(self):
        body = prompts_mod.build_create_payload(
            content="c", title="t", tags=["a", "b"], change_notes="n",
            library_id=None, prompt_id="g1",
        )
        assert body == {"content": "c", "title": "t", "tags": ["a", "b"],
                        "changeNotes": "n", "promptId": "g1"}

    def test_prompt_update_payload_empty_means_invalid(self):
        assert prompts_mod.build_update_payload() == {}
        body = prompts_mod.build_update_payload(title="x", tags=[], is_current_version=True)
        assert body == {"title": "x", "tags": [], "isCurrentVersion": True}

    def test_prompt_recreate_payload(self):
        snap = {"content": "c", "title": "t", "tags": ["x"], "libraryId": None,
                "promptId": "g", "uses": 42, "isStarred": True}
        body = prompts_mod.recreate_payload(snap)
        assert body["content"] == "c" and body["promptId"] == "g"
        assert "libraryId" not in body  # None dropped
        assert "uses" not in body and "isStarred" not in body

    def test_prompt_rollback_payload(self):
        snap = {"title": "t", "content": "c", "tags": ["a"], "version": 3, "uses": 9}
        body = prompts_mod.rollback_payload(snap)
        assert body == {"title": "t", "content": "c", "tags": ["a"]}

    def test_create_normalizes_snake_case_aliases(self, fake_http):
        fake_http.add("POST", "/api/prompts", 200,
                      {"success": True, "id": "i", "promptId": "g"})
        prompts_mod.create(make_client(), content="c", prompt_id="g",
                           change_notes="n", library_id=None)
        body = json.loads(fake_http.calls[-1][2])
        assert body == {"content": "c", "promptId": "g", "changeNotes": "n"}

    def test_update_normalizes_aliases(self, fake_http):
        fake_http.add("PATCH", "/api/prompts/i", 200, {"success": True})
        prompts_mod.update(make_client(), "i", is_current_version=True, title="t")
        body = json.loads(fake_http.calls[-1][2])
        assert body == {"isCurrentVersion": True, "title": "t"}

    def test_skill_create_and_recreate(self):
        body = skills_mod.build_create_payload(
            name="n", template="tpl", parameters={"k": 1}, examples=["e"])
        assert body["parameters"] == {"k": 1} and body["examples"] == ["e"]
        snap = {"name": "n", "template": "tpl", "parameters": {"a": 2},
                "examples": ["x"], "tags": ["t"], "skillId": "sg"}
        rb = skills_mod.recreate_payload(snap)
        assert rb["skillId"] == "sg" and rb["parameters"] == {"a": 2}
        back = skills_mod.rollback_payload(snap)
        assert back["name"] == "n" and back["examples"] == ["x"]


# ---------------------------------------------------------------------------
# session undo/redo stacks
# ---------------------------------------------------------------------------


@pytest.fixture()
def isolated_session(tmp_path, monkeypatch):
    monkeypatch.setenv(session.ENV_HOME, str(tmp_path / "state"))
    yield tmp_path / "state"


class TestSession:
    def test_push_and_peek(self, isolated_session):
        session.push_undo(session.make_op("prompt", "create", "c1", current_id="x"))
        op = session.peek_undo()
        assert op["label"] == "c1" and op["current_id"] == "x"
        assert session.peek_redo() is None

    def test_push_clears_redo(self, isolated_session):
        session.push_undo(session.make_op("prompt", "create", "c1"))
        session.commit_undo(session.peek_undo())  # -> redo stack has 1
        assert session.peek_redo() is not None
        session.push_undo(session.make_op("prompt", "update", "u1"))
        assert session.peek_redo() is None  # new action invalidates redo

    def test_undo_redo_cycle(self, isolated_session):
        session.push_undo(session.make_op("prompt", "delete", "d1", current_id="i"))
        op = session.peek_undo()
        session.commit_undo(op)
        assert session.peek_undo() is None
        assert session.peek_redo()["label"] == "d1"
        op2 = session.peek_redo()
        session.commit_redo(op2)
        assert session.peek_undo()["label"] == "d1"
        assert session.peek_redo() is None

    def test_stack_capped_at_100(self, isolated_session):
        for i in range(120):
            session.push_undo(session.make_op("prompt", "create", f"c{i}"))
        assert len(session.history(limit=200)["undo"]) == 100

    def test_corrupt_session_file_safe_fallback(self, isolated_session):
        d = isolated_session
        d.mkdir(parents=True, exist_ok=True)
        (d / "session.json").write_text("{not json", encoding="utf-8")
        assert session.peek_undo() is None
        session.push_undo(session.make_op("skill", "create", "s1"))
        assert session.peek_undo()["label"] == "s1"

    def test_lock_file_used(self, isolated_session):
        session.push_undo(session.make_op("prompt", "create", "c"))
        assert (isolated_session / "session.lock").exists()

    def test_history_newest_first(self, isolated_session):
        session.push_undo(session.make_op("prompt", "create", "first"))
        session.push_undo(session.make_op("prompt", "create", "second"))
        labels = [o["label"] for o in session.history()["undo"]]
        assert labels == ["second", "first"]


# ---------------------------------------------------------------------------
# output formatting
# ---------------------------------------------------------------------------


class TestFormatting:
    def test_human_list_empty(self, capsys):
        cli_mod.human_list("prompt", {"success": True, "data": {"ids": [], "metadatas": []}})
        assert "(空)" in capsys.readouterr().out

    def test_human_list_fields(self, capsys):
        body = {"success": True, "data": {
            "ids": ["id1"],
            "metadatas": [{"title": "标题", "promptId": "g1", "version": 2,
                           "isCurrentVersion": True, "tags": ["a"], "libraryId": "lib"}],
        }}
        cli_mod.human_list("prompt", body)
        out = capsys.readouterr().out
        assert "标题" in out and "id1" in out and "g1" in out and "v2" in out and "当前" in out

    def test_human_list_search_distance(self, capsys):
        body = {"success": True, "data": {"ids": ["i"], "metadatas": [{"name": "S", "skillId": "g"}],
                                          "distances": [0.123456]}}
        cli_mod.human_list("skill", body, with_distance=True)
        assert "相似度:0.1235" in capsys.readouterr().out

    def test_human_get_prompt_and_skill(self, capsys):
        cli_mod.human_get("prompt", {"success": True, "data": {
            "title": "T", "promptId": "g", "version": 1, "content": "正文内容"}})
        out = capsys.readouterr().out
        assert "--- 正文 ---" in out and "正文内容" in out
        cli_mod.human_get("skill", {"success": True, "data": {
            "name": "S", "skillId": "g", "version": 1, "template": "模板内容",
            "parameters": {"k": 1}, "examples": ["e1"]}})
        out = capsys.readouterr().out
        assert "template" in out and "模板内容" in out and "e1" in out

    def test_human_versions_marks_current(self, capsys):
        cli_mod.human_versions("prompt", {"success": True, "data": [
            {"id": "i1", "version": 1, "title": "t", "isCurrentVersion": False},
            {"id": "i2", "version": 2, "title": "t", "isCurrentVersion": True},
        ]})
        out = capsys.readouterr().out
        assert "[当前]" in out and "v2" in out

    def test_parse_tags(self):
        assert cli_mod._parse_tags(None) is None
        assert cli_mod._parse_tags(" a , b ,, ") == ["a", "b"]
        assert cli_mod._parse_tags("") == []

    def test_parse_json_obj(self):
        ctx = types.SimpleNamespace(obj={"json": False})
        assert cli_mod._parse_json_obj(ctx, '{"a": 1}', "--parameters") == {"a": 1}
        with pytest.raises(click.exceptions.Exit):
            cli_mod._parse_json_obj(ctx, "{bad", "--parameters")
        with pytest.raises(click.exceptions.Exit):
            cli_mod._parse_json_obj(ctx, "[1,2]", "--parameters")


# ---------------------------------------------------------------------------
# undo/redo engine (fake entity module)
# ---------------------------------------------------------------------------


class FakeMod:
    def __init__(self):
        self.deleted, self.created, self.updated, self.deleted_groups = [], [], [], []

    def delete(self, client, eid):
        self.deleted.append(eid)
        return {"success": True}

    def delete_group(self, client, gid):
        self.deleted_groups.append(gid)
        return {"success": True}

    def create(self, client, **body):
        self.created.append(body)
        return {"success": True, "id": f"new-{len(self.created)}",
                "promptId": body.get("promptId"), "skillId": body.get("skillId")}

    def update(self, client, eid, **body):
        self.updated.append((eid, body))
        return {"success": True}

    rollback_payload = staticmethod(prompts_mod.rollback_payload)
    recreate_payload = staticmethod(prompts_mod.recreate_payload)


@pytest.fixture()
def fake_entity_mod(monkeypatch):
    fake = FakeMod()
    original = dict(cli_mod.ENTITY["prompt"])
    patched = dict(original)
    patched["mod"] = fake
    monkeypatch.setitem(cli_mod.ENTITY, "prompt", patched)
    return fake


class TestUndoEngine:
    def test_undo_create_deletes(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "create", "current_id": "i1", "group_id": "g"}
        cli_mod.execute_undo(None, op)
        assert fake_entity_mod.deleted == ["i1"]

    def test_undo_update_patches_back(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "update", "current_id": "i1",
              "before": {"title": "old", "content": "c", "tags": ["a"]}}
        cli_mod.execute_undo(None, op)
        assert fake_entity_mod.updated == [("i1", {"title": "old", "content": "c", "tags": ["a"]})]

    def test_undo_delete_recreates_with_new_id(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "delete", "current_id": "old-id", "group_id": "g",
              "snapshot": {"content": "c", "title": "t", "promptId": "g"}}
        notes = cli_mod.execute_undo(None, op)
        assert fake_entity_mod.created[0]["promptId"] == "g"
        assert op["current_id"] == "new-1"  # id remapped for subsequent redo
        assert any("old-id -> new-1" in n for n in notes)

    def test_undo_delete_group_recreates_in_version_order(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "delete_group", "group_id": "g",
              "snapshots": [{"content": "c1", "version": 1, "id": "a"},
                            {"content": "c2", "version": 2, "id": "b"}]}
        notes = cli_mod.execute_undo(None, op)
        assert [c["content"] for c in fake_entity_mod.created] == ["c1", "c2"]
        assert op["current_ids"] == ["new-1", "new-2"]

    def test_redo_create_recreates_and_remaps(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "create", "current_id": "i1", "group_id": "g",
              "snapshot": {"content": "c", "promptId": "g"}}
        cli_mod.execute_redo(None, op)
        assert op["current_id"] == "new-1"

    def test_redo_delete_uses_remapped_id(self, fake_entity_mod):
        op = {"kind": "prompt", "op": "delete", "current_id": "new-1"}
        cli_mod.execute_redo(None, op)
        assert fake_entity_mod.deleted == ["new-1"]

    def test_unknown_op_raises(self, fake_entity_mod):
        with pytest.raises(ApiError):
            cli_mod.execute_undo(None, {"kind": "prompt", "op": "wat"})


# ---------------------------------------------------------------------------
# CLI layer: exit codes, confirmation, --json errors
# ---------------------------------------------------------------------------


@pytest.fixture()
def cli_env(monkeypatch, tmp_path):
    monkeypatch.setenv("PROMPTMAN_CLI_TOKEN", "dummy-token")
    monkeypatch.setenv(session.ENV_HOME, str(tmp_path / "state"))


def run_cli(args):
    runner = CliRunner()  # click>=8.2 captures stderr separately by default
    return runner.invoke(cli_mod.cli, args, obj={})


class TestCliLayer:
    def test_delete_requires_yes(self, fake_http, cli_env):
        fake_http.add("GET", "/api/prompts/abc", 200,
                      {"success": True, "data": {"title": "T", "promptId": "g", "version": 1}})
        result = run_cli(["prompts", "delete", "abc"])
        assert result.exit_code == 1
        assert "--yes" in result.stderr
        assert not any(c[0] == "DELETE" for c in fake_http.calls)

    def test_create_requires_content(self, fake_http, cli_env):
        result = run_cli(["prompts", "create"])
        assert result.exit_code == 1
        assert "--content" in result.stderr

    def test_missing_token_exit_4(self, fake_http, monkeypatch, tmp_path):
        monkeypatch.delenv("PROMPTMAN_CLI_TOKEN", raising=False)
        monkeypatch.setattr(client_mod, "TOKEN_PATH", tmp_path / "no-token")
        result = run_cli(["prompts", "list"])
        assert result.exit_code == 4
        assert "桌面版" in result.stderr  # 指引：先启动一次 PromptMan 桌面版

    def test_app_down_no_launch_exit_3(self, monkeypatch):
        def boom(req, timeout=None):
            raise urllib.error.URLError(ConnectionRefusedError("refused"))
        monkeypatch.delenv("PROMPTMAN_CLI_TOKEN", raising=False)
        monkeypatch.setenv("PROMPTMAN_CLI_TOKEN", "dummy")
        with mock.patch("urllib.request.urlopen", boom):
            result = run_cli(["--no-launch", "health"])
        assert result.exit_code == 3

    def test_401_exit_5(self, fake_http, cli_env):
        fake_http.add("GET", "/api/prompts/current", 401,
                      {"ok": False, "error": "Unauthorized"})
        result = run_cli(["prompts", "list"])
        assert result.exit_code == 5

    def test_json_error_goes_to_stdout_as_json(self, fake_http, cli_env):
        fake_http.add("GET", "/api/prompts/current", 401,
                      {"ok": False, "error": "Unauthorized"})
        result = run_cli(["--json", "prompts", "list"])
        assert result.exit_code == 5
        payload = json.loads(result.stdout)
        assert payload["success"] is False and payload["exit_code"] == 5

    def test_prompts_list_json(self, fake_http, cli_env):
        fake_http.add("GET", "/api/prompts/current", 200,
                      {"success": True, "data": {"ids": ["i"], "metadatas": [{"title": "t"}]}})
        result = run_cli(["--json", "prompts", "list", "--limit", "3"])
        assert result.exit_code == 0
        payload = json.loads(result.stdout)
        assert payload["data"]["ids"] == ["i"]

    def test_create_pushes_undo_op(self, fake_http, cli_env, tmp_path):
        fake_http.add("POST", "/api/prompts", 200,
                      {"success": True, "id": "new-id", "promptId": "new-gid"})
        fake_http.add("GET", "/api/prompts/new-id", 200,
                      {"success": True, "data": {"title": "cli-test", "content": "c",
                                                 "promptId": "new-gid", "version": 1}})
        result = run_cli(["prompts", "create", "--content", "c", "--title", "cli-test"])
        assert result.exit_code == 0, result.stderr
        assert "new-id" in result.stdout
        op = session.peek_undo()
        assert op and op["op"] == "create" and op["current_id"] == "new-id"

    def test_update_without_fields_fails_client_side(self, fake_http, cli_env):
        result = run_cli(["prompts", "update", "some-id"])
        assert result.exit_code == 1
        assert "无有效更新字段" in result.stderr
        assert not any(c[0] == "PATCH" for c in fake_http.calls)


# ---------------------------------------------------------------------------
# regression: half-booted app / unexpected probe errors must never traceback
# ---------------------------------------------------------------------------


class TestNoTraceback:
    """Regression for the 22:34 terminal crash: app mid-restart answered
    /api/health with a non-2xx, ApiError escaped ensure_running → traceback."""

    def test_health_503_with_no_launch_exit_3_clean(self, fake_http, cli_env):
        fake_http.add("GET", "/api/health", 503, {"error": "booting"})
        result = run_cli(["--no-launch", "health"])
        assert result.exit_code == 3
        assert "Traceback" not in result.output + result.stderr
        assert result.exception is None or isinstance(result.exception, SystemExit)

    def test_unexpected_probe_error_exit_1_clean(self, monkeypatch, cli_env):
        monkeypatch.setattr(cli_mod.backend, "ensure_running",
                            mock.Mock(side_effect=RuntimeError("weird env")))
        result = run_cli(["health"])
        assert result.exit_code == 1
        assert "意外错误" in result.stderr
        assert "Traceback" not in result.output + result.stderr

    def test_main_safety_net(self, monkeypatch, cli_env, capsys):
        monkeypatch.setattr(cli_mod, "cli", mock.Mock(side_effect=ValueError("boom")))
        with pytest.raises(SystemExit) as exc_info:
            cli_mod.main()
        assert exc_info.value.code == 1
        assert "未预期的错误" in capsys.readouterr().err


class TestEnsureRunningBootStates:
    def test_api_error_treated_as_not_ready(self):
        from cli_anything.promptman.utils import promptman_backend as backend
        with mock.patch.object(PromptManClient, "health",
                               side_effect=ApiError("booting", 503)):
            with pytest.raises(AppNotRunningError):
                backend.ensure_running(make_client(), no_launch=True)

    def test_recovers_after_transient_boot_error(self, monkeypatch):
        from cli_anything.promptman.utils import promptman_backend as backend
        monkeypatch.setattr(backend, "launch_app", lambda: True)
        state = {"n": 0}

        def flaky_health(self):
            state["n"] += 1
            if state["n"] == 1:
                raise ApiError("booting", 503)
            return {"ok": True, "version": "9.9.9"}

        with mock.patch.object(PromptManClient, "health", flaky_health):
            body = backend.ensure_running(make_client())
        assert body["version"] == "9.9.9"
