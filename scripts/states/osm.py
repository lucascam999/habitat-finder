"""OpenStreetMap, shaped like the NSW layers the scripts read (states.py), for a
state whose own maps may not be shown to the public or read by a script.

A state file loads this and calls OSM(<state>, <ids>). It reads the files
osm_maps.py makes, from the folder in OSM_MAPS. ODbL 1.0, (c) OpenStreetMap contributors.

People draw this map, so a small creek or a house can be missing. "Nothing
here" from it means nobody has drawn it yet, so look at the aerial photo too.
"""
import importlib.util, math, os, re
from functools import lru_cache
from pathlib import Path

import shapely
from shapely import affinity
from shapely.geometry import box as rectangle, shape

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('national_maps', HERE / 'national.py')
national = importlib.util.module_from_spec(spec)
spec.loader.exec_module(national)
feature = national.feature
FOLDER = Path(os.environ.get('OSM_MAPS') or '/tmp/osm-maps')
CREDIT = 'https://www.openstreetmap.org/copyright'

ORDER = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5, 'unclassified': 6, 'residential': 6, 'living_street': 6,
         'service': 7, 'track': 8, 'footway': 9, 'path': 9, 'cycleway': 9, 'steps': 9, 'pedestrian': 9, 'bridleway': 9}
SEALED = re.compile(r'^(paved|asphalt|concrete|chipseal|paving_stones|sealed|bricks?|sett|metal|wood)')
NO = ('no', 'private')
BUSH = ('wood', 'scrub', 'heath', 'grassland', 'wetland', 'bare_rock')
# Land that is plainly not bush, whatever grew there once.
WORKED = {'landuse': ('grass', 'farmland', 'farmyard', 'meadow', 'orchard', 'vineyard', 'residential', 'industrial', 'commercial', 'retail', 'quarry', 'construction', 'brownfield', 'cemetery',
                      'recreation_ground', 'salt_pond', 'plant_nursery', 'greenhouse_horticulture', 'landfill', 'village_green', 'railway', 'depot', 'education', 'religious'),
          'leisure': ('pitch', 'golf_course', 'playground', 'garden', 'sports_centre', 'swimming_pool', 'track', 'dog_park', 'marina', 'stadium'),
          'natural': ('water', 'sand', 'beach', 'shoal', 'reef', 'mud'), 'golf': ('fairway', 'green', 'tee', 'rough')}
SALT = ('mangrove', 'saltmarsh', 'tidalflat')
# Named tidal water: the map rarely marks it as tidal.
TIDAL_NAME = re.compile(r'\b(Inlet|Estuary|Harbour)$|^(Swan|Canning|Frankland|Kalgan) River', re.I)
SALT_REACH_M = 1500  # how far tidal plants say the water beside them is salty: a judgement call
LOT_M = 27  # a 27 m square is about 730 square metres, an ordinary suburban lot
VERGE_M = 9  # half a street with its verges, taken out before housing is cut into lots


def joined(shapes):
    """One shape from many, ground only: a line or a point left in the mix breaks taking one shape from another."""
    return shapely.union_all([p for g in shapes for p in shapely.get_parts(national.sound(g)) if p.geom_type == 'Polygon'] or [shapely.Polygon()])


class OSM:
    def __init__(self, state, ids):
        self.folder, self.ids, self.state = FOLDER / state, ids, state
        self.places = lru_cache(16)(self._places)

    def rows(self, name, box):
        """[(shape, {tag: value})] in a box."""
        import pyarrow.compute as pc, pyarrow.parquet as pq
        f = self.folder / f'{name}.parquet'
        if not f.exists():
            raise SystemExit(f'{f} is missing: run python3 -I scripts/states/osm_maps.py <folder> {self.state} and set OSM_MAPS to the folder')
        w, s, e, n = box
        got = pq.read_table(f, filters=(pc.field('x0') < e) & (pc.field('x1') > w) & (pc.field('y0') < n) & (pc.field('y1') > s)).to_pylist()
        area = rectangle(*box)
        out = [(shapely.from_wkb(r.pop('g')), r) for r in got]
        return [(g, r) for g, r in out if g.intersects(area)]

    def _places(self, box):
        return [(national.sound(g), p) for g, p in self.rows('places', box)]

    def roads(self, box):
        out = []
        for g, p in self.rows('roads', box):
            kind = ORDER.get(p['highway'].replace('_link', ''))
            if kind is None or p['service'] in ('driveway', 'parking_aisle', 'drive-through'):
                continue
            surface = 1 if SEALED.match(p['surface'] or '') else 3 if p['4wd_only'] in ('yes', 'recommended') else 2 if p['surface'] or kind == 8 else 0
            shut = p['access'] in NO and p['foot'] not in ('yes', 'designated', 'permissive')
            words = (p['name'] or '').split()
            out.append(feature(g, {'functionhierarchy': kind, 'surface': surface, 'operationalstatus': 2 if shut else 1, 'roadontype': 1,
                                   'roadnamebase': ' '.join(words[:-1] or words) or None, 'roadnametype': words[-1] if len(words) > 1 else None}))
        return out

    def creeks(self, box):
        """Drawn downstream, as OpenStreetMap asks. A creek nobody marked as lasting is taken as one that can dry."""
        out = []
        for g, p in self.rows('streams', box):
            if p['waterway'] == 'tidal_channel' or g.geom_type != 'LineString':
                continue
            words = (p['name'] or '').split()
            out.append(feature(g, {'topoid': self.ids + int(p['osm_id']), 'hydroname': ' '.join(words[:-1] or words) or None, 'hydronametype': words[-1] if len(words) > 1 else None,
                                   'perenniality': 1 if p['intermittent'] == 'no' else 2, 'classsubtype': 2 if p['waterway'] in ('drain', 'ditch', 'canal') else 1}))
        return out

    def water_areas(self, box):
        """Fresh still water and swamps that are not marked salty, tidal or as filling only now and then."""
        out = []
        for g, p in self.places(box):
            swamp = p['wetland'] in ('marsh', 'swamp', 'reedbed', 'fen', 'bog', 'wet_meadow')
            if not (p['natural'] == 'water' or swamp) or 'yes' in (p['intermittent'], p['tidal'], p['salt']) or p['water'] in ('wastewater', 'basin') or p['landuse'] == 'salt_pond':
                continue
            out.append(feature(g, {'topoid': self.ids + 5 * 10 ** 11 + int(p['osm_id'] or p['osm_way_id']), 'hydroname': p['name'], 'classsubtype': 1}))
        return out

    def falls(self, box):
        return [feature(g, {'generalname': p['name'], 'ancillaryhydrotype': 6}) for g, p in self.rows('falls', box)]

    def salty(self, box):
        """Mangroves, saltmarsh, tidal flats and water marked tidal."""
        return [g for g, p in self.places(box) if p['wetland'] in SALT or p['tidal'] == 'yes' or (p['natural'] == 'water' and TIDAL_NAME.search(p['name'] or ''))]

    def estuary(self, box, known=()):
        """Tidal water: the salty plants and flats, and river water close to them. `known` are shapes of estuaries to add.

        No open map says where the tide stops, so this errs towards salty and frogs are not promised beside it."""
        lat = math.radians((box[1] + box[3]) / 2)
        kx, ky = 111320 * math.cos(lat), 110574
        metres = lambda g: national.sound(affinity.scale(g, kx, ky, origin=(0, 0)))
        pad = SALT_REACH_M / kx
        wide = (box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad)
        salt = [metres(g) for g in self.salty(wide)] + [metres(g) for g in known if g.intersects(rectangle(*wide))]
        if not salt:
            return []
        near = shapely.union_all(salt).buffer(SALT_REACH_M)
        rivers = [metres(g).intersection(near) for g, p in self.places(wide) if p['natural'] == 'water' and p['water'] in ('river', 'lagoon', None)]
        both = shapely.union_all(salt + rivers)
        return [feature(affinity.scale(g, 1 / kx, 1 / ky, origin=(0, 0)), {'TYPE': 'ESTUARY'}) for g in shapely.get_parts(both) if g.area > 0]

    def salt_marsh(self, box):
        return [feature(g, {'StateForm': 'Saline Wetlands'}) for g, p in self.places(box) if p['wetland'] in ('mangrove', 'saltmarsh') and p['tidal'] != 'no']

    def zoning(self, box):
        """The use drawn on the map as a NSW zone code. Land nobody has drawn a use for is left out."""
        out = []
        for g, p in self.places(box):
            use = p['landuse']
            code = {'residential': 'R2', 'farmland': 'RU1', 'farmyard': 'RU1', 'orchard': 'RU1', 'vineyard': 'RU1', 'industrial': 'E4', 'commercial': 'E4', 'retail': 'E4', 'military': 'SP2', 'recreation_ground': 'RE1'}.get(use)
            code = code or {'park': 'RE1', 'nature_reserve': 'C2'}.get(p['leisure'])
            if code:
                out.append(feature(g, {'SYM_CODE': code}))
        return out

    def lots(self, box):
        """House-sized pieces of the land drawn as housing, less its streets: an estimate, for a state whose lot map may not be used."""
        homes = [g for g, p in self.places(box) if p['landuse'] == 'residential']
        if not homes:
            return []
        lat = (box[1] + box[3]) / 2
        dy, dx = LOT_M / 110574, LOT_M / (111320 * math.cos(math.radians(lat)))
        streets = shapely.union_all([g.buffer(VERGE_M / 111000) for g, p in self.rows('roads', box) if ORDER.get(p['highway'].replace('_link', ''), 9) <= 6])
        ground = shapely.union_all(homes).intersection(rectangle(*box)).difference(streets)
        out = []
        for g in shapely.get_parts(ground):
            if g.geom_type != 'Polygon':
                continue
            x0, y0, x1, y1 = g.bounds
            squares = [rectangle(x0 + i * dx, y0 + j * dy, x0 + (i + 1) * dx, y0 + (j + 1) * dy) for i in range(math.ceil((x1 - x0) / dx)) for j in range(math.ceil((y1 - y0) / dy))]
            for part in shapely.intersection(squares, g):
                area = part.area / (dx * dy) * LOT_M ** 2
                if area > 150:
                    out.append(feature(part, {'shape_Area': area}))
        return out

    def worked(self, box):
        """Everything drawn as something other than bush, as one shape. A park counts unless trees, scrub, swamp or a nature reserve are drawn in it."""
        plain, parks, bush = [], [], []
        for g, p in self.places(box):
            if any(p[k] in v for k, v in WORKED.items()) or p['leaf_type'] == 'needleleaved':
                plain.append(g)
            elif p['natural'] in BUSH or p['leisure'] == 'nature_reserve':
                bush.append(g)
            elif p['leisure'] == 'park':
                parks.append(g)
        return joined([joined(plain), joined(parks).difference(joined(bush))])

    def bush(self, box):
        """Everything drawn as trees, scrub, heath, grassland, swamp or a nature reserve."""
        return [g for g, p in self.places(box) if (p['natural'] in BUSH and p['leaf_type'] != 'needleleaved') or p['leisure'] == 'nature_reserve']

    def reserves(self, box):
        """Council bushland anyone may walk in: nature reserves, and the bush drawn inside parks."""
        open_ = [(g, p) for g, p in self.places(box) if p['access'] not in NO]
        parks = shapely.union_all([g for g, p in open_ if p['leisure'] == 'park'])
        return [g for g, p in open_ if p['leisure'] == 'nature_reserve'] + [g.intersection(parks) for g, p in open_ if p['natural'] in BUSH and g.intersects(parks)]
