#!/bin/sh
# Our own background map, start to finish (README.md here).
#   scripts/own-map/build.sh <work-dir> <out-dir> <habitat-dir>
# <habitat-dir> is the app's habitat map, unpacked: which tracks are bush tracks.
# <work-dir> keeps what never changes between runs: lines.mbtiles and shade/,
# made from heights.py when they are missing.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1" "$2"
WORK=$(cd "$1" && pwd); OUT=$(cd "$2" && pwd); HABITAT=$(cd "$3" && pwd)

OSM=https://download.openstreetmap.fr/extracts/oceania/australia
JAR="$WORK/planetiler-0.12.0.jar"
BOUNDS=$(node -e "import('$HERE/bundle.mjs').then((m) => console.log(m.BOUNDS.join()))") # Australia and the sea around it
get() { [ -f "$2" ] || { curl -sSfL --retry 5 --retry-all-errors -o "$2.part" "$1" && mv "$2.part" "$2"; }; }

get https://github.com/onthegomap/planetiler/releases/download/v0.12.0/planetiler.jar "$JAR"
get https://osmdata.openstreetmap.de/download/water-polygons-split-4326.zip "$WORK/sea.zip"
if [ ! -f "$WORK/osm.pbf" ]; then
  for s in new_south_wales australian_capital_territory victoria queensland south_australia western_australia northern_territory tasmania; do get "$OSM/$s-latest.osm.pbf" "$WORK/$s.osm.pbf"; done
  osmium merge "$WORK"/*.osm.pbf -o "$WORK/merged.pbf" --overwrite
  # The states are saved minutes apart: keep the newest copy of anything on a border.
  osmium time-filter "$WORK/merged.pbf" -f pbf -o "$WORK/osm.pbf" --overwrite
  rm "$WORK/merged.pbf"
fi

node "$HERE/near.mjs" "$WORK/near.json"
python3 -I "$HERE/creeks.py" "$WORK"
python3 -I "$HERE/official.py" "$WORK"
python3 -I "$HERE/tracks.py" "$WORK" "$HABITAT"
python3 -I "$HERE/photos.py" "$WORK" "${PHOTO_MINUTES:-25}"
[ -f "$WORK/lines.mbtiles" ] && [ -d "$WORK/shade" ] || python3 -I "$HERE/heights.py" "$WORK"

mkdir -p "$WORK/classes" "$WORK/none"
javac -proc:none -implicit:none -sourcepath "$WORK/none" -cp "$JAR" -d "$WORK/classes" "$HERE/HerpMap.java"
for what in base world lines; do
  [ "$what" = lines ] && [ -f "$WORK/lines.mbtiles" ] && continue
  around="--bounds=$BOUNDS"; [ "$what" = world ] && around="--bounds=-180,-85,180,85 --maxzoom=6"
  java -Xmx7g -cp "$JAR:$WORK/classes" HerpMap --what=$what --work="$WORK" --output="$WORK/$what.mbtiles" $around --tmpdir="$WORK/tmp" --force
done
node "$HERE/bundle.mjs" "$WORK" "$OUT"
[ -n "$(find "$WORK/shade" -name '8_*' | head -1)" ] || python3 -I "$HERE/far-hills.py" "$WORK"
node "$HERE/far.mjs" "$WORK" "$OUT"
