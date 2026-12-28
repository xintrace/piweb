#!/usr/bin/env bash
# 构建 Windows 自包含包：WinForms + WebView2 原生窗口外壳 + 内嵌 Node.js + piweb。
# 用户解压后直接运行 PiWeb.exe，不需要安装 Node。
#
# 可在 macOS / Linux 上交叉构建（dotnet publish -r win-x64，npm install --os=win32）。
#
#   packaging/windows/build-app.sh
#
# ARCH=x64             目前只支持 x64
# PIWEB_EMBED_NODE=0   不内嵌 Node，复用系统 node（需自己安装 Node.js >= 20.11）
# 需要：dotnet SDK 8、node/npm、zip/unzip、已执行过 npm run build
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

arch="${ARCH:-x64}"
case "$arch" in
  x64) win_arch=win-x64 ;;
  *) echo "ARCH must be x64" >&2; exit 1 ;;
esac

version="$(node -p "require('$repo/package.json').version")"
node_version="${NODE_VERSION:-$(tr -d '[:space:]' < "$repo/packaging/node-version")}"
embed_node="${PIWEB_EMBED_NODE:-1}"

out="$here/out"
work="$out/work-$arch"
app="$out/PiWeb-Windows-$arch"
payload="$app/payload"

if [[ ! -f "$repo/dist/index.html" ]]; then
  echo "dist/ 不存在或不完整，请先在仓库根目录执行 npm run build" >&2
  exit 1
fi

rm -rf "$work" "$app"
mkdir -p "$work" "$app" "$payload"

echo "==> Payload (piweb $version, win-$arch)"
cp -R "$repo/dist" "$repo/server" "$repo/server.mjs" "$repo/package.json" "$payload/"

if [[ "$embed_node" != "0" ]]; then
  echo "==> Node.js v$node_version (win-$arch)"
  mkdir -p "$out/cache"
  name="node-v$node_version-win-$arch"
  archive="$out/cache/$name.zip"
  sums="$out/cache/SHASUMS256-$node_version.txt"
  if [[ ! -f "$archive" || ! -f "$sums" ]]; then
    curl -fsSLo "$archive" "https://nodejs.org/dist/v$node_version/$name.zip"
    curl -fsSLo "$sums" "https://nodejs.org/dist/v$node_version/SHASUMS256.txt"
  fi
  grep " $name.zip\$" "$sums" | (cd "$out/cache" && shasum -a 256 -c -)
  rm -rf "$work/node"
  mkdir -p "$work/node"
  unzip -q "$archive" -d "$work/node"
  node_src="$work/node/$name"
  mkdir -p "$payload/node/node_modules"
  cp "$node_src/node.exe" "$payload/node/node.exe"
  cp "$node_src/npm.cmd" "$node_src/npx.cmd" "$payload/node/"
  cp "$node_src/LICENSE" "$payload/node/LICENSE"
  cp -R "$node_src/node_modules/npm" "$payload/node/node_modules/npm"
  rm -rf "$payload/node/node_modules/npm/docs" "$payload/node/node_modules/npm/man"
fi

echo "==> Runtime deps (win32-$arch)"
npm install --prefix "$payload" --omit=dev --no-audit --no-fund --no-package-lock \
  --os=win32 --cpu="$arch" >/dev/null
mods="$payload/node_modules"

# node-pty 只保留目标架构的 prebuilds；pdb 调试符号占 20MB+，去掉
for dir in "$mods/node-pty/prebuilds"/*; do
  [ "$(basename "$dir")" = "win32-$arch" ] || rm -rf "$dir"
done
find "$mods/node-pty/prebuilds" -name "*.pdb" -type f -exec rm -f {} +
# 编译 node-pty 才需要的内容，运行时用不到
rm -rf "$mods/node-pty/src" "$mods/node-pty/deps" "$mods/node-pty/scripts" \
  "$mods/node-pty/third_party" "$mods/node-pty/typings" "$mods/node-pty/binding.gyp" \
  "$mods/node-pty/README.md"

find "$payload" -name "*.map" -type f -exec rm -f {} +
find "$payload" -type f \( -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" \
  -o -iname "README" -o -iname "README.md" -o -iname "CHANGELOG*" -o -iname "HISTORY.md" \) -exec rm -f {} +

echo "==> Launcher (.NET Framework 4.8 + WebView2)"
dotnet build "$here/launcher/PiWeb.csproj" -c Release -o "$work/publish" \
  -p:Version="$version" -v q >/dev/null
cp -R "$work/publish"/. "$app/"
# .NET Framework 版 WebView2 在 exe 同目录查找 WebView2Loader.dll
if [[ -f "$work/publish/runtimes/win-$arch/native/WebView2Loader.dll" ]]; then
  cp "$work/publish/runtimes/win-$arch/native/WebView2Loader.dll" "$app/WebView2Loader.dll"
fi
# 不用到的 WPF 程序集、pdb、XML 文档
find "$app" -maxdepth 1 -type f \( -name "*.pdb" -o -name "*.xml" -o -name "*.lib" -o -name "Microsoft.Web.WebView2.Wpf.dll" \) -exec rm -f {} +

echo "==> Zip"
zipf="$out/piweb-windows-$arch.zip"
rm -f "$zipf"
(cd "$out" && zip -9 -r -q "$zipf" "PiWeb-Windows-$arch")
rm -rf "$work"

echo "    app $(du -sh "$app" | cut -f1), zip $(du -sh "$zipf" | cut -f1)"
echo "    $zipf"
