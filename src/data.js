// Data loading and checking. Pure functions: no DOM, so Node tests use them too.
//
// Each data file is { "schemaVersion": 1, "<key>": [records] }.
// Every record is checked on its own. A bad record is dropped and reported,
// never allowed to blank a whole tab.

import { validate } from './validate.js';

export const SCHEMA_VERSION = 1;
export const DATASETS = ['species', 'access', 'subareas', 'spots', 'roadmap', 'evidence', 'habitat-zones', 'species-profiles', 'scoring-model', 'activity-profiles', 'walk-logs', 'routes', 'candidates', 'park-alerts', 'state-alerts', 'sightings', 'rock-types', 'night-bands', 'local-records', 'frogid-records', 'atlas-records', 'known-here', 'notable-animals', 'spot-habitat', 'feasibility', 'water-tests', 'species-photos', 'lookalikes', 'species-ranges', 'regional-profiles', 'explore-regions', 'field-tips', 'species-life', 'venom-guide', 'stop-places', 'score-scale'];

/** Merge shared $defs into a dataset schema. */
export function buildSchema(datasetSchema, commonSchema) {
  return { ...datasetSchema, $defs: { ...commonSchema.$defs, ...datasetSchema.$defs } };
}

/**
 * Check one dataset file against its schema.
 * @returns {{records: object[], issues: object[]}}
 */
export function checkDataset(name, file, schema) {
  const issues = [];
  const key = schema.file.key;
  if (file === null || typeof file !== 'object' || Array.isArray(file)) {
    return { records: [], issues: [{ dataset: name, path: '$', message: 'file is not a JSON object' }] };
  }
  if (file.schemaVersion !== SCHEMA_VERSION) {
    issues.push({ dataset: name, path: '$.schemaVersion', message: `expected ${SCHEMA_VERSION}, got ${JSON.stringify(file.schemaVersion)}` });
    return { records: [], issues };
  }
  if (!Array.isArray(file[key])) {
    issues.push({ dataset: name, path: `$.${key}`, message: 'missing or not an array' });
    return { records: [], issues };
  }
  const records = [];
  const seen = new Set();
  file[key].forEach((record, i) => {
    const errors = validate(record, schema.$defs.record, schema, `$.${key}[${i}]`);
    const id = record && typeof record === 'object' ? record.id : undefined;
    if (errors.length === 0 && seen.has(id)) {
      errors.push({ path: `$.${key}[${i}].id`, message: `duplicate id "${id}"` });
    }
    if (errors.length) {
      for (const e of errors) issues.push({ dataset: name, id, ...e });
    } else {
      seen.add(id);
      records.push(record);
    }
  });
  return { records, issues };
}

/**
 * Rules that span files. Runs after each dataset passes its own schema.
 * Drops spots that break a hard rule and reports why.
 * @param {{species: object[], access: object[], subareas: object[], spots: object[], everySpot?: object[]}} data
 *   everySpot: the app's whole list, when `spots` is one area's (src/areas.js).
 * @returns {{data: object, issues: object[]}}
 */
export function checkCrossRules(data) {
  const issues = [];
  const species = new Map(data.species.map((s) => [s.id, s]));
  const access = new Map(data.access.map((a) => [a.id, a]));
  const subareas = new Set(data.subareas.map((s) => s.id));

  const spots = data.spots.filter((spot) => {
    const problems = [];
    if (!access.has(spot.accessId)) problems.push(`access record "${spot.accessId}" not found`);
    if (!subareas.has(spot.subareaId)) problems.push(`subarea "${spot.subareaId}" not found`);
    spot.zones.forEach((zone, zi) => {
      zone.targets.forEach((t, ti) => {
        const where = `zones[${zi}].targets[${ti}]`;
        const sp = species.get(t.speciesId);
        if (!sp) {
          problems.push(`${where}: species "${t.speciesId}" not found`);
          return;
        }
        // Hard rule: diurnal species are never night targets, dusk group only.
        if (sp.activity === 'diurnal' && t.group !== 'dusk') {
          problems.push(`${where}: ${sp.commonName} is diurnal and may only be a dusk target, not ${t.group}`);
        }
        if (t.group !== 'dusk' && t.group !== sp.group) {
          problems.push(`${where}: ${sp.commonName} belongs to ${sp.group}, not ${t.group}`);
        }
      });
    });
    const acc = access.get(spot.accessId);
    // Walks in reserves that shut at sunset stay listed as dusk walks with the
    // closing-time warning (Lucas, 22 Dec). A cruise needs a road open at night.
    if (acc && !acc.nightWalkInLegal && !acc.roadCruiseLegal && spot.methods.includes('road-cruise')) {
      problems.push(`access "${acc.id}" allows no road cruise, so this cruise can't be listed`);
    }
    // Walks stay listed after closing time (Lucas, 22 Dec): the app shows a
    // yellow warning from the access record. Only cruises use openHoursOnly.
    if (spot.openHoursOnly && !spot.methods.includes('road-cruise')) {
      problems.push('openHoursOnly is for cruise roads behind a gate; walks get the closing-time warning from their access record');
    }
    const backup = spot.openHoursOnly?.backupSpotId;
    if (backup) {
      const b = (data.everySpot || data.spots).find((x) => x.id === backup);
      if (!b) problems.push(`openHoursOnly.backupSpotId "${backup}" not found`);
      else if (b.openHoursOnly) problems.push(`backup spot "${backup}" is itself open hours only`);
    }
    if (spot.openHoursOnly && acc && !acc.hours?.daylightSaving?.close) {
      problems.push(`openHoursOnly needs closing times on access "${acc.id}"`);
    }
    if (spot.openHoursOnly?.reason === 'vehicle-gate' && acc && acc.closure !== 'vehicle-gate') {
      problems.push(`openHoursOnly says a vehicle gate locks but access "${acc.id}" has closure "${acc.closure}"`);
    }
    // Cruise roads (Lucas, 22 Dec): every road needs a checked gate status, and a
    // gated road is usable only while the gate is open.
    if (spot.methods.includes('road-cruise')) {
      if (!spot.roadGate) problems.push('a road cruise needs roadGate (is the road ever locked?)');
      else if (spot.roadGate.status === 'unconfirmed') problems.push('roadGate is unconfirmed: check the gate before listing the cruise');
      else if (spot.roadGate.status === 'gated' && !spot.openHoursOnly) problems.push('a gated road needs openHoursOnly');
    }
    // Hard rule: spots sit on documented public land run by the same manager as the access record.
    if (acc && spot.tenure.landManager !== acc.landManager) {
      problems.push(`tenure says "${spot.tenure.landManager}" but access "${acc.id}" is run by "${acc.landManager}"`);
    }
    // A road cruise needs a public road route; a walk needs a track, trail or boardwalk.
    const onRoad = spot.route.kind === 'public-road';
    if (onRoad && !acc?.roadCruiseLegal) {
      problems.push(`route is a public road but access "${spot.accessId}" does not allow road cruising`);
    }
    if (!onRoad && spot.methods.includes('road-cruise') && spot.methods.length === 1) {
      problems.push('a road-cruise-only spot must have a public-road route');
    }
    // Parking must be close to the area point, so travel times and walk-ins stay honest.
    const parkKm = kmBetween(spot.parking, spot.location);
    if (parkKm > 2) {
      problems.push(`parking is ${parkKm.toFixed(1)} km from the spot location (limit 2 km)`);
    }
    if (spot.sightings.last90Days > spot.sightings.allTime) {
      problems.push('sightings: last 90 days cannot exceed the all-time count');
    }
    for (const p of problems) issues.push({ dataset: 'spots', id: spot.id, path: '$', message: p });
    return problems.length === 0;
  });

  // Routes belong to a spot that passed its own checks.
  const spotIds = new Set(spots.map((s) => s.id));
  const routes = (data.routes || []).filter((r) => {
    if (spotIds.has(r.id)) return true;
    issues.push({ dataset: 'routes', id: r.id, path: '$', message: `spot "${r.id}" not found or dropped` });
    return false;
  });

  // ID photos belong to a species. A threatened species carries no observation
  // link, so its photos never lead to a place.
  const speciesPhotos = (data['species-photos'] || []).filter((r) => {
    const sp = species.get(r.id);
    let message = null;
    if (!sp) message = `species "${r.id}" not found`;
    else if (sp.threatened && r.photos.some((p) => p.observationId)) message = 'threatened species photos must not link to an observation';
    else if (new Set(r.photos.map((p) => p.photoId)).size < r.photos.length) message = 'the same photo is listed twice';
    if (message) issues.push({ dataset: 'species-photos', id: r.id, path: '$', message });
    return !message;
  });

  // A lookalike pair joins two known species, each with a photo we hold for it.
  const photoIds = new Map(speciesPhotos.map((r) => [r.id, new Set(r.photos.map((p) => p.photoId))]));
  const pairsSeen = new Set();
  const lookalikes = (data.lookalikes || []).filter((r) => {
    const ids = [r.a.speciesId, r.b.speciesId];
    const key = [...ids].sort().join(' ');
    let message = null;
    if (ids[0] === ids[1]) message = 'a species cannot be its own lookalike';
    else if (pairsSeen.has(key)) message = 'the same pair is listed twice';
    for (const s of [r.a, r.b]) {
      if (!species.has(s.speciesId)) message = `species "${s.speciesId}" not found`;
      else if (!photoIds.get(s.speciesId)?.has(s.photoId)) message = `photo ${s.photoId} is not one of ${s.speciesId}'s photos`;
    }
    pairsSeen.add(key);
    if (message) issues.push({ dataset: 'lookalikes', id: r.id, path: '$', message });
    return !message;
  });

  // Species tips belong to a species we have.
  const fieldTips = (data['field-tips'] || []).filter((r) => {
    if (r.kind !== 'species' || species.has(r.id)) return true;
    issues.push({ dataset: 'field-tips', id: r.id, path: '$', message: `species "${r.id}" not found` });
    return false;
  });

  return { data: { ...data, spots, routes, 'species-photos': speciesPhotos, lookalikes, 'field-tips': fieldTips }, issues };
}

/**
 * Check every dataset, then the cross-file rules.
 * @param {Record<string, unknown>} files  Parsed JSON per dataset (null if it failed to load).
 * @param {Record<string, object>} schemas Built schemas per dataset.
 * @param {Record<string, object[]>} [start]  Lists that come by area (startLists() in areas.js), checked as each area joins.
 */
export function checkAll(files, schemas, start = null) {
  const data = {};
  let issues = [];
  for (const name of DATASETS) {
    if (start?.[name]) continue;
    const result = checkDataset(name, files[name], schemas[name]);
    data[name] = result.records;
    issues = issues.concat(result.issues);
  }
  const cross = checkCrossRules(start ? { ...data, access: [], subareas: [], spots: [], routes: [] } : data);
  if (start) Object.assign(cross.data, start);
  return { data: cross.data, issues: issues.concat(cross.issues) };
}

/** Straight-line distance in km between two {lat, lng} points (haversine). */
export function kmBetween(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
