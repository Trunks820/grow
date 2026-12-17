#!/bin/bash
# Run on macOS. All output directories are unique, never overwrite an existing app.
set -euo pipefail
umask 022
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
fail() { echo "Daysill: $*" >&2; exit 1; }
[[ "$(uname -s)" == Darwin ]] || fail "请在 Mac 上运行此脚本。"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
version="$(tr -d '\r\n' < "$root/VERSION")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "VERSION 必须为三段数字。"
arch="$(uname -m)"
case "$arch" in
  arm64) runtime=arm64; sha=8294b7aa9b03997481c06babf1e8b270c859358f27da57a11509afe537ac381d ;;
  x86_64) runtime=x64; sha=d1b5e999db158c62fe8f7267a4476b035d8bd93b1a605bac24a3f0dd166e3316 ;;
  *) fail "不支持的处理器 $arch" ;;
esac
xcode-select -p >/dev/null 2>&1 || fail "请先在终端运行 xcode-select --install 安装 Apple 命令行工具，然后再试。"
xcrun --find swiftc >/dev/null 2>&1 || fail "找不到 Swift 编译器，请检查命令行工具。"
sdk="$(xcrun --sdk macosx --show-sdk-path)"
out="${1:-$root/dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"
work="$(mktemp -d "${TMPDIR:-/tmp}/daysill.XXXXXXXX")"
app="$out/Daysill.app"
stem="Daysill-$version-macos-$runtime"
[[ ! -e "$app" && ! -e "$out/$stem.zip" && ! -e "$out/$stem.sha256" ]] || fail "目标文件已存在，请换一个输出目录。"
base=node-v24.19.0-darwin-$runtime
archive="$root/runtimes/$base.tar.gz"
if [[ ! -f "$archive" ]]; then
  archive="$work/$base.tar.gz"
  echo "正在下载 Node.js 24.19.0 ($runtime)…"
  curl --fail --show-error --silent --location --proto '=https' --proto-redir '=https' --retry 3 \
    "https://nodejs.org/dist/v24.19.0/$base.tar.gz" -o "$archive"
fi
actual="$(shasum -a 256 "$archive" | awk '{print $1}')"
[[ "$actual" == "$sha" ]] || fail "Node.js 校验失败，已停止构建。"
echo "正在构建 Daysill $version · $arch"
contents="$work/Daysill.app/Contents"
resources="$contents/Resources"
bin="$contents/MacOS"
mkdir -p "$bin" "$resources"/{app,sources,runtime,vendor/grow-loop} "$work/Daysill.iconset"
tar -xzf "$archive" -C "$work" "$base/bin/node" "$base/LICENSE"
cp "$work/$base/bin/node" "$bin/node"
chmod 755 "$bin/node"
cp "$work/$base/LICENSE" "$resources/runtime/LICENSE"
sed "s/@VERSION@/$version/g" "$root/macos/Info.plist" > "$contents/Info.plist"
plutil -lint "$contents/Info.plist"
cp "$root"/{LICENSE,PRIVACY.md,THIRD_PARTY_NOTICES.md} "$resources/"
cp "$root"/{settings,local-ai,work-record-reader,session-stream,project-activity-sync,project-scope}.mjs "$resources/"
cp "$root"/vendor/grow-loop/{cli.mjs,catalog.mjs,discovery.mjs,registry.mjs,acp.mjs,run-agent.mjs,text-drivers.mjs,LICENSE} "$resources/vendor/grow-loop/"
cp "$root"/sources/{common,codex,claude_code,antigravity,dsh,grok,gemini,database,cursor,desktop}.mjs "$resources/sources/"
cp "$root"/app/{app,setup,ai,evidence,platform,closing}.js "$resources/app/"
cp "$root"/app/{server,agenda,setup,evidence,transport,clues,review-engine,review-safety,daily-brief,rhythm,task-availability,continuity,git-check}.mjs "$resources/app/"
cp "$root"/app/{index.html,style.css,review-instructions.txt,brief-instructions.txt} "$resources/app/"
xcrun swiftc -swift-version 5 -sdk "$sdk" -target "$arch-apple-macosx14.0" -O \
  "$root/macos/Session.swift" "$root/macos/main.swift" -o "$bin/Daysill"
xcrun swiftc -swift-version 5 -sdk "$sdk" "$root/macos/Icon.swift" -o "$work/Icon"
"$work/Icon" "$work/Daysill.iconset"
iconutil -c icns "$work/Daysill.iconset" -o "$resources/Daysill.icns"
[[ "$("$bin/node" -p "process.platform+'-'+process.arch+'-'+process.versions.node")" == "darwin-$runtime-24.19.0" ]] || fail "运行环境校验失败。"
for file in "$resources"/*.mjs "$resources"/app/*.{js,mjs} "$resources"/sources/*.mjs; do
  "$bin/node" --check "$file"
done
# Local development signature only. No account, certificate or publication.
if ! codesign --verify --strict "$bin/node" 2>/dev/null; then
  codesign --force --sign - --timestamp=none "$bin/node"
fi
codesign --force --sign - --timestamp=none "$work/Daysill.app"
codesign --verify --deep --strict "$work/Daysill.app"
ditto "$work/Daysill.app" "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$out/$stem.zip"
(cd "$out"; shasum -a 256 "$stem.zip" > "$stem.sha256")
echo "构建完成：$app"
echo "这是本机开发签名的预览版，未经过 Apple 公证。"
