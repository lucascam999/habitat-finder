#!/bin/bash
# Runs the real iPhone app in the simulator and records a walk with another app
# in front for over 5 minutes. Needs a Mac (GitHub's do).
# Usage: app/test/iphone.sh <App.app> <picture folder>
set -euo pipefail
APP="$1"; OUT="$2"; PKG=io.github.lucascam999.herpfinder
mkdir -p "$OUT"
sed -i '' 's#</body>#<script type="module" src="iphone-page.js"></script></body>#' _site/index.html
# Waits for what the page says (listen.mjs), as a borrowed Mac can be slow.
said() { for _ in $(seq "$1"); do if node app/test/said.mjs "$OUT/told.jsonl" "$2"; then return 0; fi; sleep 5; done; echo "The page never said enough"; tail -c 1500 "$OUT/told.jsonl" || true; xcrun simctl io "$SIM" screenshot "$OUT/iphone-stuck.png"; return 1; }
SITE_DIR=_site node scripts/serve.mjs 4173 & SERVE=$!
node app/test/listen.mjs "$OUT/told.jsonl" & LISTEN=$!
trap 'kill $SERVE $LISTEN || true' EXIT
SIM=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
all = [d for r, ds in sorted(json.load(sys.stdin)["devices"].items()) if "iOS" in r for d in ds if d["name"].startswith("iPhone")]
print(all[-1]["udid"])')
xcrun simctl boot "$SIM"
xcrun simctl bootstatus "$SIM" -b > /dev/null
xcrun simctl install "$SIM" "$APP"
xcrun simctl privacy "$SIM" grant location "$PKG"
# A made-up line south at a walking pace.
xcrun simctl location "$SIM" start --speed=1.2 --interval=3 - <<< $'-33.70,151.10\n-33.72,151.10' # a latitude starting with - reads as an option
xcrun simctl launch "$SIM" "$PKG"
said 90 "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
xcrun simctl io "$SIM" screenshot "$OUT/iphone-1-walk.png"
echo "Another app in front for 6 minutes"
date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/left"
xcrun simctl launch "$SIM" com.apple.Preferences
sleep 360
date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/back"
xcrun simctl launch "$SIM" "$PKG"
said 36 "$(cat "$OUT/back")"
xcrun simctl io "$SIM" screenshot "$OUT/iphone-2-back.png"
# A made-up FrogID file, handed over the way another app would.
INBOX="$(xcrun simctl get_app_container "$SIM" "$PKG" data)/Documents/Inbox"
mkdir -p "$INBOX"
cat > "$INBOX/captures.csv" <<'CSV'
id,user_id,date_last_modified,lat,lng,location_accuracy,capture_time_in_zone,status,validated_type,validated_frog_names
1,7,2027-01-01 09:00:00 +0000,-33.7,151.1,10,2026-12-01 10:30:00 +0000,published_frogs,frogs,"['Crinia signifera']"
CSV
xcrun simctl openurl "$SIM" "file://$INBOX/captures.csv"
sleep 25
xcrun simctl io "$SIM" screenshot "$OUT/iphone-3-frogid.png"
ls -la "$INBOX"
node app/test/iphone-check.mjs "$OUT"
