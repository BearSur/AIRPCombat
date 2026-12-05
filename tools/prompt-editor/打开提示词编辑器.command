#!/bin/zsh -l
set -e -o pipefail

cd -- "${0:A:h}"
PORT="${PORT:-4178}"
URL="http://127.0.0.1:${PORT}"

if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  print -r -- "提示词编辑器服务已在运行，正在打开浏览器：${URL}"
  open "${URL}"
  exit 0
fi

print -r -- "正在启动 AIRPCombat 提示词编辑器 (${URL})..."
print -r -- "关闭此终端窗口即可停止服务。"
(sleep 0.6 && open "${URL}") &
exec node ./server.mjs
