# Water and habitat at each spot

Checked 24 Dec 2026, after Lucas asked us to assess everything everywhere, water quality included. Data: `records/spot-habitat/` (measured), `data/water-tests.json` (published tests). Rules: `src/spot-habitat.js`.

## What is measured, for every route option

| Measure | Source | Used for |
|---|---|---|
| Fresh and tidal creek within 100 m | NSW HydroLine, DCCEEW Estuaries | Water card, tidal check |
| Built-up share of the land draining to each creek | ESA WorldCover 2021 (10 m satellite) added up along the creek lines | Water card, clean-water frogs |
| Small creeks (order 1 and 2) within 300 m, and how many are clean | same | Clean-water frogs |
| The 4 habitats within 100 m | the app's vegetation tiles | Habitat check |
| Sandstone share | NSW Seamless Geology | Rock check |
| Share burnt in the last 10 years | NPWS Fire History (parks only) | Kept, not scored |

Each piece of land is given to its nearest mapped creek, with no height model, so built-up shares are estimates. Tree cover hides houses from the satellite, so leafy suburbs read low.

## Is the estimate any good?

Compared with council tests (council-creek-tests; Ku-ring-gai's stream data 1998 to 2025 read in full on 30 Dec 2026): pH separates bush and built-up creeks only loosely. Ku-ring-gai's bush reference creeks ranged from pH 4.0 (Salvation Creek) to 8.0 (McCarrs Creek, once), and Keirans Creek and Tree Fern Gully have read near pH 7 in recent years, while built-up creeks mostly read 6.6 to 7.8 (a few below 6.7, such as Ku-ring-gai Creek at 6.3 to 6.6). Salts separate them better: reference creeks mostly read 120 to 260 microsiemens per cm, built-up creeks mostly 200 to 700, and Quarry Creek up to 1,817. Tippler et al. 2012 put the same step at 5% effective imperviousness. The exact percentage is a weak guide to how bad a creek is (rank correlation with conductivity 0.44 over 23 creeks), so it is only used as clean or not clean. Rural creeks (Tunks, Colah) also read off the clean range, so 10% or more cleared land counts as not clean too (judgement call).

## What it changes in the scores

- **Red-crowned Toadlet and Giant Burrowing Frog only.** BioNet: the toadlet has never been recorded breeding in even mildly polluted water. Northern Beaches Council: the burrowing frog needs clear, unpolluted, acid water. Where every small creek within 300 m takes runoff, they are occasional at most and habitat estimates do not add them.
- They breed in small side creeks and soaks, so a polluted main creek alone changes nothing. Lucas heard toadlets on the Darri and STEP tracks, beside urban creeks: the rule leaves both alone.
- **Common frogs are not marked down.** Lane and Burgin 2008 found more frogs and more species in stormwater creeks than in clean ones. No source was found that ranks the Leaf-green Tree Frog's tolerance, so it is left alone and that is unknown.
- **Snakes and geckos are unchanged.** No source ties them to creek quality.
- **Fire is not scored.** Hodgson et al. 2024 (Oryx 58(6)) found burn extent a poor predictor for the Mustard-bellied Snake around Sydney, and no source gives a usable number for our targets.

## Faults this found

- Diamond Python records read as zero at all 59 spots: iNaturalist groups counts by species and we list the subspecies. Fixed with `inatRollupId`.
- North Arm (Scotts Creek) and Bungaroo (Stepping Stones) listed frogs as if on fresh water; the creek there is tidal.
- Warriewood's swamp forest was filed as wet gully forest, which added gully species.
- Small-eyed Snake at Blue Gum Walk had no record within 5 km: removed.

## Duet's creek research, checked 24 Dec 2026

Each lead was opened at its source through a page reader before use.

- Ku-ring-gai's newer file (to October 2026) replaced the older readings for six creeks. McCarrs Creek read pH 6.99 on 10 September 2026, against 5.72 in March 2024, so one pH reading does not settle clean or polluted: salts, bacteria and water bugs still did.
- Duet put the 4 May 2026 Cowan Creek reading at Timbarra Road. The file has it at the Warrimoo Track branch (site 25). Not used.
- Warringah Council's 2014/15 creek report card (which Duet had not opened) rates Smiths and Curl Curl Creeks excellent, and Frenchs and Kierans Creeks average. It rates a stretch and does not say exactly where, so it changes no score. Manly Dam's small side creeks still take runoff by our estimate, so its cap stays.
- Tidal limits: 17 surveyed limits (Manly Hydraulics Laboratory report MHL1286, GDA94 grid references) were laid over our creek lines. Along the live routes the change from fresh to tidal sits within about 400 m of the survey. At Bungaroo the limit is inside the zone, about 50 m from the track, so it stays marked tidal.
- Estuary report grades (Middle Harbour, Narrabeen Lagoon, Patonga) cover whole estuaries, not the creek at a spot, so they are not shown as creek tests.
- Nothing published was found for the creeks at Bobbin Head, Lyrebird Gully, Blue Gum Creek, Berry Creek, Mullet Creek, Twin Creeks, Scotts Creek or Jerusalem Bay. They stay unknown.

## Known gaps, not checked

Street and house lighting, cats and foxes, frog disease (chytrid), track noise, how long pools hold water, canopy cover, and rock crevices smaller than the maps show. None has a per-spot source yet.

## Outside Sydney

The check works anywhere in NSW (26 Dec 2026). A spot outside its main box gets its own box about 15 km past the route, with land cover, creek sizes and tidal water worked out for that box, and Hawkesbury Sandstone read from the government map where the app's rock layer stops. A river that rises outside the box is measured on the part inside it. Land cover files are now named by their box: an old file for a smaller box had read Darwins Walk as 0% built up, when Jamison Creek is about 11%.

## New spots

`python3 -I scripts/spot-habitat/check.py <cacheDir> <spotId>`, then `node --test tests/unit/spot-habitat.test.js`. Fix the data, never the limits. Add published tests to `data/water-tests.json` only after opening the source.

## Frogs beside tidal water (26 Dec 2026)

Lucas saw Gibberagong Track at Bobbin Head top the frogs, though its main 4 km walk follows Cockle Creek below the tide: 2,063 m of tidal creek within 100 m against 435 m of fresh. The zones only flag the mangrove zone as tidal, so the "above the tide" zone counted for the whole walk. Now the time spent beside tidal creek finds fresh-water frogs no faster than not searching, the same rule as time beside houses: their search time is multiplied by the fresh share of the creek beside the main walk (`freshShare()` in `src/spot-habitat.js`, used in `src/scores.js`). Common Eastern Froglet and Green and Golden Bell Frog breed in brackish water and are left alone. Walks with under 100 m of creek, or no tidal creek, are unchanged.

- Result (same forecast, 26 Dec): Gibberagong frogs 91% to 63%, first to 54th of 68 within 20 km of home. 31 spots changed, all beside estuaries: Woods Point Trail 69% to 3%, Narrabeen Lagoon Trail 45% to 0%, Mooney Mooney 78% to 39%, Saltpan Creek 77% to 44%.
- Ponds and soaks (same day, follow-up): they are not on the creek map, and missing data must never read as no frogs. So the fresh share never drops below 0.5 where freshwater wetland vegetation covers 5% or more of the ground within 100 m (the vegetation map keeps saltmarsh and mangrove apart), and never below 0.25 elsewhere, for soaks nobody mapped (`WETLAND_PCT`, `WETLAND_FLOOR`, `SOAK_FLOOR`, judgement calls). Bicentennial Park 52% to 78%, Woods Point 3% to 47%, Narrabeen Lagoon 0% to 26%, Prospect Creek 67% to 77%; Gibberagong 63% to 68% (55th of 68 within 20 km).

## Frogs and water species near fresh water (26 Dec 2026)

Lucas: too many walks straight through heath and woodland ranked for frogs, and what a species' profile says it needs should decide how a walk scores for it. This replaces the tidal-only rule above.

- Measure: `scripts/spot-habitat/water.py` gives every route option `freshNearPct` and `freshWidePct`, the share of the line within 100 m and 300 m of fresh water. Fresh water is any mapped creek or river of any size or order (NSW Water Theme HydroLine, so first, second, third order and up), lake, pond, dam or swamp (HydroArea water bodies), and freshwater wetland in the habitat tiles, leaving out anything mostly inside DCCEEW's mapped estuaries. `check.py` writes them too.
- Score: a species tied to water has its search time multiplied by that share of the main walk (`waterShare()`, `waterNeed()` in `src/spot-habitat.js`), the same rule as time beside houses. Frogs count as `near` (100 m). Until 27 Dec Common Eastern Froglet and Green and Golden Bell Frog were left out because they breed in brackish water, but only a little salty (froglet tadpoles to about 5 ppt, Hopkins et al. 2020; bell frog tadpoles to 16% seawater, Kearney et al. 2012), while a tidal mangrove creek runs near seawater (about 35 ppt). So they now need fresh water beside the trail like other frogs. Species whose sources put them further out have `needs.water: "wide"` (300 m) in their profile: Giant Burrowing Frog (lives up to 300 m from its streams, BioNet), Red-crowned Toadlet (drainage lines below sandstone ridges, BioNet), Mahony's Toadlet (up to 400 m from swamps, FrogID).
- Other species, only where their own source ties them to water: near for Eastern Water Skink, Water Dragon, the Southern, Blue Mountains and Alpine Water Skinks and the river turtles; wide for Tiger Snake, Rough-scaled Snake, Highlands Copperhead, Marsh Snake and Yellow-bellied Water Skink. Left alone on purpose: Red-bellied Black Snake (its source lists forest and woodland as well as water), Pale-headed Snake (riparian only in drier country), Common Tree Snake (Wikipedia only), and every gecko, python and other snake.
- Never below 0.25 of the walk (`WATER_FLOOR`, judgement call): soaks, seeps and rock pools too small for any map. A walk never measured is left unchanged.

## Every species on its own habitat and ground (26 Dec 2026)

Lucas: what a species' profile says it needs should decide how a walk scores for it, for every species. So, for species not scored on water, search time is also multiplied by `habitatShare()` (`src/spot-habitat.js`):

- Habitat: the share of the main walk's mapped habitat (route `habitatMix`, leaving out houses and cleared land, which `searchedShare` already counts) in the zones its profile names (`where.zones`, sourced). Grassy woodland counts as woodland. Walks with under 20% mapped are not judged (`MAPPED_MIN`, judgement call).
- Ground: for species with `needs.ground`, the share of ground within 100 m that fits: sandstone; sandstone or other hard rock; anything but clay (NSW Seamless Geology, `ground.py`). West of 150 E there is no geology, so it is unknown and unchanged.
- Never below 0.25 (`HABITAT_FLOOR`, judgement call): patches too small for the maps.
- Not mapped, so left unknown: old hollow trees, fallen timber, leaf litter, rock crevices smaller than the geology map, tussock grass. A profile that names them changes nothing until a map shows them.
- Result near home (same forecast, 26 Dec): geckos move to ridge and heath walks (Centre Trail ridge, Chiltern Trail, America Bay and Canoelands rise; Willunga Trig and the West Head Rd walk enter the top 8), snakes barely change (their zones cover most bush), frogs are unchanged (they follow water). Wetland and lagoon walks lose woodland species: Narrabeen Lagoon Trail 1.8 to 0.8, Longneck Lagoon 3.4 to 2.9.

## Water you can search from the trail, and gullies after rain (26 Dec 2026)

Lucas: he stays on the trail and won't bush-bash 100 m to a creek; small tributaries beat full rivers; unmapped gullies, swales and dips hold water after rain. This replaces the flat 100 m share for frogs and water species where a trail has been measured.

- `scripts/spot-habitat/trailwater.py` (check.py-style, every spot) samples each route option every 10 m. Water counts in full within 15 m of the trail (the water map is drawn to about 10 m, its `planimetricaccuracy`) and falls to nothing at 50 m (judgement call: a headlamp search from the trail). Size: small streams (order 1 to 3, or unnamed), soaks, ponds, dams, swamps and freshwater wetland 1; named creeks and order 4 to 5 0.7; rivers and order 6 or more 0.3 (judgement calls; the NSW survey guide for threatened frogs and FrogID put most local frogs on small streams, soaks and ponds, and only Giant Barred Frog on large streams). Frogs read the size-weighted share; Water Dragon, turtles, water skinks and water snakes read any water in full. Species that live further out (`needs.water: wide`) use 100 m full, 300 m none.
- Gullies and dips: the NSW 5 m ground model (maps.six.nsw.gov.au NSW_5M_Elevation, CC BY) gives flow lines draining 1 ha or more and closed dips 0.3 m or deeper (pysheds). Checked on 25 random spots: these catch 77% of trail stretches beside mapped small creeks, and flag 3% of the rest. Stretches beside them with no mapped water are `gully`: likely wet after rain, never mapped water.
- Gullies beside tidal water (27 Dec): within 15 m of a tidal creek or estuary a flow line or dip is the tidal flat or creek itself, so it no longer counts as a gully. Gibberagong's main walk fell from 40% gully to 8%, and its frog chance tonight from 65% to 51%.
- Gully worth (`gullyWorth()` in `src/spot-habitat.js`, judgement calls): 0.15 for other frogs (no source puts tree frogs in rain puddles); for species that breed in temporary water (`needs.ephemeral`: Red-crowned and Brown Toadlets, Giant Burrowing Frog, Green-thighed Frog, Common Eastern Froglet, from the NSW survey guide for threatened frogs and FrogID) 0.3 dry, 0.6 after 20 mm in 72 hours, 1 after 50 mm (the guide's Giant Burrowing Frog window starts at 100 mm in 3 days or 50 mm in a day).
- `landform.py` (shared, also for the area finder) measures ridge, valley, rock face, sunny slope and flat beside the trail from the same model, stored as `trailLand` on the next run; not scored yet. Needs `pip install pysheds` (numpy 2 needs the np.in1d shim in trailwater.py).
- Result near home (same forecast): frog top 10 now led by lagoons and wetlands (Longneck Lagoon, Deepwater Park, Bicentennial Park, Prospect Creek, The Duckhole). Lane Cove Valley walks fall from 3rd and 6th to 23rd and 24th (their water is the Lane Cove River), Frog Hollow 20th to 28th, Darri 7th to 10th. Ridge walks were already at the floor.


## Land shape beside the trail, species by species (26 Dec 2026)

Lucas asked that every species get the same fine detail as the frog gully work: rock faces, ridges, sunny slopes, flats, and dry ground for the species that need it, with nothing gained from gullies by species that live on dry ridges.

- **Measure.** `scripts/spot-habitat/landform.py` reads the NSW 5 m ground model along each walk option and stores `trailLand`: the share of the walk within 20 m of a ridge or valley (ground at least 4 m above or below its 100 m surroundings), a rock face (slope of 40 degrees or more), a sunny slope (facing north, 300 to 60 degrees, at least 8 degrees steep) and flat ground (under 3 degrees). The research thread sets `land.likes` and `land.avoids` in each profile, and only where a named source ties the species to that land. A species with nothing to go on gets no field.
- **Score.** `landShare()` in `src/spot-habitat.js`. A walk with none of the liked land beside it keeps 60% of its search time, rising to full once 40% of the walk is beside it. Avoided land cuts up to 40%. Each species is then set against its median walk, so better land than usual lifts (up to 1.5 times) and poorer land cuts, and the chance shown stays a real chance. Species that follow water already score on the water beside the trail, so their likes are not counted twice. Hollows, leaf litter, bark and small crevices have no map, so they stay unknown and are left at 1. All three numbers are judgement calls.
- **Held-out check.** Public, unobscured iNaturalist records within 300 m of each walk, for the 30 species with 5 or more. Each species' records were compared with the walks where others of its group were recorded but it was not. Measure: AUC of the liked minus avoided share.
  - Mean 0.58; weighted by records 0.60. Records do sit more on liked land, but only somewhat, so the effect is kept gentle.
  - Strongest: Eastern Stony Creek Frog 0.75 (valley), Leaf-green Tree Frog 0.72, Water Dragon 0.71, Eastern Short-necked Turtle 0.70, Broad-tailed Gecko 0.67 (rock face), Cunningham's Skink 0.65 (rock face), Red-crowned Toadlet 0.62.
  - Records disagree for a few: Giant Burrowing Frog 0.39, Tiger Snake 0.40, Lesueur's Velvet Gecko 0.41, Snake-eyed Skink 0.41, Thick-tailed Gecko 0.45. Each has 13 to 33 records, mostly from roads and tracks, so this is not strong evidence against the sources. They are still scored from the sources, because species science is the base and sightings only inform (Lucas, 23 Dec). Recheck them as more records come in.

## Fire history along every walk (26 Dec 2026)

Lucas asked for fire to count in scoring, species by species, wherever there is evidence of a preference anywhere from recently burnt to long unburnt. He doesn't need it on every spot page.

- **Measure.** `scripts/spot-habitat/fire.py` stores `fire` on every walk option. It's also run by check.py for new or changed spots, and refreshed monthly by `.github/workflows/fire.yml`. It holds:
  - every fire season that burnt part of the walk, with the share burnt, wildfire or planned burn, and the map it came from;
  - the last season that burnt at least 5% of the walk;
  - how many such seasons fell in the last 10, 20 and 30 years;
  - FESM severity classes for seasons from 2016-17 on, sampled every 100 m on the burnt part.
- **Sources.**
  - [NPWS Fire History, wildfires and prescribed burns](https://datasets.seed.nsw.gov.au/dataset/fire-history-wildfires-and-prescribed-burns-1e8b6): DCCEEW, CC BY 4.0, updated monthly. Every fire on NPWS estate, with polygons often running outside it, and RFS and Forestry fires imported at times. Records go back to the early 1900s.
  - [NSW Fire History](https://data.gov.au/data/dataset/fa2fe6c7-2530-4b5a-87dc-5afdb290141a): NSW RFS, updated weekly. Wildfires and hazard reduction burns from every NSW agency, with RFS ICON wildfires from 2006. Read 26 Dec, the newest fire in it was 2023.
  - FESM fire extent and severity: DCCEEW with NSW RFS, from Sentinel 2 imagery, seasons 2016-17 to 2025-26.
- **Unknown, not unburnt.** `parkPct` is the share of the walk inside NPWS estate, where every fire is mapped. Outside parks the maps hold only what other agencies sent in, so a walk there with no fire recorded is unknown, and is never scored as long unburnt.
- **Scoring.** Not scored yet. The research thread is collecting how each species responds by years since fire. Fire is scored only where that evidence exists and holds up on held-out records. When it changes a score noticeably, it shows only in "How this score is worked out".

## Tidal water for Water Dragon and Eastern Water Skink (27 Dec 2026)

Lucas expected Bobbin Head (Gibberagong Track) to score well by day, but it sat 44th of 84. The cause: Water Dragon and Eastern Water Skink need water beside the trail, and only fresh water counted. Gibberagong runs beside tidal Cowan Creek, so for these two lizards it read as nearly dry.

- **Evidence.** In public iNaturalist records within 300 m of our walks, Water Dragon was recorded at all 7 walks beside tidal creeks with little fresh water, and at 32 of 46 beside fresh water. Eastern Water Skink was recorded at 6 of the 7 tidal walks. NSW National Parks lists Water Dragon in "waterways and coastal habitats", with its photo taken at Reef Beach on Sydney Harbour. Red-bellied Black Snake was recorded at only 3 of the 7 tidal walks against 29 of 46 fresh ones, so it stays fresh only, as do frogs.
- **Change.** A new profile field, `needs.brackish`, is set for those two species. trailwater.py now also measures `nearAll` and `wideAll`, which count tidal creeks and estuary water as well as fresh water. waterShare reads those two measures for brackish species only.
- **Effect, by day on 27 Dec (within 30 km).**
  - Gibberagong Track moved from 44th to 14th. Water Dragon went from 13% to 37%, and Eastern Water Skink from 7% to 23%.
  - Lime Kiln Bay went from 4.9 to 5.2, and Puckeys Estate from 3.2 to 3.5.
- **Urban walks checked.** Across the 84 walks within 30 km, the day score showed no lean towards busy, well-recorded or house-lined walks:
  - correlation with the log of the record count was -0.10, and with the share of the walk beside houses -0.15;
  - the 14 busiest walks (300 or more records) averaged 3.6, and the 25 quietest (under 60) averaged 3.8.

  Water decides the top of the day list: water dragons, water skinks and goannas. Studies of small urban bushland remnants found that common generalist lizards persist whatever the remnant size, while specialists need the larger reserves (Jellinek et al. 2004). So small reserves get no blanket cut, and specialists are left to their own habitat needs.

## Fire history in the scores (27 Dec 2026)

The research thread gave 41 species a sourced `fire.prefers` (recent, long-unburnt or none). Two checks were run on each preference against public iNaturalist records within 300 m of our walks. A walk counted only where its fire history is known: inside parks, or with a mapped fire.

1. Walks where the species was recorded since 2019, against walks where others of its group were. Measure: AUC on years since the last fire that burnt at least 5% of the walk.
2. Walk and year pairs from 2010, with years since fire worked out for the year of each record (capped at 20).

Results, the first check then the second:

| Species | Prefers | Check 1 | Check 2 |
|---|---|---|---|
| Copper-tailed Skink | recent | 0.59 (53 walks) | 0.61 (107) |
| Eastern Banjo Frog | recent (related species) | 0.68 (10) | 0.69 (19) |
| Dark-flecked Garden Skink | long unburnt | 0.51 | 0.57 |
| Wallum Rocket Frog | recent | 0.54 | 0.55 |
| Bandy-bandy | long unburnt (related species) | 0.53 | 0.54 |
| Small-eyed Snake | recent | 0.50 | 0.52 |
| Burton's Legless Lizard | long unburnt | 0.50 | 0.52 |
| Cunningham's Skink | long unburnt | 0.48 | 0.48 |
| Bar-sided Skink | recent (related species) | 0.47 | 0.46 |
| White's Skink | long unburnt (related species) | 0.50 | 0.41 |
| Pale-flecked Garden Skink | long unburnt | 0.42 | 0.44 |

Weighted across species, 0.52 and 0.53. So the records barely follow the fire preferences. Records cluster along tracks, and fire maps are coarse beside them.

Only Copper-tailed Skink and Eastern Banjo Frog held up in both checks, so only they are scored (`FIRE_TESTED`, `fireShare()` in `src/spot-habitat.js`). A walk burnt within 5 years counts in full for them, falling to 70% by 20 years. That is then set against the species' typical walk, as for land shape, capped at 1.5 times (judgement calls). Outside parks, a walk with no fire mapped stays unknown. The other preferences stay in the data for a recheck as records grow. The rest of the 41 have too few records to test.

## Bush around the walk (27 Dec 2026)

Lucas saw Duck River track, a strip of park in the suburbs, first by day, and asked for how much real bush there is at a site to count before scoring it.

- **Measure.** `scripts/spot-habitat/cover.py` stores for every walk option `bushCover`: the share of land within 500 m, 1 km and 2 km of the line that is bush (ESA WorldCover 2021 tree, shrub, wetland or mangrove with under 10% built-up pixels within about 100 m), and `bushBeside`: the share within 30 m and 100 m of the line that is real bush (mapped native vegetation on public land, minus Sydney Metro vegetation v3.1 polygons recorded as parkland with an open understorey, urban, rural, weedy, or cleared or disturbed over most of the polygon; fire and old regrowth never count as damage). Judgement calls: the 10% and 100 m, and which condition classes count as not bush. Gibberagong has 93% bush within 1 km and 73% beside the trail; Duck River had 12% and 22%.
- **Test.** For each species, records within 300 m of a walk (iNaturalist, research grade, accuracy 300 m or better) were fitted against the walk's effort (observer-days, logged) and its bush share, fitted before 2022 and tested from 2022. Bush within 1 km predicted later records best (held-out log likelihood gain +80 over effort alone, 25 of 35 species better); bush beside the trail did worse (30 m: -43, records cluster at open trail edges), so the score uses 1 km. The beside-the-trail share is stored for spot checks.
- **Score.** `scripts/fit-bush-cover/fit.py` keeps species with a positive slope whose held-out test gained: 31 of 43 (`bush` in species-profiles: slope halved, capped at 6; ref = median share where recorded). `coverShare()` in `src/spot-habitat.js` multiplies search time by exp(slope x (share - ref)), never above 1, never below 0.1. Species recorded more in built-up places (Water Dragon, Eastern Water Skink, Blue-tongue, Striped Marsh Frog) get nothing: those records follow people, so built-up walks are never lifted.
- **Big bush first (1 Jan 2027).** The score out of 100 is also multiplied by the natural land within 3 km, cut-off pieces counting half (`natural3000`, `joined3000`, `bigBush()`): docs/research/scoring-model.md.
- **Not covered.** Mown parkland outside the Sydney Metro map can still read as bush beside the trail. The fit uses Sydney walks only.

## Repeat finds show water the map missed (27 Dec 2026)

Lucas found a Wallum Rocket Frog on the West Head Rd night walk, where no water is mapped beside the road, so the frog's water cut held it to 5% although 8 separate visits had found it within 300 m of the walk. Maps miss roadside drains, soaks and seeps. Now a water species with 2 or more such visits keeps at least 1 - (1 - lift)^visits of its water share (`waterAfterVisits()` in `src/spot-habitat.js`, lift per visit from fidelity.js). Held out on Sydney walks (visits before 2021, records from 2023): frogs with 2 or more earlier visits were recorded again at 82% of walks with almost no mapped water beside the trail and 87% with plenty; after 1 visit, 37% against 68%, so a single find does not count. Only the water cut changes: own habitat, land shape and bush around stay, so busy walks are not lifted by their records. West Head Rd tonight: Wallum Rocket Frog 5% to 20%, frogs 52% to 80%.

## Known pollution, beside and upstream (27 Dec 2026)

Lucas asked for pollution warnings and checks to be part of the spot checks. Until now the app only had street runoff (built-up share) and the creek tests councils publish.

- **Sources**, all NSW EPA, read weekly by `.github/workflows/pollution.yml`: [contaminated sites notified to the EPA](https://www.epa.nsw.gov.au/Your-environment/Contaminated-land/notified-and-regulated-contaminated-land/list-of-notified-sites) (2,012 on the day; only those still regulated, under order or under ongoing maintenance are used), [environment protection licences](https://data.nsw.gov.au/data/dataset/epa-epl-premises-boundaries) (2,129; only sewage treatment, landfill, mines, discharge to water, livestock and abattoirs) and the [PFAS investigation sites](https://www.epa.nsw.gov.au/Your-environment/Chemicals/PFAS-in-NSW/nsw-government-pfas-investigation-program) (52).
- **Method** (`scripts/spot-habitat/pollution.py`): each source is put on the creek beside it and followed downstream along NSW HydroLine. It counts when that creek then runs within 100 m of the walk, or when the walk passes within 100 m of the site. Distances per kind (`KINDS`) are judgement calls. The one measured example: Clarence Colliery's discharge stayed harmful more than 20 km down the Wollangambe River ([Western Sydney University, 2022](https://www.westernsydney.edu.au/news-centre/stories/2022/opinion-the-stunning-recovery-of-a-heavily-polluted-river-in-the-heart-of-the-blue-mountains-world-heritage-area)).
- **First run**: 431 spots checked, 24 have a listed source, 13 of them close enough to warn.
- **The licence layer's LocationName is wrong on many rows** (Myuna Colliery appears as "Australian Pet Brands"). The operator, suburb, activity and boundary agree with each other, so only those are used.
- **PFAS sites are listed, not warned about.** At Lake Toolooma the EPA says swimming is safe but not to eat the bass; at Westleigh it found low levels and closed the investigation.
- **Score.** Only the existing clean-water rule changed: a small creek below a listed source (PFAS left out) counts as not clean for Red-crowned Toadlet and Giant Burrowing Frog. Today that changes no spot, because the affected walks still have a clean side creek or were already held.
- **Everything else is left alone, on purpose.** Striped Marsh Frog tadpoles grew faster in treated sewage, with changes to the liver ([2016](https://www.pubmed.gov/26991752/)), and 40 to 55% died in stronger mixes of water from one of two coal mine dams ([Lanctot et al. 2016](https://researchers.mq.edu.au/en/publications/behaviour-development-and-metal-accumulation-in-striped-marsh-fro/)). Turtles at a PFAS-contaminated site in Queensland had few young ([CSIRO 2024](https://www.csiro.au/en/news/All/News/2024/November/CSIRO-DETSI-uncover-health-impacts-of-forever-chemicals-on-freshwater-turtles)). None of these gives a number for a creek some way below a listed site, so using one would be a guess.
- **Not covered**: piped drains, sewer overflows, spills, and mines or works over 3 square km, because the map shows the whole lease and not where water leaves it. Spills are added by hand to a spot's hazards. NPWS alerts about polluted water are now kept whatever type they are filed under (`scripts/park-alerts.mjs`).
- **Sources that refuse automated visits**: SEED downloads and WaterNSW algae alerts. Not used.
