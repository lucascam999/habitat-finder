// "How it lives" on a species page: food, breeding, shelter and so on, each
// under its own small heading with short bullets (Lucas, 29 Dec 2026).
//
// The studied facts stay in data/species-profiles.json with their sources.
// data/species-life.json holds the plain wording shown on the page, one group
// per heading, stamped with the facts it was written from. When a fact is
// corrected the stamp no longer matches, so the page shows the corrected fact
// itself until the wording is redone (scripts/species-life.mjs lists those).

/** Headings in the order they show: [key, heading, profile topics it covers]. */
export const GROUPS = [
  ['food', 'Food', ['diet-and-prey']],
  ['breeding', 'Breeding', ['breeding']],
  ['growth', 'Growing up', ['size-and-growth', 'lifespan']],
  ['shelter', 'Shelter', ['shelter']],
  ['moves', 'Getting around', []],
  ['year', 'Through the year', ['seasonal-activity']],
  ['range', 'Where it is found', ['range-and-climate', 'genetics']],
  ['behaviour', 'Behaviour', ['other']],
  ['enemies', 'What eats it', ['predators']],
  ['seen', 'How often it is seen', ['density', 'detection', 'roadkill-and-trapping']],
  ['fire', 'After a fire', ['fire-and-clearing']],
  ['estimate', 'What this suggests', []]
];

const FIRE_TEXT = {
  recent: 'Studies found it more often in recently burnt country.',
  mid: 'Studies found it most often some years after a fire.',
  'long-unburnt': 'Studies found it more often in country long unburnt.',
  none: 'Studies found no clear preference for time since fire.'
};

/** The profile's own words for one group, before any tidying. */
export function groupTexts(p, key) {
  const topics = GROUPS.find(([k]) => k === key)[2];
  const facts = (p.ecology?.facts || []).filter((f) => topics.includes(f.topic)).map((f) => f.text);
  if (key === 'food') return [p.diet, ...facts].filter(Boolean);
  if (key === 'moves') return [p.movement?.summary].filter(Boolean);
  if (key === 'fire') return [p.fire?.why, ...facts].filter(Boolean);
  if (key === 'estimate') return (p.ecology?.insights || []).map((i) => i.text);
  return facts;
}

/** Short stamp of the facts a group was written from. */
export function stampOf(texts) {
  let h = 5381;
  for (const c of texts.join('\n')) h = (Math.imul(h, 33) ^ c.codePointAt(0)) >>> 0;
  return h.toString(36);
}

const CITED = /\s*\([^()]*(?:\b(?:1[89]|20)\d\d\b|Museum|BioNet|Wikipedia|Database|Government|Council|SWIFFT|Faunal|Foundation|Department|Guide|Reptile|Catchers|Forest centre|Ecolinc|CMA|Pianka|cited|advice|Advice|FrogID|Trust|Parks|Zoo\b|University|AROD|Atlas|account|Committee|Swan|Cogger|Wilson)[^()]*\)/g;
const EMPTY = /\bdefault(?:s)?\b|^Not (?:studied|given|measured|recorded|known)\b[^.]*\.?$|^No (?:diet|home-range|movement)[^.]*\bread\b|Treated like|^They roam|fidelity|sources read|\bscor(?:e|es|ed|ing)\b/i;

/** A profile sentence with citations and notes to ourselves taken out. Empty when nothing is left. */
export function plain(text) {
  const t = text.replace('Frogs are carnivores and mostly eat insects', 'Mostly insects, like other frogs').replace(CITED, '').replace(/(\d) C\b/g, '$1 °C').replace(/^Estimate(?:\.| from)/, (m) => (m.endsWith('.') ? '' : 'Going by'));
  return t.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).filter((s) => s && !EMPTY.test(s)).join(' ').trim();
}

/** Bullets for one group when no plain wording is up to date. */
function asWritten(p, key) {
  const out = groupTexts(p, key).slice(key === 'fire' && p.fire?.why ? 1 : 0).map(plain).filter(Boolean);
  // Nothing measured on this animal: its page says nothing about how far it goes.
  if (key === 'moves' && p.movement?.basis === 'group-default') return [];
  if (key !== 'fire' || !p.fire) return out;
  return [FIRE_TEXT[p.fire.prefers] + (p.fire.basis === 'related-species' ? ' That is from a close relative.' : ''),
    p.fire.yearsBest ? `Best about ${p.fire.yearsBest[0]} to ${p.fire.yearsBest[1]} years after a fire.` : null, ...out].filter(Boolean);
}

/** @returns {{key: string, title: string, points: string[]}[]} headings with their bullets, empty ones left out */
export function lifeGroups(p, record) {
  return GROUPS.map(([key, title]) => {
    const own = record?.groups.find((g) => g.about === key);
    const points = own && own.of === stampOf(groupTexts(p, key)) ? own.points : asWritten(p, key);
    return { key, title, points };
  }).filter((g) => g.points.length);
}

/** Every source behind the page, each once: `first` (the page's own list), then those behind How it lives and the Identify tab. */
export function lifeSources(p, first = []) {
  const { lengths = [], sexes = [], young = [] } = p.identification || {};
  const cited = [...(p.ecology?.facts || []), ...(p.movement?.figures || []), ...lengths, ...sexes, ...young].filter((f) => f.source);
  const list = [...first, ...cited.map((f) => f.source), ...(p.fire?.sources || [])];
  // How much of each we read is our own record (`read` on each fact), shown as a short note, not part of the title.
  const reads = new Map();
  for (const f of cited) if (f.read) reads.set(f.source.url, [...(reads.get(f.source.url) || []), f.read]);
  return list.filter((s, i) => list.findIndex((o) => o.url === s.url) === i)
    .map((s) => {
      const r = reads.get(s.url) || [];
      const said = /\(abstract[^()]*\)/i.test(s.title);
      return { ...s, title: s.title.replace(/\s*\((?:abstract|full text)[^()]*\)/gi, ''), summaryOnly: !r.includes('full') && (r.includes('abstract') || said) };
    });
}
