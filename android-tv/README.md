# 4U2X Android TV

A lightweight Android TV WebView host for https://tv.4u2x.com/tv.
Package: com.fouru2x.tv. Android 8.0+ (API 26). No native ABI restrictions.

The site's own TV UI, login, owner-only Quark permissions and playback remain
in its first-party origin. The application adds a Leanback launcher, landscape
immersive display, D-pad/Enter, Back and media-key adaptation, a fullscreen
WebChromeClient and a native retry screen. It does not contain passwords,
tokens, media proxies or a JavaScript interface. Android System WebView
determines actual HLS/codec/hardware decoding support; test on the target TV.
HTTP mixed media is intentionally blocked.

## Build
Use JDK 17, Android SDK 35 and Build Tools 35.0.0. The CI build uses the SDK directly (no Gradle or Maven downloads). Run locally with ANDROID_HOME set:
```
cd android-tv
bash build-sdk-only.sh
```

The original Gradle build remains available for Android Studio (Gradle 8.9):
```bash
cd android-tv
gradle :app:assembleDebug
```

The GitHub Actions workflow builds and uploads the test APK:
`4U2X-AndroidTV-v1.0.0-test.apk`. Extract the Actions artifact ZIP first.
Debug signing is intended for private testing only. Different CI runner
debug keys may require uninstalling an earlier APK before upgrading.
For long-term upgrades use a stable, privately held release signing key.

Install using the TV's file installer or:
```bash
adb connect TV_IP:5555
adb install -r 4U2X-AndroidTV-v1.0.0-test.apk
```
Enable the TV's supported developer/debug mode before ADB installation.
No website redeployment is necessary.
