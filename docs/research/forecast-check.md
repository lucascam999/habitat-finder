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
