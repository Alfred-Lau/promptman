#!/usr/bin/env bash
#
# PromptMan 发版脚本
# 一条命令完成：三端版本校验 → 更新版本号 → 提交 → 打 tag → 推送 → 提示发布
#
# 用法：
#   ./scripts/release.sh 0.1.12              # 交互确认后执行
#   ./scripts/release.sh 0.1.12 --yes        # 跳过确认（CI / 自动化）
#   ./scripts/release.sh 0.1.12 --dry-run    # 只打印将要做的改动，不落盘
#   ./scripts/release.sh 0.1.12 --skip-ext   # 插件仓库不在本机时跳过插件版本
#   ./scripts/release.sh 0.1.12 --ext-dir ../promptman-ext
#
set -euo pipefail

VERSION=""
ASSUME_YES=0
DRY_RUN=0
SKIP_EXT=0
EXT_DIR="${PROMPTMAN_EXT_DIR:-../promptman-ext}"

usage() {
  sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'
}

die() { printf '\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }
warn() { printf '\033[33m! %s\033[0m\n' "$1" >&2; }
ok() { printf '\033[32m✓ %s\033[0m\n' "$1"; }
step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes|-y) ASSUME_YES=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --skip-ext) SKIP_EXT=1; shift ;;
    --ext-dir) EXT_DIR="${2:?--ext-dir 需要路径}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数：$1（--help 查看用法）" ;;
    *) [[ -z "$VERSION" ]] || die "只能指定一个版本号"; VERSION="$1"; shift ;;
  esac
done

[[ -n "$VERSION" ]] || { usage; exit 1; }
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "版本号必须形如 0.1.12，收到：$VERSION"

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "不在 git 仓库内"
cd "$ROOT"

step "1/7 检查仓库状态"
[[ -z "$(git status --porcelain)" ]] || die "工作区有未提交改动，先提交或 stash 再发版"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  warn "当前分支是 ${BRANCH}，不是 main；确认要在这个分支发版？"
fi
if git rev-parse -q --verify "refs/tags/v${VERSION}" >/dev/null; then
  die "本地已存在 tag v${VERSION}"
fi
if git ls-remote --exit-code --tags origin "v${VERSION}" >/dev/null 2>&1; then
  die "远端已存在 tag v${VERSION}"
fi
ok "工作区干净，分支 ${BRANCH}，tag v${VERSION} 未被占用"

step "2/7 读取三端当前版本"
DESKTOP_VER="$(node -p "require('./package.json').version")"
CLI_VER="$(node -p "require('./cli/package.json').version")"

EXT_MANIFEST=""
EXT_VER="(跳过)"
if [[ "$SKIP_EXT" -eq 0 ]]; then
  if [[ -f "$EXT_DIR/manifest.json" ]]; then
    EXT_MANIFEST="$(cd "$EXT_DIR" && pwd)/manifest.json"
    EXT_VER="$(node -p "require('$EXT_MANIFEST').version")"
  else
    warn "找不到插件清单 $EXT_DIR/manifest.json，按 --skip-ext 处理"
    EXT_VER="(未找到)"
  fi
fi

printf '  %-14s %s → %s\n' "桌面端" "$DESKTOP_VER" "$VERSION"
printf '  %-14s %s → %s\n' "CLI" "$CLI_VER" "$VERSION"
printf '  %-14s %s → %s\n' "浏览器插件" "$EXT_VER" "$VERSION"

if [[ "$DESKTOP_VER" == "$VERSION" && "$CLI_VER" == "$VERSION" ]]; then
  warn "三端版本已经是 ${VERSION}，将只打 tag 不产生版本提交"
  NEEDS_COMMIT=0
else
  NEEDS_COMMIT=1
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  step "dry-run：到此为止，未修改任何文件"
  printf '  将更新：package.json、cli/package.json'
  [[ -n "$EXT_MANIFEST" ]] && printf '、%s' "$EXT_MANIFEST"
  printf '\n  将执行：git commit → git tag v%s → git push origin %s + tag\n' "$VERSION" "$BRANCH"
  exit 0
fi

if [[ "$ASSUME_YES" -eq 0 ]]; then
  printf '\n继续？会提交并推送到 origin/%s，[y/N] ' "$BRANCH"
  read -r reply
  [[ "$reply" =~ ^[Yy]$ ]] || die "已取消"
fi

step "3/7 更新版本号"
if [[ "$NEEDS_COMMIT" -eq 1 ]]; then
  perl -0pi -e "s/(\"version\"\s*:\s*\")[^\"]*(\")/\${1}${VERSION}\${2}/" package.json
  perl -0pi -e "s/(\"version\"\s*:\s*\")[^\"]*(\")/\${1}${VERSION}\${2}/" cli/package.json
  [[ -n "$EXT_MANIFEST" ]] && perl -0pi -e "s/(\"version\"\s*:\s*\")[^\"]*(\")/\${1}${VERSION}\${2}/" "$EXT_MANIFEST"
  ok "版本号已写入"
else
  ok "无需改动版本号"
fi

step "4/7 提交"
if [[ "$NEEDS_COMMIT" -eq 1 ]]; then
  git add package.json cli/package.json
  [[ -n "$EXT_MANIFEST" ]] && git add "$EXT_MANIFEST" 2>/dev/null || true
  git commit -q -m "chore(release): v${VERSION}"
  ok "已提交 $(git rev-parse --short HEAD)"
else
  ok "跳过提交"
fi

step "5/7 打 tag"
git tag -a "v${VERSION}" -m "PromptMan v${VERSION}"
ok "已创建 tag v${VERSION}"

step "6/7 推送"
if ! git push origin "$BRANCH" 2>&1 | tail -2; then
  git tag -d "v${VERSION}" >/dev/null
  die "推送分支失败，已回滚 tag；代码提交仍在本地，用 git reset --soft HEAD~1 撤销"
fi
if ! git push origin "v${VERSION}" 2>&1 | tail -2; then
  git tag -d "v${VERSION}" >/dev/null
  git push --delete origin "v${VERSION}" >/dev/null 2>&1 || true
  die "推送 tag 失败，已回滚本地 tag"
fi
ok "分支与 tag 已推送"

step "7/7 后续动作"
REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo "Alfred-Lau/promptman")"
cat <<EOF

  CI 已触发，macOS 构建约 10–15 分钟：
    https://github.com/${REPO}/actions

  构建完成后是 draft release，必须手动点 Publish，
  否则 /releases/latest 不会更新，客户端和官网都看不到新版本：
    https://github.com/${REPO}/releases

  发布后自检：
    curl -s https://api.github.com/repos/${REPO}/releases/latest | grep tag_name

EOF

if command -v gh >/dev/null 2>&1; then
  RUN_URL="$(gh run list --limit 1 --json url -q '.[0].url' 2>/dev/null || true)"
  [[ -n "$RUN_URL" ]] && printf '  本次 CI 运行：%s\n\n' "$RUN_URL"
fi
