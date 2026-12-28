# Frogs, snakes and lizards from the wildlife atlases (28 Dec 2026)

Lucas asked for as much public frog data as possible. After FrogID ([`frogid-data.md`](frogid-data.md)) and iNaturalist, these are the largest sets shared for reuse through the [Atlas of Living Australia](https://www.ala.org.au). Licences were read on each source's own page on 28 Dec 2026. Thank you to everyone who recorded these.

| Source | Records used, since 2000 | Licence |
|---|---|---|
| [NSW BioNet Atlas](https://collections.ala.org.au/public/show/dr368) | 360,935 | CC BY 4.0 |
| [Victorian Biodiversity Atlas](https://collections.ala.org.au/public/show/dr1097) | 78,572 | CC BY-NC 4.0 |
| [WildNet, Queensland](https://collections.ala.org.au/public/show/dr1132) | 63,925 | CC BY 4.0 |
| [ACT Wildlife Atlas](https://collections.ala.org.au/public/show/dr2008) | 9,389 | CC BY-NC 4.0 |
| [Australian Wildlife Conservancy surveys](https://collections.ala.org.au/public/show/dr499) | 56,463 | CC BY 4.0 |
| [Melbourne Water Frog Census](https://collections.ala.org.au/public/show/dr737) | 12,172 | CC BY 4.0 |
| [Glenelg Hopkins Soundscape Project](https://collections.ala.org.au/public/show/dr23984) | 2,956 | CC BY 4.0 |
| [Australian Museum](https://collections.ala.org.au/public/show/dr340) | 13,095 | CC BY 4.0 |
| [Museums Victoria](https://collections.ala.org.au/public/show/dr342) | 10,413 | CC BY 4.0 |
| [Queensland Museum](https://collections.ala.org.au/public/show/dr344) | 13,359 | CC BY 4.0 |
| [Australian National Wildlife Collection](https://collections.ala.org.au/public/show/dr341) | 3,581 | CC BY 4.0 |
| [NatureMapr](https://collections.ala.org.au/public/show/dr19123) | 9,961 | CC BY 3.0 AU |

Frogs, snakes and lizards together. Counts are from 28 Dec 2026. The newest are at the top of `data/atlas-records.json`, remade monthly by `scripts/frogid/atlases.mjs` (`frogid.yml`). Changes made here: records are counted by day near each spot, and no single record is shown. The Victorian atlas's page gives both CC BY and CC BY-NC; the stricter one is followed, so nothing made with it may be sold.

## How they are used

- **Near a spot:** separate days a frog was recorded within the spot's radius since 2000, one day in one square of about 2 km counting once, however many frogs a survey counted.
- **Beside a walk:** days in the last 5 years within 300 m, only where the record gives its accuracy. They count like iNaturalist visits. A frog on FrogID or iNaturalist there on the same day is one visit.
- **Not for season, time or weather:** surveys go out on chosen nights, so they say where a frog is, not when it calls.

## Left out

- Threatened animals, on the national list or the list of the state the spot is in, and any place a source has blurred.
- Rescued animals (a rehab record says where a person was), records marked unconfirmed or needing verification, and records with no exact day.
- ClimateWatch and other sets where nothing says an expert checked the name.

## Snakes and lizards

Added after the frogs, for the animals Lucas looks for most. They follow the same rules, and three more:

- **No call-outs.** A third of the reptiles in BioNet come from its wildlife rescue database, and thousands more carry a rescuer's or snake catcher's note ("Unsuitable Environment"). People call them to houses, so all are left out. For the Golden-crowned Snake that is most of its records.
- **No houses or streets.** A record counts only where under 10% of the ground within 100 m is built up on [ESA WorldCover 2021](https://esa-worldcover.org) (CC BY 4.0), the measure used for the bush around walks. That took out 9,834 of 92,205 near spots.
- **Animals that move count far less.** Nearby records only say the species lives in this bush, however many there are. Days beside the walk add to that: up to 40% of the remaining doubt each for geckos and small skinks, 15% for snakes and large lizards unless a study says otherwise (`src/scoring/fidelity.js`).

Do they say something? At spots where people use iNaturalist beside the walk (15 or more reptile visits in 5 years), how often did someone find the species there since Dec 2021, by what the atlases had before that:

| Animal | No atlas record | Nearby, one day | Nearby, 2+ days | Beside the walk, one day | Beside the walk, 2+ days |
|---|---|---|---|---|---|
| Snakes | 3% | 40% | 46% | 56% | 77% |
| Geckos | 1% | 24% | 47% | 60% | 86% |
| Small skinks | 1% | 32% | 43% | 39% | 66% |
| Mid-sized lizards | 5% | 46% | 61% | 73% | 94% |
| Large lizards | 7% | 50% | 66% | 74% | 91% |

Part of this is that common animals are recorded everywhere, so it shows the records can be trusted, not how much each one should add.

**What changed:** small on most scores. On 28 Dec 2026 the middle spot's snake chance rose by 0.2 points, geckos by none, and day reptiles by 2. The best-night chance of a Golden-crowned Snake rose at 171 spots, most at Yondeo Trail, Wallarah (4% to 8%).

## Do old frog records still say something?

Checked at spots with 60 or more FrogID nights since Nov 2017: of the frogs an atlas had there before that, how many did FrogID go on to hear?

| Last atlas record | On one day | On 2 or more days |
|---|---|---|
| 2000 to 2003 | 64% | 71% |
| 2004 to 2007 | 61% | 80% |
| 2008 to 2011 | 53% | 84% |
| 2012 to 2017 | 63% | 90% |

For frogs no atlas had there it was 5%. So even an old record is a good sign. The exception was the Brown Toadlet: on old record at 35 of these spots, and FrogID heard it at none. So where 60 or more FrogID nights have not found a frog, iNaturalist has none, and the atlases have none since Nov 2017, it is left out as likely gone.

## What the frogs changed

- Frogs near 730 of 881 spots. 1,068 frog and spot pairs that neither FrogID nor iNaturalist had, at 442 spots, and visits beside 81 walks.
- Copies are rare: 1 in 60 BioNet frogs since FrogID began has the same frog on FrogID within 300 m that day.
- Small on most scores. On 28 Dec 2026 the middle spot's frog chance rose by less than 1 point and one spot in ten by 2 or more. The largest: Blue Gum Loop, Williams River from 36% to 73%, and Narrabeen Lagoon Trail from 41% to 66%.
