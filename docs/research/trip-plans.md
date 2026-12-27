# Trip plans: how far ahead can we see? (28 Dec 2026)

Lucas asked for trip plans for a range of places, from this week to a couple of months ahead, from long-range weather and past observations, with no AI. This is what was tested before relying on either. Code: `scripts/trips/build.mjs`, `scripts/trips/past-nights.mjs`, `src/trips-core.js`, job `.github/workflows/trips.yml`.

## Does a forecast help our night ratings, and for how long?

- **Forecasts tested:** NOAA's GEFS version 12 reforecasts ([open data on AWS](https://registry.opendata.aws/noaa-gefs-reforecast/)), 120 start dates, one a month from September to April, 2005 to 2019, out to 27 days.
- **What happened:** hourly weather from [NASA POWER](https://power.larc.nasa.gov/docs/services/api/temporal/hourly/) at eight places: Sydney, Blue Mountains, Lamington, Myall, Gundabooka, Hattah, Namadgi and Eden.
- **Measure:** the app's own weather curves for frogs, snakes and geckos, run on the forecast and on what happened, each against the usual value for that place and time of year. Temperature bias was removed (from the same start dates, so skill is slightly flattered). Skill is the share of the night-to-night differences explained, with each summer left out in turn. Gusts were not tested.

| Days ahead | Skill, one forecast run | Weight on the forecast | Skill, average of 4 to 5 runs |
| --- | --- | --- | --- |
| 1 | 0.65 to 0.69 | 0.76 | 0.68 to 0.73 |
| 3 | 0.59 to 0.60 | 0.73 | 0.63 to 0.66 |
| 5 | 0.48 to 0.49 | 0.68 | 0.50 to 0.53 |
| 7 | 0.20 to 0.28 | 0.48 | 0.30 to 0.34 |
| 8 | 0.13 to 0.16 | 0.39 | 0.21 to 0.22 |
| 10 | 0.06 to 0.07 | 0.27 | 0.12 to 0.13 |
| 12 | 0.00 | 0.08 | 0.02 |
| 15 to 21, whole week | 0.02 to 0.05 | 0.15 to 0.25 | 0.06 to 0.07 |
| 21 to 27, whole week | 0.00 to 0.02 | 0.1 | 0.01 to 0.02 |

**So:** plans lean on the forecast by those weights (`TRUST`), and use none past day 10. Today's models are better than this older one, so the weights are on the careful side. The rest of each night comes from the usual weather.

## Does a seasonal outlook help?

- El Nino is the main thing a seasonal outlook knows. Tested: NOAA's [Oceanic Nino Index](https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt) as known about six weeks before each month, against monthly night ratings at the same eight places, September to April, 2002 to 2025, each year left out in turn.
- It explained 0% to 14% of the year-to-year differences for snakes and geckos and under 9% for frogs, often nothing. In strong El Nino summers the ratings were only 2% to 11% above normal, from only six such months.
- ECMWF's 46-day and 7-month outlooks are available free through [Open-Meteo](https://open-meteo.com/en/docs/seasonal-forecast-api), but their past forecasts are not, so their use to us could not be measured.
- **So:** no seasonal outlook is used. Worth another look if past ECMWF outlooks can be had.

## What a plan past day 10 rests on

About 50 real nights: five dates within a week either side of the planned one, in each of the past ten years (Open-Meteo archive, ERA5), each run through the full scoring model at every walk, then averaged. The moon is known years ahead, so the darkest three nights are picked. The word on the card (Best, Good, Slow or Quiet time of year) is the Explore calendar's: the months people record animals in that region. Thunderstorms are not in the archive's codes, so they are not counted in the usual weather.

## Choosing trips

- A trip is three nights with a walk or cruise each night and up to two walks by day. Walks are picked one at a time for what they add: a species already likely from an earlier walk adds little.
- A trip's value is the sum of each species' chance over the trip, judged against how likely that species normally is to be found, as in the spot scores.
- Order: value x (value / the region's own best value in the plans)^4, so a place comes up when it is worth going. Each region is named once across the times, and regions within 120 km of each other are spread over different times where possible. The power, the 120 km and the three nights are judgement calls.
- Each region is read at one weather point, that of the scoring region most of its walks sit in, so a high walk and a low one share a forecast here. The spot's own page has its own forecast.
- Walks the repo holds teach nothing here, and no start point is used, so the plans are the same for everyone. Distance and target marks are added on the phone.
