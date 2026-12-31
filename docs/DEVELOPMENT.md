# Building Rival Ascent

[Back to the game and downloads](../README.md)

The browser, standalone HTML file and Android app use the same TypeScript game. The repository includes the packed fighters, arenas and sound, so a normal build needs no art generation.

## Web and offline builds

Use Node.js 22.12 or newer and npm. Start in the repository root.

```sh
npm ci
npm run dev
```

Open the address Vite prints, normally [http://localhost:4400](http://localhost:4400). The browser needs WebGL 2.

```sh
npm run typecheck
npm test
npm run build
```

The build writes the website to `dist/` and the standalone game to `../Rival Ascent 3D.html`. A rebuild replaces the file in the parent folder. The HTML contains its own assets and opens directly from disk.

The [Pages workflow](../.github/workflows/pages.yml) runs tests and publishes the web build when game files change on `main`. The [service worker](../tools/sw.js) caches the files for later offline play.

## Android

Use JDK 21 and an Android SDK with platform 36 to match the [build workflow](../.github/workflows/check.yml). Run the web build first. Gradle copies the files from `dist/` into the APK and reads the version from [package.json](../package.json).

```sh
npm run build
cd android
./gradlew :app:peerTest assembleDebug assembleRelease
```

In Windows PowerShell, use `.\gradlew.bat` in place of `./gradlew`. The APKs land in `android/app/build/outputs/apk/debug/` and `android/app/build/outputs/apk/release/`. The debug app uses a separate application ID.

### Signing a local build

The release build uses a test key by default. For your own signature, put the keystore outside the repository and create the ignored file `android/keystore.properties` on the signing machine.

```properties
storeFile=/absolute/path/to/your-key.jks
storePassword=your-local-password
keyAlias=your-key-alias
```

The [Gradle configuration](../android/app/build.gradle) uses the store password for the key as well. It also accepts `RA_STORE_FILE`, `RA_STORE_PASSWORD` and `RA_KEY_ALIAS`. Keep credentials and keystores out of commits and uploaded build archives.

### Wi-Fi diagnostics

The WebView loads the game from the APK. The Android app uses local UDP sockets for two-phone matches, which require the Android `INTERNET` permission even on a hotspot without internet access.

With a debug build connected over ADB, run `adb logcat -s RivalWifi` during a match. Compare five-second samples with battery saver on and off, then swap which phone hosts the hotspot.

| Field | Meaning |
| --- | --- |
| `inputs` | Input packets received during the sample |
| `longestMs` | Longest gap between incoming input packets |
| `bursts` | Gaps of at least 40 ms followed by another packet within 2 ms |
| `lock` | Whether the app holds a Wi-Fi lock |

Bursts can come from the radio or a busy phone. See Android’s [low-latency Wi-Fi lock documentation](https://developer.android.com/reference/android/net/wifi/WifiManager#WIFI_MODE_FULL_LOW_LATENCY) for the conditions under which the lock takes effect.

## Test commands

Run these from the repository root. The browser scripts use Playwright with Chrome on Windows or Chromium on Linux. Reports and screenshots go in the specified output folder.

| Command | Coverage |
| --- | --- |
| `npm test` | Combat, balance, input, rendering, networking and UI logic |
| `node tools/qa/controls.mjs http://localhost:4400/#test .shots/controls` | Mouse, keyboard and touch with the dev server running |
| `node tools/qa/full.mjs .shots/full` | Fighters and arenas in the standalone file after a build |
| `node tools/qa/update.mjs` | Website update and offline replay using the current web build |
| `bash tools/qa/phones-java.sh` | Android peer discovery helpers with a JDK |
| `bash tools/qa/android.sh .shots/android` | Install and exercise the debug build on a connected Android test device or emulator |

The [Android smoke test](../tools/qa/android.mjs) clears the debug app’s data before testing. Use a test device. The [phone workflow](../.github/workflows/phone.yml) runs this check on an emulator.

## Google Colab

The [Colab guide](../colab/README.md) covers the notebook, browser checks and rebuilding the art. For the web and Android builds, run `bash colab/android.sh` on Colab or a Linux machine with Node.js and Java. The script installs the Android SDK if needed. Sign the downloaded APK on your local machine.

## Project layout

| Directory | Responsibility |
| --- | --- |
| [src/sim](../src/sim) | Combat rules, CPU opponents and input |
| [src/net](../src/net) | Multiplayer synchronization, input packets and simulated hotspots |
| [src/render](../src/render), [src/arena](../src/arena), [src/fighters](../src/fighters) | Rendering, graphics settings, scenery and fighter animation |
| [src/cine](../src/cine) | Camera, special effects and replays |
| [src/audio](../src/audio), [src/ui](../src/ui) | Sound, menus and controls |
| [android](../android) | WebView app and local networking |
| [colab](../colab) | Model and arena production |
| [tools](../tools) | Packaging, asset processing and tests |
