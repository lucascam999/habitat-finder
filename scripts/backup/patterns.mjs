// Pattern check over Lucas's walks, for a private Claude session (the
// scheduled one too). Usage:
//   node scripts/backup/patterns.mjs <walks.json from read.mjs> [--seen <mark>]
// With --seen it stops at once when no walk changed since that mark.
// PRIVATE DATA: prints which spots he walked and what he found. Never commit
// the output or put it in a pull request, and never run this in GitHub Actions.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { prints } from '../../src/backup-core.js';
import { metresBetween } from '../../src/log-core.js';
import { learnFromWalks, mergeLogs } from '../../src/scoring/learn.js';
import { findPatterns, walkRow } from '../../src/walk-patterns.js';
import { biggestShifts } from '../../src/walk-species.js';
import { sync } from '../records/sync.mjs';
import { MIN_WALKS, walkCheck } from '../scorecard/core.mjs';
import { alike, surprise, surprises } from './patterns-core.mjs';

if (process.env.GITHUB_ACTIONS) { console.error('Not in GitHub Actions: its logs are public.'); process.exit(1); }
const args = process.argv.slice(2);
const seen = args.includes('--seen') ? args[args.indexOf('--seen') + 1] : null;
/** How far around his walks another spot counts as one he could have picked. Judgement call. */
const REACH_M = 40000;

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const walks = read(args[0]);
// Counts his own edits, and weather or ground filled in later, but not a refreshed score.
const mark = createHash('sha256').update(walks.map((l) => `${l.id}:${prints(l).core}:${Boolean(l.hourly?.length)}:${Boolean(l.where)}`).sort().join('|')).digest('hex').slice(0, 12);
if (seen === mark) { console.log(`NO CHANGE since ${mark}`); process.exit(0); }

sync();
const load = (name, key = name) => read(new URL(`../../data/${name}.json`, import.meta.url))[key];
const logs = mergeLogs(load('walk-logs', 'logs'), walks);
const spots = load('spots');
const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
const [spot, route, checks, houses, species, profile] = [spots, load('routes'), load('spot-habitat', 'checks'), load('feasibility', 'checks'), load('species'), load('activity-profiles', 'profiles')].map(byId);
const groupOf = (id) => species.get(id)?.group ?? null;
const baseP2 = (id) => profile.get(id)?.p2 ?? null;
const name = (id) => species.get(id)?.commonName ?? id;

/** What the app knows about the main walk at a spot, as plain numbers. */
function features(id) {
  const main = route.get(id)?.options?.find((o) => o.pick === 'main') ?? route.get(id)?.options?.[0];
  if (!main || main.mode !== 'walk') return null;
  const same = (m) => m.get(id)?.options?.find((o) => o.id === main.id) ?? {};
  const [h, f] = [same(checks), same(houses)];
  const mix = (z) => (main.habitatMix ? main.habitatMix[z] ?? 0 : null);
  return {
    'wet forest and gully %': mix('wet-forest-gully'), 'woodland and ridge %': mix('woodland-ridge'), 'heath and rock %': mix('heath-rock'), 'wetland and creek %': mix('wetland-creek'),
    'length km': main.lengthKm, 'climb m': main.climbM, 'highest point m': main.heightRangeM?.[1],
    'beside fresh water m': h.freshM, 'beside tidal water m': h.tidalM, 'built-up catchment %': h.builtPct, 'sandstone %': h.sandstonePct, 'burnt %': h.burntPct,
    'beside houses %': f.housesPct, 'metres to real bush': f.bushStartM
  };
}

const walked = [...new Set(logs.map((l) => l.spotId).filter((id) => spot.has(id)))];
const at = (id) => [spot.get(id).location.lat, spot.get(id).location.lng];
const pool = spots.filter((s) => walked.some((w) => metresBetween(at(w), at(s.id)) <= REACH_M)).map((s) => ({ id: s.id, features: features(s.id) })).filter((s) => s.features);
const rows = logs.map((l) => walkRow(l, { spot: spot.get(l.spotId), groupOf }));
const nights = logs.map((l, i) => {
  const r = rows[i];
  return { id: l.id, noted: r.conditions, gaps: surprise(l, baseP2), factors: {
    'temperature': r.temp, 'humidity': r.rh, 'rain in 3 days': r.rain72, 'top gust': r.gust, 'moon lit %': r.moonUp === null ? null : r.moonUp ? r.moonLit : 0,
    'start time': r.startMin, 'finish time': r.endMin, 'hours out': r.hours,
    'gully %': r.mix?.['wet-forest-gully'] ?? (r.mix ? 0 : null), 'ridge %': r.mix?.['woodland-ridge'] ?? (r.mix ? 0 : null), 'near creek %': r.creekNear, 'near road %': r.roadNear
  } };
});
const learnt = learnFromWalks(logs, { baseP2 });
const found = surprises(nights);
const line = (x) => console.log(x);

line(`MARK ${mark}`);
line(`WALKS ${logs.length}: ${walks.length} from the backup, ${logs.length - walks.length} that came with the app`);
line('\nEACH WALK (group: species found / expected)');
for (const n of nights) line(`- ${n.id}: ${Object.entries(n.gaps).map(([g, x]) => `${g} ${x.found}/${x.expected}`).join(', ') || 'no saved chances'} | ${Object.entries(n.factors).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k} ${v}`).join(', ')}${n.noted ? ` | he noted: ${Object.entries(n.noted).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`);
line(`\nDO THE PERCENTAGES COME TRUE (needs ${MIN_WALKS} walks; blanks are never held against a score)`);
for (const x of walkCheck(nights.map((n) => Object.entries(n.gaps).map(([group, g]) => ({ group, expected: g.expected, found: g.found }))))) line(`- ${x.group}: ${x.found} found, ${x.expected} expected over ${x.walks} walks${x.range ? `, found ${x.range[0]} to ${x.range[1]} times as many` : ''}: ${x.verdict === 'too few' ? 'too few walks to judge' : x.verdict === 'harsh' ? 'TOO HARSH' : 'nothing clear'}`);
line(`\nWHAT THE WALKED SPOTS SHARE (${walked.length} spots against ${pool.length} walks within ${REACH_M / 1000} km)`);
for (const r of alike(walked, pool)) line(`- ${r.holds ? 'HOLDS UP' : 'idea only'}: ${r.key}, his average ${r.yours} (${r.range.join(' to ')}, ${r.spots} spots), typical ${r.typical}. Luck ${r.luck}, corrected ${r.corrected}`);
line('\nWHAT SURPRISES GO WITH');
for (const r of found.rows.slice(0, 12)) line(`- ${r.holds ? 'HOLDS UP' : 'idea only'}: ${r.group} with ${r.key}, r ${r.r} over ${r.walks} walks. Luck ${r.luck}, corrected ${r.corrected}`);
if (!found.rows.length) line(`- Too few walks with everything recorded (walks usable per group: ${found.thin.join(', ') || 'none'})`);
const app = findPatterns(rows, { name });
line(`\nTHE APP'S OWN PATTERNS PAGE (enough walks: ${app.enough})`);
for (const x of [...app.habits, ...app.found]) line(`- ${x.text} (${x.basis})`);
for (const x of app.needs) line(`- Missing: ${x}`);
line('\nALREADY IN HIS SCORES (find rates, worked out on his phone)');
for (const x of biggestShifts(learnt, groupOf, 12)) line(`- ${name(x.id)}: ${x.move}, found ${x.found} of ${x.looked}, expected ${x.expected}`);
line(`- Habitat: ${JSON.stringify(learnt.habitat.groups)}`);
