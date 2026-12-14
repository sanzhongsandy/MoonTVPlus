# 4U2X Auth for macOS

Run on a trusted Mac:

```bash
bash tools/build-quark-auth-macos.sh
```

This creates `~/Applications/4U2X Auth.app`. Double-click the app in Finder.
It opens a loopback-only browser UI; Node.js 20+ must remain installed, but
SamTV, pnpm, Next.js, node_modules and SQLite are not required. The optional
Swift Keychain helper is compiled locally when Xcode Command Line Tools are
available. No credentials are placed in the application bundle. The app is
locally ad-hoc signed, not distributed as a notarized package.

Enter the existing Upstash REST URL, read/write token and cloud encryption key.
Scan only with your own Quark account using an authorized client. Confirm
authorization and explicitly approve the encrypted upload. The existing Redis
record is read first and a compare-and-set prevents concurrent overwrites.
If the service denies authorization or access, stop and use a supported method.

Select the Keychain option to save configuration after a successful upload.
Next time choose "使用已保存配置". Keychain access may prompt for approval.
Deleting saved configuration affects only the local Keychain, not Redis.
Use a dedicated cloud encryption key where already configured; never commit
credentials or copy the generated app with secret files. The app does not save
the Quark tokens locally. The quit button shuts down the local server; it also
exits after ten idle minutes. Existing authorization profile must already exist
in Redis. No initial enrollment or cloud deployment is performed.

The packaging script runs the local crypto/CAS self-test before building.
Live provider access and actual macOS UI/Keychain behavior must be tested on
the target Mac. To rebuild, exit and move the previous app out of its destination.
