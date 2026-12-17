#!/usr/bin/env bash
#
# PromptMan 发版脚本
# 一条命令完成：版本校验 → 更新版本号 → 提交 → 打 tag → 推送 → 提示发布
#
# 版本策略：
#   桌面端 version（package.json）与浏览器插件 manifest.json 必须一致，由本脚本同步
#   CLI（cli/package.json）版本独立演进，只有显式传 --cli-version 才改
#   插件在独立仓库，脚本会单独提交并推送该仓库
#
# 用法：
#   ./scripts/release.sh 0.1.12                      # 交互确认后执行
#   ./scripts/release.sh 0.1.12 --yes                # 跳过确认（自动化）
#   ./scripts/release.sh 0.1.12 --dry-run            # 只打印将要做的改动，不落盘
#   ./scripts/release.sh 0.1.12 --cli-version 0.1.3  # 同时发布 CLI
#   ./scripts/release.sh 0.1.12 --skip-ext           # 插件仓库不在本机时跳过
#   ./scripts/release.sh 0.1.12 --ext-dir ../promptman-ext
#
set -euo pipefail

VERSION=""
CLI_VERSION=""
ASSUME_YES=0
DRY_RUN=0
SKIP_EXT=0
EXT_DIR="${PROMPTMAN_EXT_DIR:-../promptman-ext}"

usage() { sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'; }
die() { printf '\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }
warn() { printf '\033[33m! %s\033[0m\n' "$1" >&2; }
ok() { printf '\033[32m✓ %s\033[0m\n' "$1"; }
step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes|-y) ASSUME_YES=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --skip-ext) SKIP_EXT=1; shift ;;
    --cli-version) CLI_VERSION="${2:?--cli-version 需要版本号}"; shift 2 ;;
    --ext-dir) EXT_DIR="${2:?--ext-dir 需要路径}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    -*) die "未知参数：$1（--help 查看用法）" ;;
    *) if [[ -n "$VERSION" ]]; then die "只能指定一个版本号"; fi; VERSION="$1"; shift ;;
  esac
done

if [[ -z "$VERSION" ]]; then usage; exit 1; fi
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then die "版本号必须形如 0.1.12，收到：$VERSION"; fi
if [[ -n "$CLI_VERSION" && ! "$CLI_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  die "CLI 版本号格式错误：$CLI_VERSION"
fi

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "不在 git 仓库内"
cd "$ROOT"

# ---------- 1. 前置检查 ----------
step "1/7 检查仓库状态"
node scripts/release-notes.cjs "$VERSION" >/dev/null || die "请先更新 src/lib/highlights.json 中的版本号和中英文新功能说明"
if [[ -n "$(git status --porcelain)" ]]; then die "主仓有未提交改动，先提交或 stash 再发版"; fi
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then warn "主仓当前分支是 ${BRANCH}，不是 main"; fi
if git rev-parse -q --verify "refs/tags/v${VERSION}" >/dev/null; then die "本地已存在 tag v${VERSION}"; fi
if git ls-remote --exit-code --tags origin "v${VERSION}" >/dev/null 2>&1; then die "远端已存在 tag v${VERSION}"; fi

EXT_MANIFEST=""
EXT_ROOT=""
if [[ "$SKIP_EXT" -eq 0 ]]; then
  if [[ -f "$EXT_DIR/manifest.json" ]]; then
    EXT_ROOT="$(cd "$EXT_DIR" && pwd)"
    EXT_MANIFEST="${EXT_ROOT}/manifest.json"
    if [[ -n "$(git -C "$EXT_ROOT" status --porcelain)" ]]; then
      die "插件仓有未提交改动，先处理再发版"
    fi
  else
    warn "找不到插件清单 ${EXT_DIR}/manifest.json，按 --skip-ext 处理"
  fi
fi
ok "主仓干净，分支 ${BRANCH}，tag v${VERSION} 未被占用"

# ---------- 2. 版本对照 ----------
step "2/7 读取当前版本"
DESKTOP_VER="$(node -p "require('./package.json').version")"
CLI_VER="$(node -p "require('./cli/package.json').version")"
EXT_VER="(跳过)"
if [[ -n "$EXT_MANIFEST" ]]; then EXT_VER="$(node -p "require('${EXT_MANIFEST}').version")"; fi

printf '  %-12s %-8s → %s\n' "桌面端" "$DESKTOP_VER" "$VERSION"
printf '  %-12s %-8s → %s\n' "浏览器插件" "$EXT_VER" "$VERSION"
if [[ -n "$CLI_VERSION" ]]; then
  printf '  %-12s %-8s → %s\n' "CLI" "$CLI_VER" "$CLI_VERSION"
else
  printf '  %-12s %-8s → %s\n' "CLI" "$CLI_VER" "(不变，需要时加 --cli-version)"
fi

DESKTOP_NEEDS_COMMIT=0
if [[ "$DESKTOP_VER" != "$VERSION" ]]; then DESKTOP_NEEDS_COMMIT=1; fi
if [[ -n "$CLI_VERSION" && "$CLI_VERSION" != "$CLI_VER" ]]; then DESKTOP_NEEDS_COMMIT=1; fi
EXT_NEEDS_COMMIT=0
if [[ -n "$EXT_MANIFEST" && "$EXT_VER" != "$VERSION" ]]; then EXT_NEEDS_COMMIT=1; fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  step "dry-run：到此为止，未修改任何文件"
  echo "  主仓将改动：package.json$([[ -n "$CLI_VERSION" ]] && echo '、cli/package.json')"
  if [[ -n "$EXT_MANIFEST" ]]; then echo "  插件仓将改动：manifest.json"; fi
  echo "  将执行：主仓 commit → tag v${VERSION} → push origin ${BRANCH} + tag"
  if [[ -n "$EXT_MANIFEST" ]]; then echo "  插件仓 commit → push origin HEAD"; fi
  exit 0
fi

if [[ "$ASSUME_YES" -eq 0 ]]; then
  printf '\n继续？会提交并推送到远端，[y/N] '
  read -r reply
  if [[ ! "$reply" =~ ^[Yy]$ ]]; then die "已取消"; fi
fi

# ---------- 3. 写版本号 ----------
step "3/7 更新版本号"
bump_version() {
  local file="$1" ver="$2"
  perl -0pi -e "s/(\"version\"\s*:\s*\")[^\"]*(\")/\${1}${ver}\${2}/" "$file"
}
if [[ "$DESKTOP_NEEDS_COMMIT" -eq 1 ]]; then bump_version package.json "$VERSION"; fi
if [[ -n "$CLI_VERSION" ]]; then bump_version cli/package.json "$CLI_VERSION"; fi
if [[ "$EXT_NEEDS_COMMIT" -eq 1 ]]; then bump_version "$EXT_MANIFEST" "$VERSION"; fi
ok "版本号已写入"

# ---------- 4. 提交 ----------
step "4/7 提交"
if [[ "$DESKTOP_NEEDS_COMMIT" -eq 1 ]]; then
  git add package.json
  if [[ -n "$CLI_VERSION" ]]; then git add cli/package.json; fi
  if [[ -n "$CLI_VERSION" ]]; then
    git commit -q -m "chore(release): v${VERSION} / cli ${CLI_VERSION}"
  else
    git commit -q -m "chore(release): v${VERSION}"
  fi
  ok "主仓已提交 $(git rev-parse --short HEAD)"
else
  ok "主仓无需提交"
fi
if [[ "$EXT_NEEDS_COMMIT" -eq 1 ]]; then
  git -C "$EXT_ROOT" add manifest.json
  git -C "$EXT_ROOT" commit -q -m "chore(release): v${VERSION}"
  ok "插件仓已提交 $(git -C "$EXT_ROOT" rev-parse --short HEAD)"
fi

# ---------- 5. 打 tag ----------
step "5/7 打 tag"
git tag -a "v${VERSION}" -m "PromptMan v${VERSION}"
ok "已创建 tag v${VERSION}"

# ---------- 6. 推送 ----------
step "6/7 推送"
if ! git push origin "$BRANCH" 2>&1 | tail -2; then
  git tag -d "v${VERSION}" >/dev/null
  die "推送主仓分支失败，已回滚 tag；用 git reset --soft HEAD~1 撤销提交"
fi
if ! git push origin "v${VERSION}" 2>&1 | tail -2; then
  git tag -d "v${VERSION}" >/dev/null
  git push --delete origin "v${VERSION}" >/dev/null 2>&1 || true
  die "推送 tag 失败，已回滚本地与远端 tag"
fi
ok "主仓分支与 tag 已推送"

if [[ "$EXT_NEEDS_COMMIT" -eq 1 ]]; then
  if git -C "$EXT_ROOT" push origin HEAD 2>&1 | tail -2; then
    ok "插件仓已推送"
  else
    warn "插件仓推送失败，请手动 cd ${EXT_ROOT} && git push origin HEAD（不影响桌面端 CI）"
  fi
fi

# ---------- 7. 后续 ----------
step "7/7 后续动作"
REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo "Alfred-Lau/promptman")"
cat <<EOF

  CI 已触发，macOS 构建约 10–15 分钟：
    https://github.com/${REPO}/actions

  CI 里 publish-release job 会自动把 draft 转为正式发布。
  但该 job 依赖 build-mac 与 build-win 都成功；任一失败 release 会停在 draft，
  需要手动点 Publish，否则 /releases/latest 不更新：
    https://github.com/${REPO}/releases

EOF
if [[ -n "$CLI_VERSION" ]]; then
  cat <<EOF
  CLI ${CLI_VERSION} 已提交但未发布到 npm，需手动执行：
    cd cli && npm publish

EOF
fi
cat <<EOF
  发布后自检：
    curl -s https://api.github.com/repos/${REPO}/releases/latest | grep tag_name

EOF
if command -v gh >/dev/null 2>&1; then
  RUN_URL="$(gh run list --limit 1 --json url -q '.[0].url' 2>/dev/null || true)"
  if [[ -n "$RUN_URL" ]]; then printf '  本次 CI 运行：%s\n\n' "$RUN_URL"; fi
fi
