"""Which state a place is in, and that state's own maps in place of the NSW ones.

The route and check scripts were written against NSW Government map layers.
Each asks for its layer by URL. Outside NSW they ask here first:

    extra, nsw = states.other(layer_url, box, where)

- nsw: True when any of the box is in NSW, so the script still asks the NSW layer.
- extra: GeoJSON features (lng, lat) from every other state the box touches,
  with the NSW layer's field names, so the script needs no other change.
A box across a border gets both.

One file per state, scripts/states/<state>.py (qld, vic, act, sa). national.py has the
maps that cover all of Australia, for a state with none of its own. It has a
function for each name in LAYERS below. Each takes a box (w, s, e, n) and gives
back a list of features with the properties listed. Return everything in the
box: `where` is applied here. A layer the state has no map for must raise
NoMap: "nothing here" and "nobody has mapped this" are never the same answer.
It may also have:
- dem(box, path): write a ground model, metres, EPSG:28356 (national.py's grid() in the far west), about 5 m cells, and return
  True, or return False when there is none.
- ground(box): {'public': [shape], 'private': [shape], 'lots': [shape], 'veg': [(shape, zone id or None, community, formation)]}
  for the habitat map, and 'check': [shape] for government land where nobody says whether the public may walk. public is land anyone may walk on, private is housing and
  business land, lots are house lots; the last two are cut out of it with a
  margin.
- public(box): features anyone may walk on, forests(box): state forests, each with
  stateforestname, and road_land(box): road reserves. Only the area finder (scripts/areas) asks. Without them it reads
  public land from ground(), which is much slower, and names no forest.
- no_entry(box): shapes nobody may walk into; aboriginal_places(box): shapes of
  declared places, or None when the state keeps its list private (saved as
  "no-list"). Needs both, or no spot in that state can be checked.
- pollution_sources(): [{kind, what, url, shape}] for the whole state, kinds as in
  scripts/spot-habitat/pollution.py, or None when the state publishes no such
  list (saved as unknown). `place` is optional: without it the locality is asked for.
- locality(lng, lat): the suburb or locality a point is in, or None.
- SOURCES: {'roads', 'water', 'contours'}, each {url, title}: credits build.py saves on a route.
- CREDITS: [{title, url}] for the habitat map.
"""
import importlib.util, json, re
from functools import lru_cache
from pathlib import Path

import shapely
from shapely.geometry import Point, box as rectangle, shape

HERE = Path(__file__).resolve().parent


class NoMap(Exception):
    """This state publishes no map of what was asked for."""


# What each NSW layer is called here, and the fields the scripts read from it.
LAYERS = {
    # functionhierarchy (1 to 5 main roads, 6 street, 7 service road, 8 vehicle track, 9 path, 11 lane), surface (0 unknown,
    # 1 sealed, 2 unsealed, 3 unsealed 4WD), operationalstatus (1 open), roadontype (7 through water), roadnamebase, roadnametype
    'NSW_Transport_Theme/MapServer/5': 'roads',
    'NSW_Elevation_and_Depth_Theme/MapServer/2': 'contours',  # elevation (m)
    # topoid (a whole number, unique in the country), hydroname, hydronametype, perenniality, classsubtype (1 creek, 2 canal). Drawn downstream.
    'NSW_Water_Theme/MapServer/5': 'creeks',
    'NSW_Water_Theme/MapServer/6': 'water_areas',  # topoid, classsubtype (1 lake, pond, dam or swamp)
    'NSW_Water_Theme/MapServer/1': 'falls',  # generalname, ancillaryhydrotype (6 waterfall)
    'Estuaries/Estuaries/MapServer/0': 'estuary',  # TYPE ('ESTUARY'): tidal water
    'Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2': 'salt_marsh',  # StateForm ('Saline Wetlands'): mangrove and saltmarsh
    'EDP/Estate/MapServer/0': 'estate',  # NAME, NAME_SHORT, TYPE: national parks, state forests and the like
    'EPI_Primary_Planning_Layers/MapServer/2': 'zoning',  # SYM_CODE: R2 housing, RE1 public land
    'NSW_Land_Parcel_Property_Theme/MapServer/8': 'lots',  # shape_Area (square metres)
    'NPWS_Fire_History/MapServer/0': 'fires',  # FireYear (201920 for the 2019-20 season), FireType (1 wildfire, 2 planned), Label
}
GEOLOGY = re.compile(r'NSW_SeamlessGeology_Zone56_(\w+)/MapServer/\d+$')  # geology(box): Unit_Name, Dominant_Lithology, cover (True for loose ground over the rock)
# Maps other states answer in full through another layer, so nothing is missing.
COVERED = ('Hosted/NSW_Fire_History/FeatureServer/0',)


@lru_cache(None)
def borders():
    out = {n: shape(g) for n, g in json.loads((HERE / 'borders.json').read_text())['states'].items()}
    for g in out.values(): shapely.prepare(g)
    return out


def state_of(lng, lat):
    """'NSW', 'QLD', 'VIC', 'ACT' and so on: the nearest one for a point out at sea."""
    p = Point(lng, lat)
    return next((n for n, g in borders().items() if g.contains(p)), None) or min(borders(), key=lambda n: borders()[n].distance(p))


def states_in(box):
    """Every state a box (w, s, e, n) touches."""
    r = rectangle(*box)
    return [n for n, g in borders().items() if g.intersects(r)] or [state_of((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)]


def bands(items, at, nsw):
    """[(latitude to scale metres by, items)], so one scale never stretches over the whole country.

    at(item) gives (lat, lng). NSW stays one band at the latitude its checks were
    always measured with; elsewhere each whole degree is its own."""
    out = {}
    for i in items:
        lat, lng = at(i)
        out.setdefault(nsw if state_of(lng, lat) == 'NSW' else -round(abs(lat)), []).append(i)
    return sorted(out.items())


@lru_cache(None)
def adapter(state):
    f = HERE / f'{state.lower()}.py'
    if not f.exists(): raise SystemExit(f'No maps set up for {state}: write scripts/states/{state.lower()}.py first (see states.py)')
    spec = importlib.util.spec_from_file_location(f'state_{state.lower()}', f)
    module = importlib.util.module_from_spec(spec)
    module.NoMap = NoMap
    spec.loader.exec_module(module)
    module.NoMap = NoMap
    return module


def keep(where, p):
    """Whether a feature passes the simple filters the scripts use: "a=1", "a in (1,2)", "a>1 AND a<4"."""
    if where.strip() == '1=1': return True
    for part in re.split(r'\s+AND\s+', where, flags=re.I):
        m = re.fullmatch(r"\s*(\w+)\s*(>=|<=|=|>|<|in)\s*(.+?)\s*", part, flags=re.I)
        if not m: raise SystemExit(f'states.keep cannot read the filter "{where}"')
        name, how, want = m.group(1), m.group(2).lower(), m.group(3)
        values = [v.strip() for v in want.strip('()').split(',')] if how == 'in' else [want]
        values = [v[1:-1].replace("''", "'") if v.startswith("'") else float(v) for v in values]
        have = p.get(name)
        if have is None: return False
        if how in ('in', '='): ok = have in values
        else: ok = {'>': have > values[0], '<': have < values[0], '>=': have >= values[0], '<=': have <= values[0]}[how]
        if not ok: return False
    return True


@lru_cache(None)
def set_up(state):
    """Whether the state has its own file here yet."""
    if (HERE / f'{state.lower()}.py').exists(): return True
    print(f'{state} has no maps set up yet (scripts/states/{state.lower()}.py): only the other side of the border is read')
    return False


def beside_mapped(state, r):
    """Whether a box lies within about 15 km of another state that has maps."""
    return any(g.distance(r) < 0.15 for s, g in borders().items() if s != state and (s == 'NSW' or (HERE / f'{s.lower()}.py').exists()))


def beyond(box):
    """The states other than NSW to ask about this box. One with no maps set up is
    passed over beside one that has them (a Tasmanian islet lies 10 km off Wilsons
    Promontory), and so is one that is nearly all sea or within about 15 km of a
    state with maps (South Australia starts 2 km from Nelson). Any other box
    wholly inside such a state stops the run."""
    here = states_in(box)
    if len(here) == 1:
        r = rectangle(*box)
        if here != ['NSW'] and not (HERE / f'{here[0].lower()}.py').exists() and borders()[here[0]].intersection(r).area < r.area / 10: return []
        if here != ['NSW'] and not (HERE / f'{here[0].lower()}.py').exists() and beside_mapped(here[0], r):
            set_up(here[0])  # says so in the log
            return []
        return [s for s in here if s != 'NSW']
    return [s for s in here if s != 'NSW' and set_up(s)]


def other(layer, box, where='1=1'):
    """(features from the other states in this box, whether NSW is in it too)."""
    here = states_in(box)
    rest = beyond(box)
    if not rest: return [], True
    nsw = 'NSW' in here
    if any(layer.endswith(c) for c in COVERED): return [], nsw
    rock = GEOLOGY.search(layer)
    name = 'geology' if rock else next((n for tail, n in LAYERS.items() if layer.endswith(tail)), None)
    if not name: raise SystemExit(f'{layer}: no name in scripts/states/states.py, so {" and ".join(rest)} cannot answer')
    out = []
    for s in rest:
        get = getattr(adapter(s), name, None)
        if get is None: raise SystemExit(f'scripts/states/{s.lower()}.py has no {name}()')
        try: got = get(tuple(box))
        except NoMap as e: raise SystemExit(f'{s} has no map for {name}: {e}')
        if rock:  # NSW splits the ground into six layers: loose cover, then rock
            want = {'CSP': True, 'PTB': False}.get(rock.group(1))
            got = [f for f in got if want is not None and bool(f['properties'].get('cover')) == want]
        out += [f for f in got if f.get('geometry') and keep(where, f['properties'])]
    return out, nsw


def joined(name, box, *args):
    """One list from every state but NSW in this box that has the function `name`, for lists of shapes."""
    out = []
    for s in beyond(box): out += getattr(adapter(s), name)(tuple(box), *args) or []
    return out
