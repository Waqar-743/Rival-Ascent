#!/bin/bash
# Installs the debug app on the connected phone or emulator, plays it and keeps pictures and logs.   bash tools/qa/android.sh <folder>
out=${1:-report}; mkdir -p "$out"; cd "$(dirname "$0")/../.."
[ -n "$ANDROID_HOME" ] && export PATH=$PATH:$ANDROID_HOME/platform-tools
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell dumpsys package com.google.android.webview | grep -m1 versionName
# Notices of Android itself would cover the pictures and catch the taps: "Viewing full screen" and "... isn't responding" of a slow emulator
adb shell settings put secure immersive_mode_confirmations confirmed
adb shell settings put global hide_error_dialogs 1
# a fresh emulator is busy with itself for a while
for i in $(seq 1 30); do [ "$(adb shell cat /proc/loadavg | cut -d. -f1)" -lt 4 ] && break; sleep 10; done; adb shell cat /proc/loadavg
# a notice that is already there goes away with its app; the home screen starts again by itself
adb shell am force-stop com.google.android.apps.nexuslauncher; adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null; sleep 5
adb logcat -c
(while sleep 15; do echo "$(date +%T) $(free -m | awk '/Mem/{print $3"/"$2" MB used"}') load $(cut -d" " -f1 /proc/loadavg) $(ps -eo rss,comm --sort=-rss | head -4 | tail -3 | awk '{printf "%s %d MB  ", $2, $1/1024}') guest $(timeout 8 adb shell cat /proc/loadavg | cut -d" " -f1)"; done > "$out/machine.txt") & watch=$!
timeout 2400 node tools/qa/android.mjs "$out" --soft 2>&1 | tee "$out/result.txt"; code=${PIPESTATUS[0]}
kill $watch
timeout 60 adb logcat -d | grep -E "rivalascent|chromium|AndroidRuntime|FATAL|ANR in|lowmemorykiller|lmkd|am_kill|Killing|has died|DEBUG|crash" | grep -v StrictMode > "$out/logcat.txt"
exit $code
