# Area finder

Finds possible walks and road cruises around any point in Australia from public maps,
with no AI. Every result is **unchecked**: the maps say it can be done, nobody
has looked. Results are written to a file, never into `records/`.

```
python3 -I scripts/habitat/region.py tiles -31.28 149.0 17 > tiles.txt
python3 -I scripts/habitat/region.py build data/habitat-zones.json habitat --forests $(cat tiles.txt)
python3 -I scripts/areas/find.py --cache cache -- -31.28 149.0 17 habitat out.json
```

(Skip the first two lines within 100 km of Wahroonga: the `habitat-data`
release already has those tiles.) Needs numpy, pyarrow, rasterio, shapely.

## How it works

1. **Tracks and roads** from OpenStreetMap (Overture Maps). A start is where a
   track on public land meets a road a car can reach. A gate on an ordinary road
   is marked, never a reason to leave a place out: it may lock a car in at night,
   so the page needs the big warning. A gate on a track, or signed private, stops
   the car. Starts on main roads count only with a mapped car park.
   Trails and bush roads that only government, park or fire trail maps have are
   joined on (`scripts/trails/extra.py`, fetched by `scripts/trails/get.sh`). A walk
   that uses one says so in `notOnOsm`, with the map it came from.
   Those nobody has seen on a photo yet (`trust: medium`) count half when walks are picked: on aerial photos
   about half of 59 near Sydney still showed (28 Dec 2026), so a person looks first.
2. **Public land**: NPWS land, State Forests, land zoned RE1, Crown land that is
   not leased, licensed or fenced in, and road reserves. More than 60 m in total
   on anything else drops the walk in a strict search; the shortlist allows 500 m and says so. Council bushland zoned C2 but not Crown is
   missed, because no public layer shows who owns it.
3. **No entry**: WaterNSW Schedule 1 Special and Controlled Areas, nature
   reserves, military land, the parks in `config.json`, and tracks whose names say
   canyon, climb, private, closed or similar. A public track that leads to an
   Aboriginal site is not ruled out; `mark_houses.py` notes a walk that goes inside
   a declared Aboriginal Place, so the full check can look.
   Outside NSW the land, tracks, creeks and closed areas come from that state's
   own maps (`scripts/states`); a named track up to 50 m outside public land is
   kept there with a note, because old land boundaries can be that far out.
4. **Best walk per start**: up to 2.5 km each way, picked for the most good
   habitat. Sightings are not used: they follow people, not animals.
5. **Houses**: a walk must not run beside houses and should start near wide
   bush. Track beside houses is worth less, a clear walk always beats one that is
   not from the same start, and starts close to the bush are taken first. The
   search uses a quick form of `scripts/feasibility/houses.py` with tighter
   limits, because it reads about 7 points low. `mark_houses.py` then runs the exact
   measure on the finished list and marks what fails. Nothing is dropped for it. Anything in
   a no-entry catchment (`scripts/feasibility/protected.py`) is taken out there. That map of catchments
   covers WaterNSW only: Hunter Water's closed areas have to be checked by hand.
6. **Limits**: the same ones as `src/feasibility.js` (a unit test keeps them
   equal), plus height data for climb and steep ground 40 m to each side, and
   mapped cliff lines.
7. **Cruises**: 2 to 15 km stretches of named public road with habitat on both
   sides for at least half the way. Short gaps are fine. A stretch ends at a
   gate that stops cars or a no-entry area: only road a car can reach from the main road
   network counts. Main roads (trunk, primary) and anything signed 90 km/h or
   more are out. Secondary roads stay in, lower in the rank, with traffic listed
   as something to check. Forest tracks count only inside State Forests. A mapped
   place to stop lifts the rank but is not required, because rural pull-offs are
   rarely mapped. The first version (3 km unbroken, mapped car park, no secondary
   roads) found 10 cruises in the whole 100 km area and missed most live ones.

   Bush on private land counts beside a public road (`private-bush`, worth less),
   because far from the coast nearly all land is large properties. Three or more
   homes a kilometre rules that out: it is then an acreage suburb.

All limits in `config.json` are judgement calls.

## Shortlist for a whole region

`.github/workflows/area-shortlist.yml` (Actions > Area shortlist) runs this over
everything within a radius of one or more centres (or a ring, such as
`100-200`, for only what lies between the two distances) and leaves one ranked list as
the run's `shortlist` artifact (kept 7 days). To change only the finder's rules,
give `tiles_run` an earlier run's id and it reuses those habitat tiles. It uses `--shortlist`, which keeps walks a
person can settle and says in `check` what to settle: council land zoned C1 or
C2, nature reserves, starts on fast roads. Closing hours never drop a walk.
A gap in the maps never costs a place anything: no mapped car park means "confirm
which street", and a track on OpenStreetMap counts as a track. Named council
reserves come from OpenStreetMap (`reserves.py`) and count as public land.
<<<<<<< HEAD
Since 29 Dec 2026 only hardly any real bush, or closed right now, keeps a walk
out (Lucas), so short walks (150 m each way), cliffs, steep climbs, houses, main
roads, unshown land owners and up to 500 m over a private lot are kept too. Each
costs rank and is said in `check` (`NOTES` in `shortlist.py`). No-entry areas are
still not searched: look for real access by hand and ask Lucas. The rank in
=======
Cliffs and steep ground are marked for the red warning, never dropped. Private land and no-entry areas are not searched. The rank in
>>>>>>> origin/main
`shortlist.py` is a judgement call. The app never reads the list.

The `places` part of the result is a coverage check: every named park, forest and
reserve with 150 m or more of mapped track, marked live, listed, put back or left
out. Only the reasons in `REAL` (`shortlist.py`) leave a place out, and `ASK` marks it waiting for a person. Any other
reason is a fault in the search, so the place goes on the list as kind `place`.

`second_names.py` checks that list against a second source: about 10,000 parks
named on the NSW government map. Ones OpenStreetMap does not name go through the
same test, and named reserves with no mapped track are listed as waiting: look on other maps.

Last, `terrain.py rank` measures the lie of the land beside every walk and cruise
with the same script as every spot's check (`scripts/spot-habitat/trailwater.py`,
NSW 5 m ground model): water right beside the line (small streams count more than
rivers), unmapped gullies and dips that hold water after rain, rock faces, ridges,
sunny north slopes and flat ground. Each place gets a fit from 0 to 10 for frogs,
night snakes, geckos and rock lizards, and day reptiles, lists in `suits` the
ones it fits well, and goes up the rank by up to 2.5 for its best fit and a little
for its second. So creek and gully walks rise, and so do rock and ridge walks: no
one kind of walk takes over. Where the ground model was read coarse (10 or 20 m)
the place says so in `check`. It also measures real bush within 30 and 100 m either side (`scripts/spot-habitat/cover.py`), and a place that fails the bush rule (`scripts/feasibility/bush-rule.json`, the same one every live walk must pass) drops 4 rank points and says why in `check`. The weights are judgement calls, in `terrain.py`.
`terrain.py compare` does the same for the legs one spot could take, to pick the
route that follows the creek, gully, rock or ridge best. Needs pysheds and
HABITAT_DIR (see `scripts/spot-habitat/water.py`).

Three more scripts, run by hand on the finished list. None of them changes which
places are found or how they rank.

- `export.py` writes the CSV files a checker reads, with the coverage check.
- `records.py` lists reserves that rank low or were left out although many
  reptile and frog species are recorded inside them, so a person looks again.
  Few records means unknown, never a mark down.
- `species_fit.py` shows which places suit any species in the app, from the
  habitat its profile says it needs. Threatened species stay at reserve level.

`extend.py` lists spots already in the app that a trail missing from OpenStreetMap could make bigger: `loop` (it meets the
walk in two places), `joins` (in one) or `near` (within 250 m, so look for a track between them). The Area shortlist run
does it too and puts `extend.json` in `shortlist-early`. `sameName` means it may be the
walk itself on another map: compare the two before adding it. Add such a trail to the spot as a longer loop or another route
option, not as a new spot.

`published.py` reads the walk pages National Parks publishes into
`published.json` (facts and links only). `shortlist.py publish` marks those
walks, moves them up, and lists the published walks the finder missed.

## The whole country: how much has been looked at

No area is a standard for another and there is no number of spots to reach (Lucas, 28 Dec 2026). An area is done when all
its reachable good bush has been looked at, and every place found is live or left out for one of the two allowed reasons (not enough bush, closed now).

1. `screen.py measure <squares.json>` reads the public land and OpenStreetMap roads and tracks of all of Australia in
   0.5 degree squares (about 50 km), to choose where to run the finder next.
2. The Area shortlist workflow runs on those centres. Its `shortlist-early` artifact comes about 10 minutes before the
   full `shortlist`, without the land shapes. `tiles_run` reuses an earlier run's habitat tiles.
3. `export.py <shortlist-ranked.json> <outPrefix>` writes the private working files. `-trails-not-listed` and
   `-roads-not-listed` hold named tracks and quiet roads the search saw but made no spot from: read those as well.
4. Whoever checks a place writes what came of it in a private CSV, one per thread. The columns and the allowed reasons are
   at the top of `progress.py`.
5. `progress.py` puts these together: for each square, how much track in bush has been looked at, is waiting, or has no
   walk on it yet. `queries.csv` lists decisions with a reason that doesn't count.

The lists and decisions stay out of this repo and out of the app. A place goes in only after the full checks.

## Trial, 25 Dec 2026

17 km around each point (a square 34 km across), after the habitat tiles exist.

| Area | Walks | Cruises | Habitat tiles | Finder |
|---|---|---|---|---|
| Mount Wilson | 37 | 3 | already built | 32 s first run |
| Warrumbungles | 8 | 0 | 63 s | 10 s |
| Dorrigo | 22 | 1 | up to 3 min | 26 s |
| Batemans Bay | 111 | 1 | up to 3 min | 32 s |

Against the 25 hand-checked Mount Wilson spots it found 10 (half the route or
more in common). The rest were mostly left out on purpose: starts on an 80 km/h
road, canyon tracks, steep edges, or land with no public proof of ownership.

16 of its other walks there were looked at on aerial photos. 3 were dropped by
rules added afterwards. Of the 13 left, 5 looked good, 4 were unclear and 4 were
wrong. All 4 wrong ones came down to where the car stops or steep rock country.
So a mapped start is not proof of a place to park, even when rated `strong`.

Outside greater Sydney nothing has been checked by eye: the government aerials
have no close-up detail there. State Forests also bring mountain bike trails (Mogo) and
logging tracks, and may be shut for logging. Check that before any goes live.

## Sharing a big list out

`python3 -I scripts/areas/areas.py <shortlist-ranked.json> scripts/areas/ring-areas.json <outDir>` splits a list
into areas of similar size (nearest centre in `ring-areas.json`). Each gets a check order: the best walk and best
cruise of every 20 km square first, official walks ahead of others, walks that fail the house rule last. `needs.json`
says what each area needs before a spot there can go live: scoring regions, habitat tiles (as circles for the
Habitat data workflow) and recorded species with no Intel profile. Closed areas no map layer covers are listed by
hand under `closed` as rough boxes; places inside one carry a warning, not a verdict.
