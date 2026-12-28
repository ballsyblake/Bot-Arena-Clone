# Boltyard Android app

The Play Store app is a Trusted Web Activity (TWA): a small Android app that opens
https://bnbaldwin.com/boltyard/ full screen in Chrome. Game updates go out by updating the site;
a new app build is only needed to change the app's name, icon, colours or version.

- Package name: `com.bnbaldwin.boltyard` (permanent).
- `twa-manifest.json`: the app settings Bubblewrap builds from. Raise `appVersionCode` (and
  `appVersionName`) for every upload to Play.
- Signing: the upload key (`upload-key.keystore`, alias `upload`) is kept by Blake, never in git.
  Google holds the real app signing key (Play App Signing).
- `bnbaldwin.com/.well-known/assetlinks.json` (bnbaldwin repo) must list the SHA-256 fingerprint of
  Google's app signing key (Play Console > Test and release > App integrity) and of the upload key.
  If it is wrong, the app still works but shows a browser address bar.

## Build

Needs Node, JDK 17+ and the Android SDK (`platforms;android-36`, `build-tools`).

```bash
npm i @bubblewrap/core                     # in a scratch folder; set BUBBLEWRAP to its path if elsewhere
python3 -m http.server 8123 &              # from the repo root, serves the icons
node tools/android-gen.js "$PWD/android/twa-manifest.json" /tmp/twa http://localhost:8123/icons/
cd /tmp/twa && echo "sdk.dir=$ANDROID_HOME" > local.properties && ./gradlew bundleRelease
jarsigner -keystore upload-key.keystore -sigalg SHA256withRSA -digestalg SHA-256 \
  app/build/outputs/bundle/release/app-release.aab upload
```

Upload `app-release.aab` in Play Console.
