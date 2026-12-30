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
xcrun simctl boot "$SIM"
xcrun simctl bootstatus "$SIM" -b > /dev/null
xcrun simctl location "$SIM" start --speed=1 --interval=5 - <<< $'-33.8688,151.2093\n-33.8689,151.2093' || true # a latitude starting with - reads as an option
# First as it opens by itself, with nobody driving: Safari's own bars and questions show.
xcrun simctl openurl "$SIM" "$URL"
# A borrowed Mac can take minutes over the first one: a black screen makes a tiny picture.
for i in $(seq 1 30); do
  sleep 8; xcrun simctl io "$SIM" screenshot "$OUT/00-opened.png" 2> /dev/null
  [ "$(stat -f %z "$OUT/00-opened.png")" -gt 150000 ] && break
done
sleep 30; xcrun simctl io "$SIM" screenshot "$OUT/00-opened-later.png"
# Appium drives Safari with the phone's own touches. Kept out of the repo: only this check uses it.
LOG="$PWD/$OUT/appium.log"
export APPIUM_HOME=/tmp/appium
mkdir -p "$APPIUM_HOME" && (cd "$APPIUM_HOME" && npm init -y > /dev/null && npm install --silent --no-fund --no-audit appium@4.2.0 appium-xcuitest-driver@13.17.3)
# Its helper on the phone, already built: building it here takes a borrowed Mac over 10 minutes.
(cd "$APPIUM_HOME" && npx appium driver run xcuitest download-wda -- --kind=sim --platform=iOS --outdir=/tmp/wda)
WDA="$(find /tmp/wda -maxdepth 3 -name '*.app' | head -1)"; export WDA; echo "helper: $WDA"
(cd "$APPIUM_HOME" && npx appium --port 5555 --log-level error:info --log "$LOG" > /dev/null) & DRIVER=$!
trap 'kill $DRIVER || true' EXIT
for _ in $(seq 1 60); do curl -sf http://127.0.0.1:5555/status > /dev/null && break; sleep 2; done
node app/test/safari.mjs "$URL" "$SIM" "$OUT"
