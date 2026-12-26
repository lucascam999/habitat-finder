// Field tips in Intel (layout A, simple lists; the other two layouts are in
// mockups/field-tips/). General tips per kind of animal sit in a card above the
// species list; each species page gets its own steps and a few good facts.
// Data: data/field-tips.json. Every tip links its source, and says whether it
// comes from a study, an expert guide, a real find or is our estimate.

export const BASIS = { study: 'From a study', guide: 'Expert advice', account: 'From a real find', estimate: 'Our estimate' };

/** Chip labels for the general tips, in the order they show. */
export const KINDS = [['any', 'Any trip'], ['frog', 'Frogs'], ['snake', 'Snakes'], ['gecko', 'Geckos'], ['dayreptile', 'Day reptiles'], ['turtle', 'Turtles']];

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}

const link = (s, text) => el('a', { href: s.url, target: '_blank', rel: 'noopener', title: s.title, 'aria-label': `${text}: ${s.title}` }, text);
/** "Expert advice · 2nd source", each part a link to where it comes from. */
function sourceLine(first, sources) {
  return el('small', {}, ...sources.flatMap((s, i) => (i ? [' · ', link(s, ['2nd source', '3rd source'][i - 1] || `${i + 1}th source`)] : [link(s, first)])));
}

const tipList = (tips) => el('ol', { class: 'ft-tips' }, ...tips.map((t) => el('li', {},
  el('div', {}, el('b', {}, t.title), el('p', {}, t.text), sourceLine(BASIS[t.basis], t.sources)))));

/** The steps for one species, or null when none are written yet. Tips are null for species nobody should go looking for. */
export function speciesTips(id, records = []) {
  const r = records.find((x) => x.kind === 'species' && x.id === id);
  return r ? { tips: r.tips.length ? tipList(r.tips) : null, facts: r.facts?.length ? el('ul', { class: 'ft-facts' }, ...r.facts.map((f) => el('li', {}, `${f.text} `, sourceLine('Source', f.sources)))) : null } : null;
}

/**
 * The general tips card: shut until tapped, one kind of animal at a time.
 * @param {{tipsOpen?: boolean, tipsKind?: string}} state remembered between draws
 */
export function tipsCard(records = [], state = {}) {
  const kinds = KINDS.map(([id, label]) => ({ label, r: records.find((x) => x.kind === 'animals' && x.id === id) })).filter((k) => k.r);
  if (!kinds.length) return null;
  const body = el('div', {});
  const chips = el('div', { class: 'in-groups', role: 'group', 'aria-label': 'Tips for' });
  const show = (id) => {
    state.tipsKind = id;
    const { r } = kinds.find((k) => k.r.id === id);
    for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.tips === id));
    body.replaceChildren(...[r.lead && el('p', { class: 'ft-lead' }, r.lead), tipList(r.tips)].filter(Boolean));
  };
  for (const { label, r } of kinds) {
    const b = el('button', { type: 'button', class: 'chip', 'data-tips': r.id }, label);
    b.addEventListener('click', () => show(r.id));
    chips.append(b);
  }
  show(kinds.some((k) => k.r.id === state.tipsKind) ? state.tipsKind : kinds[0].r.id);
  const card = el('details', { class: 'card ft-card' },
    el('summary', {}, el('b', {}, 'Field tips'), el('span', { class: 'meta' }, 'Small things that help you find more.')), chips, body);
  card.open = Boolean(state.tipsOpen);
  card.addEventListener('toggle', () => { state.tipsOpen = card.open; });
  return card;
}
