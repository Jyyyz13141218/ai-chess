#!/bin/bash
# 双击此文件即可启动棋悟（首次可能需要右键 → 打开）
cd "$(dirname "$0")"
if ! lsof -i :8765 >/dev/null 2>&1; then
  python3 server.py &
  sleep 1
fi
open "http://localhost:8765"
echo "棋悟正在运行：http://localhost:8765 （关闭此窗口即停止）"
wait
