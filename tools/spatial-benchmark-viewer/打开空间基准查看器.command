#!/bin/zsh -l
set -e -o pipefail
cd -- "${0:A:h}"
REPO_ROOT="$(cd ../.. && pwd)"
export PORT="${PORT:-4178}"
URL="http://127.0.0.1:${PORT}"

viewer_ready() {
  curl -fsS --max-time 1 "${URL}/api/health" 2>/dev/null | grep -q '"app":"spatial-benchmark-viewer"'
}

if viewer_ready; then
  open "${URL}"
  exit 0
fi

if [[ ! -f "${REPO_ROOT}/apps/server/dist/spatialBenchmark/viewerData.js" ]]; then
  echo "正在编译 @airpcombat/server..."
  (cd "${REPO_ROOT}" && npm run build)
fi

node --env-file-if-exists="${REPO_ROOT}/apps/server/.env" ./server.mjs &
viewer_pid=$!
trap 'kill "$viewer_pid" 2>/dev/null || true' EXIT

for attempt in {1..40}; do
  if ! kill -0 "$viewer_pid" 2>/dev/null; then
    print -u2 -- "空间基准查看器启动失败。若端口 ${PORT} 已被占用，请设置 PORT 环境变量后重试。"
    exit 1
  fi
  if viewer_ready; then
    open "${URL}"
    wait "$viewer_pid"
    exit 0
  fi
  sleep 0.15
done

print -u2 -- "空间基准查看器未能按时启动。"
exit 1
