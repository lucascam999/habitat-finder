# Habitat science: what each group uses

Checked 19 Dec 2026. Machine-readable version: [`data/habitat-zones.json`](../../data/habitat-zones.json). Sources are records in [`data/evidence.json`](../../data/evidence.json).

## Base map

The [Native Vegetation of the Sydney Metropolitan Area v3.1](https://data.nsw.gov.au/data/dataset/the-native-vegetation-of-the-sydney-metropolitan-area-oeh-2016-vis-id-4489) (CC BY) covers Ku-ring-gai Chase, Lane Cove, Berowra Valley and Royal NPs. It is reachable from here as GeoJSON from the [NSW ArcGIS layer](https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2). Checked at West Head, Cowan Creek and Royal NP: all return a map unit.

## The 4 zones

Each map unit falls in a zone by its formation, with a few overrides:

| Zone | Formations | Overrides |
|---|---|---|
| Wet forest and gully | Rainforests, Wet Sclerophyll Forests | Coastal Sandstone Riparian, Gully, and Apple-Blackbutt Gully forests (S_DSF08, 09, 17) |
| Woodland and ridge | Dry Sclerophyll Forests, Grassy Woodlands | |
| Heath and rock | Heathlands, Grasslands | Rock |
| Wetland and creek | Forested Wetlands, Freshwater Wetlands | Water, Artificial Wetland |

Left out: cleared, urban, weeds, plantation, sand, beach spinifex, and saline wetlands (mangrove, saltmarsh, seagrass).

## Group potential per zone

| | Frogs | Night snakes | Geckos | Dusk |
|---|---|---|---|---|
| Wet forest and gully | likely | likely | possible | possible |
| Woodland and ridge | possible | likely | likely | possible |
| Heath and rock | possible | possible | likely | possible |
| Wetland and creek | likely | possible | occasional | likely |

The reason and sources for every cell are in the data file. The mapping from evidence to a label is a **judgement call** in every cell; the cells with no paper behind them at all are flagged `judgementCall` with an empty evidence list.

## Key habitat facts

- **Red-crowned Toadlet**: wet drainage lines below sandstone ridges; shelters on the ridges outside breeding; needs clean water, pH 5.5 to 6.5 ([BioNet](https://threatenedspecies.bionet.nsw.gov.au/profile?id=10692)).
- **Giant Burrowing Frog**: heath and woodland; breeds in soaks and hanging-swamp seepage lines; lives within 300 m of them ([BioNet](https://threatenedspecies.bionet.nsw.gov.au/profile?id=10398)).
- **Geckos and Broad-headed Snake**: rock near cliff edges on large outcrops ([Croak et al. 2012](https://doi.org/10.1371/journal.pone.0037982)); leaf-tails on rock walls and overhang undersides within about 2.5 m of the ground ([Mo 2014](https://doi.org/10.7882/AZ.2014.002)).
- **Golden-crowned Snake**: deep forest and sandstone, hunting sleeping lizards ([Australian Museum](https://australian.museum/learn/animals/reptiles/golden-crowned-snake/)).
- **Bandy-bandy**: follows blindsnake scent trails ([Greenlees et al. 2005](https://www.jstor.org/stable/4098634), read in full). The study's snakes were caught on a road after dark in dry sclerophyll forest around Sydney, which is a collecting note, not a habitat study: its habitat type has no measured source yet.
- **Urban reserves**: herp species have declined in every urban Sydney reserve studied ([White & Burgin 2004](https://researchers.westernsydney.edu.au/en/publications/current-status-and-future-prospects-of-reptiles-and-frogs-in-sydn/)). This backs ranking on habitat, not hiding urban spots.

## Biggest gap

Vegetation mapping does not show rock walls, cliff lines or overhangs, which matter most for geckos and Broad-headed Snakes. Next step: add a cliff and outcrop layer (such as NSW topographic cliff features) on top of the zones.
