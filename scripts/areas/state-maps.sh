#!/usr/bin/env bash
# Fetch the map files some states have no live service for, only for the states this search touches.
# Usage: state-maps.sh <radius km> <lat,lng> ...   Needs gh signed in, VIC_VEG, SA_MAPS and OSM_MAPS.
set -euo pipefail
states=$(python -I - "$@" <<'PY'
import importlib.util, math, sys
spec = importlib.util.spec_from_file_location('states', 'scripts/states/states.py')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
km, found = float(sys.argv[1]) + 40, set()  # 40 km more: squares and tiles reach past the circle
for c in sys.argv[2:]:
    lat, lng = map(float, c.split(','))
    x, y = km / 111.32 / math.cos(math.radians(lat)), km / 110.574
    found |= set(m.states_in((lng - x, lat - y, lng + x, lat + y)))
print(' '.join(found))
PY
)
echo "states: $states"
unpack() { mkdir -p "$2" && gh release download habitat-data -p "$1" -O - | tar -xf - -C "$2"; }
for s in $states; do
  case $s in
    VIC) gh release download habitat-data -p vic-evc.parquet -O "$VIC_VEG" --clobber ;;
    SA) unpack sa-maps.tar "$SA_MAPS" ;;
    WA|NT|TAS) [ -d "$OSM_MAPS" ] || unpack osm-maps.tar "$OSM_MAPS" ;;
  esac
done
