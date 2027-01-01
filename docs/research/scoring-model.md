# Scoring model v2: the chance of finding each species tonight

Written 19 Dec 2026 by the scoring thread. Replaces the Muse factor-points model (audit in the project brief, section 4). Every number below traces to a record in [`data/evidence.json`](../../data/evidence.json), to Sydney iNaturalist data analysed here, or is marked **judgement call**. Lucas's walk logs then correct the numbers over time.

## Why a new model

The Muse model added up points for weather factors and multiplied by a habitat score. That gives a number, but not a meaning: a 9.1 on the STEP Track night did not say what Lucas could expect, and the three logged walks ran opposite to the scores. It also could not learn, because a points total cannot be checked against a blank night.

The new model predicts something that can be checked: **the chance of finding each target species on this walk tonight**. Each walk log then says, species by species, whether the guess was too high or too low.

## The formula

For species *s* at a spot on a night:

> **P(find s) = presence x (1 - (1 - p2) ^ (season x weather x hours / 2))**

| Part | Meaning | Where it comes from |
|---|---|---|
| presence | Chance *s* lives in the habitat the walk covers | How well the habitat suits *s* across the region; see "Habitat decides, sightings inform" |
| p2 | Chance of finding *s* in 2 hours of searching on a perfect night where it lives | Sydney iNaturalist "herp nights", then walk logs |
| season | How active *s* is on this date, 0 to 1 | Sydney iNaturalist records corrected for observer effort, plus calling records for frogs |
| weather | Tonight's conditions, 0 to 1 | Curves in [`data/scoring-model.json`](../../data/scoring-model.json), each citing evidence |
| hours | Search time | Default 2 hours (8 to 10pm) |

This is the standard occupancy idea: recording a species needs it to be there and to be detected, and a blank does not mean absent ([MacKenzie et al. 2002](https://doi.org/10.1890/0012-9658(2002)083[2248:ESORWD]2.0.CO;2)). The exponent form treats search effort as exposure: if each hour carries the same small chance, chances compound, and more animals or more activity act like more exposure ([Royle and Nichols 2003](https://www.uvm.edu/~tdonovan/Occupancy%20Exercises/Exercise7/RoyleNichols2003.pdf)). So 4 hours on a half-good night equals 2 hours on a perfect one.

Weather and season multiply, as in a log-link count model of night transects ([Lardner et al. 2015](https://www.usgs.gov/publications/detection-rates-geckos-visual-surveys-turning-confounding-variables-useful-knowledge)). Each multiplier is at most 1, so **tonight can never beat the spot's best-day chance** (Lucas's rule, now true by construction rather than by a cap).

### From species to the headline

- **Group chance** (frogs, nocturnal snakes, geckos, dusk): the chance of at least one of the group's targets, 1 - product of (1 - P). Species are treated as independent, a **judgement call**.
- **Night headline**: the chance of at least one night target. Day reptiles are never in it (Lucas's rule); they have a day score of their own (see "Day").
- **Expected finds**: the sum of the species chances, which is the average number of target species a walk like this turns up.
- **Best-day potential**: the same sum with season and weather at 1. It depends only on habitat, records and effort.
- **Target mode**: any one species' chance, for lifers (Bandy-bandy, Golden-crowned Snake, Diamond Python).

## Presence

*Replaced on 25 Dec 2026 by "Habitat decides, sightings inform" below. Kept as history.*

1. **Habitat use** from the best zone likelihood the spot lists for the species: likely 0.9, possible 0.6, occasional 0.3. **Judgement call**: these labels are relative suitability, not probabilities ([Phillips and Elith 2013](https://doi.org/10.1890/12-1520.1) make the same point), so the calibration step is what turns them into real numbers.
2. **Local records** (iNaturalist research grade, spot radius), fetched live on every load:
   - a record in the last 90 days: presence at least 0.9 (recent records outweigh totals);
   - an older record: habitat use stands;
   - threatened species: iNaturalist obscures their locations, so no local record is expected and habitat use stands;
   - no record: every herp record nearby was a chance to log the species. With *n* nearby herp records and the species making up a share *q* of herp records region-wide, the chance it is present yet unrecorded falls as (1 - q)^n. Bayes from an even prior gives the landscape chance. This is the target-group idea of [Phillips et al. 2009](https://www.whoi.edu/cms/files/Phillips_EcolApp_2009_53454.pdf), applied to absences. It is gentle on purpose: a rare snake with no records near a busy track only drops a little.
3. Record density is never used as abundance (Lucas's rule: it is observer bias).

## Base find rate p2

From all Sydney herp records on iNaturalist, a **herp night** is one observer, one evening, one 2 km cell, with 2 or more herp records after 6pm. In cells where a species has ever been recorded, p2 starts as the share of herp nights that logged it. This undercounts: people skip common frogs and some nights are short, so each group has a floor (**judgement call**): common frogs 0.5, because frogs are mostly heard and iNaturalist undercounts calls (one night search found an occupied frog site 70% of the time in [Heard et al. 2006](https://doi.org/10.1071/WR04080)); rarer frogs 0.15; geckos 0.1; snakes 0.03, the bottom of the 3 to 46% per-visit snake detection range in [Durso et al. 2011](https://sites.google.com/view/ugasrelpublications/reprints/3178). Dusk species use late-afternoon visits (3 to 8pm) instead of nights, floor 0.1. Then walk logs take over (below).

### The part of a walk beside houses (26 Dec 2026)

Lucas saw walks that ran along back fences and still scored as if every metre was good bush. Search time now counts only where the bush is. `scripts/feasibility/houses.py` measures the share of each walk with houses close by (homes within 50 m, or a strip squeezed between them), and for bush species

    base rate = 1 - (1 - p2) ^ (share of the main walk away from houses)

which is the same as searching for that much less time. A walk that is 20% beside houses gives 1 h 36 min of the 2 hours. Species whose own profile cites a source finding them in gardens, suburbs or on houses (`gardens` in `data/species-profiles.json`, such as Striped Marsh Frog, Peron's Tree Frog and Diamond Python) keep the full time. It is the same rule for every walk, and drives are not changed.

Judgement calls: that a stretch beside houses is worth nothing for the other species (some of it will be worth a little), and the 50 m. No source gives a find rate by distance from houses for these animals.

## Season and hour

For each species, records per month divided by all-taxa records per month in the same Sydney box. Dividing by everyone's records removes general observer effort (more people out in summer, iNaturalist growing). Smoothed across neighbouring months, and blended with the group's pooled curve when records are few (weight n / (n + 60)). Frogs with calling records in [Lemckert and Mahony 2008](https://www.herpconbio.org/Volume_3/Issue_1/Lemckert_Mahony_2008.pdf) average the two curves. This counts season once (audit fix 2) and per species, as the research thread recommended.

The same method by local hour gives each species' best hours. Effort-corrected Sydney records put nocturnal snakes and geckos at 8 to 10pm, which backs the 8 to 11pm walk window.

## Weather curves

Each group has piecewise curves from an input to a multiplier, with the evidence and reasoning stored beside it in `data/scoring-model.json`. The curves were first drawn from the literature, then checked against ten years of Sydney data: `scripts/fit-weather.mjs` matched 2,724 evenings of iNaturalist night records (3,672 frog, 599 nocturnal snake, 999 gecko, across 137 species) to Open-Meteo historical weather, with season and observer effort held constant ([`weather-fit.json`](weather-fit.json)). Where the Sydney data clearly disagreed with a borrowed rule, the data won and the conflict is written into the factor's note.

| Group | Inputs | What the Sydney data changed |
|---|---|---|
| Frogs | Evening temperature, 72 h rain, humidity, 10-day warmth, heavy rain during the walk, wind, moon | 72 h rain matters more than the old cap (dry spell about 0.5 of a soaking); humid nights clearly better; 10-day warmth added nothing beyond tonight's temperature, so it only flags real cold spells; light rain during the walk did not hurt |
| Nocturnal snakes | Evening temperature, rain during the search, moon | Temperature keeps paying up to 24 C (0.22 at 18 to 20 C, 0.62 at 22 to 24 C), so 18 C is a floor, not the sweet spot. No gain after rain and no humidity effect once temperature is counted, so both were dropped despite the NSW guide (conflict noted). Rain during the evening cuts records hard |
| Geckos | Evening temperature, wind, humidity, moon | Same steady rise with temperature to 24 C; humidity effect not seen in Sydney, kept small; moon kept at 20% at most from Lardner et al. (Sydney data mixed) |
| Day reptiles (id `dusk`) | Temperature, time of day, cloud, rain, wind over the best 3 daylight hours | Fitted on daylight records 26 Dec 2026, see "Day" |

How this answers the six audit fixes:

1. **Gust veto**: every group vetoes gusts over 40 km/h anywhere in its own window (the 15 Dec 52 km/h night is now a veto).
2. **Season once**: per-species season curve only, no gate. The weather fit also holds season constant, so weather effects are not season in disguise.
3. **Rain in amounts**: rain curves run on millimetres (72 h total, and the wettest hour of the walk).
4. **Frog weights from evidence**: season carries the most (per species), then temperature, then 72 h rain and humidity, as Thompson et al. 2022 rank them and the Sydney data confirms.
5. **Snake temperature**: built on air temperature from Sydney records, with 18 C (NSW guide) as the point below which a night is poor.
6. **Moon**: computed for each hour of the walk at the spot (phase, height above the horizon, cloud), and only a small negative: at most 10%, or 20% for geckos (Lardner et al. 2015 and the Sydney data agree).

Humidity is never a gate, and pressure is not used.

### Species guilds (21 Dec 2026)

Lucas asked whether each species is scored on its own conditions, starting with burrowing frogs after heavy rain. Frogs in one group do not all respond to rain the same way, so a group can now hold guilds: species that share a weather response different from their group's. A guild factor replaces the group factor with the same key (or is added), and group vetoes still apply, so a guild can never lift a spot above its best day.

Sized by `scripts/fit-guilds.mjs` (results in `docs/research/guild-fit.json`): each guild's share of Sydney night frog records by recent rain, after season and year trend, multiplied by the frog group's own rain curve.

| Guild | Species | Rain response used | Dry night vs after heavy rain |
|---|---|---|---|
| Burrowing frogs | Giant Burrowing Frog, banjo frogs, Ornate Burrowing Frog | Group 3-day rain curve plus a new 24-hour rain factor, full from 5 mm (Penman et al. 2006) | about 0.28 vs 1, so 3.6x |
| Toadlets | Pseudophryne and Uperoleia toadlets | Own 3-day rain curve | 0.15 vs 1, so 6.7x |
| Froglets and marsh frogs | Common Eastern Froglet, Striped and Spotted Marsh Frog | Own 3-day rain curve | 0.25 vs 1, so 4x |
| Tree frogs | Peron's, Eastern Dwarf, Leaf-green, Green, Screaming, Verreaux's | Own 3-day rain curve, nearly flat | 0.8 vs 1 |
| Everything else | Stream frogs, bell frog and the rest | Frog group curve | 0.5 vs 1, so 2x |

Since 28 Dec 2026 five frogs have their own temperature and rain curves from FrogID (Striped Marsh, Peron's, Leaf Green, Green, Verreaux's), and frog seasons average in FrogID's calendar: [`frogid-data.md`](frogid-data.md).

Judgement calls: banjo and Ornate Burrowing frogs share the Giant Burrowing Frog curve (too few records to fit alone); Uperoleia share the Pseudophryne-led toadlet curve; heavy-rain bins for burrowing frogs had wide intervals, so the curve follows the tracking study and stays full above 5 mm. Next: snakes and geckos by species once enough records exist (the group fits found no rain effect for snakes).

Golden-crowned Snake (21 Dec, after Lucas asked why it scored so low on a 19 C night): `scripts/fit-guilds.mjs --group snakes` found its share of night snake records 1.7 to 4.4 times higher on 16 to 22 C evenings than on 24 C ones, so it now has its own temperature curve (0.75 at 20 C, full from 21.5 C, versus the group's 0.33 and 0.51). Death adders, marsh snakes and blind snakes pooled leaned the other way, towards hot nights; not changed yet (116 records across three species).

## Road cruises (24 Dec 2026)

Lucas asked why the Bobbin Head cruise showed about 89% for frogs. The find rates are for searching on foot, and cruises used them unchanged. Each group now has a `cruise` block in `data/scoring-model.json`: the find rate per hour from a slow car against on foot. It applies only at spots whose one method is a road cruise, to tonight's chance and the best-day chance alike.

| Group | From a car, against on foot | Exceptions |
|---|---|---|
| Frogs | 0.15 | Big roaming ground frogs 1, medium ground frogs 0.3 |
| Snakes | 1.5 | Tree snakes and tiny snakes 1, Broad-headed Snake 0.3 |
| Geckos | 0.15 | Ground geckos 0.4 |
| Dusk reptiles | 0.2 | Snakes, monitors, large lizards, legless lizards and turtles 1 |

The direction for frogs comes from the national frog survey guidelines (road drives suit big mobile frogs and miss tree frogs and small ones) and for snakes from five overseas studies, listed below. **Every size is an estimate**: no Australian study found compares driving with walking per hour. Lucas's logged cruises carry the rate, so a blank drive counts less against a species a car rarely finds.

### Are cruises scored too low against walks? (checked 26 Dec 2026)

Walks and cruises now share one top list, and no cruise made the top 10 near Sydney that day. The scores were checked and left alone.

- **For snakes, cruises already lead.** All spots 20 km away, made-up nights: with 24 C, humid and 8 mm of rain in 3 days, the best cruise has a 17% chance of a snake in 2 hours and the best walk 13%. Cruises fill 8 of the top 10 for snakes on that night, 5 on a warm dry night and 10 on a mild damp one.
- **For everything, walks lead because of frogs.** Most frogs are found by call at water, which a car drives past. On the same humid night the best cruise is 15th (4.0 against 5.6), on a hot dry night 7th (4.3 against 5.0), and after 30 mm of rain 42nd.
- **The one number that decides it is the snake rate, 1.5.** At 3, cruises would take 5 to 7 of the top 10 on every one of those nights. So the studies that measured both were looked for and read in part (26 Dec 2026, first found by Claude Duet, then each checked):

| Study | By car, snakes an hour | On foot | Car against foot |
|---|---|---|---|
| [Outeiral 2005](https://tede2.pucrs.br/tede2/bitstream/tede/300/1/397522.pdf), hills, southern Brazil | 0.067 (29 snakes) | 0.038 (80) | 1.8 |
| [Flesch et al. 2007](https://pubs.usgs.gov/of/2007/1296/of2007-1296.pdf), desert, Arizona | 0.56 (22) | 0.26 or 0.50 | 1.1 to 2.5 |
| [Hartmann et al. 2009](https://labvert.ib.usp.br/snake-assemblage-picinguaba.pdf), rainforest, Brazil | 0.3 to 0.4 | 0.11 | about 3 (up to 3.6) |
| [Persons et al. 2006](https://npshistory.com/publications/manz/ofr-2006-1232.pdf), desert, California (read in full 30 Dec 2026) | 0.050 (4, 1 dead) | 0.028 (4, all on daytime lizard counts) | 1.8 |
| [Powell et al. 2006](https://pubs.usgs.gov/of/2005/1187/of2005-1187.pdf), river canyon, New Mexico | 0.085 (3) | 0.18 (about 20) | 0.5 |

- **Why it stays at 1.5.** The rates are our sums from each study's totals. Their average (geometric, taking the middle of each range) is about 1.5, or about 2 without the river canyon. It is still an **estimate**: the counts are small, many walks were by day while most drives were at night, some road-killed snakes are in the car counts, hours are counted per person in some and not in others, and none of it is Australian.
- **Along water, walking wins.** The one river study found twice as many on foot. No separate rate is set for creek roads: it rests on 3 road snakes and on gartersnakes, which live at the water's edge.
- **Nearest Australian figure.** A drive near Alice Springs found roughly 1.3 to 1.9 snakes an hour, 91% of them alive (our sum from [McDonald 2012](https://www.researchgate.net/publication/256941629_Snakes_on_roads_An_arid_Australian_perspective): 375 snakes in 11,858 km at 40 to 60 km/h). Nobody walked there to compare. The [Australian reptile guidelines](https://www.agriculture.gov.au/sites/default/files/documents/survey-guidelines-reptiles.pdf) cite Milton 1980 as finding road transects the most efficient method, with the most variable results.
- **What would change it.** Logged drives, blank ones included, or a study of driving against walking for east coast snakes.

## How it keeps learning

1. **Every load** pulls tonight's forecast (Open-Meteo) and the last 90 days of local records (iNaturalist), and rescores every spot. So the picture changes day to day.
2. **Every week** a scheduled job reruns `scripts/refit-profiles.mjs` on the newest iNaturalist records (season, hours, base rates) and commits the result when the tests pass.
3. **Every walk log** stores the chances the model gave each target species that night. [`src/scoring/calibrate.js`](../../src/scoring/calibrate.js) fits a rate multiplier per group, then per species, by maximum a posteriori with a log-normal prior (sigma 0.35, **judgement call**), so one blank night cannot crush a rate, but a season of walks can. The Brier score (0 perfect, 0.25 a coin toss) is tracked so we can see whether the model is getting better.
4. **New evidence** goes into `data/evidence.json` and the curves cite it; a test fails if a curve cites evidence that does not exist or has no evidence without being marked a judgement call.

## Known limits

- iNaturalist records show where and when people look and what they bother to log. Effort correction removes a lot of that, not all.
- Species with few Sydney records (Tyler's Tree Frog, Small-eyed Snake, Broad-headed Snake) lean on their group curves.
- Independence between species within a group is an assumption.
- Three walk logs cannot calibrate much yet. Fitted on them anyway, the model under-predicted heard frogs (about 2.7 times too low) and was about right for snakes and dusk species; Brier score 0.117 before, 0.080 after, over 61 species-walk pairs. The multipliers move as logs come in.

## First check against Lucas's walks

Scored with the weather of each night (walk length assumed where not logged):

| Walk | Old score | New: any night target | Frogs | Snakes | Geckos | Found |
|---|---|---|---|---|---|---|
| Darri Track, 27 Nov | 7.7 | 70% | 67% | 1% | 8% | 3 frogs heard (Red-crowned Toadlets many), Broad-tailed Gecko |
| Duckhole, 10 Dec | 8.4 | 42% | 37% | 4% | 5% | Water Dragon at dusk (dusk chance 48%), 1 frog unidentified |
| STEP Track, 17 Dec | 9.1 | 75% | 70% | 6% | 10% | 4 frogs heard, no snakes or geckos |

The STEP night that felt dead scored 9.1 under the old model. The new one calls it a frog night with a 6% snake chance and 10% gecko chance, which is what happened.

## Site score (19 Dec 2026, reworked 20 Dec)

Lucas asked for an overall score that says how exciting a site is, not the highest group chance. His words (20 Dec): frogs turn up on nearly every summer walk, so a high chance of a common species should not make a high score. Uncommon or exciting species (Giant Burrowing Frog, Screaming Tree Frog), high diversity (seven frogs, several geckos) and above all snakes should. One abundant species must never carry the score. With a target species picked, rank on that species alone. The group percentages stay as they are. Code: `src/scoring/site.js`.

**Worth of a species.** novelty = log(0.05 / share) / log(0.05 / 0.001), clamped to 0.1 to 1, where share is the species' share of all Sydney herp records (data/activity-profiles.json, refreshed weekly). So a species making up 5% or more of records (Peron's Tree Frog, Water Dragon) is worth 0.1, and one at 0.1% or less is worth 1. Snakes: max(novelty, 0.6) x 5, so every snake is worth 3 to 5. Dusk-group species x 0.5 (the trip is a night trip).

Record share measures how often people meet and photograph a species, not true abundance (observer bias, see phillips-2009-target-group). That is close to what "common" means for Lucas, so it is used as is.

**Interest.** Sum over species of worth x chance in 2 hours. Summing is what rewards diversity, and a species can add at most its worth, so a sure find of a common frog adds 0.1 at most.

**Formula.** Tonight = 1 - exp(-interest tonight / 1.5). Place = the same with Best-day chances, which carry habitat and past and recent records. Trip = search hours left in a 3-hour evening after the round-trip drive (straight-line km x 1.35 at 40 km/h), capped at 2, at least 0.5, x1 easy, x0.9 moderate, x0.75 hard. score = (70% Tonight + 30% Place) x (75% + 25% Trip), floored to one decimal. A spot with no chance scores 0.

**Scale.** 1.5 puts the best verified spot on a perfect night (Bobbin Head roads, interest about 2.4 on 20 Dec) at Place 0.8, leaving room above for warm nights when the snakes are out too.

**Target species.** With a species picked in the target filter, the map ranks spots on that species' chance (rankSpots), and Tonight shows and sorts by it.

**Judgement calls, marked as such**: the novelty bounds, the x5 snake bonus, the scales, the 3-hour evening, 40 km/h and the difficulty factors. The road factor of 1.35 is a little under the about 1.4 that Boscoe, Henry and Zdeb 2012 (https://doi.org/10.1080/00330124.2011.583586) report for US driving versus straight-line distance. Only the title was checked here, so treat it as unverified.

**First results (20 Dec, a cool 19.6 C night for snakes, from northern Sydney)**: Bobbin Head roads 7.7, West Head Rd 7.2, the Duckhole 6.6, Darri 6.3. Frog-heavy spots with few rarities now sit low even with a 99% frog chance: Frog Hollow 3.6, Warriewood Wetlands 2.6. Refuge Rock is lowest at 0.3. The biggest contributors are Red-crowned Toadlet, Giant Burrowing Frog, Thick-tailed Gecko, Wallum Rocket Frog, Golden-crowned Snake and Bandy-bandy.

### Why this spot (Lucas, 26 Dec 2026)

Each spot page gives two or three reasons for its score. Since 27 Dec 2026 they sit under the grid of scores described below. `src/scoring/why.js` works them out from the score on screen every time; nothing is stored, so a change to the scores changes the words.

- **Habitat**: what is mapped along the spot's own main route and measured beside it (habitat share, creek crossings, rock walls, sandstone), how many kinds of the leading group are likely or possible there, and where its best-night potential sits among the region's spots. Better than 60% of them is a plus, below 40% a minus.
- **Weather that helps**: for the group adding most to the score, the factor furthest above its own worst value. **Weather that hurts**: each group's lowest multiplier (0.7 or less), sized by the points out of 10 that group loses to season and weather, and shown from 0.3 points. A factor only one species uses counts as no effect for the rest of its group.
- **Trip**: only when it costs 0.3 points or more, or the spot is within 10 km.
- A species or Snakes / Frogs filter looks at those animals alone. A night over a safety limit leads with the limit.

All these cut-offs are judgement calls about what is worth saying. None of them changes a score.

### Species photos on a spot page (Lucas, 29 Dec 2026)

Under the reasons are three notable species, then the three most likely, then a drop-down with the rest. No species is in both rows. `src/scoring/notable.js` picks the notable ones:

- **Notable** means snakes (not blind snakes), monitors, dragons, native geckos that are not house geckos, blue-tongues and other very large skinks, frogs with a novelty of 0.5 or more, all under 10% of the region's records, and starred targets.
- **Rare first** (Lucas, 31 Dec 2026): the best threatened animal with a chance of 1% or more always leads, unless it is on the life list. Before this, 212 of 1,482 spots had one by night, on a warm damp summer night, that the three photos left out. Being hardly recorded in a region is not enough: that also fits common frogs near its edge.
- **Order** of the rest: chance on screen x novelty (how rarely it is recorded) x the square root of how hard it is to find even where it lives. A starred target counts 1.5 times. One snake, one frog and one lizard get a place when each has at least a third of the best one's interest.
- **Life list**: a species already on it is left out while there are new ones. Always three: next come new everyday species, then ones already found. Cane toads and escapees go last.
- Chances are the real ones, so rare animals show small numbers, and under 1% is said as that.

These are judgement calls too, and change no score.

### Threatened animals known from published surveys (31 Dec 2026)

Lucas asked why the Green and Golden Bell Frog hardly showed at Sydney Olympic Park. iNaturalist hides where threatened animals are, so no rule based on records can lift one, and nothing read the published surveys in their place. It sat at a bare "occasional" and 2% on a good night.

- **Where a survey says what share of its sites held the animal**, that share is the chance it lives beside a walk there (`sitesPct` in `data/published-records.json`): 61% at Sydney Olympic Park and 65% on Kooragang Island in 2018 to 2019 ([West, Wilkinson and Hamer 2019](https://www.nespthreatenedspecies.edu.au/media/kutnmctj/1-4-1-green-and-golden-bell-frog-report_v5.pdf), Table 4, read in full). It is one figure for the whole park: it says nothing about which ponds. Sites were picked as frog ponds and the survey is from 2019, so it is an estimate. The NSW Government still calls it a resident population and released 1,000 more young frogs there in [March 2026](https://www.environment.nsw.gov.au/news/breakthrough-inoculation-trial-gives-green-and-golden-bell-frog-fighting-chance).
- **Where the animal is only listed for the park** since 2000, a walk with its habitat and ground gets 10% (`IN_PARK`, a judgement call). Before this, many such walks left it out altogether, for example the Broad-headed Snake on most Royal and all Yengo and Morton walks. Most of these stay under 1% to find.
- Any source that says it may be gone wins, unless it was found later. No habitat on the walk, no change.
- **Find rate.** The bell frog's 0.16 came from 2 km squares of shifted records, so it meant little. Survey teams found it at about 23% of occupied sites per visit of up to an hour, so 0.41 in two hours (`surveyDetection` in its profile). At Olympic Park one round of the ponds found 58% of the occupied ponds that three rounds did ([Bower et al. 2014](https://doi.org/10.1002/ece3.980)), so this is on the careful side.
- The same check found one too high: Lane Cove Valley Walk had the bell frog as "possible", from hidden records, though the park's plan says it has not been confirmed in the park. It is now occasional.
- **Not covered yet**: outside NSW the published records hold very few parks, so a known population there can still read low. Other threatened animals still have find rates from shifted records.

Code: `knownHere` in `scripts/records/park-species.mjs`, `knownAt` in `src/scoring/model.js`.

### Scores on a spot page (Lucas, 27 Dec 2026)

A grid of All animals, Frogs, Lizards and Snakes by day and after dark (`src/spot-scores.js`). A tap on a box shows its best day or night, its reasons, its most likely species, and the weather beside the ideal. Best day is the same trip in perfect weather and season.

The ideal (`src/scoring/ideal.js`) is read off the curve the score itself used, for the spot's own region: the range where the curve is within a tenth of its best, the same cut-off as the night review (a judgement call). Where some of the animals have their own curves, the table shows the set carrying the most chance at that spot. All animals after dark have no one ideal, so each kind gets its overall share of perfect weather.

**To evolve**: once Lucas's walk logs hold enough nights, check the snake bonus and scale against which trips he rates as good.

## Planner (20 Dec 2026)

The Plan tab runs the same model over the next 7 nights of the Open-Meteo forecast (the same 7-day forecast URL as tonight, so no extra requests). Local records stay at today's 90-day window for every night. Each night is ranked by the site score, a group's chance or one species' chance. Forecast skill drops with lead time, so nights 5 to 7 are rougher guides than tonight and tomorrow. Code: src/planner.js, scores.js scoreWeek.

### Target species guilds (22 Dec 2026)

Lucas's targets each got a check against Sydney iNaturalist records (evidence `inat-sydney-target-fit`, numbers in `docs/research/species-ratios.txt`). Curves are estimates: shares relative to the group, shrunk halfway towards no effect because counts are small.

| Species | Change | Main evidence |
|---|---|---|
| Giant Burrowing Frog | Own guild: Penman 2006 rain curve (5 mm in 24 h) plus a steeper warmth curve | Penman et al. 2006; share 2x at 22 C or more |
| Golden-crowned Snake | Adds humidity (likes 75% or more) and wind (drops past 20 km/h) | Share 1.3 vs 0.6; 0.35 in wind |
| Bandy-bandy | Own warmer temperature curve, dislikes very humid nights | Share 1.7 at 24 C or more |
| Death Adder | Own hot curve, drops after rain in the last 3 days | Share 2.2 at 24 C or more, 1.9 when dry |
| Thick-tailed Gecko | Own warmer curve, prefers drier air | Share 1.5 from 22 C, 1.9 below 60% |
| Lesueur's Velvet Gecko | Unchanged: no pattern beyond the gecko group | 54 records, flat |
| Diamond Python, Broad-headed Snake | Unchanged: python is most of the group curve; Broad-headed has 22 timed records, consistent with the group | Webb & Shine 1998 |

Check (in-sample, so not proof): on the best third of nights by the species' own curve, records were 1.5 to 3 times those on the worst third, against 1 to 1.3 for the group curve for Golden-crowned and Giant Burrowing Frog.

### Local species guilds (23 Dec 2026)

The 15 night species most recorded at Lucas's spots were checked the same way (log: `docs/research/species-research-log.md`). Four got their own curves: Common Eastern Froglet (cool nights count for more; Lemckert 2001), Eastern Dwarf Tree Frog (heavy rain adds nothing), Broad-tailed Gecko (cool, humid, after rain) and Eastern Stone Gecko (warm and dry; few records, judgement call). The rest matched their existing group or guild curves.

### Walks whose parking is behind a locked gate (23 Dec 2026)

Six West Head walks park inside the gate that locks at 8:30pm (`parking.insideGate`). After the gate locks, the night groups' trip part counts the walk-in from the nearest parking outside the gate in the same park: straight-line km x 1.35 for the road's bends, at 4 km/h each way, and a walk-in of 4 km or more in total makes the night one difficulty level harder. These are judgement calls. Dusk targets, searched before the gate locks, are not charged. The walks stay listed and scored. Known limit: the road walk-in is itself good herp ground (West Head Rd), which this counts only as lost time.

## Standing rule: science first, records refine (Lucas, 23 Dec 2026)

Lucas: "the scoring is not just based on where people have seen things.. that helps but that moreso just further informs and backs up the science behind where these species (what habitat, times, etc) are active more generally as well."

So each species' science (habitat, season, time of night, weather) is the base of every score, and sightings support and refine it. Before this, a spot's species list and its presence values came almost entirely from its own iNaturalist records, so quiet bush scored near zero (Long Trail ridge 0.6/10 with 10 records nearby, Gundah Ridge 1.0 with 54) while busy spots scored 5 to 6. Records counted twice: once to put a species on the list, and again in presence.

How it works now (`src/scoring/habitat-prior.js`, `presence()` in `model.js`):
- **Habitat rate.** For each habitat zone and species, the share of well-surveyed spots (100 or more herp records in the radius) with that habitat where the species has been recorded, shrunk towards 0 (Beta 0.5, 1.5). A species only counts in the zones its profile names (`species-profiles` where.zones): the science gate.
- **Species added from habitat.** A spot's zone gets every species with a habitat rate of 0.3 or more that its list lacks, at likelihood "possible". They are labelled in the app as estimates ("no record here yet, expected from its habitat and similar spots nearby"). Ones whose presence ends below 0.05 are left off.
- **Labels from few records are not held against a species.** A listed species marked "occasional" whose habitat rate is 0.3 or more counts as at least "possible", the same as an added estimate, so a record never scores lower than no record. The app says it was raised.
- **Blanks count only as far as the search behind them.** Without a local record, presence starts from the habitat rate (was an even 0.5) and is lowered by each nearby herp record that could have logged it (the existing effort update). A quiet spot keeps most of its habitat rate; a busy spot with no record of a species drops it.
- **Records still lift.** A record keeps presence at its likelihood, and a record in the last 90 days lifts it to 0.9. Threatened species' records are obscured, so blanks never lower them.

Checks (23 Dec):
- Leave one out over the 12 spots with 200 or more records: predicting which species are recorded there from the other spots' habitat rates gave AUC 0.82. Calibration: predicted 0.19 recorded 0.25, 0.40 to 0.53, 0.57 to 0.62, 0.82 to 0.93 (slightly cautious).
- Hiding all records at those 12 spots: their order stayed similar (Spearman 0.84) and they scored about 1.1 lower on average (3.8 to 2.6; quiet spots now average 3.1), so habitat alone predicts where the good spots are and records add to it. Caveat: their species lists were first built from records, so this check is not fully independent.
- Known limits: record radius is 2 km at some spots and 1 km at others; one habitat rate covers all of the Sydney basin; the 100-record and 0.3 cut-offs are judgement calls.

### Connected bush scores alike (23 Dec 2026, after Lucas asked why Long Trail, Duffys Wharf and Smiths Creek sat low among well rated spots)

Four fixes, so a spot in the same bush as its neighbours scores like them unless something real (a breeding soak, a creek) sets it apart:
- **Mapped habitat along the route counts.** A spot's habitats are its zones plus every habitat making up 10% or more of its main mapped route (`data/routes.json` habitatMix). 48 of 57 spots had route habitat missing from their zones; Long Trail runs 100% along woodland ridge but had no ridge zone.
- **Connected bush shares evidence.** A species recorded at another spot within 3 km gives a starting rate of 0.7, within 5 km 0.35. Measured: at well-surveyed spots a neighbour record within 2 to 3 km meant the species was recorded there 71 to 76% of the time, against 10 to 14% without one. The 5 km step was set at 0.35 (measured 62%) because a held-out check over-predicted at 0.6 (judgement call). Not used for threatened species.
- **Threatened species' records are ignored locally.** iNaturalist shifts obscured records by up to tens of km, so a count inside a 1 to 2 km circle says nothing about that spot. For every threatened species in `data/species.json`, local counts neither lift nor lower presence: the researched label or the habitat rate decides (`presence()` obscured branch). Before, one shifted Giant Burrowing Frog record lifted Centre Trail and Gibberagong to 0.9 while Long Trail and Duffys Wharf sat at 0.23.
- **No double discount.** The habitat rate already is a presence rate, so an added species is not multiplied by a "possible" label again. A species with a record keeps the higher of its label and its habitat rate.

Checks (23 Dec, forecast for that night): leave one out over the 12 spots with 200 or more records, AUC 0.95 (was 0.82). Calibration: predicted 0.03 recorded 0.01, 0.18 to 0.06, 0.38 to 0.22, 0.60 to 0.43, 0.76 to 0.79, so the middle is still optimistic by about 0.15. Hiding all records at those 12 spots: Spearman 0.87, mean 4.56 real against 4.61 hidden; quiet spots (under 100 records) now average 4.5, the same as busy ones.

### Habitat decides, sightings inform (25 Dec 2026)

Lucas: "sightings are always going to be concentrated around urbanisation, trails, houses, etc. this should moreso inform the type of conditions needed for the species in question rather than an actual spot to go look."

This replaces the record rules above. What was wrong: the likely, possible and occasional labels in `data/spots.json` followed record counts almost one for one (only 3 of 130 "likely" labels had fewer than 5 records nearby), one record in the last 90 days set presence to 0.9, and a record at a neighbouring spot set it to 0.7.

Now (`presence()` in `model.js`):
- **Presence is the habitat rate for the region**, the same for every spot with that habitat. The label is used only where a region has no rate yet.
- **A record within 5 km**, at the spot or a neighbour alike, only says the species lives in this bush: presence is at least 0.35. Number and age of records no longer matter.
- **No record within 5 km** can at most halve the odds, because people search the edges and not the bush.
- **Threatened species** are unchanged: local counts never move them.
- Labels in `data/spots.json` were reset from the same habitat rates, so record counts no longer hide in them.
- The candidate finder gives half a point for any record nearby, not up to 3 points for many.

Records still teach season, time of night, weather and which habitats a species uses. Check (25 Dec, 87 spots, perfect night): rank correlation between a spot's place score and its record count is -0.05 in Sydney and 0.14 in the mountains. The 0.35 and one-half are judgement calls. Known limit: habitat rates come from well-surveyed spots, which sit closer to houses than the deep bush does.

### Tidal water (24 Dec 2026, after Lucas asked whether Bobbin Head's estuary should count as frog habitat)

Frogs need fresh water to breed: most tadpoles die at a fraction of seawater salinity (kearney-2012-salinity), and the few Australian frogs known to breed in brackish water manage about 5 ppt against seawater's 35 (hopkins-2020-crinia-salinity). So:
- A zone on tidal water carries `tidal: true` (schema first). Frogs listed there count as occasional at most, except Common Eastern Froglet and Green and Golden Bell Frog (SALT_TOLERANT in model.js), and a tidal zone adds no frog estimates or habitat rate.
- Which routes touch tidal water was checked against Saline Wetlands (mangrove, saltmarsh, seagrass) in the Sydney Metro vegetation map v3.1 plus open water over 2 ha. Share of the main route within 100 m: Narrabeen Lagoon 100%, Gore Cove 67%, Gibberagong 58%, North Arm 43%, Magazine Track 24%, Smiths Creek 8%, Bobbin Head cruise 5%. Gore Cove, North Arm and Magazine Track list their frogs on fresh gully zones (Berry Creek, Scotts Creek, fern gullies), so they keep them.
- Gibberagong: frogs moved from the mangrove zone to "Cockle Creek above the tide and its side soaks" (the fresh upper creek and gullies the track climbs, 53% of the route is mapped wet forest). The 35 Eastern Dwarf Tree Frog records within 1.2 km of Bobbin Head all sit 200 to 550 m from tidal water at Mount Colah, so they come from fresh water.
- Narrabeen: the lagoon fringe is a brackish coastal lagoon, so its Striped Marsh Frog drops to occasional.
- Snakes and geckos keep their scores: Sydney's night snake targets (Golden-crowned, Bandy-bandy, Death Adder, Broad-headed) live on sandstone and eat lizards and blind snakes, not frogs.

### Forecast sources and storm warnings (24 Dec 2026)

- **Main:** Open-Meteo, one batch request for every spot, reused for 30 minutes (was 10; Open-Meteo updates about hourly). Tonight says which source and when.
- **Backup:** MET Norway Locationforecast 2.0 (api.met.no), an independent forecast (ECMWF model), free, no key, browser requests allowed (CORS checked 24 Dec), CC BY 4.0. It has no past weather, so it refreshes the hours ahead inside the last good Open-Meteo forecast (up to 48 hours old), whose past rain and temperatures stay. One request per 5 km cell at its spots' average position, 3 decimals (terms allow 4). Without an earlier Open-Meteo forecast on the phone nothing is scored. MET Norway gives no gusts here, so gusts are sustained wind times 1.6 (judgement call, overland gust factors about 1.4 to 1.8) and Tonight says so.
- **Great-night alert:** stays on Open-Meteo with 3 tries; it runs on GitHub with no earlier forecast to lean on, so a failed fetch is reported as not scored.
- **Storms:** hours when storms are likely or possible (see Storm check below) from 3pm to midnight at any spot are named on Tonight even outside the search window, with a link to the official BOM warnings. BOM's warnings feed is not pulled into the app: its terms allow personal use only, no supplying content to others and no automated extraction (bom.gov.au/copyright, checked 24 Dec), and this site is public.

### Storm check: three forecasts compared (26 Dec 2026)

Lucas: a storm was not really forecast, only a low chance, so compare sources. The app read one model (Open-Meteo's best match here is ECMWF IFS), and one hour of thunder at a spot set its night to 0.

- **Rule:** ECMWF, DWD ICON and the UK Met Office are each asked for thunder. Two or more within an hour of each other: storms likely, the safety limit applies. One alone: possible, said on Today, scores stay. If the comparison cannot be fetched, the main forecast's own thunder counts as likely.
- **Test:** 92 days (25 Sep to 25 Dec 2026) of these models from Open-Meteo against thunder reported (METAR, from the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml)) at 10 eastern Australian airports, among them Sydney, Richmond and Williamtown. Script: `docs/research/storm-check/check.py`.

| | Night, 8 to 11pm (908, 5% had thunder) | Day, 12 to 8pm (907, 14%) |
|---|---|---|
| Old rule, ECMWF alone | right 8 of 16 (50%), caught 17% of storms | 46 of 72 (64%), caught 36% |
| 2 or more agree (likely) | 19 of 36 (53%), caught 40% | 61 of 92 (66%), caught 47% |
| 1 only (possible) | 15 of 77 (19%), a further 31% | 32 of 89 (36%), a further 25% |
| None | 14 of 795 (2%) | 36 of 726 (5%) |

- So agreement is right about as often as the old rule and catches more storms. About 3 in 10 storms still come with no model showing one, so the official warnings link stays.
- **Limits:** one spring and early summer, 48 night storms, hours stitched from short-range runs, so days further ahead will do worse. Times are UTC plus 11 throughout, an hour out for Queensland and before 4 October. Two as the bar is a judgement call resting on this table.
- **Left out:** GFS, GEM and Meteo-France showed thunder on 0 to 3 days at six NSW places in the same 92 days, against 5 to 22 for the three used. MET Norway gives thunder only for the Nordics ([data model](https://api.met.no/doc/locationforecast/datamodel)), so its silence is never read as no storm, and the backup forecast no longer wipes a storm already forecast.
- **BOM:** its public forecast cannot be read by the app (terms above).

## Standing rule: Lucas's walks are a light input (Lucas, 23 Dec 2026)

Lucas: "my data will be sqeued though because im only going to go on good nights to spots i think ill find things and probably not gonna catch every species that could be there.. i wouldnt hold my data about a spot as gospel, my data again can inform some things but it does not prove or disprove a spot necessarily."

`src/scoring/calibrate.js` follows this:
- Walks only ever adjust find rates (how easily a species is found when active). They never change whether a species is at a spot (presence), so a walk with no find never marks a spot or species as absent.
- Good-night selection is partly handled because each trial carries that night's season and weather exposure, so a good night is expected to give more finds.
- Each walk counts as half a trial and the prior is tight (log-normal, sigma 0.35, was 0.7). With his 4 logged walks the frog rate is now 1.32x (it was 2.65x), geckos 1.05x, others unchanged. Judgement calls.

## What his walks teach the scores (Lucas, 24 Dec 2026)

Lucas asked for the patterns in his walks to be used in the scoring and in how each species is understood, not only shown to him. This replaces the earlier rule that patterns never change scores. The standing rule above still holds: they inform, they do not prove. [`src/scoring/learn.js`](../../src/scoring/learn.js):

- **Runs on the phone.** His logs stay there. The nightly GitHub alert only knows the walks in this repo, so its numbers can differ a little from his phone.
- **Rate.** The same calibration as above, now over the walks on his phone too, and always restarted from the published base rate (`activity-profiles.json`), so nothing learnt is counted twice. A group counts only if he was out while it was active: a walk begun after dark is not a blank for dusk reptiles.
- **Habitat.** Finds in each habitat are compared with the finds expected from the ground he covered there. Expected search is each walk's own model chance (`-log(1 - p)`) split over its habitat mix, so blank walks count as ground covered. Finds are one per species per walk, however many pins. The lift is `(8 + 0.5 x finds) / (8 + 0.5 x expected)`, held between 0.67 and 1.5. A species starts from the lift of the rest of its group. The 8, the half weight and the limits are **judgement calls**: one find moves a habitat by about 5%.
- **Where it applies.** Only the find rate at a spot, by the habitat mix of its main route. Never presence, never the season or weather curves, which stay with the 10 years of public records.
- **Labelled.** A spot's species list says "up from 8% from your walks" whenever the shown percent moves. The species page has a "From your walks" section beside the research. The patterns page shows the biggest shifts and has an off switch.
- **Stable.** Learnt once when the app opens. The same logs always give the same numbers.
- **Not circular.** When a walk is reviewed, its chances are worked out without its own finds.

## Day (Lucas, 26 Dec 2026)

Lucas asked for the Tonight page to become Today, with a Day / Night / All choice, ratings to match, and one score line over nearly the whole day. Day herping is judged on its own evidence, not on night curves turned round. Code: `src/scoring/day.js`, `scripts/fit-day-weather.mjs`, results in [`day-weather-fit.json`](day-weather-fit.json).

- **Two outings, never added.** A spot has a day score from day reptiles and a night score from frogs, geckos and night snakes. All shows the better one and says which. Day animals used to add half their worth to the night score; that is gone. From 3 hours before sunset a day outing no longer fits, so All is the night; Day can still be picked. A road behind a gate (West Head Rd) stays in All by day until one drive at cruising pace no longer fits before the time to be out by, and late in the day it is judged on the hours left rather than its best 3.
- **The group** keeps its old id `dusk`, so spot and species records did not change. It now covers sunrise to sunset.
- **Best 3 hours.** Nobody searches all day, so a day is scored on its best 3 hours in a row (a judgement call on the length, matching the night's 8 to 11pm). A 40 C day is judged on its morning.
- **The fit.** Every daylight hour in Sydney since 2016: records of day reptiles against all other records in that hour, with season and a year trend held constant. Temperature is best at 25 to 28 C (0.42 at 13 to 16 C, 0.68 at 19 to 22 C, 0.82 past 34 C). Records peak early in the afternoon. Full cloud 0.75 of clear sky. Wind over 15 km/h 0.83 to 0.88. Light rain costs little.
- **Checked on later years.** Fitted on 2016 to 2022, then tried on 2023 to 2026: the best fifth of hours had 4.5 times the record rate of the worst (goannas 19, dragons 5, big skinks 4.4, small skinks 3.7, snakes 2.4, turtles 1.7). Dusk and dawn lizards did not sort, and their guild says so.
- **Guilds.** Day snakes, monitors, big skinks, turtles, and dusk and dawn lizards have their own curves from the same fit. Dragons and small skinks use the group's.
- **Tiger snakes and heat (checked 26 Dec 2026).** [Butler et al. 2005](https://doi.org/10.1071/WR04027) had been noted here backwards. Read in full on 30 Dec 2026: tiger snakes near Melbourne were likelier to be active on relatively cool, sunny days, with two peaks that avoid the hottest part of the day, but cloud and maximum temperature together explained only 6% of daily activity, in one drought season. No number rested on it: the day snake curve comes from the Sydney fit, peaks at 25 to 28 C and falls above that, and a hot day is judged on its best 3 hours. The paper is no longer cited for temperature, only for sun and wind. Tested on 914 Melbourne tiger snake day records (2016 to 2026), each year scored by a fit that never saw it. A curve of their own beat the day snake one (log likelihood +18.5, 95% interval 5 to 32), but still peaked near 25 C, and the day's maximum added nothing once the hour's temperature was known. The gain is mostly fewer records in cool hours, which is not the paper's finding and can't be checked in Sydney (25 day records). So the numbers stay, and nothing from the paper is carried over to other day snakes. Records show when people meet snakes, the paper when radio-tracked and watched snakes were active, so the two can differ.
- **Judgement calls.** The early hours are set above the raw fit, because birdwatchers swell the early count and the Australian survey guidelines say to start before 9am on hot days. Curves past 35 C, in heavy rain and past 25 km/h of wind. No outing over 38 C (safety). The other limits are the night's: gusts over 40 km/h, storms, over 15 mm an hour.
- **Find rates.** `p2` for day reptiles is now the share of herp outings by day (7am to 7pm, 2 or more herp records) that logged the species, in place of late afternoons only. Day snakes have the night snakes' floor of 0.03, not 0.1.
- **Scale.** `DAY_SCALE` 1.2 makes the best spot worth as much on a perfect day as the best one on a perfect night, so All leans neither way by itself.
- **Colours.** The day's colour compares it with Sydney days in 2016 to 2022, scored by the same model (`night-bands.json`, group `dusk`).
- **Same number, same colour** (Lucas, 26 Dec 2026: one 4.2 was green and the next yellow). The colour is the lower of two things: the day's own rating (the Today icon), and where the number on screen sits among the region's spots for that date. Both are shared by every spot, so on one date equal scores always get equal colours, and no spot is greener than the day. Chances work the same way per animal: the middle of the region's nights for that animal, and where the chance shown sits among the spots that have it. So a rare snake can still be green at a low chance. Before, each spot was judged on its own best-night potential, which put different colours on equal scores. The bands (20, 40, 70 and 90) are unchanged. Bars show the number itself. Ranking spots within the region is a judgement call.
- **Limits.** Records show when people find animals. One weather point stands for Sydney.

## Ideal weather chart (Lucas, 27 Dec 2026)

The heat map on Today, Plan and the walk review: temperature across, and up the side whatever else matters most to the animals on it. Lucas asked for this after the rain axis left snakes and lizards with a blank chart. Code: `GROUP_AXIS`, `speciesAxis` and `sharedAxis` in `src/scoring/conditions.js`, drawn by `src/walk-matrix.js`.

| Animals | Up the side | Why |
|---|---|---|
| Frogs | Rain over 3 days | Their own scoring curve. Unchanged. |
| Day lizards, day snakes, turtles | Sun or cloud | Their scoring curve: full cloud 0.75 of clear sky, goannas 0.43. |
| Dusk and dawn lizards | Wind | Cloud made no difference to them in the day fit. |
| Night snakes | Rain falling while you are out | Their scoring curve, checked again below. |
| Diamond Python | How hot the day got | Its own scoring curve, below. |
| Geckos | Wind | Their scoring curve ([Chukwuka et al. 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC9868685/), Lardner et al. 2015). Sydney records lean the same way (0.76 times at 25 km/h, 95% interval 0.56 to 1.05) but do not settle it. |
| A species with curves of its own | Its own humidity, 3-day rain or wind curve, in that order | Golden-crowned Snake humidity, Death Adder 3-day rain, and so on. |
| Frogs with reptiles | Rain over 3 days | Rain moves frogs most. A reptile sits level with the forecast, as any rain suits it, until it is tapped. |

- **Night snakes, checked apart from the python** (`scripts/fit-day-heat.py`, [`day-heat-fit.json`](day-heat-fit.json), 2,786 Sydney evenings). The chart first used the day's heat for every night snake, from a pooled fit that 142 Diamond Python records of 592 leaned on. Apart, at the same evening temperature: Diamond Python 3.6 times (1.7 to 7.6) per 10 C the day passed 24 C; the night snakes with no curves of their own 1.6 times (0.78 to 3.3), with no gain on left-out years. So only the python uses it.
- **Rain falling** is what holds for the rest: 0.57 times the records (0.40 to 0.81) on evenings with rain, better in 10 of 11 left-out years, in line with Eskew and Todd (2017). On the 165 records of snakes with no curves of their own it leans the same way (0.66, 0.38 to 1.14) but is not settled. The python shows no drop (1.08, 0.66 to 1.78), so its score no longer changes with rain while you are out.
- **Match %** on the chart counts every weather curve, for reptiles also sun or cloud, rain falling and, for the Diamond Python, the day's heat.
- **Judgement calls.** The order of a species' own curves, and flat below 24 C and past 34 C.

### Any two conditions on an animal's own page (Lucas, 31 Dec 2026)

On the Season tab in Intel any two conditions go on the chart, tapped in a list of coloured bars under it, strongest first (`chartChoices` in `src/scoring/conditions.js`, `conditionsChart` in `src/intel.js`), with walks and finds plotted on whichever two are picked. It opens on temperature and the condition in the table above.

- **Every curve the scores use can be picked**, plus the main conditions with no curve, folded under "not enough evidence". One of those never changes a colour, and two of them together leave the chart grey with nothing rated. A curve that is flat on purpose (Diamond Python and rain while out) reads "no difference found" instead.
- **The words** come from the curve: best is within a tenth of the top, and the worst value on the axis is given as a share of the best. Each says whether the curve is the animal's own, its small group's or its whole kind's, and whether it is from records or our estimate (`judgementCall`).
- **Judgement calls.** Big effect is a condition that alone can cost half or more, medium a fifth or more, small under that. Right and Poor for a walk count only the two conditions picked.

## Best times (Lucas, 24 Dec 2026)

The chart on Today shows the average of every spot in the chosen radius that passes the filters, not one spot (Lucas, 26 Dec 2026: "best average time for all spots across the day, given the weather forecast"). It scores each spot again for every half hour: day animals from sunrise to 30 minutes after sunset, night animals from an hour before sunset to 1am. With All on, the line is the better of the two. Each point answers "what if the whole 2-hour search were like this moment", so each spot's own points sit on the same scale as its score in the list. Code: `src/scoring/times.js`, `src/scoring/average-times.js`, `src/scoring/night-clock.js`, `src/best-times.js`.

- **Weather at that time.** The same curves and safety limits as the night's score, fed that half hour's temperature, humidity and wind (read between the hourly values), and that hour's gusts, rain, storms and moon.
- **Time of night per species.** `afterSunset` in `data/activity-profiles.json`: Sydney iNaturalist records since 2015 by hours after that day's sunset, divided by everyone's records at the same hours (the season method, Phillips et al. 2009), smoothed, and leaning on the group's curve when records are few (weight n / (n + 60)). Sunset rather than the clock, because a clock curve mixes June evenings with December ones. Rebuilt by the weekly refit.
- **Scale.** The find rates behind the scores are averages over an evening's search, so the time of night is set to average 1 over the usual window (8 to 11pm). A better hour goes above it, but exposure is capped at 1, so no hour beats the spot's best-day chance.
- **Day animals** carry their time of day in their own curve (`dayPart`) and count towards the day part of the line only.
- **The average.** Each half hour is the mean of the spots that are safe then. A spot over a safety limit is left out, not counted as 0, as in the day rating. A group or species is averaged over the spots that have it. At the default 30 km with no filters these are the same spots the day rating uses.
- **No score out of 10 on it.** An average of about 3 would sit under a night called Good, which reads as a clash. The line runs from quieter to better, and only groups and species show a number, their % chance. An hour is called "near the best" from 90% of the way between the day's quietest and best hours, "not far off" from 60% and "quieter" from 30% (judgement calls).
- **No headline** (Lucas, 26 Dec 2026: "you can see what time is best directly below"). The best hours are shaded and the marker starts on the best time still to come. Words appear above the chart only for safety limits, or when nothing is likely.
- **Unsafe hours** are those when fewer than half of the spots are safe (the day rating's half). They count as 0. The dashed line is the average without the limit. When the night itself is over a limit a headline says when it is not safe, and nothing is shaded as best.
- **Judgement calls:** "best" means within 10% of the peak, measured above the score the place earns with nothing active; the season words (peak from 0.8, in season from 0.5, quiet from 0.25); stopping at 1am, where records thin out.
- **What it shows (24 Dec, 48,740 records).** Most night species peak 1 to 3 hours after sunset. Later ones: Broad-headed Snake (about 3 to 5 hours), Brown Tree Snake and Green and Golden Bell Frog (about 3 to 4).
- **Limits.** Records show when people find animals, not only when animals move. Late at night many of the other records come from moth lights, which may make the late fall look steeper than it is. Not corrected, because no size for it was found.

## Fair in any climate (26 Dec 2026)

Lucas: scores must work the same everywhere, any time. The season curves, rarity ("rarest first") and temperature curves were all fitted on Sydney records, so a cool mountain night scored low for animals that live with cool nights, and a mountain species rare in Sydney (Blue Mountains Tree Frog, Yellow-bellied Water Skink) counted as a great rarity where it is common. Code: `src/scoring/regions.js`; data: `data/regional-profiles.json`, built by `scripts/fit-regions.mjs` (weekly in refit.yml).

- **Regions are fixed circles** (centre and radius), so a spot's region never depends on which other spots exist. Sydney is the reference: its profiles and curves are the base, and nothing changes there. Anywhere outside every circle also uses the base. To carry this to the rest of Australia, add a region and run the script.
- **Rarity per region.** A species' share of all herp records inside the circle, shrunk toward its Sydney share with the weight of 500 records (judgement call), so a thinly recorded region stays near Sydney.
- **Best months per region.** Records per month over all-taxa records per month inside the circle (the same effort correction as the Sydney fit, Phillips et al. 2009), shrunk toward the Sydney season by n / (n + 60), the weight the Sydney fit gives its group. Fewer than 5 regional records: the Sydney season stands.
- **Temperature, papers first.** Across ectotherms cold tolerance falls about 4.22 C per km of elevation and 0.41 C per degree of latitude, while heat tolerance barely moves (Sunday et al. 2014, evidence `sunday-2014-thermal-margins`). Air cools about 6.5 C per km, so animals track about 0.65 of a colder climate at the cool end and none at the hot end. So in a region the cool side of every temperature curve (evening temperature and the frogs' 10-day minimum) moves by 0.65 x (Sydney's normal minus the region's normal for that time of year), capped at 6 C (judgement call); the peak and the hot side stay. Normals: mean 8 to 11pm temperature and mean daily minimum per month, 2016 to 2025, Open-Meteo archive at the region centre (Sydney at the point its curves were fitted).
- **Records second (check, 26 Dec).** Effort-corrected frog share of evening records (frogs over all taxa recorded 7pm to midnight, October to March, 2016 to 2025), by evening temperature from the archive. Sydney frogs reach their plateau (85% of the top bins) at about 19 C; Blue Mountains frogs (around Mount Wilson, about 6 C cooler evenings) at about 11 C. That gap (about 8 C) is larger than 0.65 of the climate gap (about 4 C), so the records back the direction and say the paper value is, if anything, cautious. Kept at 0.65 (papers first; mountain samples are small, 49 to 85 frog records per 2 C bin).
- **Normals (2016 to 2025, gap to Sydney's evenings).** Upper Blue Mountains (986 m) 5 to 6.5 C cooler; Kanangra (1,101 m) 6 to 7.5 cooler; Southern Highlands (668 m) 4 to 5 cooler; Capertee and Rylstone 1 to 4 cooler in winter, near Sydney in summer; Watagans the same; Central Coast and lower Hunter about 1 C warmer.
- **What changed (26 Dec, same forecast before and after).** All 76 Sydney spots unchanged. Mountain frog chances up (Mount Wilson walks about 55% to 70% tonight), but site scores down a little (for example Darwins Walk 3.5 to 3.3), because species common in the mountains (Blue Mountains Tree Frog, Yellow-bellied Water Skink, Mountain Dragon) no longer count as great rarities. Central Coast frogs a little down (warmer normal). Southern Highlands up (Starlights 1.6 to 2.0).
- **Limits.** One climate per region, taken at its centre: a spot well above or below it is not adjusted for its own elevation. Intel's condition charts, season bars and "peaking this month" follow the start point's region (26 Dec); a species with its own regional season counts its regional records, so it is not called borrowed there. Night bands (go colours) are still percentiles of Sydney nights, but since the curves now sit in local climate a mountain night is judged against what its own animals are used to.

## Shared forecast and Open-Meteo's limits (26 Dec 2026)

Open-Meteo's free tier allows 600 calls a minute, 5,000 an hour and 10,000 a day, counted per IP address, for non-commercial use ([terms](https://open-meteo.com/en/terms)). Each location in a request counts as a call, and a request over 14 days or 10 variables counts as more, fractionally ([pricing](https://open-meteo.com/en/pricing), [multi-location note](https://openmeteo.substack.com/p/weather-data-for-multiple-locations)). The app asks for 17 days (10 past, 7 ahead) and 9 variables, so about 1.2 calls per spot.

- **Before.** Every phone asked for every spot in one request: about 280 calls a load at 229 spots, 600 at about 500 spots (the per-minute limit, so loads would start failing) and 1,200 at 1,000. People sharing one connection (a home, or a mobile carrier that puts many phones behind one address) share the limits.
- **Since 26 Dec.** `.github/workflows/forecast.yml` runs `scripts/forecast-feed.mjs` hourly and publishes one packed file on the `forecast` branch. The live app reads that file first (`SHARED_URL` in `src/scoring/forecast.js`), so a phone makes no Open-Meteo calls at all. Everyone gets the same forecast, so the same spot shows the same score on every phone.
- **Since 28 Dec: no daily limit on the weather.** Asking the web service for every spot took 1,727 calls at 981 spots, so a refresh every 6 hours; it would have been 12 hours at 2,000 spots and 19 at 3,000. The weather now comes from Open-Meteo's own data files, which it publishes free on AWS ([registry](https://registry.opendata.aws/open-meteo/), CC BY 4.0), read by `scripts/forecast/open_data.py` whenever a new model run is out (4 a day). It reads ECMWF's 9 km model, the one the web service gives for Australia, and makes the same choices: the nearest grid point, unless that is sea or over 100 m off the spot's height, then the best of the nine around it with 30 m of height counted for each km away; temperature moved 0.65 C per 100 m to the spot's own height.
- **Checked against the web service** (28 Dec, all 981 places, 264 hours each, same model run): rain, wind, gusts and cloud identical in all 258,984 hours; humidity different once, by 1%; temperature different in 0.15% of hours, by 0.1 C (rounding); a day's lowest temperature in 0.1% of days, by 0.1 C; sunset, worked out by `astro.js`, a minute different on 14% of days. Of 13,748 day and night scores over the week, 47 moved, by 2 points in 100 at most, and no safety limit changed.
- **Three forecasts averaged since 29 Dec 2026** (ECMWF, DWD ICON, UK Met Office), so the feed no longer equals the web service's ECMWF: [forecast-check.md](forecast-check.md).
- **Storm check** still asks the web service, one call for each 10 km square (536 at 981 spots), every 3 hours, less often once there are over about 875 squares. Between checks the last answer stands. If the files can't be read, every spot is asked of the web service as before.
- **Fallbacks, unchanged in what they show.** A spot added since the feed ran is fetched directly on its own. A feed older than its own refresh interval plus 3 hours, or missing, means the phone asks Open-Meteo itself, in requests of 100 places. Then MET Norway, then the last kept forecast, as before.
- **Great-night alert** scores with the app's own scorer and reads the same feed, so it agrees with the app and costs no Open-Meteo calls; it falls back to its own requests if the feed is stale.
- **Cost at a glance (calls a day):** about 4,300 at 981 spots, only for the storm check, and never over 7,000, whatever the number of phones.
## Day rating (26 Dec 2026)

Lucas asked why Plan's scores were so similar every day. Plan showed the best single spot anywhere. With about 200 spots one is nearly always around 5, 30% of a spot's score never moves with the weather, and the 1 - exp curve flattens the rest. Now each day has one rating out of 10 for how good it is near the start (`src/scoring/day-rating.js`). Today's verdict and the great-night alert use the same rating. Spot scores are unchanged.

**Formula.** Rating = mean over the safe spots within 30 km (the nearest 10 where spots are sparse) of the night's percentile among past nights for that spot's animals (docs/research/night-bands.md), divided by 10, times min(1, share of spots safe / 0.5). Day and night are rated apart and Everything shows the better one. The colour comes from the rounded number.

**On screen.** Days and nights show a word, a colour and a bar, never a number (Lucas, 26 Dec 2026: 9 for a day beside 5 for its best spot read as one scale when they are two). Only spots have scores out of 10.

**Why safe spots only.** Checked on 1,356 Sydney nights from 2023 with archive weather at 8 points within 30 km, against iNaturalist night snake records per 100 other night records. Counting gusty spots as 0 sorted summer nights hardly at all (AUC 0.535, top fifth 1.0 to 1.3 times the bottom fifth). Leaving them out gave AUC 0.616 and 2.5 to 2.9 times. The gain in AUC was 0.04 to 0.13 (95% bootstrap).

**Judgement calls.** The 30 km, the 10 spots, and where the drop starts. Starting it at 0.6, 0.75 or 0.9 sorted summer nights worse (0.612, 0.579, 0.560). A quarter did as well as a half (0.617), but only 36 of 1,448 nights were patchy with under half safe, so the more cautious half stays.

**Limits.** Records say what people met, not what was out. The check is for nights and snakes only: the by day rating and how it drops have not been checked the same way. The percentiles compare with the whole year, so most midsummer nights rate well.

**Great-night alert.** It waited for a spot at 8/10, which cannot happen: the best spot reaches 6.8 on a perfect night with the drive counted. It now goes by the night's rating, 9 or more, about 15 nights a year on the same weather, with about twice the snake records of an average night.
- **Inside the search distance (Lucas, 27 Dec 2026).** In the app the rating covers every spot within the distance set beside the start point, and no others, on Today and Plan alike. The 30 km or nearest 10 rule now serves only the great-night alert, which has no search distance.

## Ground, needs and thin country (26 Dec 2026)

Two faults, one fix. Mr Corns Trail at Windsor Downs topped Lucas's list while credited Red-crowned Toadlets, Giant Burrowing Frogs, Broad-tailed and Velvet Geckos with no record there: it sits on Londonderry Clay, with no sandstone. The habitat prior read "woodland" on Cumberland clay from woodland on Hawkesbury sandstone. And far western spots (Abercrombie, Mount Werong, Little River) listed one to three species, because their regions had no well-surveyed spots to learn from. Few records mean unknown, never nothing here.

- **Ground.** `scripts/spot-habitat/ground.py` reads NSW Seamless Geology (Geological Survey of NSW, CC BY) within 100 m of every route: sandstone (Hawkesbury, Narrabeen Group and the like), other hard rock (granite, volcanics, metasediments, limestone), coastal sand, or clay (shale, claystone, alluvium, clay, gravel). Top cover wins over the bedrock under it. 264 of 283 spots are mapped; the 19 west of 150 degrees east (Bathurst, Abercrombie, Wombeyan, Kandos) are outside the zone 56 service and stay unknown, so nothing is ruled out there.
- **Habitat on its own ground.** Where a region has well-surveyed spots of a habitat on a spot's kind of ground, the rate leans on them, with the habitat's rate counted as 4 spots' worth (`GROUND_PRIOR`, judgement call), so a few side-by-side clay spots shift it rather than replace it.
- **Needs.** A species profile can carry `needs` (sandstone, hard rock, any ground but clay, running water), only where a source in that profile says so: Red-crowned Toadlet, Blue Mountains Tree Frog, Broad-tailed Gecko and Broad-headed Snake need sandstone; Lesueur's Velvet Gecko needs rock outcrops (Croak 2012); Giant Burrowing Frog needs any ground but clay and a small creek; seven stream frogs need running water (a mapped creek within 100 m, or a small one within 300 m). Such a species is never estimated where the maps show none, and a listed label is capped at occasional there, like clean-water frogs beside runoff. Eastern Stone Gecko and Thick-tailed Gecko are not on the list: their sources name rock as one shelter among several. Nor are Leaf Green Tree Frog and Lesueur's Stony Creek Frog, since FATS also lists ponds, dams and gardens for them; Bandy-bandy never was (it left Mr Corns Trail because clay woodland's own rate for it fell below the bar for an estimate).
- **Thin country.** Where a region has fewer than 3 well-surveyed spots of a habitat (`MIN_SURVEYED`, judgement call), that habitat's rates come from the same habitat across every region (and on the same ground where known), only for species whose known range reaches the spot: a 20 km square of `data/species-ranges.json` (Atlas of Living Australia: museum, survey and citizen science records since 1980) centred within 20 km (`RANGE_KM`, judgement call). The needs rule applies too.

Result, same forecast before and after (26 Dec, home start, 30 km). Mr Corns Trail lost the five sandstone and rock species (4.2 to 3.8), then gained a little back (to 4.0) because clay woodland is now read from clay woodland, where its frogs are common; most of its list is backed by its own records (12 frog species within 3 km). It stays first. The rest of the Sydney top 10 moved by 0.1 or 0.2. Biggest drops: Hunter and Illawarra spots on siltstone, clay or sand that had been credited sandstone and stream species (Astills Road, Werakata 4.9 to 2.8; Puckeys Estate 3.6 to 2.4; Mount Sugarloaf 5.2 to 4.2). Biggest gains: thin western and southern spots (Carlon Creek 0.8 to 3.3, Blood Filly Fire Trail 0.2 to 2.2, Colong Caves Track 1.1 to 2.6, Mount Werong Road 0 to 0.5).

## Repeat records: species that stay put (26 Dec 2026)

Lucas: frogs do not move like snakes; the same populations stay in the same places, so repeated, recent records near a walk should count much more, and the same for geckos and small skinks. This changes "Habitat decides, sightings inform" for repeat records only.

- Visits: separate records in the last 5 years (different days or different people), at public positions good to 300 m, within 300 m of the spot's walks (`countVisits()` in `src/scoring/local.js`; built daily by `scripts/local-records.mjs` into `visits` in local-records). One person's photos from one night are one visit. Hidden (obscured) records never count: threatened species stay at area level.
- Lift: presence becomes 1 - (1 - presence) x (1 - lift)^visits (`src/scoring/fidelity.js`). Lift per visit 0.4 for species that stay put, 0.25 medium, 0.15 low. No visits leaves presence unchanged, never lower. Tidal listings are not lifted.
- Who stays put: from the profile's `movement.fidelity` when the research thread has sourced it; until then a default (judgement call): frogs, geckos and small skinks high; legless lizards and big skinks (Tiliqua, Egernia, Bellatorias, Cyclodomorphus, Liopholis) medium; snakes, pythons, monitors, dragons and turtles low. Studies behind it: Brown Toadlet males keep the same breeding patch for life (Byrne and Silla 2023, Frontiers in Conservation Science 4:1226658, https://doi.org/10.3389/fcosc.2023.1226658); Red-crowned Toadlets are localised around their breeding sites (NSW BioNet, https://threatenedspecies.bionet.nsw.gov.au/profile?id=10692); velvet geckos mostly move under 30 m over years (Dubey et al. 2012, BMC Evolutionary Biology 12:67, https://doi.org/10.1186/1471-2148-12-67); Broad-headed Snakes use about 3 ha and move about 150 m at a time (Croak et al. 2013, PLOS ONE 8:e61711, https://doi.org/10.1371/journal.pone.0061711).
- Held-out check (all 433 spots, public records within 300 m of the walks, 2010 to 2020 against 2023 to 2026, spots with 5 or more later visits): a species with 1 earlier visit was recorded again 56% of the time for stay-put species and 47% for medium, 2 visits 74%, 3 or more 90 to 100%. Frogs 52%, 78%, 100%; geckos 62% at 1; night snakes 47% at 1. Repeat records predict later records in every group; the data cannot separate staying put from being easy to see, so the per-group strengths lean on the movement studies (estimates).
- Red-crowned Toadlet and Giant Burrowing Frog are threatened, so their records are hidden on iNaturalist and are never lifted this way.
- Result near home (same forecast): frog and overall top 10 barely reorder, because common frogs were already near the top; single species move most, such as Eastern Dwarf Tree Frog at Bicentennial Park 28% to 39% (23 visits) and Striped Marsh Frog at Duck River 33% to 41%.

## Site score by findability (26 Dec 2026)

Lucas saw a road cruise top the list (2.4, "a find is a long shot") above walks with 56 to 58% frog chances, with Unseen only on. Two causes: snakes were worth up to 5 times a frog however poor the snake night, and 30% of the score was the spot's best-night potential. He asked for scores relative to the real chance of finding each animal, so that common species don't swamp them, and no group counting for more in itself. This replaces the record-rarity worth and snake bonus of 20 Dec.

- Worth of a species = 1 / its chance in the same search hours where it surely lives on a perfect night (from its own p2 in activity-profiles). So each species adds its chance tonight as a share of the most it ever gives: 5% for a frog whose best is 6% adds more than 60% for one whose best is 90%. A snake near its best on a hot night scores well because that is rare for a snake, by the same rule.
- Score = Tonight x (0.75 + 0.25 Trip). Best-night potential is still worked out and shown, but no longer lifts the score.
- SCALE 12 by night, 11 by day: the best verified spots on a perfect night or day come to about 0.8 (judgement call).
- Same forecast, Unseen only with the everyday frogs, Diamond Python and Small-eyed Snake off: road cruises went from 5th and 9th to 49th and lower within 30 km; The Duckhole first. Without filters the top 10 barely changed.
- The spot card says "Quiet here tonight" instead of "A quiet night", since it is about that spot, not the night.

## Rain in the days before, for snakes and lizards (27 Dec 2026)

Lucas saw that the ideal weather chart's rain axis was blank for snakes and lizards, and asked whether rain really does nothing for them. The earlier fits had only tested rain during the walk for day reptiles, and the night fit found no rain gain for snakes. `scripts/fit-prior-rain.py` now tests rain over the previous 24 hours, 72 hours and 7 days. It uses Sydney iNaturalist records per hour against all-taxa effort, fitted on 2016 to 2022 and scored on 2023 on. Results: `docs/research/prior-rain-fit.json`, evidence `inat-sydney-prior-rain-fit`.

- **Small skinks:** kept. After 1 mm or more in 72 hours there were about 1.2 times as many records (95% interval 1.07 to 1.39), and about 1.37 times after 5 to 25 mm. The held-out years agreed. New day guild `small-skinks` with a `rain72` curve, shrunk halfway towards no effect (judgement call).
- **Not kept:** day snakes, dragons, monitors, big skinks, dusk and dawn lizards, night snakes and geckos. Adding past rain made held-out years no better, or worse. This matches the studies the research thread found (`/mnt/project-files/research/weather-snakes-lizards.md`): Eskew and Todd 2017 found rain during the walk cuts night snake sightings while past rain adds little, and Michael et al. 2023 found 7-day rain not significant for Ngabi. Geckos were higher after a wet week, but the interval was too wide (0.82 to 6.4) to use. Turtles rose only after over 100 mm in a week, and the app has no 7-day rain input yet.
- The species guilds that already carry a `rain72` curve keep it: death adder, Broad-tailed Gecko and Eastern Stone Gecko.

### Hot days count for Diamond Pythons (27 Dec 2026)

The day-heat finding (night snake records rise after a hot day, on equally warm evenings) was checked species by species before it went into the scores. Method: Poisson model per evening with season, year, and a smooth curve for evening temperature, then each year left out in turn.
- **Diamond Python:** 4.6 times as many records per 10 C the day got past 24 C (95% interval 1.8 to 11.8, 143 records), and 7 of 11 left-out years were predicted better. It now has a `day-heat` factor in its own guild, shrunk halfway towards no effect and flat outside 24 to 34 C (judgement calls).
- **The other night snakes together:** 1.7 times (0.92 to 3.1, 449 records) with no gain on left-out years, and no single species clear. Their curves are unchanged. The ideal weather chart no longer uses the pooled curve either.
- **Rain while out:** Diamond Python records did not drop while rain fell (1.08 times, 0.66 to 1.78), so its guild sets rain while out flat. The other night snakes keep the group curve (0.57 times without the python).
- **Night bands refitted** (`scripts/fit-night-bands.mjs`). Diamond Python's colours now include the day's heat. The small skinks' colours include their new 3-day rain curve, and bands were added for species profiled since the last fit.

## Rain over the last 10 days (27 Dec 2026)

Lucas asked whether the 3-day rain window suits every frog, starting with the Giant Burrowing Frog, whose sources speak of a longer one (moves within 10 days of more than 20 mm, Penman et al. 2008; survey within a week of heavy rain, NSW survey guide). Tested on Sydney iNaturalist evening records, Oct to Mar 2016 to 2026, per all-taxa evening effort, with rain in the last day and 3 days, temperature and month already counted (Poisson regression), and held out (fit 2016 to 2021, scored 2022 to 2026):

- Frogs as a group, night snakes, geckos: rain 3 to 10 days before adds nothing (coefficients 0.01, -0.01, -0.01).
- Giant Burrowing Frog (150 finds): found as often after a dry 10 days as after a wet one (rate 1.0 under 5 mm, 1.2 after 20 to 50 mm, not significant; a 10-day term made the held-out fit worse). Its curve stays on rain in the last 24 hours (Penman et al. 2006) and warm nights. The 10-day finding in Penman et al. 2008 is about movement in tracked frogs, which the records here do not show as more finds.
- Red-crowned Toadlet (89 finds): none at all on nights with under 5 mm in the 10 days before, 0.4 of its usual rate after 5 to 20 mm, 1.4 after 20 to 50 mm, 1.7 after more. New `rain240` curve on the toadlets guild (shared with other toadlets as a judgement call).
- Common Eastern Froglet (396 finds): rain 3 to 10 days before still raised finds (log term +0.30 ± 0.08), most after 50 mm in 10 days; held out better. New `rain240` curve on its guild.
- Striped Marsh Frog, Eastern Dwarf Tree Frog, Peron's and Green Tree Frog: nothing.

`rain240` is the 9 days before from the forecast's daily totals plus the day's own hours up to the window, so the shared forecast feed can keep leaving out older hours.

## Night snakes tested against their studies (27 Dec 2026)

The research thread gathered weather evidence for the 16 night snakes on the shared snake curve (species profiles, `weather.inputs`, PR 410). Each was checked against Sydney evening iNaturalist records, Sep to Apr 2016 to 2026 (`scripts/fit-species-ratios.py`, share of night snake records by condition). Only species with 20 or more timed night records, and where the records agreed with the study, got their own curve:

- **Blind snakes:** more often after 1 to 15 mm of rain in 3 days (Blackish Blind Snake 1.1 to 1.6 against 0.73 dry, 46 records), as the related-species accounts say. New `blind-snakes` guild with a 3-day rain curve, shared by all four blind snakes.
- **Marsh Snake:** needs warmer nights than snakes in general (0.25 to 0.64 below 22 C, 1.5 to 1.7 above; Ngabi study: above 20 C night minimum). Own temperature curve.
- **Brown Tree Snake:** humidity mattered on Guam, but Sydney records show no humidity pattern (39 records), so not used.
- **Broad-headed Snake:** few timed records (23), none below 18 C, as its body-temperature study suggests, which the group curve already gives. Cloud (negative in the study) needs a day-cloud test with more records. Kept on the group curve.
- **Red-naped, Small-eyed and the rest:** under 20 timed records, so the study findings are kept in their profiles and they stay on the shared curve until there is enough to test.

## Quiet walks never lower a score (27 Dec 2026)

Lucas: not finding anything must not ruin a spot's score, and only a lot of data from many different people should really move scores. A blank can be a call not yet identified, a FrogID result not back yet, or a miss.

Before: each of his walks was half a trial against a tight prior, so blanks lowered find rates for every spot (5 blank walks on a species the model gave 60% took its rate to about 0.9 of the start, 20 blanks to about 0.7), and habitat lifts could mark down habitat his finds did not come from, to two thirds.

Now (`FLOOR_K` in `src/scoring/calibrate.js`, `HABITAT_FLOOR` in `src/scoring/learn.js`): walks can only raise a find rate or a habitat, never below the starting numbers from the science and records. A blank still tempers a lift that finds made, so a lucky night is not taken as the rule. Presence was never touched by walks and still isn't. The internal check of predictions against real finds can still see every blank; it just does not feed the score.

Later the same day Lucas settled it: for now his walks move no number at all (`WALKS_MOVE_SCORES = false` in `src/scoring/learn.js`). One person's walks are far too few to score on what was not found, and a find of his counts as one ordinary record once it is on iNaturalist, like anyone's. The walk summary in Intel and the internal check still read them.

## Found beside the walk, so listed (27 Dec 2026)

The check of chances against real finds (scorecard branch, past.md) found about 35 finds over 80 days of species the walk did not list at all, for example Eastern Water Dragon at Bargo River and five frogs and skinks at Blackheath Glen. A walk's list came from its researched zones and its habitat, so a species the zones left out had no chance there whatever the records said. Now a species with one or more separate visits within 300 m of the walk (`visits` in local records) is listed as possible, zone "Found beside the walk", and its chance comes from the records like any listed species. Threatened species never join this way (their records are hidden), and parks open in daylight only gain day species alone. Across 679 walks this added about 440 species; scores moved by more than 0.3 at 10 walks, Blackheath Glen most (0.8 to 1.3). This fixes a missing listing only: the same check found ranking within lists (Lace Monitor and Mountain Dragon low, Blue-tongue high) is partly posting habits, so those are left until the predictions saved beforehand build up.

## Scores out of 100 against the best real nights (28 Dec 2026)

Lucas asked what the best score near Sydney could ever be. The live scorer was run on every second night of 10 years of real weather (Open-Meteo archive) for all 205 Sydney-region spots. The best any spot ever reached was 4.9 out of 10, a typical summer night's top spot about 2.5, and even a perfect night (season and weather all at 1) about 5.8. The old scale had been set on 26 Dec, before the bush, water, house and land-shape cuts lowered every walk.

Lucas (28 Dec): "10 should just be perfect conditions (as good as it can get)", a Definitely go night should read high whatever the actual chance, and the scores should be out of 100. So:

- Each region's reference is the 98th percentile of the nightly best over real past nights (about the best 7 nights a year): `scripts/fit-score-scale.mjs` writes `data/score-scale.json`, monthly in `score-scale.yml`. For All it is the site value of the region's top spot (night and day apart); for a kind of animal or a species, the chance at its best spot. Regions with fewer than 5 spots, and spots outside every region, use Sydney's. A species never seen at a region's spots takes its best reference elsewhere.
- Score = 100 x value / reference, capped at 100, as a whole number (`src/scoring/scale.js`). Spots still differ on the same night, a safety veto still makes 0, and missing data is still unscored. The chances shown with a % sign are unchanged.
- The go word follows the score so the two never disagree: 80 or more Definitely go, 60 Good, 40 Fair, 20 Poor (judgement calls). Day ratings on Today and Plan and the great-night alert still come from night bands.
- The drive from home no longer counts in the score (it said how far, not how good). A hard track or a walk-in past a locked gate still takes a little off, because it cuts real search time at the spot.

Sydney, before and after (scorer run on 28 Dec): tonight's top spot 3.8 out of 10 became 93; a typical summer night's top spot about 69, 1 summer night in 10 at 97 or more; a poor winter night 5; Bandy-bandy reaches 100 at about a 4% chance.

### A spot's best (28 Dec 2026)

Lucas saw "Best night 100/100" on nearly every spot: the best line scored perfect weather and season for every animal at once, which real nights never reach, so 7 in 10 Sydney spots hit the cap. Now `fit-score-scale.mjs` also keeps each spot's own 98th percentile night and day value and group chances (`best` in each region of `data/score-scale.json`), and the best line and the per-animal best percentages use them (`bestTen` in src/scoring/site.js, `bestOf` in src/spot-scores.js). Sydney spots' own bests: median 63, tenth percentile 44, ninetieth 76, one spot at 100 (Red Hands Cave Track). Live scores do not bunch at 100: 3 in 10,000 spot-nights over 10 years. Scoring on interest itself instead of 1 - exp(-interest / 12) spread spots only a little (median best 56), so the curve stays.

The same run writes `data/spot-best/<region>.json` for a spot's page only (never loaded at start): each species' own 98th percentile chance there, and when the spot's best nights and days fall, overall and for each kind of animal: how many of the top nights fell in each month, and the middle half of temperature, rain in the 3 days before, humidity and wind at 9pm (1pm by day) at the region's climate point. Kinds differ: at Red Hands Cave Track the best nights overall had 2 to 17 mm of rain in the 3 days before, its best frog nights 17 to 50 mm.

## One scale for Australia, every kind counting (29 Dec 2026)

Lucas, 29 Dec: with no filter, one group must never carry a spot to 100 (The Duckhole read 100 on common frogs alone, with snakes and lizards only middling); the best Sydney spots should come near 100 only on near-perfect nights; a poor area stays low even at its best; and anywhere animals really turn up a lot can reach 100 more often, whatever the region is called.

- **Kinds.** By night frogs, lizards and snakes; by day lizards (with turtles) and snakes. Each kind's value is worked out as the whole score is (worth x chance for each species, `1 - exp(-interest / 4)`, 5.5 by day, times search time), from its own species only (`kinds` in `siteScore`, src/scoring/site.js).
- **National references.** `scripts/fit-score-scale.mjs` keeps the 80th to 100th percentiles of each region's nightly best for each kind, and pools every fitted region, each counting the same, into one 98th percentile per kind (`national`, the same in every region record). A kind at or above it is 100.
- **The score** is the average of its kinds. Frogs at their best with no snakes or lizards make 33.
- **Best potential score** is each spot's own 98th percentile night on this scale, worked out from its nightly kind values in the same run (`best[spot].ten`), with how often it reaches 90 (`over90`).
- **Go word and colour** still read the old number against the region's own best nights (`goTen`), so a good night here still says Good or Definitely go: they say whether to go, the number says how much there is to see against the best in Australia.
- **Filters.** A kind (Frogs, Lizards, Snakes) and a picked species keep their scores against the region's best for them. Targets only and Unseen only are scored as a set against the best for that same set (`setScore`): every target found within the search counts, each capped at its region's best chance, so a target missing from a spot pulls it down. Targets only uses only the targets on the list of an open spot within the search; each can be unticked for a search without untargeting it.
- **Rank.** Lists rank on the score shown, ties on the value under it.

### Weather against its best real nights

How close to its best nights (was How close to ideal) now compares tonight's weather (activity x detection of the conditions that count most) with the region's 98th percentile for the same conditions on real nights (`weather` in each region record). Before, it compared with every curve at its peak at once, which no real night reaches, so it read 30% for frogs on a night whose score was 93.

### Is weather too weak for frogs? (29 Dec 2026)

Tested on Sydney night records (iNaturalist, 7pm to midnight, frogs against all night records, the go-colour caches), fitted on 2016 to 2022 and checked on 2023 to 2026. If weather counted for too little, frog records per hour out would rise with the model's frog weather faster than the model says. They rise more slowly: the best exponent on the model's weather was 0.45 on 2016 to 2022 and 0 on held-out 2023 to 2026 nights (1 would be right). By rain in the 3 days before, the model has dry nights (under 1 mm) at 0.47 of a 15 to 30 mm night; records show 0.50 and 0.87. So weather does not count for too little. A dry night reads close to a spot's best for frogs mostly because the any-frog chance at a frog-rich spot is high on most warm nights (tree frogs hardly care about rain), not because rain is under-weighted. Caveat: people who look for frogs go out more on wet nights, which these counts cannot fully remove.

## Safety limits warn, they never zero a score (Lucas, 29 Dec 2026)

Gusts over 40 km/h, storms and flood rain used to set a night's score to 0. Lucas: "dont make them 0, thats boring", and he wants to see what wind or rain does to each animal. Now the score, chances, colour and go word come from each species' own weather curves as on any night, and the limit adds a warning beside them: going out is not advised. The only cap is the word: never Definitely go on such a night (`goLevel` and `goForTen`). The great-night alert stays quiet when the day's rating carries the warning (under half the spots near the start safe). Past the old limits the curves carry on flat from their last measured point, so those numbers are estimates. The 40 km/h gust limit is unchanged: the shared forecast scales its blended gusts by 1.15 so it calls about as many gusty nights as the stations record (docs/research/forecast-check.md). On Plan a tile over the limit names it ("gusts 50 km/h"), and the storm word counts storms from 6pm, not an afternoon storm that has passed.

### The curve, the night lift and the day reference (29 Dec 2026, version 2)

With each kind straight against Australia's best nights, the best Sydney spots topped out near 75 and cold places (alpine Tasmania, the WA karri) read 0 every night. Lucas wants the best Sydney spots near 100 on a near-perfect night, places full of animals there more often, and poor places low but still telling nights apart. So each kind is now `10 x (value / reference)^0.7` (capped at 10), and the night's average is lifted by 1.15 (`KIND_CURVE`, `BALANCE_LIFT` in `src/scoring/scale.js`). Days came out too generous (Red Hands Cave at 100 on 18% of days), so the day reference is the 99.5th percentile of pooled days, not the 98th (`KIND_TOP`). All three are judgement calls, read off the refit of all 91 regions:

| Spot | Best potential, night | Nights at 90+ | Best potential, day |
|---|---|---|---|
| Red Hands Cave (Sydney) | 92 | 3.1% | 88 |
| The Duckhole (Sydney) | 87 | 1.2% | 80 |
| West Head Rd (Sydney) | 86 | 0.9% | 74 |
| Jumrum Creek (Cairns) | 100 | 26% | 79 |
| Davies Creek (Cairns) | 100 | 29% | 78 |
| Arve Falls (Tasmania) | 3 | 0% | 10 |

Snakes at The Duckhole read 100 on its best nights, the same as Cairns: snakes are hard to find everywhere, so a warm night at a Sydney spot with several snakes on its list reaches the top step too. Cairns gets there far more often (its usual night's snake value is about three times The Duckhole's).

## Wind, gusts and rain while out, against held-out records (29 Dec 2026)

Lucas wants to see what strong wind or rain does to each animal now that a safety limit only warns. The question: past about 25 km/h the wind curves are judgement calls, and night snakes have no wind factor at all. Test: Sydney night records per night of iNaturalist effort, 2016 to 2026 (the bands cache of `fit-night-bands.mjs`), each night's season taken out, the model's weather fitted on 2016 to 2022 and checked on 2023 to 2026. Each row is the share of finds against calm (or dry) nights, model and records side by side.

| Held out, 2023 to 2026 | Gusts 0-25 / 25-35 / 35-45 / 45+ km/h | Rain while out 0 / 0.1-1 / 1-4 / 4+ mm an hour |
|---|---|---|
| Frogs, model | 1 / 0.83 / 0.75 / 0.74 | 1 / 1.18 / 1.20 / 1.19 |
| Frogs, records | 1 / 0.85 / 1.08 / 0.72 | 1 / 1.39 / 1.27 / 1.27 |
| Night snakes, model | 1 / 1.38 / 1.74 / 1.35 | 1 / 0.72 / 0.46 / 0.15 |
| Night snakes, records | 1 / 1.76 / 1.87 / 1.61 | 1 / 0.72 / 0.66 / 0.55 |
| Geckos, model | 1 / 1.13 / 1.24 / 1.05 | 1 / 0.92 / 0.95 / 0.81 |
| Geckos, records | 1 / 1.16 / 1.28 / 1.14 | 1 / 1.02 / 0.77 / 0.37 |

Gusty nights around Sydney are mostly warm northwesterly nights, so the warmth lifts snakes and geckos more than the wind takes off. The model already follows the records on gusts for every group, including 45 km/h and over (41 nights held out). Night snakes show no drop with wind, so they still get no wind factor. Nothing changed:

- **Frogs in light rain** read a little higher in the records than in the model (1.39 against 1.18). People who look for frogs go out on wet nights, which lifts frog records more than the effort count can take out, so this is not taken as a fault (the same caveat as the frog rain test above).
- **Geckos in steady rain** (1 to 4 mm an hour) read lower in the records (0.77 against 0.95 held out, 0.55 against 0.93 before), but on 39 finds in both periods together, short of a fit. Watch it at the next refit.
- **Heavy rain** (4 mm an hour and over) came on only 13 nights in 11 years, too few to test. Past the old flood limit every curve carries on flat from its last measured point, so those numbers are estimates.
- Day reptiles were not in this test: the cache holds night records only.

Each species' wind and rain are already drawn in Intel's Best conditions to find it (the wind strip, with gusts dashed and the safety limit marked), so nothing new is needed on screen.

## Quiet country (1 Jan 2027)

Lucas asked why walks around Deua and Wamban score low in good bush: fewer animals, or observer bias? Both. Two faults in "Thin country" above made quiet areas lower than they should be, and a third put hill walks in a coastal climate.

- **Range gaps.** A species counted only with an Atlas square within 20 km. German Creek Road had no Diamond Python or Small-eyed Snake, because their nearest squares are 23 km off. Now a species 20 to 30 km off is added at 0.5 of its habitat rate and 30 to 40 km off at 0.3 (`FAR_RANGE`), nothing beyond. One tied to a kind of ground is not guessed at from further out where the ground was never measured.
  - **Test.** 264 species, 690 tenth-degree squares holding NSW walks, Atlas records from 1980 to 2012 against records since 2013. Share with records within 20 km since 2013, by how far off the nearest square was before, and that as a share of species that already had one:

| Records nearby since 2013 | Within 20 km before | 20 to 30 km | 30 to 40 km | 40 to 50 km | 50 to 70 km |
|---|---|---|---|---|---|
| Under 100 | 31% | 15% (0.48) | 8% (0.26) | 4% (0.14) | 1% (0.05) |
| 100 to 1,000 | 69% | 36% (0.52) | 20% (0.29) | 14% (0.20) | 7% (0.10) |
| Over 1,000 | 87% | 41% (0.47) | 29% (0.33) | 19% (0.22) | 12% (0.14) |

  - The share holds however much people looked, so it is not only effort. The Atlas asked us to slow down before 12 of 276 species were read: those are left out.
- **Blanks from places an animal never lived.** The country-wide rate divided by every well-surveyed spot in Australia, so a southern frog was marked down for being missing from Cairns. Now a blank counts only at spots in the species' range (`r` beside `n` and `k`).
  - **Test.** Each region with 3 or more well-surveyed spots was left out in turn and its records predicted from the rest (4,713 region, habitat and species rows). Recorded on average 0.457; the old rates said 0.303, the new 0.462. Squared error 0.180 before, 0.137 after; in NSW outside Sydney 0.125 before, 0.122 after.
  - **Toned down.** High rates carried from elsewhere still ran high (0.87 said, 0.74 found), so what is over 0.3 keeps 0.75 of itself (`CARRIED`). Fitted on half the regions and tested on the other half, both ways round: 0.155 to 0.121 and 0.214 to 0.145. In NSW outside Sydney about 0.115.
- **Climate at the height of the walks.** Regions whose walks' median height was more than 150 m from where their climate was read now read it at a walk near the median (`climatePoint`, `--climate-only` in `scripts/fit-regions.mjs`). Narooma's was at sea level. Regions with under 5 walks are left.
- **What changes.** Only habitats with fewer than 3 well-surveyed spots in their region: Sydney, Batemans Bay and the Blue Mountains keep the same scores from the first two changes. Widening the range to a flat 45 km, or counting every animal inside the experts' range outlines in full, was tried and turned down: it lifted some areas far more than the records support.
- **Limits.** Records near a walk are not proof an animal is on it, and its absence from records is not proof it is not. The best nights stored for each region (`data/score-scale.json`) catch up at the next monthly refit.

## Big bush first (Lucas, 1 Jan 2027)

Lucas saw suburban strips (Smalls Creek, Lane Cove Valley) in Sydney's top 10 and asked for a bias to big bush, then said "real bush" means any potential habitat, open arid country too, and not towns or backyards. The score out of 100, and each kind's, is multiplied by the natural land around the walk to the power 0.4 (`bigBush()` in `src/spot-habitat.js`): 95% keeps 98% of its score, 50% keeps 76%, 15% keeps 47%.

- **The measure.** `natural3000` is the share of the dry land within 3 km that is natural habitat; `joined3000` is the part of it joined up with the walk. The score uses the middle of the two, so habitat cut off by houses, farmland or wide water counts half. A road does not cut habitat (40 m pixels).
- **What counts as natural.** Away from buildings (under 10% built-up pixels within about 100 m), trees, shrubs, wetland and mangrove count, except plantations and orchards. Grass, bare ground, dunes, rock and salt lakes count where the national land use map ([ABARES, December 2023](https://doi.org/10.25814/2w2p-ph98), 50 m) says conservation, minimal use, grazing on native vegetation, native forest or wetland. Sown pasture, crops, parkland and town do not. The older measure read desert as cleared: Millstream was 7% bush within 1 km and is 100% natural.
- **Farmland and plantation: a judgement call, leaning on studies.** Only seven kinds of reptile were caught in open farmland beside mallee (Schutz and Driscoll 2008), and pine plantations in southern NSW held few of the frogs of the native forest beside them ([Lemckert et al. 2005](https://consensus.app/papers/details/w:161bfe68-35e6-4bfc-9563-b6459743a56c/), which also reports Parris and Lindenmayer 2004). All read as abstracts only. Some common frogs and lizards do use both, so counting them as nothing is a little hard on farm country. In the tropical north pine held as many kinds of lizard as native forest but not the snakes ([Mott et al. 2009](https://consensus.app/papers/details/w:3b496407-1403-46de-a90f-5f60aa218075/), abstract only).
- **What rests on evidence: the direction.** In five Sydney reserves cut off for decades, 0 to 40% of the original snake species were left against 56% on a bigger farmland site, no goannas, and about half the skinks ([White and Burgin 2004](https://doi.org/10.7882/fs.2004.087)). Only large Sydney reserves keep most of their reptile species ([Shea 2010](https://doi.org/10.7882/fs.2010.015)). A 338 ha reserve in Perth lost three or four of 29 kinds, two of them snakes ([How et al. 2022](https://doi.org/10.1002/ece3.9081)). Across 207 sets of patches the middle species-area slope was 0.22, and 0.27 for patches inside towns ([Matthews et al. 2015](https://ora.ox.ac.uk/objects/uuid:a4ad149a-39ab-4f76-adaf-7d2185db1060)). All four read in full.
- **What is a judgement call: the size.** Lucas picked 0.4 from three sizes. See the check below.
- **What it does not touch.** The chance shown for a species. Those that follow bush already have their own fitted cut (`coverShare`), and common ones that do well in small patches keep their chance. The value the national scale is fitted from is also before it, so no refit is needed.

### Checked against our own records (1 Jan 2027)

`scripts/fit-bush-cover/around.py`, `around_sydney.py` and `around_country.py`.

- **1 km was too small.** iNaturalist records beside 182 Sydney walks, fitted on finds before 2022 and tested on later ones, with effort held level. Gain in log likelihood over effort alone, 39 species:

| Measure | 500 m | 1 km | 2 km | 3 km | 5 km | 10 km |
|---|---|---|---|---|---|---|
| Older bush measure | | 103 | 100 | | | |
| Natural habitat | 134 | 150 | 170 | 173 | 163 | 154 |
| Joined up with the walk | | 155 | 175 | 177 | 173 | 162 |
| Middle of the two (used) | | | 173 | **178** | 171 | |

- **2, 3 and 5 km are close.** 3 km is the best of a flat top, not a sharp answer. Snakes did best at 2 to 3 km and day reptiles at 3 to 5 km; joined-up habitat helped frogs most; geckos barely follow any of them.
- **The rest of the country leans the same way, less firmly.** Kinds recorded near about 2,100 to 2,500 walks, tested on places left out of the fit: 3 km beat 1 km in five of six ways of splitting the country, and wider was often better still. But the size of the gain changes a lot with the split, those records are gathered up to about 2 km from a walk, and very wide circles partly just say which part of the country it is. So Sydney's test decided.
- **The size of the joined-up patch alone is a worse measure** (52 to 56; patch over 1,000 ha 69).
- **Fewer kinds in cut-off bush, at the same effort.** In 20 observer-days, walks in patches under 300 ha (12 walks) gave 7.7 kinds against 10.3 in patches over 5,000 ha (55 walks). Small against all others: 0.75 of the number (95% range 0.65 to 0.84). Snakes 0.41 (0.17 to 0.71), frogs 0.60 (0.32 to 0.91), geckos 0.69 (0.31 to 1.17, unsure), day reptiles 0.90 (0.77 to 1.04, unsure).
- **Is 0.4 about right?** Near Sydney kinds found rose with the measure to the power 0.16 (0.08 to 0.24) for all, 0.74 (0.28 to 1.21) for snakes, 0.18 for frogs, 0.25 for geckos and 0.06 for day reptiles (the last three could be 0). Frogs, lizards and snakes average about 0.4, which is how the night score is made up. It is harsher than the records support for day lizards.
- **How many animals, not kinds.** No study found measured reptiles or frogs per hectare against patch size in Sydney. Elsewhere it goes both ways, so no chance is cut for it.

### Terrys Creek and polluted water (1 Jan 2027)

The council's 2024 to 2025 tests (read in full for Terrys Creek) found low oxygen and nitrogen and phosphorus over the guideline at both sites on both visits, water insects in the poor range but among the best of the five Ryde creeks, and bacteria under the limit ([City of Ryde](https://www.ryde.nsw.gov.au/files/assets/public/v/1/publications/environment/water-quality/water-quality-monitoring-report-spring-2024-autumn-2025.pdf)). All four Terrys Creek walks now carry that test, not one. Common frogs still get no pollution cut: in the upper Blue Mountains, town streams polluted by sewage and stormwater held more frogs of more kinds than clean ones in the park ([Lane and Burgin 2008](https://consensus.app/papers/details/w:709036db-5e97-4802-b498-ef28241ac4f1/), abstract only). Frogs of clean headwaters (Red-crowned Toadlet, Giant Burrowing Frog) keep theirs.

## New for you (Lucas, 30 Dec 2026)

The box at the top of Intel ranks the animals someone has not seen yet by the chance of finding each this month on its best walk inside the search distance (`src/next-new.js`). It uses the scores' own parts and never changes one.

- **Chance.** Lives there x found in 2 hours, with the month's season (its middle day) and the best weather its region really gets for that animal (`weather` in `data/score-scale.json`: the best real nights of 2016 to 2025).
- **Cool months.** Those best nights are the year's, so in winter they would promise a night that never comes. A month's reach is its usual evening (`climate.evening`) plus 4 degrees at night and 9 by day; when an animal's best starts above that, its chance is cut to what its own temperature curve gives there, and the wording says "about 15 degrees, as warm as July gets". Measured on the past nights kept for trip plans (64 regions, December to March, 2016 to 2025): one night in ten was 3.5 to 4.8 degrees above the usual evening, one day in ten 9.4 to 10.8. The other months were not measured, so there 4 and 9 are a judgement call.
- **Best walk.** The nearest of the walks within a tenth of the best chance (judgement call), so a walk 50 km away is not named over one next door for half a percent.
- **Weather to wait for.** Read off the same curves (`idealRange`), so it cannot disagree with the ideal weather chart.
- **Next good night (or day).** The first of the next 7 whose forecast on that walk gives at least 0.8 of the good weather the chance is worked out for, on the animal's own curves; a night over a safety limit never counts. 0.8 is a judgement call. On the past December and January nights of three regions (Blue Mountains, Canberra, Cairns) a Striped Marsh Frog keeps 41 to 60% of nights in the Blue Mountains, 70 to 89% in Cairns and 12 to 13% in Canberra, and Bandy-bandy and Thick-tailed Barking Gecko keep 17 to 20% in the Blue Mountains. In the Dandenongs under 10% of nights pass for any of them. When some animal has none, the box says once "No date means nothing in the next 7 days suits it". Without a forecast nothing is said.
- **Threatened animals** are given by park, and only a park that holds more than one of our walks; otherwise only "somewhere within" the search distance.
- **Seen** is the life list. Heard but never seen still counts as new.
