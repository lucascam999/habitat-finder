# Our own background map

The Plain and Rock maps are drawn by the app from small files we make, not from
someone else's map pictures. That lets a downloaded state hold its background map,
and lets each layer be switched on or off (Lucas, 28 Dec 2026).

## Making it

`own-map.yml` does this on the first of each month, and by hand from the Actions
page. By hand on a computer: `scripts/own-map/build.sh <work-dir> <out-dir> <habitat-dir>`
(the habitat map, unpacked from the release `habitat-data`). It needs Java 25, Node 22, `osmium-tool` and the Python packages in the workflow.

1. `near.mjs`: the map squares near our walks.
2. `creeks.py`: the official creeks in those squares. OpenStreetMap has only about
   a third of them.
3. `tracks.py`: which paths and tracks run through or beside bush. The rest, such as
   suburban footpaths, are left out (Lucas, 28 Dec 2026). A walk's own track always stays.
4. `heights.py`: hill shape and a height line every 20 m. Heights don't change, so
   they are kept from the last run. Run the workflow with `heights` ticked after
   marking a new state `filled`.
5. `HerpMap.java`: everything else, for all of Australia whatever is `filled`, cut into
   tiles by Planetiler, and the coast of the whole world for the far zooms.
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
  never freezes the screen: in squares of 512 dots at whole zooms, each a picture of the
  ground and one of what goes over the habitat colours. Names are one picture for the
  whole view, or they would be cut and doubled at the edges.
- `src/own-map.js` keeps the squares and lays them out again on every move, on canvases
  that stay put on the screen. What the screen needs is asked for first, then a little
  past its edges, then the zooms further out. Until a square is there, the same place
  from another zoom stands in for it. What fails to come is asked for again by itself:
  nothing may wait for the next touch.
- The habitat colours are Leaflet's own shapes (`src/map.js`). Where they have not come
  yet, coarse ones are laid out in their place, square by square (`habitatNow`).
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
