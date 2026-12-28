# Our own background map

The Plain and Rock maps are drawn by the app from small files we make, not from
someone else's map pictures. That lets a downloaded state hold its background map,
and lets each layer be switched on or off (Lucas, 28 Dec 2026).

## Making it

`own-map.yml` does this on the first of each month, and by hand from the Actions
page. By hand on a computer: `scripts/own-map/build.sh <work-dir> <out-dir>`. It
needs Java 25, Node 22, `osmium-tool` and the Python packages in the workflow.

1. `near.mjs`: the map squares near our walks.
2. `creeks.py`: the official creeks in those squares. OpenStreetMap has only about
   a third of them.
3. `cover.py`: which tiles are inside a state marked `filled` in `src/states.js`.
4. `heights.py`: hill shape and a height line every 20 m. Heights don't change, so
   they are kept from the last run. Run the workflow with `heights` ticked after
   marking a new state `filled`, and add the state's file to `build.sh`.
5. `HerpMap.java`: everything else, cut into tiles by Planetiler.
6. `bundle.mjs`: tiles into parts. `src/own-map-tile.js` says how they are laid out.

The result is `map.tar` in the release `own-map`. The deploy (`ci.yml`) unpacks it
and `scripts/packs/build.mjs --map` puts the parts in `packs/`: the live map reads
pieces of the same files that a state download takes whole.

`data/map/index.json` in the repo is empty on purpose. With an empty list the app
shows OpenStreetMap's own tiles, as it does past the states we have filled.

## On the phone

- `src/own-map-store.js` finds a piece: a downloaded state, then the copy saved near
  the start point, then the live site.
- `src/own-map-paint.js` paints it, in a worker (`src/own-map-worker.js`) so a big city
  never freezes the screen. It also fetches what the next zoom in will need.
- `src/own-map.js` shows the finished pictures: the ground goes under the habitat
  colours; tracks, creeks and names go over them. Until a new picture is whole, the last
  one stays and moves and scales with everything else. Anything drawn on the map must
  follow Leaflet's `zoom` event as well as `zoomanim`, or it stands still during a pinch.
- `src/own-map-style.js` holds the switches and the style. Colours are in
  `src/themes.css` (`--om-...`).

## Rules

- Caves are left out: some are Aboriginal sites.
- Tracks mapped as private are drawn faint.
- Zoom 12 is the closest made. Closer in it is enlarged; it is accurate to about 2 m.

## Sources

| What | Source | Licence |
| --- | --- | --- |
| Roads, tracks, gates, parking, names, water | [OpenStreetMap](https://www.openstreetmap.org/copyright), by state from [openstreetmap.fr](https://download.openstreetmap.fr/extracts/oceania/australia/) | ODbL |
| Sea | [osmdata.openstreetmap.de](https://osmdata.openstreetmap.de/data/water-polygons.html) | ODbL |
| Creeks near walks | NSW Spatial Services, State of Victoria (Vicmap), State of Queensland, Government of South Australia | CC BY |
| Hill shape and height lines | [Geoscience Australia 1 second DEM-S](https://pid.geoscience.gov.au/dataset/ga/72759) | CC BY 4.0 |
