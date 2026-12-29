# Species research log

Overnight runs (about 2 species a night, Lucas's targets first). Each entry: what changed and why. Numbers: `docs/research/species-ratios.txt`.

## 22 Dec 2026 (evening push)
- Giant Burrowing Frog, Golden-crowned Snake, Bandy-bandy, Death Adder, Thick-tailed Gecko: own curves (see scoring-model.md, "Target species guilds").
- Lesueur's Velvet Gecko, Diamond Python, Broad-headed Snake: checked, group curves kept.
- Night bands refitted (data/night-bands.json) so the colours use the new curves.

## 23 Dec 2026 (overnight, 15 local species)
Picked by share of records at Lucas's spots (data/local-records.json). Ratios are each species' share of the evening's group records, within season, against 10 years of Sydney weather. Curves are the ratio times the group curve, shrunk halfway towards no effect: estimates, not field measurements.

New own curves:
- **Common Eastern Froglet**: cool nights count for more (share 1.6 below 14 C, 0.3 at 24 C or more). Lemckert 2001 found it calls in every month and temperature did not predict calling. Rain keeps the ground frog curve.
- **Eastern Dwarf Tree Frog**: some rain helps, heavy rain does not (share 1.3 after 1 to 5 mm in 3 days, 0.46 after 30 mm or more).
- **Broad-tailed Gecko**: loses less on cool nights than other geckos, likes humid evenings and evenings after rain.
- **Eastern Stone Gecko**: warm, dry nights (1.8 at 24 C or more, under 0.5 after 5 mm of rain in 3 days). Only 54 records, so marked a judgement call.

Checked, kept as they were (no pattern beyond the current curves): Peron's Tree Frog, Leaf-green Tree Frog, Striped Marsh Frog, Red-crowned Toadlet (toadlet curve already matches), Wallum Rocket Frog (likely mixed with other rocket frogs), Blackish Blind Snake, Marsh Snake, Brown Tree Snake, Small-eyed Snake, Diamond Python, Lesueur's Velvet Gecko.

Check (species records on the best third of nights vs the worst third, earlier curve vs own curve; 2023 on, curves fitted on all years so not fully independent): froglet 1.43 to 1.64, dwarf tree frog 0.41 to 0.68, Broad-tailed 1.11 to 1.13, stone gecko 2.75 to 4.20.

Night bands refitted.

## 24 Dec 2026 (overnight, 4 species)
Every night species with records at Lucas's spots is now done, so this run took the next most-recorded Sydney night species: Green Tree Frog, Screaming Tree Frog, Verreaux's Tree Frog and Red-naped Snake.

- **Screaming Tree Frog: own curve.** A heavy-rain breeder (FrogID: breeds in spring and summer after heavy rain). Within season its share of evening frog records was 0.79 on dry nights and 2.1 after 30 mm or more in 3 days. New 3-day rain curve 0.29 dry to 1 after 35 mm (estimate, shrunk halfway). Check on 2023 to 2026 nights: records on the best third of nights against the worst third, 37 vs 18 with its own curve, 32 vs 26 before.
- **Green Tree Frog: checked, tree frog curve kept.** Its share rose after big rain (1.57 after 30 mm or more), but a curve from that did not beat the tree frog curve on 2023 to 2026 nights (38 vs 26, against 44 vs 23).
- **Verreaux's Tree Frog (17 records) and Red-naped Snake (16): too few evening records for a species curve; group curves kept.**

Night bands refitted.

## 25 Dec 2026 (overnight, 3 species, light run)
Next most-recorded Sydney species after the 24 Dec run. No curve changed.
- **Broad-palmed Rocket Frog (27 evening records):** shares bounce between rain bins (2.1 after 1 to 5 mm in 3 days, 0.25 after 15 to 30 mm) with 1 to 17 records a bin: too few for a curve. Group frog curve kept.
- **Lesueur's Stony Creek Frog (30 records):** 24 of the 30 fall on hot, dry, windy evenings, which looks like one or two nights of bulk uploads rather than a weather response. Group frog curve kept.
- **Tiger Snake (14 records, dusk group):** too few evening records; it stays a dusk target on the dusk curve (diurnal, Butler et al. 2005).

## 26 Dec 2026 (overnight, Mount Wilson species)
For Lucas's Mount Wilson trip. Checked the night species recorded within 15 km of Mount Wilson against the app: all are in species-profiles. Mountain frog records (884 since 2016) were matched to Sydney evening weather, because the mountain weather archive hit its daily limit. Rain over 3 days transfers across the region; temperature does not, so no temperature curve changed.
- **Blue Mountains Tree Frog (79 evening records): joins the tree frog rain curve.** Its share did not rise with rain and fell after 30 mm or more in 3 days (its breeding streams flood). Before, it used the frog group curve, which keeps rising with rain. Estimate, small sample.
- **Common Eastern Froglet in the mountains (60 records):** rises with rain as in Sydney; curve kept.
- **Highlands Copperhead, Mustard-bellied Snake, Tiger Snake:** diurnal, so dusk group only; kept.
- **Still Sydney-only:** the night temperature curves. Mountain nights at Mount Wilson often sit at 12 to 15 C. A mountain temperature fit needs the Mount Wilson weather archive (rerun /tmp/mw approach when Open-Meteo's limit resets).

Night bands refitted.

## Next
1. Intel conditions chart (matrix plus strips) for every species.
2. Weekly: recheck the curves as records grow; small-count species first (stone gecko, Marsh Snake, Small-eyed Snake).

## 26 Dec 2026 (every species within 100 km of Mount Wilson)
Listed first from published lists and ranges, with records as support: Greater Blue Mountains World Heritage Area reptile and frog checklists (May 2021), NPWS Vertebrate fauna of north-western Wollemi, FrogID, NSW threatened species profiles; then Atlas of Living Australia and iNaturalist counts.

- **20 added.** Frogs: Booroolong, Beeping Froglet, Barking Marsh, Sudell's, Wrinkled Toadlet, Southern Brown Tree Frog, Southern Heath Frog. Snakes: Dwyer's, Proximus Blind Snake, Brown-snouted Blind Snake. Lizards: Trunk-climbing Skink, Southern Forest Cool-skink, Boulenger's Skink, Tree Skink, Bougainville's Skink, Two-clawed Worm-skink, Pink-tailed Worm-lizard, Bathurst Grassland Earless Dragon, Nobbi, Leaden Delma.
- **10 corrected or filled out.** Shingleback, Lively Rainbow Skink and Tree-base Litter-skink are native here, not escapees or strays.
- **Left out, with the reason.** Moritz's Leaf-tailed Gecko (stops at the Hunter River); Blue-bellied Black Snake (not on the checklist, doubtful records); Lowland Copperhead; Little Whip Snake (northern limit Crookwell); Hunter Valley Delma (Maitland to Muswellbrook); Yellow-spotted and Southern Bell Frogs (old records only); White's relative Liopholis modesta (checklist only, no record within 100 km); Central Bearded Dragon (pets); Giant Banjo Frog, Desert Tree Frog and other inland species with stray records only.
- **Weather curves** for the new species are borrowed from their group (share 0), so Intel labels them as estimates. The weekly refit gives a species its own once it has enough records.
- **Bathurst Grassland Earless Dragon** has no openly licensed photo (`noOpenPhotos`).
- **Near the start point.** `scripts/species-ranges.py` keeps the 20 km squares each species has 2 or more Atlas records in since 1980. Intel uses them only to choose what to list. Search, targets and the life list still cover every species. Records can include strays, so a listed species is not proof of a wild population.

## 26 Dec 2026 (every species recorded around a live spot)
Compared Intel with every name the Atlas of Living Australia holds per 20 km square over the whole area (`scripts/species-coverage/`).

- **Added**: Ruddy Tree Frog (split from the Red or Desert Tree Frog in 2025).
- **Corrected**: Rough-scaled Snake is native on the Central Coast (Australian Museum) and is now a night snake, not a stray. Striped Rocket Frog lives here at its southern edge. All six sea turtles are now marked threatened (nationally listed). Dubious Dtella and Three-toed Snake-skink are strays and hidden.
- **Filled out**: sea turtles, sea snakes, missing sizes, frog diets. Where research found nothing the profile says so.
- **Left out**: pets, zoo animals and misfiled names, each with a reason in `scripts/species-coverage/names.json`.
- `tests/unit/species-coverage.test.js` fails when a new spot's area has a species with no full profile.

## 26 Dec 2026 (for the northern spots)
Nine species that the new spots north to about 32.4 S need: Hunter Valley Delma (endangered), Friendly Sunskink, Eastern Ranges Rock Skink, Eastern Shovel-nosed Snake, Red-tailed Calyptotis, Eastern Crevice Skink, Moritz's Leaf-tailed Gecko (endangered), Blue-speckled Forest Skink, Mountain Stream Frog. All are native there by published range; three were left out this morning only because no spot was near them. Weather curves are borrowed from their groups. No source read gives a season for most of the skinks, and the profiles say so.

## 26 Dec 2026 (100 to 200 km out)
The finder's list named 39 species recorded in the ring that Intel lacked. Atlas squares now cover lat -35.8 to -31.2, lng 148 to 153 (`recorded.json`, `species-ranges.json`).
- **Written up (24)**: Canberra Grassland Earless Dragon, Striped Legless Lizard, Manning River Helmeted Turtle, Alpine Water Skink, Little Whip Snake, Davies' Tree Frog, Northern Corroboree Frog and Yellow-spotted Bell Frog (all threatened, area level only), Olive Delma, Excitable Delma, Eastern Hooded Scaly-foot, Dendy's Toadlet, Montane Sunskink, Inland and Ragged Snake-eyed Skinks, Rose's Shadeskink, Southern Spiny-tailed Gecko, Eastern Tree Dtella, Elegant Velvet Gecko, Oriental and Brown-blazed Ctenotus, Timid Slider, Eastern Robust Slider, Prong-snouted Blind Snake.
- **Old or wrong names for a species we have (7)**: Lerista muelleri, Oedura monilis, Tympanocryptis pinguicolla, Cyclodomorphus branchialis, Suta spectabilis, Ctenotus spaldingi, Saproscincus challengeri. See `names.json`.
- **Left out (8)**: Crinia insignifera, Gekko gecko, Hydrophis ocellatus, Morethia taeniopleura, Anilios endoterus, Strophurus ciliaris, Cyclorana alboguttata, Diplodactylus tessellatus. Mostly one survey each, outside the published range; reasons in `names.json`. The last two are the closest calls: put them back if new records turn up.
- Alpine Water Skink was listed as vulnerable in NSW in April 2025.
- Weather curves are borrowed from their groups until there are enough records.

## 27 Dec 2026 (overnight run)
Fitted the next species by Sydney night record count (scripts/fit-species-ratios.py on the 2016 to 2022 caches), looking for a weather response beyond their group curve.
- **Green and Golden Bell Frog (34 records), Broad-palmed Rocket Frog (32) and Eastern Stony Creek Frog (25):** too few records for a pattern. The bins jump around with no steady direction for temperature, humidity or rain. Group frog curve kept.
- **Broad-headed Snake (23):** no records below 18 C, against 127 group records on such nights, which the night snake temperature curve already covers. Nothing else stands out. Group curve kept.
- Same night, separate work: rain in the days before was tested for every snake and lizard group (scripts/fit-prior-rain.py, PR 360). Only small skinks gained, and they now have their own `rain72` curve.
- Next runs: recheck these species once the weekly refit adds 2023 to 2026 records. Wallum Rocket Frog stays on the group curve, because its records are likely mixed with other rocket frogs.

## 28 Dec 2026 (overnight run)
Next species by Sydney night record count (scripts/fit-species-ratios.py; caches now run to 2026).
- **Lesueur's Velvet Gecko (66 night records, a target):** flat for temperature, humidity, rain and wind, a little more often on cool nights (1.2 to 1.7 below 16 C, few records). Gecko group curve kept.
- **Leaf-green Tree Frog (246):** no steady pattern beyond the tree frog guild (a higher share on dry-air nights under 60% humidity, against no change from 60 to 100%, so not used). Guild kept.
- **Lesueur's Stony Creek Frog (36):** 20 of its records come from a few hot, dry, windy nights, so the bins show where people went, not the frog. Group curve kept.
- **Common Scaly-foot:** a day reptile here, so its night share is not a fair test. Left on the day curves.
- Night bands refitted (`scripts/fit-night-bands.mjs`) after 27 Dec's new curves: 10-day rain for toadlets and froglet, blind snakes, Marsh Snake.
- Next: Burton's Legless Lizard and Dainty Tree Frog have about 30 records each; recheck the small-count curves as records grow.

## 29 Dec 2026 (overnight run)
Next species by Sydney night record count (scripts/fit-species-ratios.py, caches to 2026). A species gets its own curve only with 20 or more timed records that agree with a source; none did this time, so no curve changed and the night bands stand.
- **Brown Tree Snake (41 of 745 snake records):** flat for temperature, humidity, rain and wind. Snake group curve kept.
- **Dainty Tree Frog (11):** 7 of its 11 records came after 5 mm or more in the past day, and 5 after 15 mm (7 times its share), the heavy rain pattern of the Screaming Tree Frog. Too few records to set a curve; tree frog guild kept. Recheck as records grow.
- **Red-naped Snake (17):** no records below 20 C, against about 6 expected from the group. Its relative the Orange-naped Snake showed no temperature link on the road ([McDonald et al. 2013](https://doi.org/10.1071/ZO13003)), and 17 records is under the limit, so the group curve stays.
- **Tiger Snake (14), Small-eyed Snake (12), Spotted Marsh Frog (13), Smooth Toadlet (12):** too few, bins jump with no steady direction (Smooth Toadlet's cool-night share follows its season). Group or guild curves kept.
- **Ornate Burrowing Frog (29):** no rain or temperature pattern beyond the burrowing frog guild it is in. Guild kept.
- **Burton's Legless Lizard (28 of 992 gecko-cache records):** warmer, drier evenings and none in rain. It is scored as a day reptile, whose temperature curve already rises to 26 C. The dry-air share rests on 13 records, too few to add, so nothing changed.
- Next: recheck Dainty Tree Frog and Red-naped Snake once they pass 20 records.

## 29 Dec 2026, five changes from the full-text reading

- **Angle-headed Dragon movement: high fidelity, from its own study.** Manning and Ehmann 1991 (spool tracking near Coffs Harbour, read in full) found male territories of about 300 to 700 square metres with the same core area kept over time, and daily moves of 2.4 to 80 m. Repeat records beside a walk now lift it as for other animals that stay put. Not tested on held-out records for this species alone: it is on 48 walks, all from the Watagans north, too few for a test of its own; the lift by fidelity was tested across all groups on 26 Dec.
- **Cascade Tree Frog triggers: basis species** (McDonald and Davies 1990, Conondale Ranges). Wording only; no score reads it.
- **Southern Water Skink: avoidsSevere dropped.** Driscoll et al. 2025 (162 sites, read in full) found fire severity did not predict occurrence or abundance. Fire is not scored for this species (only `FIRE_TESTED`), so no score moves.
- **Snake cruise rate kept at 1.5.** Outeiral 2005's text and its own figure disagree on which way round; the evidence record says both. Read the other way the five-study average would be about 2.3 times on foot, so this is left until a second source settles it.
- **Striped Marsh Frog joins the frogs that tolerate slightly salty water** (`SALT_TOLERANT`), from Hopkins 2020 Table 1 (a pond beside a coastal lagoon at about 6 ppt), like Common Eastern Froglet and Green and Golden Bell Frog at about 5 ppt. It still needs fresh water beside the trail to count. No spot lists it above occasional on a tidal zone, so no score moves today.
