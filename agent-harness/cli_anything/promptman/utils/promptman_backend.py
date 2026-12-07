"""Backend discovery: locate the PromptMan desktop app, health checks,
auto-launch with health polling, and token location.

The harness drives the REAL PromptMan app over HTTP — this module is the only
place that knows how to find/start it.
"""

from __future__ import annotations

import platform
import subprocess
import time
from pathlib import Path

from cli_anything.promptman.core.client import (
    ApiError,
    AppNotRunningError,
    PromptManClient,
    default_token_path,
)

APP_NAME = "PromptMan"
LAUNCH_WAIT_S = 15.0
LAUNCH_POLL_S = 0.5

INSTALL_GUIDE = (
    "未能自动拉起 PromptMan 桌面版。\n"
    "  1. 确认已安装 PromptMan 桌面版（https://github.com/ 搜索 PromptMan 或从官方发布页下载）；\n"
    "  2. 手动启动 PromptMan，待主界面出现后重试本命令；\n"
    "  3. 首次启动后桌面版会自动生成本机 CLI token（~/.promptman/cli-token）；\n"
    "  4. 如使用自定义 API 地址，请检查 PROMPTMAN_API_URL 环境变量。"
)


def find_app_bundle() -> Path | None:
    """Best-effort detection of an installed PromptMan.app (macOS)."""
    candidates = [
        Path("/Applications") / f"{APP_NAME}.app",
        Path.home() / "Applications" / f"{APP_NAME}.app",
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def check_health(client: PromptManClient) -> dict:
    """Return {ok, version,...} or raise AppNotRunningError."""
    return client.health()


def is_running(client: PromptManClient) -> bool:
    try:
        body = client.health()
    except AppNotRunningError:
        return False
    except Exception:
        return False
    return bool(body.get("ok"))


def launch_app() -> bool:
    """Try to launch the desktop app. Returns True if a launch was attempted.

    macOS: `open -a PromptMan`. Other platforms are not auto-launchable.
    """
    system = platform.system()
    if system == "Darwin":
        try:
            subprocess.Popen(
                ["open", "-a", APP_NAME],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return True
        except OSError:
            return False
    # Windows / Linux: no reliable cross-install launch mechanism.
    return False


def wait_for_app(client: PromptManClient, timeout_s: float = LAUNCH_WAIT_S,
                 poll_s: float = LAUNCH_POLL_S) -> bool:
    """Poll /api/health until the app answers or the deadline passes."""
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if is_running(client):
            return True
        time.sleep(poll_s)
    return False


def ensure_running(client: PromptManClient, no_launch: bool = False,
                   notifier=None) -> dict:
    """Make sure the app is up; launch+wait if needed.

    Returns the health body. Raises AppNotRunningError with full guidance when
    the app cannot be brought up.

    Note: a half-booted app may accept the TCP connection but answer /api/health
    with a non-2xx or non-JSON response (ApiError). Treat that as "not ready
    yet" too, so we fall through to the launch/poll path instead of crashing.
    """
    try:
        return client.health()
    except (AppNotRunningError, ApiError):
        pass
    if no_launch:
        raise AppNotRunningError(
            "PromptMan 桌面版未运行（已指定 --no-launch，跳过自动拉起）。\n"
            "请手动启动 PromptMan 桌面版后重试。"
        )
    attempted = launch_app()
    if attempted:
        if notifier:
            notifier("PromptMan 桌面版未运行，正在尝试拉起并等待就绪（最长 15s）…")
        if wait_for_app(client):
            return client.health()
    detail = INSTALL_GUIDE
    if attempted and not find_app_bundle():
        detail = (
            "已尝试 `open -a PromptMan` 但等待超时，且未在 /Applications 找到 PromptMan.app。\n"
            + INSTALL_GUIDE
        )
    elif attempted:
        detail = "已尝试拉起 PromptMan，但 15s 内 API 仍未就绪。\n" + INSTALL_GUIDE
    raise AppNotRunningError(detail)


def token_status() -> tuple[bool, str]:
    """(exists, path) for the CLI token — never reveals the token value."""
    p = default_token_path()
    try:
        ok = p.is_file() and bool(p.read_text(encoding="utf-8").strip())
    except OSError:
        ok = False
    return ok, str(p)
