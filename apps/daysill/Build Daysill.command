#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
out="$(mktemp -d "$PWD/dist/Daysill.XXXXXXXX")"
if /bin/bash macos/build.sh "$out"; then
  /usr/bin/open -R "$out/Daysill.app"
  echo "可把 Daysill.app 拖到「应用程序」。启动后在菜单栏找日出图标。"
else
  echo "构建未完成。请把上方错误消息发给开发者，注意隐去个人路径。"
  exit 1
fi
