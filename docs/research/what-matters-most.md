# What matters most for each species (27 Dec 2026)

Lucas: a find shouldn't lift a spot for good; the date, time and weather it was found in should count for more. This is how much each condition changes a species' chance across real Sydney evenings (October to March 2016 to 2025, Open-Meteo archive): the curve's value on a good night for that condition (90th percentile) divided by a poor one (10th percentile). The curves are the ones the scores use (data/scoring-model.json, each fitted to records and studies, see docs/research/scoring-model.md); "group" means the species still uses its group's curves. Time of night is not in the table: every species has its own hour-after-sunset curve (`afterSunset`), and the Best times chart on Today uses it.

| Species | Curves | Good night vs poor night |
|---|---|---|
| Giant Burrowing Frog | own | temperature x3.7, rain in 3 days x2.0, rain in 24 h x1.8, month (Oct to Mar) x1.5, wind x1.4, humidity x1.4 |
| Golden-crowned Snake | own | month (Oct to Mar) x3.1, temperature x3.1, humidity x1.9, wind x1.3 |
| Bandy-bandy | own | temperature x14.3, humidity x2.0, month (Oct to Mar) x1.6 |
| Thick-tailed Barking Gecko | own | temperature x6.6, month (Oct to Mar) x1.6, humidity x1.6, wind x1.3 |
| Lesueur's Velvet Gecko | group | temperature x3.7, month (Oct to Mar) x1.4, wind x1.3, humidity x1.0 |
| Southern Death Adder | own | temperature x22.9, rain in 3 days x3.3, month (Oct to Mar) x1.5 |
| Diamond Python | own | temperature x8.3, day heat x2.5, month (Oct to Mar) x1.4 |
| Broad-headed Snake | group | temperature x8.3, month (Oct to Mar) x2.4 |
| Red-crowned Toadlet | own | rain in 3 days x5.3, rain in 10 days x2.1, month (Oct to Mar) x1.9, temperature x1.7, wind x1.4, humidity x1.4 |
| Common Eastern Froglet | own | rain in 3 days x2.6, rain in 10 days x1.6, temperature x1.5, wind x1.4, humidity x1.4, month (Oct to Mar) x1.3 |
| Peron's Tree Frog | own | temperature x1.7, month (Oct to Mar) x1.7, wind x1.4, humidity x1.4, rain in 3 days x1.2 |
| Eastern Dwarf Tree Frog | own | temperature x1.7, rain in 3 days x1.5, wind x1.4, humidity x1.4, month (Oct to Mar) x1.3 |
| Striped Marsh Frog | own | rain in 3 days x2.6, month (Oct to Mar) x1.8, temperature x1.7, wind x1.4, humidity x1.4 |
| Leaf Green Tree Frog | own | month (Oct to Mar) x1.9, temperature x1.7, wind x1.4, humidity x1.4, rain in 3 days x1.2 |
| Broad-tailed Gecko | own | temperature x2.6, month (Oct to Mar) x1.9, wind x1.3, humidity x1.3, rain in 3 days x1.2 |
| Marsh Snake | own | temperature x17.2, month (Oct to Mar) x2.3 |
| Blackish Blind Snake | own | temperature x8.3, month (Oct to Mar) x1.6, rain in 3 days x1.4 |

Plain reading:
- **Snakes and geckos:** temperature is by far the biggest factor (3 to 23 times), then the month. Rain barely matters, except the Death Adder, which prefers a dry 3 days, and Diamond Python, which likes a hot day before.
- **Toadlets, froglets and marsh frogs:** rain in the last 3 days matters most, then rain over 10 days for toadlets and froglets.
- **Tree frogs:** fairly even across conditions; warmth and the month count most.
- **Giant Burrowing Frog:** warm nights first, then rain in the last 1 to 3 days.

How finds count now: a record shows the species lives in that bush (presence), and repeat records lift it more for animals that stay put (fidelity.js). A fresh find beside a walk adds a small lift that fades over 60 days (scoring/recent.js). Whether a night is good for it comes from the conditions above, the same everywhere.
