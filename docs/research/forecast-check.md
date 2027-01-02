# Forecast check: which forecasts match real Australian weather (29 Dec 2026)

Lucas: "i feel like your weather details and scores arent reflecting the actual weather rn". The app read one forecast, ECMWF, through Open-Meteo. BOM's own forecast can't be used in a public app without a paid licence ([BOM charges](http://www.bom.gov.au/other/charges.shtml)).

## Two faults

1. **Afternoons showed the morning's forecast.** Every second ECMWF run stops at 6 days. The reader wanted 7 and threw the whole run away, so the update out about midday Sydney time was never used. Open-Meteo's files still hold the run before for the last day, so nothing is missing. Fixed.
2. **One forecast is further out than three averaged.** Below.

## The test

- **Forecasts:** each day's 12:00 UTC run (out by early morning in Sydney), read from Open-Meteo's public run files as the app reads them. Ten were looked at: ECMWF, DWD ICON, UK Met Office, GFS, Meteo-France, GEM, CMA, JMA, and two made by AI (ECMWF AIFS, NOAA AIGFS). The mixes were compared on the 59 days all the main ones have, 2 Oct to 29 Nov 2026.
- **Real weather:** 44 airports, read hourly ([Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml)), and 44 BOM stations nearest the app's spots, many in bush or hills, daily highs, lows and rain gauges ([NOAA GHCN-Daily](https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily)).
- **Other seasons:** temperature again for 15 Jan to 15 Apr and Jun to Aug 2026, a day ahead.

Average miss, first full day ahead unless it says otherwise:

| | ECMWF alone | Three averaged, as the app does it |
|---|---|---|
| Temperature 8 to 11pm, spring | 1.09 C | 0.99 C |
| The same, late summer | 1.15 C | 1.06 C |
| The same, winter | 1.57 C | 1.32 C |
| The same, 6 days out (spring) | 1.50 C | 1.36 C |
| Hottest of the day | 1.64 C | 1.30 C |
| Rain in a day, at the gauge | 2.40 mm | 2.07 mm |
| Rain over 3 days | 5.8 mm | 5.1 mm |
| Humidity 8 to 11pm | 6.4 points | 5.6 points |
| Steady wind 8 to 11pm | 5.2 km/h | 5.0 km/h |
| Gusty nights (40 km/h or more) caught | 53% | 59% |
| Gusty nights called that weren't | 49% | 44% |

## What the app does

`blend()` in `scripts/forecast/open_data.py`:

- **ECMWF, DWD ICON and UK Met Office averaged**, the same three the storm check compares. More forecasts hardly helped: adding ECMWF's AI forecast took the evening from 1.08 to 1.03 C in the wider test but it comes in steps of 6 hours and misses the day's high. GFS made evenings worse.
- **The average, not the middle one**, for rain: the middle one missed soakings.
- **Half a degree warmer from about 7am to 4pm by the sun.** By day the average read about half a degree cool at the airports in every season tested. Nights are left alone: their error changes with the season. The bush stations were not used to choose this, and their highs got closer (1.61 to 1.30 C).
- **Wind without ICON**, which reads 6 km/h under the stations.
- **Gusts times 1.15.** Averaging flattens them, and the safety limit needs as many gusty nights as there really are. ECMWF's gusts are dropped after 90 hours: from there they are the strongest in 3 hours, and called over twice as many gusty nights as there were.
- **"Rain" on Plan from 0.2 mm in an hour**, which matched rain reported at airports best.

## Limits

- Highs still read about 0.8 C under the stations' own, partly because ours is the warmest hourly reading and theirs the warmest moment. BOM's forecast high is the warmest moment too, so expect ours a little lower.
- Airports report a gust only when it is well above the steady wind, so gusts were judged only on clear cases (118 gusty nights).
- The gust and rain numbers were chosen and tested on the same spring. Rain, wind, gusts and humidity have not been checked in other seasons.
- Cloud still comes from ECMWF alone. Not checked.
- A spot added since the last update, or a phone that can't reach the shared forecast, still gets ECMWF alone for a while.
- If ICON or the Met Office stops coming for 30 hours, the average is of the rest and the job says so.

Scripts: `docs/research/forecast-check/`. The run files are kept about 3 months, so a later run tests later days.

# Better weather data (2 Jan 2027)

Lucas: "we cant keep dealing with bad weather sources when that is one of the biggest factors in the app". Questions: how wrong is the app's weather in the mountains and for wind, what fixes it, and how do we know it stays the best.

## Real readings in the bush

The Bureau shares readings from about 560 Australian stations with the world's weather services, and the German one passes them on [from its open data server](https://opendata.dwd.de/weather/weather_reports/synoptic/international/) for a day: temperature, dew point, steady wind, hourly at about half of them and every 6 hours at the rest. 43 are above 600 m and 21 above 900 m, Mount Boyce (1,080 m, by Blackheath) and Thredbo among them. **No gusts.** Free gusts come from airports only.

Looked at and not used: the [NSW air quality network](https://data.airquality.nsw.gov.au/api/Data/get_SiteDetails) works without a key but has no gusts, and its Katoomba site gave nothing for 2 Jan 2027. Meteostat's Mount Boyce "hourly" values are a forecast (`dwd_mosmix` in its source column), not readings. Ogimet asks automatic visitors to stay away. The Bureau's website does too.

## Two forecasts made by AI, at night

Germany's AICON and Europe's AIFS, tested with the three in the app on every run of 18:00 UTC from 2 Oct to 27 Dec 2026, against 110 stations in [NOAA's hourly archive](https://www.ncei.noaa.gov/products/global-historical-climatology-network-hourly). Average miss, 7 to 10pm by the sun, next evening:

| | All | South-east | Stations above 250 m | December only |
|---|---|---|---|---|
| ECMWF alone | 1.32 C | 1.16 | 1.91 | 1.37 |
| The three averaged (the app until now) | 1.16 C | 1.00 | 1.74 | 1.19 |
| The three with AICON and AIFS | **1.09 C** | 0.95 | 1.62 | 1.12 |

- Closer by 0.07 C (95% range 0.06 to 0.08), in both halves of the test. From the 12:00 UTC runs, 2 Oct to 29 Nov, it was also closer 3 and 5 days ahead (0.08 and 0.07 C). Dawn too (1.07 to 1.01).
- By day they don't help enough: AIFS comes in steps of 6 hours and misses the afternoon, AICON alone gained 2%. So they join for the temperature from about 5:30pm to 5:30am by the sun, and nothing else changes.
- Adding America's GFS or Canada's GEM to the three made evenings worse.
- A check on readings that took no part in the test, the 562 stations on 1 and 2 Jan 2027: evenings 1.06 to 1.03 C over all of them, 1.38 to 1.24 C at those above 900 m. One day only.

## Everywhere, not just on average

Lucas: "i want it to be as best as possible everywhere". The same evening test split by kind of place and by state (`places.py`; kinds are in `scripts/weather-check/kinds.py`). Average miss, C:

| | Stations | ECMWF alone | The three | With the two AI forecasts |
|---|---|---|---|---|
| Coast (within 25 km, mild climate) | 34 | 0.95 | 0.86 | 0.77 |
| Inland (mild climate) | 15 | 1.02 | 0.82 | 0.75 |
| Dry country | 39 | 1.70 | 1.48 | 1.43 |
| Tropics | 19 | 1.43 | 1.31 | 1.23 |
| Mountains (600 m and up) | 3 | 1.23 | 1.12 | 0.99 |
| NSW | 20 | 1.27 | 1.06 | 1.02 |
| Victoria | 8 | 0.94 | 0.89 | 0.86 |
| Queensland | 40 | 1.31 | 1.09 | 0.99 |
| South Australia | 6 | 0.74 | 0.75 | 0.72 |
| Western Australia | 22 | 1.37 | 1.32 | 1.25 |
| Northern Territory | 10 | 2.03 | 1.78 | 1.73 |
| Tasmania | 4 | 1.17 | 0.97 | 0.79 |

- The new mix was the closest of the three in every one. Choosing another mix for a place from the first half of the days gave nothing sure on the second half anywhere, so there is one mix for the country for now.
- The Territory is the weakest: 0.9 C too warm over the whole test. Taking off what it leaned by early on made the later half worse (1.64 to 1.91 C), because the lean changed with the season. Not corrected.
- Only temperature in the evening, spring and early summer, and few stations in the mountains, South Australia and Tasmania. The daily check has 562 stations and looks at each kind of place for wind, humidity and afternoons too.

## The mountains, one day of readings (1 to 2 Jan 2027)

- **Too cold at night up high:** 1.5 C at stations above 900 m, 1.3 C with the two AI forecasts in.
- **Steady wind too light up high:** about 4 to 6 km/h under the stations above 600 m.
- **Gusts look too strong there, not proven:** at Mount Boyce the app said 40 to 43 km/h in the early evening while the steady wind stayed at 9 to 13. Across the country 36 of the 79 stations it called gusty that evening had a steady wind of 22 km/h or less. Only real gust readings can settle it.

One day is far too little to change anything by. The daily check below collects the rest.

## Which errors change the answer

Real forecast errors laid on 120 walks within about 300 km of Sydney over 5 nights (3 to 7 Jan 2027), scored by the app's own code:

| Error in | Score moves (of 100) | The word changes | Good or better flips | The not advised warning flips |
|---|---|---|---|---|
| Temperature | 3.4 | 18% | 5% | 0% |
| Steady wind | 1.0 | 6% | 3% | 0% |
| Humidity | 0.7 | 3% | 1% | 0% |
| Rain (size of error assumed) | 0.3 | 1% | 0% | 0% |
| Gusts (size of error assumed) | 0 | 0% | 0% | 5% |

So temperature first, then gusts, which alone decide the warning. Dry summer nights: rain would count for more in a wet week.

## Readings from the same afternoon

Can what stations nearby were out by correct the evening before someone leaves? Tested on the same 110 stations, numbers chosen on the first half and judged on the second. Readings from 2 to 4pm: no gain. Readings from 5 to 6pm by the sun (6 to 7pm daylight saving time): temperature 1.06 to 0.93 C from stations within 30 km, 0.96 to 0.88 from 30 to 60 km, little beyond. Humidity and wind: no gain away from the station itself. It would mean a new forecast for every phone each evening, for about 0.1 C, and only a few of the 110 are in hills. The daily check measures it on all the stations first.

## The daily check

`weather-check.yml` lays the app's forecast and eight others over the readings every day, 1 and 3 days ahead, and writes the `weather-check` branch: by kind of place, state and season. It opens an issue when another mix is at least 3% closer on days it was not chosen on, by more than chance, after 28 days, or when a forecast stops coming. Each kind of place and each state is judged on its own too, for another mix and for a steady lean one way, with a much stricter test of chance because that is about 150 looks a day. The readings are thrown away once compared. It never changes the app.

## What costs money

The Bureau's own feed to registered users ([charges, 2025/26](https://www.bom.gov.au/other/charges.shtml)): $1,271 once, $1,220 a year, and $341 a year for observations every 10 minutes across Australia: $2,832 the first year, $1,561 after. Its [licence](https://www.bom.gov.au/sites/default/files/2026-10/bureau-of-meteorology-data-licence-agreement-october-2026.pdf) allows use and adapting inside a product with credit, never passing the data on in its original form, so it could not sit in this public repository. Not bought.

Scripts: `ghcnh.py` (readings), `fetch-temperature.py`, `night.py`, `places.py`, `same-day.py` in `docs/research/forecast-check/`.
