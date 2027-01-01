# Habitat map

How the Map tab's habitat layer is made. Rebuild it whenever the zone mapping in `data/habitat-zones.json` or a source layer changes.

## Rebuild

```sh
pip install shapely            # once
python3 -I scripts/habitat/fetch.py /tmp/habitat-raw
python3 -I scripts/habitat/build.py /tmp/habitat-raw data/habitat-zones.json data/habitat
python3 -I scripts/habitat/check.py /tmp/habitat-raw data/habitat   # must report 0 overlaps
```

Keep raw downloads out of the repo. Only `data/habitat/` is committed.

## Method

1. **Public land** is NPWS estate plus land zoned RE1 (Public Recreation), C1 (National Parks and Nature Reserves) or C2 (Environmental Conservation) in the NSW LEPs.
2. **Private land is cut out with true polygon clipping.** Every residential, business, industrial, rural, C3, C4 and private recreation zone, and every street-addressed property under 4000 m2 (house lots), is grown by 15 m and subtracted. `check.py` fails the build if any zone polygon overlaps one of them.
   In `region.py` (the live map) land falls in three groups, by the land manager's own rules (sources beside `CROWN_LAND` there, read 1 Jan 2027):
   - **Open** (plain habitat colour): national parks, state forests, Crown land and Crown roads nobody leases, and council bush on the state's public green space map.
   - **To check** (colour with small dots): stock reserves, which are open by day only, licensed Crown land, and C2 zoned bush nothing else shows is public. In Queensland reserves and State land whose use isn't published, in Victoria uncategorised public land.
   - **Private or closed** (grey lines): freehold and leased land, stock reserves in the Western Division, and WaterNSW Schedule 1 catchments, whoever runs the bush in them.
   Within 30 m of a walk in `records/routes`, public ground too thin for the 15 m gap, such as a Crown road between two farms, is mapped up to 4 m inside its own boundary, and it is never striped as private bush (1 Jan 2027: O'Keefe Rd Track follows a Crown road and looked private). After adding such a walk, put its tiles in `rebuild_tiles`.
3. **Habitat** is mapped native vegetation clipped to that public land. Golf courses and mown ovals inside RE1 stay dark because they carry no native vegetation.
4. **Zones** come from `data/habitat-zones.json` (vegetation formation, with map unit overrides). Saline wetlands are left out, and open water counts only under 2 ha.
   Where the Sydney Metro map has no data the State Vegetation Type Map fills in: whole 0.02 degree cells with no Sydney Metro polygon (north of the Hawkesbury), and park land (NPWS or C1) it leaves blank for 2 ha or more, more than about 50 m from any Sydney Metro polygon (eg Lyrebird Gully in Berowra Valley). Both rules live in `fetch.py`, which `build.py` imports.
5. **Size**: touching pieces of the same zone and community are merged, edges are simplified to 4 m (well inside the 15 m keep-away), and specks under 150 m2 are dropped. About 23 MB in all, with the largest tile about 330 KB once gzipped.
6. **Output**: `data/habitat/bushland.json` is a lighter overview in the same 4 zone colours, shown below zoom 13 (merged, simplified, then clipped back to public land; `check.py` checks it too). `data/habitat/communities/{x}_{y}.json` are web map tiles at zoom 12 with one shape per vegetation community. `scripts/habitat/dissolve.py` joins touching shapes of the same zone (closing gaps under 10 m) into `data/habitat/zones/{x}_{y}.json`, which the map draws from zoom 13, plus outline-only swamp and soak shapes. The map fetches a communities tile only when a zone is tapped, to name the community under the finger. `data/habitat/index.json` lists the tiles, the vegetation community names, and the sources with checked dates.

## Sources

- NSW Sydney Metro vegetation v3.1 (OEH 2016), CC BY: https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2
- NSW State Vegetation Type Map, fills gaps in the Sydney Metro map: https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/SVTM_NSW_Extant_PCT/MapServer/3
- NPWS managed land: https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Tenure/NPWS_AllManagedLand/MapServer/0
- NSW LEP land zoning: https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2
- NSW property boundaries: https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12

## Known limits

- C2 land can include a private bush block larger than 4000 m2, so C2 land nothing else shows is public is drawn with dots, "Check access first". The vegetation map usually marks the house and garden as urban, so it is not drawn, but this is not guaranteed.
- Vegetation does not show cliffs or rock walls, which matter most for geckos.
- Every zone is potential habitat only, labelled likely, possible or occasional, never a guarantee.

## Wider areas (100 km and later NSW packs)

`scripts/habitat/region.py` builds the same layers one web map tile at a time, downloading only what each tile needs, so it runs on GitHub Actions for areas far bigger than one machine's disk. `scripts/habitat/combine.py` joins the tiles, links zone shapes across tile edges, and writes a two-level overview (`overview/` tiles at web zoom 10 for map zoom 11 and 12, and a coarse `bushland.json`, now coarse web zoom 8 tiles in `bushland/` listed in `index.json` bushlandTiles, so a phone loads only the part in view). The `Habitat data` workflow (`.github/workflows/habitat.yml`, run by hand with one or more circles, each "lat lng km") publishes the result as `habitat.tar.gz` on the `habitat-data` release, and the deploy job unpacks it into the live site, then packs and gzips each tile (`scripts/habitat/pack.sh`: whole-number steps between points, the same as in a downloaded state, read back to exactly the same numbers by `src/unpack-geo.js`). On 28 Dec 2026 that took NSW, Victoria and Queensland from 356 MB, gzipped only, to 141 MB of the 1 GB GitHub Pages allows. `index.json` then says `gz: true` and the app unpacks each tile as it loads it. The habitat data in the repo stays the 30 km build, used by the tests. Each tile is checked against the private land fetched for it: any overlap fails the run.

NPWS estate, State Forests (26 Dec 2026: Olney State Forest was blank; pine plantations stay blank as SVTM leaves them unclassified) and council-managed Crown reserves for recreation or nature (NSW Crown Lands) are public land whatever their zoning, minus homes and business land (26 Dec 2026: Hassans Walls Reserve, zoned C3, and Gardens of Stone SCA, zoned RU3, were missing). Every tile built is also kept in `habitat-tiles.tar.gz` on the same release (the tile store). A later run builds only tiles missing from the store and joins all of them, so the covered area keeps growing in stages; tick "rebuild" to start again after a change to the method or the zone mapping. `combine.py` works one zoom 10 cell at a time in parallel, so its time grows with the area, not faster. Since 26 Dec 2026 the default is 120 km of Sydney and 100 km of Mount Wilson.

Seams: shapes are cut where tiles meet, so each is painted solid with a hairline in its own colour and the whole habitat canvas is made see-through at once; basemap tiles are drawn half a pixel bigger. Both stop thin lines showing along tile edges.
