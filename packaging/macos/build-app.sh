#!/usr/bin/env bash
# 构建自包含的 "Pi Web.app"：原生 Swift 菜单栏壳 + piweb 运行时代码 + 内嵌 Node.js。
# 用户下载后直接打开，不需要安装 Node。
#
#   packaging/macos/build-app.sh
#
# ARCH=arm64|x64        目标架构（默认当前机器的架构）
# PIWEB_EMBED_NODE=0    不内嵌 Node，复用系统 node（zip 约 2MB，但用户需装 Node >= 20.11）
# NODE_VERSION          覆盖 packaging/macos/node-version 里的 Node 版本
# NODE_DIR              直接用本机已下载的官方 Node 目录，避免重复下载
# 需要：swiftc（Xcode Command Line Tools）、node/npm、已执行过 npm run build
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

machine="$(uname -m)"
arch="${ARCH:-$machine}"
case "$arch" in
  arm64 | arm64e) arch=arm64; swift_arch=arm64 ;;
  x64 | x86_64) arch=x64; swift_arch=x86_64 ;;
  *) echo "ARCH must be arm64 or x64" >&2; exit 1 ;;
esac

version="$(node -p "require('$repo/package.json').version")"
node_version="${NODE_VERSION:-$(tr -d "[:space:]" < "$repo/packaging/node-version")}"
embed_node="${PIWEB_EMBED_NODE:-1}"
min_macos="13.5"

out="$here/out"
work="$out/work-$arch"
app="$out/Pi Web.app"
payload="$app/Contents/Resources/payload"

if [[ ! -f "$repo/dist/index.html" ]]; then
  echo "dist/ 不存在或不完整，请先在仓库根目录执行 npm run build" >&2
  exit 1
fi

rm -rf "$work" "$app"
mkdir -p "$work" "$app/Contents/MacOS" "$app/Contents/Resources" "$payload"

echo "==> Payload (piweb $version, darwin-$arch)"
cp -R "$repo/dist" "$repo/server" "$repo/server.mjs" "$repo/package.json" "$payload/"
cp "$repo/LICENSE" "$app/Contents/Resources/LICENSE"

if [[ "$embed_node" != "0" ]]; then
  echo "==> Node.js v$node_version"
  payload_node="$payload/node"
  mkdir -p "$payload_node/bin" "$payload_node/lib"
  if [[ -n "${NODE_DIR:-}" ]]; then
    node_src="$NODE_DIR"
    echo "    from $node_src ($("$node_src/bin/node" -v))"
  else
    name="node-v$node_version-darwin-$arch"
    tarball="$out/cache/$name.tar.gz"
    mkdir -p "$out/cache"
    if [[ ! -f "$tarball" ]]; then
      curl -fsSLo "$tarball" "https://nodejs.org/dist/v$node_version/$name.tar.gz"
      curl -fsSLo "$out/cache/SHASUMS256-$node_version.txt" "https://nodejs.org/dist/v$node_version/SHASUMS256.txt"
    fi
    grep " $name.tar.gz\$" "$out/cache/SHASUMS256-$node_version.txt" | (cd "$out/cache" && shasum -a 256 -c -)
    rm -rf "$work/node"
    mkdir -p "$work/node"
    tar -xzf "$tarball" -C "$work/node" --strip-components=1
    node_src="$work/node"
  fi
  # 只带 node 二进制、npm/npx（pi 安装包会用到）和 LICENSE
  cp "$node_src/bin/node" "$payload_node/bin/node"
  cp -R "$node_src/lib/node_modules/npm" "$payload_node/lib/npm"
  rm -rf "$payload_node/lib/npm/docs" "$payload_node/lib/npm/man"
  cp "$node_src/LICENSE" "$payload_node/LICENSE"
  ln -s ../lib/npm/bin/npm-cli.js "$payload_node/bin/npm"
  ln -s ../lib/npm/bin/npx-cli.js "$payload_node/bin/npx"
  rm -rf "$payload_node/lib/npm/node_modules/@npmcli/arborist/test" 2>/dev/null || true
fi
# 只保留运行时代码和运行时依赖（node-pty / qrcode / ws 及其传递依赖）
npm install --prefix "$payload" --omit=dev --no-audit --no-fund --no-package-lock \
  --os=darwin --cpu="$arch" >/dev/null
mods="$payload/node_modules"

# node-pty 只保留目标架构的 prebuilds，并确保 spawn-helper 可执行
for dir in "$mods/node-pty/prebuilds"/*; do
  [ "$(basename "$dir")" = "darwin-$arch" ] || rm -rf "$dir"
done
chmod +x "$mods/node-pty/prebuilds/darwin-$arch/spawn-helper"
# 编译 node-pty 才需要的内容，运行时用不到
rm -rf "$mods/node-pty/src" "$mods/node-pty/deps" "$mods/node-pty/scripts" \
  "$mods/node-pty/third_party" "$mods/node-pty/typings" "$mods/node-pty/binding.gyp" \
  "$mods/node-pty/README.md"

# 去掉类型声明、map 和文档等运行时不需要的文件
find "$payload" -name "*.map" -type f -exec rm -f {} +
find "$payload" -type f \( -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" \
  -o -iname "README" -o -iname "README.md" -o -iname "CHANGELOG*" -o -iname "HISTORY.md" \) -exec rm -f {} +
echo "    payload $(du -sh "$payload" | cut -f1)"

echo "==> Launcher"
swiftc -O -target "$swift_arch-apple-macos$min_macos" \
  -o "$app/Contents/MacOS/PiWeb" "$here/launcher/main.swift"

echo "==> Icon"
iconset="$work/AppIcon.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$repo/public/icon-512.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$repo/public/icon-512.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Pi Web</string>
  <key>CFBundleDisplayName</key><string>Pi Web</string>
  <key>CFBundleIdentifier</key><string>io.github.xintrace.piweb</string>
  <key>CFBundleExecutable</key><string>PiWeb</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>$min_macos</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>语音输入需要使用麦克风。</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key><true/>
  </dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
</dict>
</plist>
PLIST

echo "==> Ad-hoc signing"
find "$app" -name "._*" -exec rm -f {} +
# Apple Silicon 要求所有 Mach-O 都有签名：先签 payload 里的原生模块，再封存整个 bundle
while IFS= read -r -d '' file; do
  file -b "$file" | grep -q "Mach-O" || continue
  if codesign --verify "$file" 2>/dev/null; then
    continue
  fi
  codesign --force --sign - "$file"
done < <(find "$payload" -type f \( -perm -u+x -o -name "*.node" -o -name "*.dylib" \) -print0)
codesign --force --sign - "$app"
codesign --verify --strict "$app"

echo "==> Zip"
zip="$out/piweb-macos-$arch.zip"
rm -f "$zip"
(cd "$out" && zip -9 -r -y -q "$zip" "Pi Web.app")
rm -rf "$work"

echo "    app $(du -sh "$app" | cut -f1), zip $(du -sh "$zip" | cut -f1)"
echo "    $zip"
