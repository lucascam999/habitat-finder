#!/bin/sh
# A newer version, signed from the same secret text, installs over an older one
# and keeps what is saved. Needs a running emulator that allows root.
# Usage: app/test/update.sh <older.apk> <newer.apk>
set -eu
PKG=io.github.lucascam999.herpfinder
DATA=/data/data/$PKG
about() { adb shell dumpsys package $PKG | grep -o "$1=.*" | head -1 | cut -d' ' -f1; }
open() { adb shell am start -W -n $PKG/.MainActivity > /dev/null; sleep 20; adb shell pidof $PKG; }
# Just after starting up, the phone can drop the first call.
for _ in 1 2 3 4 5 6; do adb root > /dev/null 2>&1 || true; sleep 3; [ "$(adb shell id -u 2> /dev/null)" = 0 ] && break; done
[ "$(adb shell id -u)" = 0 ]
adb install "$1"
open
adb shell "test -d '$DATA/app_webview/Default/Local Storage/leveldb'" # where the page keeps walks
adb shell "echo made-up > '$DATA/app_webview/Default/Local Storage/made-up'"
before=$(about versionCode)
first=$(adb shell dumpsys package $PKG | grep firstInstallTime | head -1)
adb install -r "$2"
after=$(about versionCode)
echo "updated from $before to $after"
[ "$before" != "$after" ]
[ "$(adb shell dumpsys package $PKG | grep firstInstallTime | head -1)" = "$first" ]
open
[ "$(adb shell "cat '$DATA/app_webview/Default/Local Storage/made-up'")" = made-up ]
adb uninstall $PKG > /dev/null
adb unroot > /dev/null || true
sleep 3
adb wait-for-device
echo 'The newer version went over the older one and kept what was saved.'
