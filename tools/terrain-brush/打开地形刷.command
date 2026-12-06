#!/bin/zsh -l
set -e -o pipefail
cd -- "${0:A:h}"
export PORT="${PORT:-4177}"
URL="http://127.0.0.1:${PORT}"
readonly_service() {
  curl -fsS --max-time 1 "${URL}/api/health" 2>/dev/null | grep -q '"mode":"read-only"'
}
if readonly_service; then
  open "${URL}"
  exit 0
fi

# Wait for the new viewer before opening a browser. An older editor may own this port.
node ./server.mjs &
viewer_pid=$!
trap 'kill "$viewer_pid" 2>/dev/null || true' EXIT
for attempt in {1..40}; do
  if ! kill -0 "$viewer_pid" 2>/dev/null; then
    print -u2 -- "地图浏览器启动失败。若端口 ${PORT} 已被旧地形刷占用，请关闭旧服务后重试。"
    exit 1
  fi
  if readonly_service; then
    open "${URL}"
    wait "$viewer_pid"
    exit 0
  fi
  sleep 0.15
done
print -u2 -- "地图浏览器未能按时启动。"
exit 1
