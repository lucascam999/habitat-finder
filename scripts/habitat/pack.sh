#!/bin/sh
# Pack every habitat tile for the live site (pack-tiles.mjs) and say so in
# index.json (gz: true), which src/map.js and src/offline.js read. GitHub Pages
# allows 1 GB: gzip alone took 356 MB for NSW, Victoria and Queensland on
# 28 Dec 2026, packed first the same tiles take 141 MB and unpack to the same numbers.
# Usage: scripts/habitat/pack.sh <habitat-dir>
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$1"
NUMBERS=$(mktemp)
trap 'rm -f "$NUMBERS"' EXIT
node "$HERE/steady.mjs" . "$NUMBERS"
for d in zones communities private overview bushland; do
  [ -d "$d" ] && find "$d" -name '*.json' -print0 | xargs -0 -r -P 4 -n 400 node "$HERE/pack-tiles.mjs" "$NUMBERS"
done
node -e '
const fs = require("fs");
const index = JSON.parse(fs.readFileSync("index.json", "utf8"));
index.gz = true;
fs.writeFileSync("index.json", JSON.stringify(index));
'
