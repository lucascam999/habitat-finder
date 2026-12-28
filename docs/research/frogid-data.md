# Everyone's FrogID records (28 Dec 2026)

Lucas asked for as much FrogID data as possible, for every frog. This is what is used, what is not, and what it changed.

## The source

[FrogID](https://www.frogid.net.au), Australian Museum: people record calls on their phones and the museum's experts name each frog. Its public release, [FrogID dataset 7.0](https://doi.org/10.15468/wazqft), comes through the [Atlas of Living Australia](https://collections.ala.org.au/public/show/dr14760) under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): credit it, and never charge for anything made with it.

- 1,183,011 records of 217 frogs, from 655,503 recordings by 44,397 people, Nov 2017 to 9 Nov 2024. Every one has a date and a time.
- A new release comes about once a year. `frogid.yml` asks weekly whether there is one.
- Places of sensitive frogs are blurred by FrogID before release. Those records never reach a spot, and no threatened frog gets a line at a spot at all.

Frogs from the state wildlife atlases and museums came next: [`frog-atlases.md`](frog-atlases.md).

## What stays out

FrogID's [terms](https://www.frogid.net.au/participate/terms-of-use/) (4.2, read 28 Dec 2026) do not allow its content to be copied into datasets without written permission. So the live map (records since Nov 2024) and other people's recordings are not used, not even for a private test. Permission is asked at research@frogid.net.au.

## A night

One person, one evening (noon to noon) and one square of about 2 km is one night, however many recordings they made. Otherwise a few very keen people would decide everything.

## What it changed

**Near each spot** (`data/frogid-records.json`): nights within 2 km, and separate visits beside the walk since Dec 2021. 766 of 881 spots have some, 536 beside the walk. They add 2,346 frogs to the lists of 696 spots that iNaturalist had no record of there. Example: Striped Marsh Frog along the Lane Cove Valley Walk from Terrace Road, none on iNaturalist, 49 nights on FrogID. A frog put in both on the same day is one visit (`data/frogid-visits.json`); 5% of Sydney's iNaturalist frogs had a double.

Does that say anything new? 13 frogs turned up beside a walk on iNaturalist in the 90 days to 28 Dec 2026 where iNaturalist had none near that spot before. FrogID already had 8 of the 13, though it fills only 3 in 100 of all such gaps. Few finds, but they point the right way.

Frog chances on 28 Dec 2026 rose at most spots: by 5 points at the middle spot and 23 or more at one in ten.

**Season** (`scripts/frogid/seasons.mjs`): the average of our curve and FrogID's, for frogs with 30 or more nights in an area. Checked on iNaturalist finds from 2023 on, which neither was built from:

| Area | Frogs | Before | After (nearer 0 is better) |
|---|---|---|---|
| Sydney | 18 | -2.3829 | -2.3684 |
| 6 other regions | 66 pairs | -2.2780 | -2.2593, better in 46 |

**Time of night:** averaged the same way. 19 frogs, -2.0059 before, -1.9921 after.

**Weather** (`scripts/frogid/fit-weather.py`): kept only where it did better on those later finds. The gains are small.

| Frog | Before | After (higher is better) |
|---|---|---|
| Striped Marsh | 0.2 | 3.9 |
| Peron's Tree | -1.2 | 0.9 |
| Leaf Green Tree | -10.8 | -4.8 |
| Verreaux's Tree | -1.8 | 0.8 |
| Green Tree | -2.4 | 0.5 |

Leaf Green is still worse than using no weather difference at all (0), only less so. For the Common Eastern Froglet, Eastern Dwarf Tree Frog, Screaming Tree Frog and Red-crowned Toadlet the curves we had did better, so they stay. Other frogs had too few later finds to test.

**Night colours:** refitted on the new curves. Held-out frog nights read much the same (Definitely go 1.15 times a Fair night, 1.19 before; Don't bother 0.23, 0.21 before), so this did not make good nights easier to tell from fair ones.

## Looked at and left alone

- **Chance of hearing a frog that is there:** FrogID recordings are a minute or so, often from the same back garden pond, so they do not say what an hour's walk finds.
- **Records follow people**, as on iNaturalist. A spot with no FrogID nights is unknown, not empty.
- iNaturalist's own totals on the spot page stay iNaturalist only.
