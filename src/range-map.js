// The small range map on every species page (Lucas, 29 Dec 2026): not
// movable, the whole country, or one state when it lives in only that one.
// Outlines come from data/range-maps.json (scripts/range-maps.py), fetched the
// first time a species page opens.

const NAME = { NSW: 'New South Wales', ACT: 'the ACT', VIC: 'Victoria', QLD: 'Queensland', SA: 'South Australia', WA: 'Western Australia', TAS: 'Tasmania', NT: 'the Northern Territory' };
const SOURCE = {
  experts: ['Global Assessment of Reptile Distributions', 'https://zenodo.org/records/6499637'],
  records: ['Atlas of Living Australia', 'https://www.ala.org.au/']
};

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}

let loading = null;
/** The file, or null with no signal: the next page opened asks again. */
export function loadRangeMaps(get = (url) => fetch(url)) {
  loading ??= get('data/range-maps.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).catch(() => { loading = null; return null; });
  return loading;
}

const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);

/** The one state to draw, or null for the whole country. The ACT is drawn with NSW. */
export function onlyState(row) {
  const states = row.states.filter((s) => s !== 'ACT');
  return !row.sea && states.length === 1 ? states[0] : null;
}

/** One plain sentence saying what the map shows. */
export function rangeWords(row) {
  if (row.sea) return 'Seas and coasts where it has been recorded. It can turn up beyond them.';
  const names = list(row.states.map((s) => NAME[s]));
  if (row.lastSeen) return `Where it used to live, in ${names}. Nobody has seen one since ${row.lastSeen}.`;
  // More than one state: the edges are too rough to say which border it just crosses.
  return onlyState(row) ? `In Australia, found only in ${names}.` : 'Shaded: roughly where it lives.';
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, ...kids) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
};

/** The map with its words, or null for a species with no range drawn. */
export function rangeMap(file, id, { threatened = false } = {}) {
  const row = file?.ranges.find((r) => r.id === id);
  if (!row) return null;
  const one = onlyState(row);
  const [x, y, width, height] = one ? file.states[one].box : file.box;
  const words = rangeWords(row);
  const [title, url] = SOURCE[row.by];
  const picture = svg('svg', { class: 'rm-map', viewBox: `${x} ${y} ${width} ${height}`, role: 'img', 'aria-label': words },
    ...Object.entries(file.states).filter(([k]) => !one || k === one).map(([, s]) => svg('path', { class: 'rm-land', d: one ? s.fine : s.d })),
    svg('path', { class: 'rm-range', d: row.d, 'fill-rule': 'evenodd' }));
  return el('div', { class: 'rm' }, picture, el('p', {}, words),
    el('p', { class: 'meta' }, `${row.by === 'experts' ? 'Drawn by reptile experts' : 'Our estimate, drawn around records'}. ${threatened ? 'Broad area only, as it is threatened. ' : ''}`,
      el('a', { href: url, target: '_blank', rel: 'noopener' }, title)));
}

/** A section body that keeps its place while the maps load. gone() is called when there is nothing to show. */
export function rangeBox(id, options, gone, load = loadRangeMaps) {
  const box = el('div', { class: 'rm-box' });
  const fill = async () => {
    box.replaceChildren(el('div', { class: 'rm-map' }));
    const file = await load();
    if (!file) {
      const again = el('button', { type: 'button', class: 'linkish' }, 'Try again');
      again.addEventListener('click', fill);
      box.replaceChildren(el('p', { class: 'meta' }, 'The map needs signal the first time. ', again));
      return;
    }
    const map = rangeMap(file, id, options);
    if (map) box.replaceChildren(map); else gone();
  };
  fill();
  return box;
}
