#!/bin/sh
# Cache-busting for GitHub Pages, which tells browsers to keep files for
# up to 10 minutes. Adds ?v=<version> to every app file URL in the built
# site, so a new deploy never mixes a fresh page with old scripts.
# Usage: scripts/stamp.sh <site-dir> <version>
set -eu
SITE="$1"
V="$2"
sed -i "s#src/main.js\"#src/main.js?v=$V\"#; s#src/styles.css\"#src/styles.css?v=$V\"#" "$SITE/index.html"
sed -i -E "s#(from '\./[a-z-]+\.js)'#\1?v=$V'#g" "$SITE"/src/*.js
grep -q "main.js?v=$V" "$SITE/index.html"
grep -q "styles.css?v=$V" "$SITE/index.html"
if grep -nE "from '\./[a-z-]+\.js'" "$SITE"/src/*.js; then
  echo "stamp.sh: an import was not stamped" >&2
  exit 1
fi
