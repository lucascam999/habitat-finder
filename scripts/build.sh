#!/bin/sh
# Build the deployable site: app files only (no tests or fixtures), stamped
# against browser caching. Usage: scripts/build.sh <out-dir> <version>
set -eu
OUT="$1"
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r index.html sw.js manifest.webmanifest icons src schemas data vendor "$OUT/"
touch "$OUT/.nojekyll"
scripts/stamp.sh "$OUT" "$2"
