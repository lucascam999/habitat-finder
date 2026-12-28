import com.onthegomap.planetiler.*;
import com.onthegomap.planetiler.config.Arguments;
import com.onthegomap.planetiler.geo.GeometryException;
import com.onthegomap.planetiler.reader.SourceFeature;
import com.onthegomap.planetiler.geo.TileCoord;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

/**
 * What goes on our own background map, and from which zoom. A Planetiler profile
 * (https://github.com/onthegomap/planetiler), run by build.sh.
 *
 * --what=base: roads, tracks, creeks, gates, parking and names from OpenStreetMap, sea from
 * osmdata.openstreetmap.de, the state governments' creeks near walks (creeks.py), and the tracks,
 * trails and bush roads on their maps that OpenStreetMap lacks (missing.py).
 * --what=world: only the sea, for the whole world at the far zooms, so the map has no edge.
 * --what=lines: height lines (heights.py).
 *
 * Zoom 12 is the closest made: it is accurate to about 2 m, so the app enlarges it.
 */
public class HerpMap implements Profile {
  static int MAX;
  static boolean WORLD;
  static final Map<String, Object[]> ROADS = new HashMap<>();
  static {
    for (String s : List.of("motorway", "trunk")) ROADS.put(s, new Object[]{"major", 5});
    ROADS.put("primary", new Object[]{"major", 7});
    ROADS.put("secondary", new Object[]{"mid", 9}); ROADS.put("tertiary", new Object[]{"mid", 10});
    for (String s : List.of("motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link")) ROADS.put(s, new Object[]{"mid", 11});
    for (String s : List.of("unclassified", "residential", "living_street", "road")) ROADS.put(s, new Object[]{"minor", 12});
    ROADS.put("service", new Object[]{"service", 12}); ROADS.put("track", new Object[]{"track", 11});
    for (String s : List.of("path", "footway", "bridleway", "steps", "cycleway", "pedestrian")) ROADS.put(s, new Object[]{"path", 12});
  }

  static boolean priv(SourceFeature f) { return f.hasTag("access", "private", "no") && !f.hasTag("foot", "yes", "permissive", "designated"); }

  @Override public void processFeature(SourceFeature f, FeatureCollector out) {
    String src = f.getSource();
    if (src.equals("ocean")) { if (f.canBePolygon()) out.polygon(WORLD ? "sea" : "water").setZoomRange(WORLD ? 0 : 7, MAX).setAttr("k", "sea").setBufferPixels(2); return; }
    if (src.equals("creeks")) {
      if (!f.canBeLine()) return;
      out.line("official").setZoomRange(12, MAX).setAttr("k", f.getTag("k")).setAttr("i", "1".equals(String.valueOf(f.getTag("dry"))) ? 1 : null)
        .setAttr("n", f.getTag("n")).setMinPixelSize(0).setPixelToleranceAtMaxZoom(LTOL).setBufferPixels(4);
      return;
    }
    if (src.equals("extra")) { // what the official maps have and OpenStreetMap lacks (missing.py)
      if (!f.canBeLine()) return;
      String k = f.getString("kind").equals("road") ? "minor" : f.getString("kind");
      out.line("road").setZoomRange(k.equals("track") ? 11 : 12, MAX).setAttr("k", k).setAttr("a", "1".equals(String.valueOf(f.getTag("a"))) ? 1 : null)
        .setAttr("n", f.getTag("n")).setMinPixelSize(0).setPixelToleranceAtMaxZoom(LTOL).setBufferPixels(4);
      return;
    }
    if (src.equals("contours")) {
      if (!f.canBeLine()) return;
      int h = ((Number) f.getTag("h")).intValue();
      boolean idx = h % 100 == 0;
      out.line("contour").setZoomRange(idx ? 11 : 12, MAX).setAttr("h", h).setAttr("i", idx ? 1 : null).setMinPixelSize(4).setPixelToleranceAtMaxZoom(CTOL).setBufferPixels(2);
      return;
    }
    if (f.canBePolygon()) {
      if (f.hasTag("natural", "water") || f.hasTag("waterway", "riverbank") || f.hasTag("landuse", "reservoir")) {
        if (!f.hasTag("water", "wastewater", "basin") || f.hasTag("name"))
          out.polygon("water").setZoomRange(5, MAX).setAttr("k", f.hasTag("intermittent", "yes") ? "dry" : null).setMinPixelSizeAtMaxZoom(0.5).setBufferPixels(2);
        if (f.hasTag("name")) out.pointOnSurface("place").setZoomRange(11, MAX).setAttr("k", "water").setAttr("n", f.getTag("name")).setMinPixelSize(20);
      }
      if (f.hasTag("natural", "wetland")) out.polygon("wet").setZoomRange(10, MAX).setAttr("k", f.hasTag("wetland", "mangrove", "saltmarsh", "tidalflat") ? "tidal" : null).setBufferPixels(2);
      if (f.hasTag("natural", "bare_rock", "scree")) out.polygon("rock").setZoomRange(11, MAX).setBufferPixels(2);
      if (f.hasTag("natural", "beach", "sand")) out.polygon("sand").setZoomRange(10, MAX).setBufferPixels(2);
      if (f.hasTag("landuse", "residential", "commercial", "industrial", "retail")) out.polygon("town").setZoomRange(7, MAX).setMinPixelSize(1).setBufferPixels(2);
      if (f.hasTag("boundary", "national_park", "protected_area") || f.hasTag("leisure", "nature_reserve")) {
        out.polygon("park").setZoomRange(6, MAX).setMinPixelSize(2).setBufferPixels(2);
        if (f.hasTag("name")) out.pointOnSurface("place").setZoomRange(8, MAX).setAttr("k", "park").setAttr("n", f.getTag("name")).setMinPixelSize(30);
      }
    }
    if (f.canBeLine()) {
      String w = f.getString("waterway");
      if (w != null && Set.of("river", "stream", "canal", "tidal_channel", "drain", "ditch").contains(w) && !f.hasTag("tunnel", "culvert", "yes") ) {
        String k = w.equals("river") ? "river"
          : w.equals("drain") || w.equals("ditch") || w.equals("canal") ? "drain" : "creek";
        boolean named = f.hasTag("name");
        out.line("stream").setZoomRange(k.equals("river") ? 7 : named ? 11 : 12, MAX).setAttr("k", k).setAttr("i", f.hasTag("intermittent", "yes") ? 1 : null)
          .setAttrWithMinzoom("n", f.getTag("name"), 10).setMinPixelSize(0).setPixelToleranceAtMaxZoom(LTOL).setBufferPixels(4);
      }
      if (f.hasTag("natural", "cliff")) out.line("cliff").setZoomRange(11, MAX).setMinPixelSize(0).setPixelToleranceAtMaxZoom(LTOL).setBufferPixels(4);
      if (f.hasTag("railway", "rail", "light_rail") && !f.hasTag("service")) out.line("road").setZoomRange(9, MAX).setAttr("k", "rail").setMinPixelSize(0).setBufferPixels(4);
      String h = f.getString("highway");
      Object[] r = h == null ? null : ROADS.get(h);
      if (r != null && !f.hasTag("footway", "sidewalk", "crossing", "traffic_island") && !f.hasTag("service", "driveway", "parking_aisle", "drive-through") && !f.hasTag("indoor", "yes")) {
        String k = (String) r[0];
        if (TOWN.contains(f.id()) && (k.equals("path") || k.equals("track"))) return;
        out.line("road").setZoomRange((int) r[1], MAX).setAttr("k", k)
          .setAttrWithMinzoom("a", priv(f) || SHUT.contains(f.id()) && !f.hasTag("foot", "yes", "permissive", "designated") ? 1 : null, 11)
          .setAttrWithMinzoom("r", k.equals("major") ? f.getTag("ref") : null, 8)
          .setAttrWithMinzoom("n", f.getTag("name"), 10).setMinPixelSize(0).setPixelToleranceAtMaxZoom(LTOL).setBufferPixels(4);
      }
    }
    String poi = null;
    if (f.hasTag("barrier", "gate", "lift_gate", "swing_gate", "bollard", "chain") && f.isPoint()) poi = f.hasTag("barrier", "bollard", "chain") ? null : "gate";
    else if (f.hasTag("amenity", "parking") && !f.hasTag("access", "private", "customers", "no") && !f.hasTag("parking", "underground", "multi-storey", "street_side", "lane")) poi = "parking";
    else if (f.hasTag("tourism", "viewpoint")) poi = "lookout";
    else if (f.hasTag("tourism", "camp_site")) poi = "camp";
    else if (f.hasTag("amenity", "toilets")) poi = "toilets";
    else if (f.hasTag("natural", "peak") && f.hasTag("name")) poi = "peak";
    else if (f.hasTag("waterway", "waterfall")) poi = "falls";
    else if (f.hasTag("natural", "cave_entrance")) poi = null; // caves can be cultural sites, so none is ever shown
    if (poi != null) {
      var p = f.isPoint() ? out.point("poi") : f.canBePolygon() ? out.pointOnSurface("poi") : null;
      if (p != null) p.setZoomRange(12, MAX).setAttr("k", poi).setAttr("n", poi.equals("gate") || poi.equals("parking") || poi.equals("toilets") ? null : f.getTag("name")).setAttr("a", poi.equals("gate") && f.hasTag("access", "private", "no") ? 1 : null).setBufferPixels(8);
    }
    if (f.isPoint() && f.hasTag("name") && f.hasTag("place")) {
      Integer z = switch (f.getString("place")) { case "city" -> 4; case "town" -> 7; case "suburb" -> 10; case "village" -> 9; case "hamlet", "locality" -> 11; default -> null; };
      if (z != null) out.point("place").setZoomRange(z, MAX).setAttr("k", f.hasTag("capital", "yes", "4") && z == 4 ? "capital" : f.getString("place")).setAttr("n", f.getTag("name")).setBufferPixels(24)
        .setSortKey(z);
    }
  }

  @Override public List<VectorTile.Feature> postProcessLayerFeatures(String layer, int zoom, List<VectorTile.Feature> items) throws GeometryException {
    double tol = zoom == MAX ? (layer.equals("contour") ? CTOL : LTOL) : 0.1;
    return switch (layer) {
      case "road", "stream", "official", "cliff", "contour" -> FeatureMerge.mergeLineStrings(items, zoom == MAX ? 0 : 0.5, tol, 4, true);
      case "town", "park", "wet", "rock", "sand" -> FeatureMerge.mergeOverlappingPolygons(items, zoom == MAX ? 0.3 : 1);
      case "water", "sea" -> FeatureMerge.mergeOverlappingPolygons(items, zoom == MAX ? 0.05 : 0.5);
      default -> items;
    };
  }
  /** Near a walk the state's own creeks take the place of OpenStreetMap's, which misses the small ones. */
  @Override public Map<String, List<VectorTile.Feature>> postProcessTileFeatures(TileCoord tile, Map<String, List<VectorTile.Feature>> layers) {
    boolean ours = tile.z() == 12 && OFFICIAL.contains(tile.x() + "_" + tile.y());
    var official = layers.remove("official");
    if (ours && official != null) layers.put("stream", official.stream().map(f -> new VectorTile.Feature("stream", f.id(), f.geometry(), f.tags(), f.group())).toList());
    return layers;
  }
  static final Set<String> OFFICIAL = new HashSet<>();
  static final Set<Long> TOWN = new HashSet<>(); // paths and tracks nowhere near bush (tracks.py)
  static final Set<Long> SHUT = new HashSet<>(); // paths and tracks where entry is not allowed (tracks.py)
  @Override public String name() { return "herp-map"; }
  @Override public String attribution() { return "(c) OpenStreetMap contributors"; }
  static double LTOL, CTOL;

  public static void main(String[] args) throws Exception {
    Arguments a = Arguments.fromArgsOrConfigFile(args);
    MAX = a.getInteger("maxzoom", "max zoom", 12);
    LTOL = a.getDouble("ltol", "line tolerance px at max zoom", 0.1);
    CTOL = a.getDouble("ctol", "contour tolerance px at max zoom", 0.3);
    Path work = Path.of(a.getString("work", "folder with the downloads", "."));
    var p = Planetiler.create(a).setProfile(new HerpMap());
    String what = a.getString("what", "base, world or lines", "base");
    WORLD = what.equals("world");
    if (WORLD) p.addShapefileSource("ocean", work.resolve("sea.zip"));
    else if (what.equals("base")) {
      for (String s : Files.readString(work.resolve("creeks-done.json")).split("[^0-9_]+")) OFFICIAL.add(s);
      for (String s : Files.readAllLines(work.resolve("town-paths.txt"))) if (!s.isBlank()) TOWN.add(Long.parseLong(s));
      for (String s : Files.readAllLines(work.resolve("shut-paths.txt"))) if (!s.isBlank()) SHUT.add(Long.parseLong(s));
      p.addShapefileSource("ocean", work.resolve("sea.zip")).addOsmSource("osm", work.resolve("osm.pbf")).addGeoPackageSource("creeks", work.resolve("creeks.gpkg"), null).addGeoPackageSource("extra", work.resolve("extra.gpkg"), null);
    } else p.addGeoPackageSource("contours", work.resolve("contours.gpkg"), null);
    p.overwriteOutput(Path.of(a.getString("output", "output file", "map.mbtiles"))).run();
  }
}
