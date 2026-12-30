# Weather and activity science: evidence review

Checked 19 Dec 2026. Every source below is a record in [`data/evidence.json`](../../data/evidence.json) with its link and how far it was read (full text, abstract, or unverified). Anything not backed by a source is marked **judgement call**.

## Headline findings

1. **Season matters most, for frogs and snakes alike.** Day of year was the top predictor of calling in 67 of 100 Australian frogs ([Thompson et al. 2022](https://doi.org/10.1111/ddi.13634)). In a year of nightly snake counts, season dominated and weather explained surprisingly little ([Brown & Shine 2002](https://researchers.mq.edu.au/en/publications/influence-of-weather-conditions-on-activity-of-tropical-snakes/)).
2. **Recent weather beats tonight's weather for frogs.** The previous 10 days of weather predicted calling better than the same day ([Thompson et al. 2022](https://doi.org/10.1111/ddi.13634), read in full 30 Dec 2026). Within breeding seasons the top predictors were the 10-day mean minimum (importance 0.772) and maximum (0.716), then rain over the past 10 days (0.651), humidity (0.557) and moon (0.429), well ahead of rain over 3 days (0.238) or on the day (0.018). Rain over the previous 72 hours helped 8 of 9 pond frogs ([Lemckert, Penman & Mahony 2013](https://ro.uow.edu.au/articles/journal_contribution/Relationship_of_calling_intensity_to_micrometeorology_in_pond_breeding_frogs_from_central_eastern_New_South_Wales/27712863/1)).
3. **18 C is the authoritative night floor for nocturnal elapids.** The NSW threatened reptile guide sets air above 18 C for spotlighting Pale-headed and Dunmall's snakes, ideally 1 to 2 days after rain on humid nights ([NSW BAM reptile guide 2022](https://www.environment.nsw.gov.au/sites/default/files/threatened-reptiles-biodiversity-assessment-method-survey-guide-20220563.pdf)). Sydney's small nocturnal elapids select mean body temperatures of 18.1 to 23.4 C in a lab gradient (about 20 C for Golden-crowned and Small-eyed, 22 C for Marsh Snake) ([Llewelyn, Shine & Webb 2005](https://doi.org/10.1071/ZO04037)).
4. **The moon matters for some animals, not all.** [Cheng et al. 2026](https://doi.org/10.1111/geb.70354) (231 studies, read in full 30 Dec 2026) found no significant overall moonlight effect in amphibians or reptiles as a whole. But strictly nocturnal reptiles were about 26% less active under bright moonlight, while burrowing frogs were more active on moonlit nights. The reptile sample is small (13 species).
5. **Geckos like warm, humid nights.** NSW guidance for three geckos: avoid below 16 to 18 C or below 60% humidity ([NSW BAM reptile guide 2022](https://www.environment.nsw.gov.au/sites/default/files/threatened-reptiles-biodiversity-assessment-method-survey-guide-20220563.pdf)).

## The six audit items

| Audit item | Verdict from the evidence |
|---|---|
| Gust veto | No paper gives a gust number. NSW says avoid windy nights because wind disperses calls, with no number ([NSW frog guide 2020](https://www.environment.nsw.gov.au/sites/default/files/nsw-survey-guide-for-threatened-frogs-200440.pdf)). The only number found is 20 km/h from [Melbourne Water](https://www.melbournewater.com.au/sites/default/files/2017-10/Frog-Census-handbook-for-schools_0.pdf). Gust veto stays Lucas's rule, a judgement call. |
| Season counted twice | Confirmed as a problem. Season deserves the biggest single weight, counted once. Better still, score it per species from core calling months ([Lemckert & Mahony 2008](https://www.herpconbio.org/Volume_3/Issue_1/Lemckert_Mahony_2008.pdf)) rather than a blunt month gate. |
| Rain bands | Supported in direction: recent rain helps, heavy rain during the walk hurts ([NSW frog guide 2020](https://www.environment.nsw.gov.au/sites/default/files/nsw-survey-guide-for-threatened-frogs-200440.pdf)). No paper gives mm bands for Sydney, so the bands are a judgement call. Road-cruised snakes also rose with rain in [McDonald 2012](https://doi.org/10.1016/j.jaridenv.2011.11.028), though only month by month in the arid NT, and with every month in no weather measure predicted them. |
| Frog re-weight | Confirmed. The old model put rain highest for frogs; the paper ranks season, then temperature, then rain. The variable-importance numbers the old model quoted (0.651 and 0.238) are right, but they are the within-season figures for rain over 10 and 3 days; within season both 10-day temperatures rank above them. |
| Snake temperature band | Use 18 C air at 9pm as the floor where points start to be full (NSW guideline, applied to Sydney species as a judgement call). Do not treat the 18.1 to 23.4 C body range as an air band. |
| Lunar paper | Verified and read in full: Cheng et al. 2026, Global Ecology and Biogeography 35(11), e70354. A small negative suits frogs (none for burrowing frogs); strictly nocturnal snakes and geckos may deserve a larger one (about 26% less active, passed to the scoring thread to test). |

## Proposed frog weights (for the scoring thread)

Ranking from Thompson et al. 2022, mapped to points as a **judgement call**: Season 3, 10-day warmth 2, evening temp 1.5, rain history 1.5, wind 1, humidity 0.5, moon 0.5, day basking 0. Total 10.

## Other changes the evidence suggests

- **Day-basking factor (B) for night snakes has no support found.** The tiger snake cloud and max-temperature effect (likelier out on relatively cool, sunny days) is for daytime activity ([Butler et al. 2005](https://doi.org/10.1071/WR04027)), so it fits the dusk group, not nocturnal snakes. The python claim (28 to 30 C after a sunny day) was not found in either Slip and Shine 1988 abstract: unverified.
- **Humidity**: no gate (Lucas's rule), but NSW guidance backs a small positive weight for geckos and nocturnal snakes (60 to 70% thresholds).
- **Pressure**: stays out. [Brown & Shine 2002](https://researchers.mq.edu.au/en/publications/influence-of-weather-conditions-on-activity-of-tropical-snakes/) tested it and reported no effect.
- **Walk window**: frog surveys belong in the first 2 to 3 hours after sunset ([NSW frog guide 2020](https://www.environment.nsw.gov.au/sites/default/files/nsw-survey-guide-for-threatened-frogs-200440.pdf)), which fits the 8 to 11pm window.
- **Leaf-tailed gecko 17 C**: [Green 1973](https://doi.org/10.5962/p.433776) exists but could not be read. Unverified.

## Species activity conflicts (for the data thread)

- **Diamond Python**: radio-tracking near Sydney found it mainly diurnal ([Slip & Shine 1988](https://doi.org/10.1071/WR9880515)); the [Australian Museum](https://australian.museum/learn/animals/reptiles/diamond-python/) calls it nocturnal. `species.json` has it as nocturnal. Needs a decision.
- **Marsh Snake**: `species.json` has it diurnal (dusk group), but [Llewelyn, Shine & Webb 2005](https://doi.org/10.1071/ZO04037) found it most active at night, though often by day too (read in full 30 Dec 2026).

## Gaps still to research

- None of the papers listed here before: Thompson 2022 and Llewelyn 2005 were read in full on 30 Dec 2026.
- A Sydney or temperate study of snakes on roads at night, for the Bandy-bandy cruising score.
- Per-species calling months for Sydney frogs from Lemckert & Mahony 2008 and FrogID.

## Species activity calls (decided from the evidence)

Lucas's rule: these calls are made from the evidence, with the conflict written down.

- **Marsh Snake: nocturnal, so a night-snake target.** The one peer-reviewed study found it most active at night in summer enclosures, though often active by day as well ([Llewelyn, Shine & Webb 2005](https://doi.org/10.1071/ZO04037)), and [UOW's Snakes of the Illawarra](https://www.uow.edu.au/the-stand/2025/snakes-of-the-illawarra.php) describes it the same way, often crossing roads at night. [Snake Catchers](https://www.snakecatchers.com.au/marsh-snake.php) calls it diurnal; the peer-reviewed study wins over a commercial page.
- **Diamond Python: keep as a night target, likelihood occasional.** Why the sources disagree: radio-tracking near Sydney found pythons mostly move and bask by day ([Slip & Shine 1988](https://doi.org/10.1071/WR9880515)), but they are ambush hunters that sit still for long periods, and in the full text of [Fearn et al. 2001](https://www.researchgate.net/publication/263019033_Pythons_in_the_pergola_The_ecology_of_'nuisance'_carpet_pythons_Morelia_spilota_from_suburban_habitats_in_south-eastern_Queensland) the public's reports suggest carpet pythons almost always caught prey at night (Queensland subspecies, so indirect). The [Australian Museum](https://australian.museum/learn/animals/reptiles/diamond-python/) calls them nocturnal and [UOW](https://www.uow.edu.au/the-stand/2025/snakes-of-the-illawarra.php) says day or night. So at night you find them sitting in ambush in trees or on warm roads, rarely on the move. That fits "occasional", not "likely".
