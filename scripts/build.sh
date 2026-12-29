#!/bin/sh
# Build the deployable site: app files only (no tests or fixtures), stamped
# against browser caching. Usage: scripts/build.sh <out-dir> <version>
set -eu
node scripts/records/areas.mjs
OUT="$1"
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r index.html sw.js sw-pack.js manifest.webmanifest icons src schemas data vendor "$OUT/"
# One route a file: the app fetches a spot's when it is opened (src/route-lines.js).
mkdir -p "$OUT/records"
cp -r records/routes "$OUT/records/"
rm -f "$OUT"/records/routes/_*.json
# The #setup address (Copy database rules) reads this.
mkdir -p "$OUT/scripts/backup"
cp scripts/backup/firestore.rules "$OUT/scripts/backup/"
touch "$OUT/.nojekyll"
scripts/stamp.sh "$OUT" "$2"
# What an open app asks for on coming back, to see whether there is a newer one (src/away.js).
printf '{"v":"%s"}' "$2" > "$OUT/version.json"
