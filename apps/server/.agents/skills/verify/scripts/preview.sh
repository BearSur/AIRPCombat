#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  printf 'Usage: %s NEW_EVIDENCE_DIR\n' "$0" >&2
  exit 2
fi

repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../../../../.." && pwd -P)"
umask 077
mkdir -- "$1"
proof="$(cd -- "$1" && pwd -P)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/airpcombat-preview.XXXXXX")"
printf 'Evidence: %s\n' "$proof"

cleanup() {
  local status=$?
  if rm -rf -- "$scratch" && [[ ! -e "$scratch" ]]; then
    printf 'Removed %s\n' "$scratch" >"$proof/cleanup.txt"
  else
    printf 'Could not remove %s\n' "$scratch" >"$proof/cleanup.txt"
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

capture() {
  local name=$1 expected=$2 status=0
  shift 2
  printf '%q ' "$@" >"$proof/$name.command"
  printf '\n' >>"$proof/$name.command"
  "$@" >"$proof/$name.stdout" 2>"$proof/$name.stderr" || status=$?
  printf '%s\n' "$status" >"$proof/$name.exit"
  if [[ "$status" != "$expected" ]]; then
    printf '%s: expected exit %s, got %s\n' "$name" "$expected" "$status" >&2
    cat "$proof/$name.stderr" >&2
    return 1
  fi
}

cd -- "$repo"
capture revision 0 git rev-parse HEAD
capture worktree 0 git status --short -- apps/server/src apps/server/package.json package-lock.json
capture node-version 0 node --version

server="$scratch/apps/server"
mkdir -p -- "$server"
ln -s -- "$repo/node_modules" "$scratch/node_modules"
ln -s -- "$repo/apps/server/package.json" "$server/package.json"
if [[ -d "$repo/apps/server/node_modules" ]]; then
  ln -s -- "$repo/apps/server/node_modules" "$server/node_modules"
fi
capture build 0 npm run build --workspace @airpcombat/server -- --outDir "$server/dist"

cli=(env DEEPSEEK_API_KEY= RAINDROP_WRITE_KEY= RAINDROP_LOCAL_DEBUGGER= node "$server/dist/cli/main.js")
capture doctor 0 "${cli[@]}" --help
grep -F '/state 查看地图和状态' "$proof/doctor.stdout" >"$proof/checks.txt"
capture preview 0 "${cli[@]}" --preview
cat >"$proof/preview.expected" <<'EXPECTED'
营地高台：哥布林伏击
      0  1  2  3  4  5  6  7  8  9 10 11 12 13 14 15 16 17
 0 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 1 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 2 |  0  0  0  0  0  0  0  1  A  0  0  0  0  0  0  0  0  0
 3 |  0  0  0  0  0  0  0  1  1  0  0  0  0  0  0  0  0  0
 4 |  0  0  0  W  0  G  0  0  0  0  0  0  0  0  0  0  0  0
 5 |  0  0  M  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 6 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 7 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 8 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
 9 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
10 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
11 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
12 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
13 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
14 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
15 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
16 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
17 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
18 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
19 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
20 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
21 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
22 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
23 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
24 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
25 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
26 |  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0  0
第 0 轮 / preparing / 当前角色 无
W 战士 [unit_1] (3,4) 高度 0 | HP 28/28 | MOVE 0/4 | ACTION 0/1 | Buff: 无
M 法师 [unit_2] (2,5) 高度 0 | HP 18/18 | MP 10/10 | MOVE 0/4 | ACTION 0/1 | Buff: 无
G 哥布林打手 [unit_3] (5,4) 高度 0 | HP 20/20 | MOVE 0/4 | ACTION 0/1 | Buff: 无
A 哥布林弓手 [unit_4] (8,2) 高度 1 | HP 14/14 | MOVE 0/4 | ACTION 0/1 | Buff: 无
战士技能：长剑攻击、盾击
法师技能：火焰术、减速术、法杖敲击
哥布林打手技能：短刀攻击
哥布林弓手技能：短弓射击
EXPECTED
grep -Fx -f "$proof/preview.expected" "$proof/preview.stdout" >"$proof/preview.matches"
diff -u "$proof/preview.expected" "$proof/preview.matches"
grep -F '固定行动顺序：unit_1 → unit_2 → unit_3 → unit_4。' "$proof/preview.stdout" >>"$proof/checks.txt"
test ! -s "$proof/doctor.stderr"
test ! -s "$proof/preview.stderr"

capture missing-key 1 "${cli[@]}"
grep -Fx '请配置 DEEPSEEK_API_KEY' "$proof/missing-key.stderr" >>"$proof/checks.txt"
capture bad-flag 1 "${cli[@]}" --verify-unknown
grep -Fx '不支持的启动参数，使用 --help 查看帮助' "$proof/bad-flag.stderr" >>"$proof/checks.txt"
test ! -e "$scratch/logs"
printf '未创建会话日志目录 %s\n' "$scratch/logs" >>"$proof/checks.txt"
printf '预览与启动检查通过。\n'
