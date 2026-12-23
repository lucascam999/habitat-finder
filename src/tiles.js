// Which habitat tile a place sits in. No Leaflet here, so Node tests can use it.
// Zone tiles are cut on the standard web map grid at this zoom.
export const TILE_ZOOM = 12;

// Keys of the zone tiles that cover a bounding box.
export function tilesFor(bounds, z = TILE_ZOOM) {
  const n = 2 ** z;
  const x = (lng) => Math.floor(((lng + 180) / 360) * n);
  const y = (lat) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const keys = [];
  for (let tx = x(bounds.west); tx <= x(bounds.east); tx++) {
    for (let ty = y(bounds.north); ty <= y(bounds.south); ty++) keys.push(`${tx}_${ty}`);
  }
  return keys;
}
