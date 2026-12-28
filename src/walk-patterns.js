// Patterns across Lucas's walks (24 Dec 2026): what his nights have in common,
// and how his finds differ from the ground he covered. Pure, no DOM.
//
// Rules: every line carries the walks and finds behind it; with few walks it is
// an idea to test, never a finding; nothing here changes a score. Finds are
// compared with the same walks' own ground, because finds alone only show
// where he goes.
import { cleanConditions } from './after-walk.js';
import { TAPS, microExport, microOf } from './microhabitat.js';
import { GROUP_NAME, hourText, localTime, minutesInto } from './walk-core.js';

export const ENOUGH_WALKS = 5;
export const ENOUGH_FINDS = 8;

const ZONES = { 'wet-forest-gully': 'wet forest and gully', 'woodland-ridge': 'woodland and ridge', 'heath-rock': 'heath and rock', 'wetland-creek': 'wetland and creek', 'grassy-woodland': 'grassy woodland and grassland', 'mallee-woodland': 'mallee and dry inland woodland', 'saltbush-mulga': 'saltbush and mulga', spinifex: 'spinifex country', none: 'unmapped or cleared ground' };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const nums = (xs) => xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** One flat row per walk with no positions in it: safe to hand over. */
export function walkRow(log, { spot = null, groupOf = () => null } = {}) {
  const wx = log.hourly?.length ? log.hourly : [];
  const avg = (k) => { const v = nums(wx.map((r) => r[k])); return v.length ? Math.round(mean(v) * 10) / 10 : null; };
  const top = (k) => { const v = nums(wx.map((r) => r[k])); return v.length ? Math.max(...v) : null; };
  const timed = Boolean(log.startedAt && log.endedAt);
  const planned = {};
  for (const z of spot?.zones || []) planned[z.habitat] = true;
  // Frogs the phone guessed from a call are left out until confirmed.
  const guessed = new Set(log.found.filter((f) => f.guess).map((f) => f.speciesId));
  const sure = (f) => !guessed.has(f.speciesId);
  return {
    id: log.id, date: log.date, spotId: log.place ? 'own place' : log.spotId, method: log.method, hours: log.hours,
    start: timed ? localTime(log.startedAt) : null, end: timed ? localTime(log.endedAt) : null,
    startMin: timed ? minutesInto(log.date, log.startedAt) : null, endMin: timed ? minutesInto(log.date, log.endedAt) : null,
    temp: avg('temp') ?? log.weather?.tempWindow ?? null, rh: avg('rh') ?? log.weather?.rhWindow ?? null,
    rain: wx.length ? Math.round(nums(wx.map((r) => r.rain)).reduce((a, b) => a + b, 0) * 10) / 10 : null,
    rain72: log.weather?.rain72 ?? null, gust: top('gust') ?? log.weather?.gustMax ?? null,
    moonUp: wx.length ? wx.some((r) => r.moonUp && r.moonLit >= 25) : null, moonLit: wx.length ? wx[0].moonLit : null,
    mix: log.where?.mix ?? null, rock: log.where?.rock ?? null, creekMed: log.where?.creekMed ?? null, creekNear: log.where?.creekNear ?? null,
    roadMed: log.where?.roadMed ?? null, roadNear: log.where?.roadNear ?? null,
    land: log.where?.land ?? null,
    micro: microOf(log, spot?.location || log.place).filter(sure).map((m) => ({ ...m, group: groupOf(m.speciesId) })),
    conditions: cleanConditions(log.conditions) ?? null, // his own taps; blank means not answered
    spotHabitats: Object.keys(planned),
    finds: log.found.filter(sure).map((f) => ({ speciesId: f.speciesId, group: groupOf(f.speciesId), how: f.how, count: f.count ?? 1 })),
    placed: (log.where?.finds || []).filter(sure).map((f) => ({ speciesId: f.speciesId, group: groupOf(f.speciesId), how: f.how, zone: f.zone, rock: f.rock, creekM: f.creekM, roadM: f.roadM, land: f.land?.land ?? null, at: f.at ? localTime(f.at) : null, via: f.via, temp: tempAt(log, f.at) }))
  };
}
function tempAt(log, iso) {
  if (!iso || !log.hourly?.length) return null;
  const h = Math.floor(minutesInto(log.date, iso) / 60);
  return log.hourly.find((r) => r.hour === h)?.temp ?? null;
}

/**
 * @param {object[]} rows  walkRow() of every walk.
 * @returns {{ enough: boolean, walks: number, finds: number, habits: object[], found: object[], needs: string[] }}
 *   habits and found are [{ text, basis }], needs is what to log so more can be compared.
 */
export function findPatterns(rows, { targets = [], name = (id) => id, timing = () => null } = {}) {
  const habits = [];
  const found = [];
  const n = rows.length;
  const seenFinds = rows.reduce((a, r) => a + r.finds.length, 0);

  // ---- What the walks have in common ----
  const timed = rows.filter((r) => r.startMin !== null);
  if (timed.length >= 3) {
    const latest = Math.max(...timed.map((r) => r.endMin));
    const lateMin = timed.reduce((a, r) => a + Math.max(0, r.endMin - Math.max(r.startMin, 23 * 60)), 0);
    const allMin = timed.reduce((a, r) => a + (r.endMin - r.startMin), 0);
    if (lateMin / allMin < 0.1) {
      const late = targets.map((id) => ({ id, t: timing(id) })).filter((x) => x.t && x.t.best[1] >= 24).map((x) => name(x.id));
      habits.push({ text: `You are nearly always done by ${hourText(Math.ceil(latest / 60))}. ${late.length ? `${late.slice(0, 3).join(', ')} ${late.length === 1 ? 'is' : 'are'} recorded past that around Sydney, so a late start is worth testing.` : 'Your logs say nothing about later in the night.'}`, basis: plural(timed.length, 'timed walk') });
    }
  }
  const temps = rows.filter((r) => typeof r.temp === 'number');
  if (temps.length >= 3) {
    const lo = Math.min(...temps.map((r) => r.temp));
    const hi = Math.max(...temps.map((r) => r.temp));
    if (hi - lo < 5) habits.push({ text: `Every walk was between ${Math.round(lo)}\u00b0 and ${Math.round(hi)}\u00b0, so your logs cannot say yet how warmer or cooler nights compare.`, basis: plural(temps.length, 'walk') });
  }
  const dry = rows.filter((r) => typeof r.rain72 === 'number');
  if (dry.length >= 3) {
    const wet = dry.filter((r) => r.rain72 >= 10).length;
    if (!wet) habits.push({ text: 'None of your walks followed real rain (10 mm or more in 3 days). Burrowing frogs and toadlets respond to it, so a wet night is the gap.', basis: plural(dry.length, 'walk') });
    else if (wet === dry.length) habits.push({ text: 'Every walk followed rain. A dry warm night would show what changes.', basis: plural(dry.length, 'walk') });
  }
  const mapped = rows.filter((r) => r.mix);
  if (mapped.length >= 3) {
    const avg = {};
    for (const z of Object.keys(ZONES)) avg[z] = mean(mapped.map((r) => r.mix[z] ?? 0));
    const [topZone, pct] = Object.entries(avg).filter(([z]) => z !== 'none').sort((a, b) => b[1] - a[1])[0];
    const least = Object.keys(avg).filter((z) => z !== 'none' && z !== 'wetland-creek' && avg[z] < 5).map((z) => ZONES[z]);
    if (pct >= 55) habits.push({ text: `About ${Math.round(pct)}% of the ground you cover is ${ZONES[topZone]}${least.length ? `, and almost none is ${least.join(' or ')}` : ''}.`, basis: `${plural(mapped.length, 'walk')} with a route` });
  }
  const near = rows.filter((r) => typeof r.creekNear === 'number');
  if (near.length >= 3) {
    const pct = mean(near.map((r) => r.creekNear));
    if (pct >= 60 || pct <= 15) habits.push({ text: pct >= 60 ? `You stay close to water: ${Math.round(pct)}% of your ground is within 50 m of a mapped creek. Dry ridges are under-searched.` : `You are rarely near water: only ${Math.round(pct)}% of your ground is within 50 m of a mapped creek.`, basis: `${plural(near.length, 'walk')} with a route` });
  }

  // ---- Finds against the ground the same walks covered ----
  const both = rows.filter((r) => r.mix && r.placed.length);
  for (const g of ['frogs', 'geckos', 'snakes', 'dusk']) {
    const inG = both.filter((r) => r.placed.some((f) => f.group === g));
    const fs = inG.flatMap((r) => r.placed.filter((f) => f.group === g && f.zone !== undefined));
    if (fs.length < 3 || inG.length < 2) continue;
    const basis = `${plural(fs.length, 'placed find')} over ${plural(inG.length, 'walk')}`;
    let best = null;
    for (const z of Object.keys(ZONES)) {
      if (z === 'none') continue;
      const got = (fs.filter((f) => f.zone === z).length / fs.length) * 100;
      const ground = mean(inG.map((r) => r.mix[z] ?? 0));
      if (got - ground >= 25 && (!best || got - ground > best.gap)) best = { z, got, ground, gap: got - ground };
    }
    if (best) found.push({ text: `${GROUP_NAME[g]}: ${Math.round(best.got)}% of finds were in ${ZONES[best.z]}, which was ${Math.round(best.ground)}% of the ground you covered.`, basis });
    // High ground or low, the same way.
    const onLand = fs.filter((f) => f.land);
    if (onLand.length >= 3 && inG.every((r) => r.land)) {
      for (const [label, keys] of [['on gully floors and lower slopes', ['gully', 'lower']], ['on upper slopes and ridge tops', ['upper', 'ridge']]]) {
        const got = (onLand.filter((f) => keys.includes(f.land)).length / onLand.length) * 100;
        const ground = mean(inG.map((r) => keys.reduce((s, k) => s + (r.land[k] ?? 0), 0)));
        if (got - ground >= 25) found.push({ text: `${GROUP_NAME[g]}: ${Math.round(got)}% of finds were ${label}, which made up ${Math.round(ground)}% of the ground you covered.`, basis });
      }
    }
    const wet = nums(fs.map((f) => f.creekM));
    const base = nums(inG.map((r) => r.creekNear));
    if (wet.length >= 3 && base.length === inG.length) {
      const got = (wet.filter((d) => d <= 50).length / wet.length) * 100;
      if (Math.abs(got - mean(base)) >= 25) found.push({ text: `${GROUP_NAME[g]}: ${Math.round(got)}% of finds were within 50 m of a creek, against ${Math.round(mean(base))}% of the ground.`, basis });
    }
    const edge = nums(fs.map((f) => f.roadM));
    const eBase = nums(inG.map((r) => r.roadNear));
    if (edge.length >= 3 && eBase.length === inG.length) {
      const got = (edge.filter((d) => d <= 50).length / edge.length) * 100;
      if (Math.abs(got - mean(eBase)) >= 25) found.push({ text: `${GROUP_NAME[g]}: ${Math.round(got)}% of finds were within 50 m of a road, against ${Math.round(mean(eBase))}% of the ground.`, basis });
    }
  }
  // What he noted by hand. There is no ground to compare with, so it only says "noted".
  for (const g of ['frogs', 'geckos', 'snakes', 'dusk']) {
    const noted = rows.flatMap((r) => r.micro.filter((m) => m.group === g && m.tags.substrate?.length).map((m) => ({ walk: r.id, on: m.tags.substrate })));
    if (noted.length < 3 || new Set(noted.map((x) => x.walk)).size < 2) continue;
    for (const [k, label] of Object.entries(TAPS[0].options)) {
      const n2 = noted.filter((x) => x.on.includes(k)).length;
      if (n2 / noted.length >= 0.7) found.push({ text: `${GROUP_NAME[g]}: you noted "${label.toLowerCase()}" for ${n2} of ${noted.length}. It may just be where you look.`, basis: `${plural(noted.length, 'find')} with taps` });
    }
  }
  // Good nights against quiet ones, on species per hour.
  const rated = temps.filter((r) => r.hours).map((r) => ({ ...r, rate: r.finds.length / r.hours })).sort((a, b) => b.rate - a.rate);
  if (rated.length >= ENOUGH_WALKS + 1) {
    const k = Math.floor(rated.length / 3);
    const [hi, lo] = [rated.slice(0, k), rated.slice(-k)];
    const cmp = (key, unit, min, word) => {
      const [a, b] = [nums(hi.map((r) => r[key])), nums(lo.map((r) => r[key]))];
      if (a.length < 2 || b.length < 2 || Math.abs(mean(a) - mean(b)) < min) return;
      found.push({ text: `Your best nights averaged ${Math.round(mean(a))}${unit} ${word}, your quietest ${Math.round(mean(b))}${unit}.`, basis: `best ${k} and quietest ${k} of ${plural(rated.length, 'walk')}` });
    };
    cmp('temp', '\u00b0', 2, 'while out'); cmp('rh', '%', 10, 'humidity'); cmp('rain72', ' mm', 8, 'of rain in 3 days'); cmp('gust', ' km/h', 8, 'top gusts');
  }

  const needs = [];
  const untimed = n - timed.length;
  const noRoute = n - mapped.length;
  const noPins = rows.filter((r) => r.finds.length && !r.placed.length).length;
  if (untimed) needs.push(`${plural(untimed, 'walk')} without start and finish times`);
  if (noRoute) needs.push(`${plural(noRoute, 'walk')} without a route`);
  if (noPins) needs.push(`${plural(noPins, 'walk')} with finds not on the map`);
  return { enough: n >= ENOUGH_WALKS && seenFinds >= ENOUGH_FINDS, walks: n, finds: seenFinds, habits, found, needs };
}

/**
 * Plain text to paste to Claude: conditions and habitat for each walk, no
 * coordinates. Finds of threatened species keep their habitat only.
 */
export function handover(rows, { name = (id) => id, threatened = new Set(), learnt = null } = {}) {
  const safe = rows.map(({ id, startMin, endMin, placed, micro, ...r }) => ({
    ...r,
    finds: micro.map((m) => ({ speciesId: m.speciesId, name: name(m.speciesId), group: m.group, how: m.how, count: m.count, habitat: m.place?.zone ?? undefined,
      ...(threatened.has(m.speciesId) || !m.place ? {} : { creekM: m.place.creekM, roadM: m.place.roadM }), ...microExport(m, { threatened: threatened.has(m.speciesId) }) }))
  }));
  return `Herp Finder walk data for pattern analysis (${rows.length} walks, no coordinates).\n${JSON.stringify(safe)}${learnt ? `\nFinds against what the scores expected, per species: ${JSON.stringify(learnt.evidence)}\nHabitat lifts: ${JSON.stringify(learnt.habitat)}` : ''}`;
}
