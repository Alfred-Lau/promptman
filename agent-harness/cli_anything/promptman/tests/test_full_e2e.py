"""Full E2E tests against a REAL running PromptMan desktop app.

HARNESS rule: when the app is not running these tests FAIL (never skip).
All created data uses the `cli-e2e-` prefix and is removed in `finally`
blocks (by version-group delete); a final residue check asserts the library
is clean.

Search note: PromptMan search is a local vector index — freshly created
entries may take a moment to index. Search assertions are therefore lenient
(structure + no error; membership allowed after a short sleep, not required).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
import uuid

import pytest

from cli_anything.promptman.core import prompts as prompts_mod
from cli_anything.promptman.core import skills as skills_mod
from cli_anything.promptman.core.client import (
    AppNotRunningError,
    NotFoundError,
    PromptManClient,
)

E2E_PREFIX = "cli-e2e-"
CLI_NAME = "cli-anything-promptman"


def _resolve_cli(name: str) -> list[str]:
    """Locate the installed console script; fall back to `python -m`."""
    exe = shutil.which(name)
    if exe:
        return [exe]
    return [sys.executable, "-m", "cli_anything.promptman.promptman_cli"]


def run_cli(args: list[str], env: dict | None = None,
            timeout: float = 60) -> subprocess.CompletedProcess:
    cmd = _resolve_cli(CLI_NAME) + args
    return subprocess.run(cmd, capture_output=True, text=True,
                          env=env, timeout=timeout)


# ---------------------------------------------------------------------------
# fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def client() -> PromptManClient:
    c = PromptManClient()
    try:
        h = c.health()
    except AppNotRunningError as e:
        pytest.fail(f"PromptMan 桌面版未运行（HARNESS 规则：E2E 失败而非 skip）: {e}")
    assert h.get("ok") is True, f"health 响应异常: {h}"
    if not c.token:
        pytest.fail("CLI token 缺失（~/.promptman/cli-token），无法跑 E2E")
    return c


@pytest.fixture()
def cli_env(tmp_path):
    """Isolated session dir so E2E never touches the real undo stack."""
    env = dict(os.environ)
    env["CLI_ANYTHING_PROMPTMAN_HOME"] = str(tmp_path / "state")
    return env


def _tag() -> str:
    return f"{E2E_PREFIX}{uuid.uuid4().hex[:8]}"


def _cleanup_prompt_group(client: PromptManClient, group_id: str | None) -> None:
    if not group_id:
        return
    try:
        prompts_mod.delete_group(client, group_id)
    except Exception:
        pass


def _cleanup_skill_group(client: PromptManClient, group_id: str | None) -> None:
    if not group_id:
        return
    try:
        skills_mod.delete_group(client, group_id)
    except Exception:
        pass


# ---------------------------------------------------------------------------
# health / CLI smoke
# ---------------------------------------------------------------------------


class TestHealthAndSmoke:
    def test_health_via_client(self, client):
        h = client.health()
        assert h["ok"] is True
        assert isinstance(h.get("version"), str) and h["version"]

    def test_cli_help_exit_0(self):
        r = run_cli(["--help"])
        assert r.returncode == 0
        assert "prompts" in r.stdout and "skills" in r.stdout

    def test_cli_health_json(self):
        # --json 既支持根位置（--json health）也支持子命令位置（health --json）
        for args in (["health", "--json"], ["--json", "health"]):
            r = run_cli(args)
            assert r.returncode == 0, r.stderr
            payload = json.loads(r.stdout)
            assert payload["ok"] is True and payload["version"]

    def test_cli_prompts_list_json_structure(self, client):
        r = run_cli(["--json", "prompts", "list", "--limit", "3"])
        assert r.returncode == 0, r.stderr
        payload = json.loads(r.stdout)
        assert payload["success"] is True
        data = payload["data"]
        assert isinstance(data["ids"], list) and isinstance(data["metadatas"], list)
        assert len(data["ids"]) <= 3

    def test_cli_get_nonexistent_exit_1(self, client):
        r = run_cli(["prompts", "get", "cli-e2e-nonexistent-id"])
        assert r.returncode == 1

    def test_cli_info(self):
        r = run_cli(["--json", "info"])
        assert r.returncode == 0, r.stderr
        payload = json.loads(r.stdout)
        assert payload["success"] is True
        assert "prompts" in payload["data"] and "skills" in payload["data"]


# ---------------------------------------------------------------------------
# prompt lifecycle (real app)
# ---------------------------------------------------------------------------


class TestPromptLifecycle:
    def test_full_lifecycle(self, client):
        tag = _tag()
        group = None
        try:
            # create
            resp = prompts_mod.create(
                client, content=f"{tag} 正文：写给 agent 的测试提示词，用于生命周期验证",
                title=tag, description="e2e 临时数据", category="e2e", tags=["e2e"])
            assert resp.get("success") is True
            pid, group = resp["id"], resp["promptId"]
            assert pid and group

            # get
            got = prompts_mod.get(client, pid)["data"]
            assert got["title"] == tag
            assert "正文" in got["content"]
            assert got["promptId"] == group

            # update
            prompts_mod.update(client, pid, title=f"{tag}-v2")
            assert prompts_mod.get(client, pid)["data"]["title"] == f"{tag}-v2"

            # list contains it
            lst = prompts_mod.list_current(client, 500)
            assert pid in lst["data"]["ids"]

            # search: lenient (vector index may lag); structure must be valid
            time.sleep(1.5)
            sr = prompts_mod.search(client, tag, 10)
            assert sr.get("success") is True
            assert isinstance(sr["data"]["ids"], list)
            assert isinstance(sr["data"]["distances"], list)
            if pid in sr["data"]["ids"]:  # 命中时校验同组
                idx = sr["data"]["ids"].index(pid)
                assert sr["data"]["metadatas"][idx]["promptId"] == group

            # second version in the same group
            resp2 = prompts_mod.create(
                client, content=f"{tag} 第二版正文", title=f"{tag}-b",
                prompt_id=group, change_notes="e2e 第二版")
            pid2 = resp2["id"]
            assert resp2["promptId"] == group
            vers = prompts_mod.versions(client, group)["data"]
            assert len(vers) == 2

            # delete single version
            prompts_mod.delete(client, pid2)
            with pytest.raises(NotFoundError):
                prompts_mod.get(client, pid2)
            vers = prompts_mod.versions(client, group)["data"]
            assert len(vers) == 1
        finally:
            _cleanup_prompt_group(client, group)

        # group fully gone
        assert prompts_mod.versions(client, group)["data"] == []
        with pytest.raises(NotFoundError):
            prompts_mod.get(client, pid)

    def test_cli_delete_requires_yes_and_preserves_data(self, client, cli_env):
        tag = _tag()
        group = None
        try:
            resp = prompts_mod.create(client, content=f"{tag} 删除保护验证", title=tag)
            pid, group = resp["id"], resp["promptId"]
            r = run_cli(["prompts", "delete", pid], env=cli_env)  # no --yes
            assert r.returncode == 1
            assert "--yes" in r.stderr
            # 数据仍在
            assert prompts_mod.get(client, pid)["data"]["title"] == tag
        finally:
            _cleanup_prompt_group(client, group)


# ---------------------------------------------------------------------------
# skill lifecycle (real app)
# ---------------------------------------------------------------------------


class TestSkillLifecycle:
    def test_full_lifecycle(self, client):
        tag = _tag()
        group = None
        try:
            resp = skills_mod.create(
                client, name=tag,
                template=f"# {tag}\n\nE2E 临时技能模板，验证生命周期。",
                description="e2e 临时数据", category="e2e",
                parameters={"topic": "string"}, examples=["示例一"], tags=["e2e"])
            assert resp.get("success") is True
            sid, group = resp["id"], resp["skillId"]

            got = skills_mod.get(client, sid)["data"]
            assert got["name"] == tag
            assert "模板" in got["template"]
            assert got["skillId"] == group

            skills_mod.update(client, sid, description=f"{tag}-updated")
            assert skills_mod.get(client, sid)["data"]["description"] == f"{tag}-updated"

            lst = skills_mod.list_current(client, 500)
            assert sid in lst["data"]["ids"]

            time.sleep(1.5)
            sr = skills_mod.search(client, tag, 10)
            assert sr.get("success") is True
            assert isinstance(sr["data"]["ids"], list)

            resp2 = skills_mod.create(
                client, name=f"{tag}-b", template=f"# {tag} v2", skill_id=group)
            sid2 = resp2["id"]
            assert len(skills_mod.versions(client, group)["data"]) == 2

            skills_mod.delete(client, sid2)
            with pytest.raises(NotFoundError):
                skills_mod.get(client, sid2)
            assert len(skills_mod.versions(client, group)["data"]) == 1
        finally:
            _cleanup_skill_group(client, group)

        assert skills_mod.versions(client, group)["data"] == []


# ---------------------------------------------------------------------------
# undo / redo via CLI subprocess (isolated session dir)
# ---------------------------------------------------------------------------


class TestUndoRedoCli:
    def test_create_undo_redo_cycle(self, client, cli_env):
        tag = _tag()
        group = None
        new_id = None
        try:
            # create via CLI (--json for machine parsing)
            r = run_cli(["--json", "prompts", "create", "--content",
                         f"{tag} undo/redo 验证正文", "--title", tag], env=cli_env)
            assert r.returncode == 0, r.stderr
            created = json.loads(r.stdout)
            pid, group = created["id"], created["promptId"]
            assert prompts_mod.get(client, pid)["data"]["title"] == tag

            # history shows the create
            r = run_cli(["history"], env=cli_env)
            assert r.returncode == 0
            assert tag in r.stdout

            # undo -> entity gone
            r = run_cli(["--json", "undo"], env=cli_env)
            assert r.returncode == 0, r.stderr
            undone = json.loads(r.stdout)
            assert undone["success"] is True
            with pytest.raises(NotFoundError):
                prompts_mod.get(client, pid)

            # redo -> entity back with NEW id
            r = run_cli(["--json", "redo"], env=cli_env)
            assert r.returncode == 0, r.stderr
            redone = json.loads(r.stdout)
            assert redone["success"] is True
            new_id = redone["op"]["current_id"]
            assert new_id and new_id != pid
            assert any(f"{pid} -> {new_id}" in n for n in redone["notes"])
            assert prompts_mod.get(client, new_id)["data"]["title"] == tag
        finally:
            _cleanup_prompt_group(client, group)

    def test_undo_delete_restores_with_new_id(self, client, cli_env):
        tag = _tag()
        group = None
        try:
            resp = prompts_mod.create(client, content=f"{tag} 删除撤销验证", title=tag)
            pid, group = resp["id"], resp["promptId"]
            r = run_cli(["--json", "prompts", "delete", pid, "--yes"], env=cli_env)
            assert r.returncode == 0, r.stderr
            with pytest.raises(NotFoundError):
                prompts_mod.get(client, pid)

            r = run_cli(["--json", "undo"], env=cli_env)
            assert r.returncode == 0, r.stderr
            undone = json.loads(r.stdout)
            assert undone["success"] is True
            restored_id = undone["op"]["current_id"]
            assert restored_id != pid
            restored = prompts_mod.get(client, restored_id)["data"]
            assert restored["title"] == tag
            assert restored["promptId"] == group  # 版本组保持
        finally:
            _cleanup_prompt_group(client, group)


# ---------------------------------------------------------------------------
# residue check — must run last
# ---------------------------------------------------------------------------


def test_no_e2e_residue(client):
    leftovers = []
    for m in prompts_mod.list_current(client, 500)["data"]["metadatas"]:
        if isinstance(m, dict) and str(m.get("title", "")).startswith(E2E_PREFIX):
            leftovers.append(("prompt", m.get("title")))
    for m in skills_mod.list_current(client, 500)["data"]["metadatas"]:
        if isinstance(m, dict) and str(m.get("name", "")).startswith(E2E_PREFIX):
            leftovers.append(("skill", m.get("name")))
    assert not leftovers, f"E2E 数据未清理干净: {leftovers}"
