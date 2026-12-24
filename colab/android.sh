#!/bin/bash
# Rival Ascent for Android, built on a free Colab machine (the processor is enough, about 5 minutes) or on any Linux with Java 17+ and Node 20+.
#   bash colab/android.sh            builds the web game, then both apps into android/app/build/outputs/apk
# Your own signing key: put android/keystore.properties next to the project first (see README). Without it the app is signed for testing.
set -eo pipefail
GAME=$(cd "$(dirname "$0")/.." && pwd); export ANDROID_HOME=${ANDROID_HOME:-/opt/sdk}
# Java on Colab prints a note about containers that the Android tools stumble over
export JAVA_TOOL_OPTIONS=${JAVA_TOOL_OPTIONS:--Xlog:os+container=off}
t0=$SECONDS; say() { echo "== $(((SECONDS - t0) / 60))m$(((SECONDS - t0) % 60))s  $*"; }
if [ ! -d "$ANDROID_HOME/platforms/android-36" ]; then
  say "Android tools (Google)"; mkdir -p "$ANDROID_HOME/cmdline-tools"; T=$(mktemp -d)
  zip=$(curl -s https://dl.google.com/android/repository/repository2-3.xml | grep -o 'commandlinetools-linux-[0-9]*_latest.zip' | sort -V | tail -1)
  curl -sSo $T/t.zip "https://dl.google.com/android/repository/$zip"; unzip -q $T/t.zip -d $T; rm -rf "$ANDROID_HOME/cmdline-tools/latest"; mv $T/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"
  M="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"; (yes || true) | $M --licenses > /dev/null 2>&1 || true
  $M "platform-tools" "platforms;android-36" "build-tools;36.0.0" > /dev/null
fi
cd "$GAME"
[ -d node_modules/vite ] || { say "tools of the game"; npm ci --no-audit --no-fund | tail -1; }
say "web game"; npm run build 2>&1 | tail -3
say "Android apps"; cd android; bash ./gradlew --console=plain -q assembleRelease assembleDebug
find app/build/outputs/apk -name '*.apk' -exec ls -l {} \; | awk '{printf "%.1f MB  %s\n", $5/1e6, $9}'
say "finished"
