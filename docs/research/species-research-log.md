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

## Next
1. Intel conditions chart (matrix plus strips) for every species.
2. Weekly: recheck the curves as records grow; small-count species first (stone gecko, Marsh Snake, Small-eyed Snake).
