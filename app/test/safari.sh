#!/bin/bash
# Opens the site in Safari in the iPhone simulator and goes through it (safari.mjs).
# Needs a Mac (GitHub's do). Usage: app/test/safari.sh <address> <picture folder>
set -euo pipefail
URL="$1"; OUT="$2"; mkdir -p "$OUT"
sudo xcode-select -s "$(ls -d /Applications/Xcode_26*.app | sort -V | tail -1)"
read -r SIM NAME < <(xcrun simctl list devices available -j | python3 -c '
import json, sys
all = [(r, d) for r, ds in sorted(json.load(sys.stdin)["devices"].items()) if "iOS" in r for d in ds if d["name"].startswith("iPhone")]
r = all[-1][0]
# An ordinary size, not the largest: that is where things run out of room.
d = next((d for q, d in all if q == r and d["name"] in ("iPhone 17", "iPhone 16", "iPhone 16e", "iPhone 17e")), all[-1][1])
print(d["udid"], r.split(".")[-1], d["name"])')
echo "$NAME" | tee "$OUT/phone.txt"
# safaridriver looks for the Simulator app itself, which a fresh Mac has not met yet.
APP="$(xcode-select -p)/Applications/Simulator.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP" || true
xcrun simctl boot "$SIM"
open -a "$APP" --args -CurrentDeviceUDID "$SIM" || true
xcrun simctl bootstatus "$SIM" -b > /dev/null
xcrun simctl location "$SIM" set -- -33.8688,151.2093 || xcrun simctl location "$SIM" set "-33.8688,151.2093" || true
# First as it opens by itself, with nobody driving: Safari's own bars and questions show.
xcrun simctl openurl "$SIM" "$URL"
# A borrowed Mac can take minutes over the first one: a black screen makes a tiny picture.
for i in $(seq 1 30); do
  sleep 8; xcrun simctl io "$SIM" screenshot "$OUT/00-opened.png" 2> /dev/null
  [ "$(stat -f %z "$OUT/00-opened.png")" -gt 150000 ] && break
done
sleep 30; xcrun simctl io "$SIM" screenshot "$OUT/00-opened-later.png"
sudo safaridriver --enable || true
safaridriver -p 5555 & DRIVER=$!
trap 'kill $DRIVER || true' EXIT
sleep 3
node app/test/safari.mjs "$URL" "$SIM" "$OUT"
