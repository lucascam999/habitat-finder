# Candidate finder

Finds possible spots from public data with no AI, habitat first. Runs weekly
(`.github/workflows/candidates.yml`); each run scans the next ring out from
home (`config.json`, progress in `state.json`). Results go into
`data/candidates.json` as `unverified`: a private shortlist, never shown in
the app, until a person or the AI sweep checks them with the full spot method.

## Walking tracks

Every named fire trail and path (NSW Transport Theme, functionhierarchy 8 and
9). Kept when it is 600 m or longer, at least 35% of points along it fall in a
good habitat zone, its middle is in an NPWS park or on mapped public bushland,
the land about 300 m in from the trailhead is public too, and it starts within
120 m of a public road.

Closing hours never rule a walk out (Lucas, 22 Dec: "as long as there's
physical access"). A walk in a park that closes at night gets tenure kind
`npws-closes-at-night` and an `hoursNote` disclaimer with the closing times
and closure type; a park with no access record yet gets `npws-hours-unknown`.
Private land, names already rejected (config `rejectNames`) and safety closures
stay out. Run stats count `privateLand` separately, plus `keptClosesAtNight` and
`keptHoursUnknown`.

## Bush gaps

Each run also flags 4 km cells in the ring that are at least half bush
(mapped bushland or a good habitat zone) with no spot or candidate within
`gapKm` (2.5 km). They are listed in `state.json` under `bushGaps`, furthest
from anything first, as places for the next sweep to look.

## Cruise roads

What makes a road good for cruising (Lucas, 21 Dec: "a lot of good habitat
either side"). These are judgement calls built from the cruise spots that
already work (West Head Rd, Bobbin Head Rd, McCarrs Creek Rd). Each one stands
for something a cruiser needs:

1. **Bush on both sides.** Snakes and frogs cross from habitat to habitat. A
   road with bush on one side only, or houses on both, has few crossings.
   Points 80 m either side of the road are checked every 200 m; a point counts
   when it falls in a habitat zone. The share of places where BOTH sides are
   bush is most of the score.
2. **A long unbroken stretch.** One slow pass needs at least 2 km of bush in a
   row; 4 km or more scores full.
3. **Creeks, gullies and soaks.** Frogs and many snakes concentrate where a
   road crosses wet ground, so wet-forest-gully and wetland-creek zones beside
   the road add a little.
4. **Quiet at night.** Motorways and highways (functionhierarchy 1 and 2) are
   left out: heavy traffic, no way to drive slowly, nowhere to stop. Classes 3
   and 4 stay in, because the best park roads (Bobbin Head Rd, Ku-ring-gai
   Chase Rd, McCarrs Creek Rd) are class 3; local roads (5 to 7) get a small
   bonus for being quieter.
5. **Legal at night.** The road may run through a park only if that park's
   access record allows road cruising (`roadCruiseLegal`), which covers public
   through-roads in parks that close at night (Lucas, 22 Dec: being in a
   national park is fine as long as no gate locks the road). Known gated
   stretches are in config `excludeAreas`. Every road is written with
   `roadGate.status` "unconfirmed": a person checks whether a gate locks it.
   A gated road becomes a spot only with `openHoursOnly`, usable while the gate
   is open, never suggested after it locks.
6. **Records barely count.** People log animals near houses, roads and trails,
   so any iNaturalist record nearby adds half a point at most, scaled by
   habitat. How many or how recent never matters (Lucas, 25 Dec 2026).

Not checked by the script, left for the verifier: safe places to pull over,
the speed limit, sight lines, and whether stopping is allowed. NSW rules:
fitted driving lamps are legal; spotlights only when stopped and parked
legally.
