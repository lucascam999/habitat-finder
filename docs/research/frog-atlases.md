# Frogs from the wildlife atlases (28 Dec 2026)

Lucas asked for as much public frog data as possible. After FrogID ([`frogid-data.md`](frogid-data.md)) and iNaturalist, these are the largest sets shared for reuse through the [Atlas of Living Australia](https://www.ala.org.au). Licences were read on each source's own page on 28 Dec 2026. Thank you to everyone who recorded these.

| Source | Frog records used, since 2000 | Licence |
|---|---|---|
| [NSW BioNet Atlas](https://collections.ala.org.au/public/show/dr368) | 224,858 | CC BY 4.0 |
| [Victorian Biodiversity Atlas](https://collections.ala.org.au/public/show/dr1097) | 47,795 | CC BY-NC 4.0 |
| [WildNet, Queensland](https://collections.ala.org.au/public/show/dr1132) | 36,123 | CC BY 4.0 |
| [ACT Wildlife Atlas](https://collections.ala.org.au/public/show/dr2008) | 617 | CC BY-NC 4.0 |
| [Australian Wildlife Conservancy surveys](https://collections.ala.org.au/public/show/dr499) | 27,648 | CC BY 4.0 |
| [Melbourne Water Frog Census](https://collections.ala.org.au/public/show/dr737) | 12,183 | CC BY 4.0 |
| [Glenelg Hopkins Soundscape Project](https://collections.ala.org.au/public/show/dr23984) | 2,956 | CC BY 4.0 |
| [Australian Museum](https://collections.ala.org.au/public/show/dr340) | 4,267 | CC BY 4.0 |
| [Museums Victoria](https://collections.ala.org.au/public/show/dr342) | 4,682 | CC BY 4.0 |
| [Queensland Museum](https://collections.ala.org.au/public/show/dr344) | 4,838 | CC BY 4.0 |
| [Australian National Wildlife Collection](https://collections.ala.org.au/public/show/dr341) | 1,288 | CC BY 4.0 |
| [NatureMapr](https://collections.ala.org.au/public/show/dr19123) | 2,452 | CC BY 3.0 AU |

Counts are from the first run. The newest are at the top of `data/atlas-records.json`, remade monthly by `scripts/frogid/atlases.mjs` (`frogid.yml`). Changes made here: records are counted by day near each spot, and no single record is shown. The Victorian atlas's page gives both CC BY and CC BY-NC; the stricter one is followed, so nothing made with it may be sold.

## How they are used

- **Near a spot:** separate days a frog was recorded within the spot's radius since 2000, one day in one square of about 2 km counting once, however many frogs a survey counted.
- **Beside a walk:** days in the last 5 years within 300 m, only where the record gives its accuracy. They count like iNaturalist visits. A frog on FrogID or iNaturalist there on the same day is one visit.
- **Not for season, time or weather:** surveys go out on chosen nights, so they say where a frog is, not when it calls.

## Left out

- Threatened frogs, and any place a source has blurred.
- Rescued animals (a rehab record says where a person was), records marked unconfirmed or needing verification, and records with no exact day.
- ClimateWatch and other sets where nothing says an expert checked the name.

## Do old records still say something?

Checked at spots with 60 or more FrogID nights since Nov 2017: of the frogs an atlas had there before that, how many did FrogID go on to hear?

| Last atlas record | On one day | On 2 or more days |
|---|---|---|
| 2000 to 2003 | 64% | 71% |
| 2004 to 2007 | 61% | 80% |
| 2008 to 2011 | 53% | 84% |
| 2012 to 2017 | 63% | 90% |

For frogs no atlas had there it was 5%. So even an old record is a good sign. The exception was the Brown Toadlet: on old record at 35 of these spots, and FrogID heard it at none. So where 60 or more FrogID nights have not found a frog, iNaturalist has none, and the atlases have none since Nov 2017, it is left out as likely gone.

## What it changed

- Frogs near 730 of 881 spots. 1,068 frog and spot pairs that neither FrogID nor iNaturalist had, at 442 spots, and visits beside 81 walks.
- Copies are rare: 1 in 60 BioNet frogs since FrogID began has the same frog on FrogID within 300 m that day.
- Small on most scores. On 28 Dec 2026 the middle spot's frog chance rose by less than 1 point and one spot in ten by 2 or more. The largest: Blue Gum Loop, Williams River from 36% to 73%, and Narrabeen Lagoon Trail from 41% to 66%.
