#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "=================================================="
echo "  AI Test Studio - 自动化测试管理平台"
echo "  工作目录: $(pwd)"
echo "=================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 node 命令，请先安装 Node.js >= 22.5。"
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  echo "[提示] 尚未检测到 .env，请确认已复制 .env.example 为 .env 并配置 MySQL 连接参数。"
fi

if [ ! -d "node_modules" ]; then
  echo "[初始化] 首次运行，正在安装依赖..."
  npm install
fi

if [ ! -f "dist/server/index.js" ] || [ ! -f "web/dist/index.html" ]; then
  echo "[构建中] 正在编译前后端产物..."
  npm run build
fi

export STUDIO_PORT="${STUDIO_PORT:-9527}"
export STUDIO_HOST="${STUDIO_HOST:-127.0.0.1}"

echo "[启动中] 正在启动服务 (${STUDIO_HOST}:${STUDIO_PORT})..."
exec node dist/server/index.js
