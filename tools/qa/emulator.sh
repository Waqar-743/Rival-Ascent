#!/bin/bash
# Starts a simulated Android phone on a Linux machine with KVM.   bash tools/qa/emulator.sh <folder for the log> [graphics driver of the emulator]
out=${1:-report}; gpu=${2:-swangle_indirect}; mkdir -p "$out"
export PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH ANDROID_AVD_HOME=$HOME/avd
[ -w /dev/kvm ] || sudo chmod 666 /dev/kvm
image='system-images;android-35;google_apis;x86_64'
(yes || true) | sdkmanager --install emulator platform-tools "$image" > /dev/null
mkdir -p "$ANDROID_AVD_HOME"; echo no | avdmanager create avd --force -n phone -k "$image" -d pixel_6 > /dev/null
printf 'hw.ramSize=4096\nhw.cpu.ncore=3\nhw.keyboard=yes\n' >> "$ANDROID_AVD_HOME/phone.avd/config.ini"
nohup emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu "$gpu" > "$out/emulator.txt" 2>&1 &
timeout 300 adb wait-for-device
for i in $(seq 1 150); do [ "$(adb shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ] && break; sleep 2; done
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
adb shell settings put global hide_error_dialogs 1
adb shell input keyevent 82
adb shell getprop ro.build.version.release
