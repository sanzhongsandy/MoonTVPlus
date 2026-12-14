#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
  echo "请在 macOS 上运行此构建脚本。" >&2; exit 1
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
node_bin="$(command -v node || true)"
if [[ -z "$node_bin" || "$node_bin" != /* ]] || ! "$node_bin" -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)'; then
  echo "需要已安装的 Node.js 20 或更高版本。" >&2; exit 1
fi
"$node_bin" --check "$root/tools/quark-auth-local.cjs"
"$node_bin" "$root/tools/quark-auth-local.cjs" --self-test
dest="$HOME/Applications/4U2X Auth.app"
mkdir -p "$HOME/Applications"
if [[ -e "$dest" || -L "$dest" ]]; then
  echo "应用已存在：$dest。请退出旧应用并先将其移走，再运行构建。" >&2; exit 1
fi
tmp="$(mktemp -d "$HOME/Applications/.4u2x-auth.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
app="$tmp/4U2X Auth.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$root/tools/quark-auth-local.cjs" "$app/Contents/Resources/"
printf '%s\n' "$node_bin" > "$app/Contents/Resources/node-path"

if /usr/bin/xcrun --find swiftc >/dev/null 2>&1; then
  /usr/bin/xcrun swiftc -O "$root/tools/quark-auth-keychain.swift" -o "$app/Contents/MacOS/keychain-helper"
else
  echo "未发现 Swift 编译器：App 可手动填写凭据，但钥匙串功能不可用。" >&2
fi
cat > "$app/Contents/MacOS/launcher" <<'LAUNCHER'
#!/bin/bash
set -u
base="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
node_bin="$(cat "$base/Resources/node-path")"
if [[ ! -x "$node_bin" ]]; then node_bin="$(command -v node || true)"; fi
if [[ -z "$node_bin" ]] || ! "$node_bin" -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)'; then
  /usr/bin/osascript -e 'display alert "4U2X Auth" message "需要 Node.js 20 或更高版本，请安装后再次打开。" as critical'
  exit 1
fi
if [[ -x "$base/MacOS/keychain-helper" ]]; then export QUARK_AUTH_KEYCHAIN_HELPER="$base/MacOS/keychain-helper"; fi
"$node_bin" "$base/Resources/quark-auth-local.cjs" || {
  /usr/bin/osascript -e 'display alert "4U2X Auth" message "本地授权工具启动失败，请检查 Node.js。" as critical'
  exit 1
}
LAUNCHER
chmod 755 "$app/Contents/MacOS/launcher"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>4U2X Auth</string>
<key>CFBundleDisplayName</key><string>4U2X Auth</string>
<key>CFBundleIdentifier</key><string>com.4u2x.auth.local</string>
<key>CFBundleExecutable</key><string>launcher</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
if [[ -f "$root/public/icons/4utv-192.png" ]]; then
  iconset="$tmp/AppIcon.iconset"; mkdir "$iconset"
  for size in 16 32 128 256 512; do
    /usr/bin/sips -z "$size" "$size" "$root/public/icons/4utv-192.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
    double=$((size*2))
    /usr/bin/sips -z "$double" "$double" "$root/public/icons/4utv-192.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  /usr/bin/iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"
fi
/usr/bin/plutil -lint "$app/Contents/Info.plist"
/usr/bin/codesign --force --deep --sign - "$app"
/usr/bin/codesign --verify --deep --strict "$app"
mv "$app" "$dest"
echo "已创建：$dest"
/usr/bin/open -R "$dest"
