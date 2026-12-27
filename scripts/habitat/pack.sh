#!/bin/sh
# Gzip every habitat tile for the live site and say so in index.json (gz: true),
# which src/map.js and src/offline.js read. GitHub Pages allows about 1 GB: the
# plain tiles reached that on 27 Dec 2026, gzipped they take about a fifth.
# Usage: scripts/habitat/pack.sh <habitat-dir>
set -eu
cd "$1"
for d in zones communities private overview bushland; do
  [ -d "$d" ] && find "$d" -name '*.json' -print0 | xargs -0 -r -P 4 -n 200 gzip -6n
done
python3 - <<'PY'
import json
index = json.load(open('index.json'))
index['gz'] = True
json.dump(index, open('index.json', 'w'), separators=(',', ':'))
PY
