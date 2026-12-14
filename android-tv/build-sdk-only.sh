#!/usr/bin/env bash
# Dependency-free build for this Java-only application. No Gradle/Maven downloads.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" ]]; then echo "Set ANDROID_HOME to an installed Android SDK" >&2; exit 1; fi
sdk="$(cd "$sdk" && pwd)"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
src="$PWD/app/src/main"
out="$PWD/build/sdk-only"
for name in aapt2 d8 zipalign apksigner aapt; do
  test -x "$tools/$name" || { echo "Missing $tools/$name" >&2; exit 1; }
done
test -f "$platform"
mkdir -p "$out"
work="$(mktemp -d "$out/.work.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex"
# AGP normally supplies the namespace/package and SDK/version metadata.
# Use the same values explicitly when linking the resources without AGP.
sed 's/<manifest xmlns:android=/<manifest package="com.fouru2x.tv" xmlns:android=/' "$src/AndroidManifest.xml" > "$work/AndroidManifest.xml"
echo ":: compile resources"
"$tools/aapt2" compile --dir "$src/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" \
  --min-sdk-version 26 --target-sdk-version 34 --version-code 1 --version-name 1.0.0 \
  -o "$work/unsigned.apk" "$work/resources.zip"
echo ":: compile Java"
find "$src/java" -name '*.java' -print > "$work/sources.txt"
# The app has no external dependencies and uses only Java 8 language features.
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" @"$work/sources.txt"
jar cf "$work/classes.jar" -C "$work/classes" .
echo ":: generate DEX"
"$tools/d8" --min-api 26 --lib "$platform" --output "$work/dex" "$work/classes.jar"
test -f "$work/dex/classes.dex"
(cd "$work/dex" && zip -q -j "$work/unsigned.apk" classes*.dex)
echo ":: align and sign test APK"
"$tools/zipalign" -f -p 4 "$work/unsigned.apk" "$work/aligned.apk"
# Keep the normal local debug keystore across builds; never commit it.
keystore="${ANDROID_DEBUG_KEYSTORE:-$HOME/.android/debug.keystore}"
if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname "$keystore")"
  (umask 077; keytool -genkeypair -keystore "$keystore" -storepass android \
    -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US")
fi
apk="$work/4U2X-AndroidTV-v1.0.0-test.apk"
"$tools/apksigner" sign --ks "$keystore" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android --out "$apk" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$apk"
"$tools/zipalign" -c -p 4 "$apk"
"$tools/aapt" dump badging "$apk" > "$work/badging.txt"
grep -q "package: name='com.fouru2x.tv'" "$work/badging.txt"
grep -q "sdkVersion:'26'" "$work/badging.txt"
grep -q "leanback-launchable-activity:" "$work/badging.txt"
mv "$apk" "$out/"
echo "APK: $out/4U2X-AndroidTV-v1.0.0-test.apk"
