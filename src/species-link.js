// A species name that opens its profile in Intel (Lucas, 27 Dec 2026), for any
// name shown outside Intel. One listener for the page does the opening, so a
// name inside a row, a stop or a fold never sets that off as well.

/** The name as a link, or plain text for an animal without a profile. */
export function speciesLink(id, name) {
  if (!id) return document.createTextNode(name);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sp-link';
  b.dataset.openSpecies = id;
  b.setAttribute('aria-label', `${name}, open its profile`);
  b.textContent = name;
  return b;
}

// Scientific names beside the common ones (Lucas, 31 Dec 2026) wherever a name
// has a line of its own. Never in a sentence, a chip or a row that is full already.
let scientific = new Map();
/** Take the names from the species list, once it is loaded. */
export function setScientificNames(species) { scientific = new Map(species.map((s) => [s.id, s.scientificName])); }

/** The scientific name in small italics, or null when there is none to give. `block`: on a line of its own. */
export function sciName(id, { block = false } = {}) {
  const name = scientific.get(id);
  if (!name) return null;
  const i = document.createElement('i');
  i.className = `sp-sci${block ? ' own-line' : ''}`;
  i.lang = 'la';
  i.textContent = name;
  return i;
}

/** Several names in a sentence: "Lace Monitor 12%, Jacky Dragon 9%". items: { id, name, after? } */
export function speciesLinks(items) {
  return items.flatMap((x, i) => [i ? ', ' : null, speciesLink(x.id, x.name), x.after ?? null]).filter((x) => x !== null);
}

/** Call open(id) for every name tapped, wherever it is drawn. */
export function onSpeciesLink(open) {
  const at = (e) => e.target.closest?.('[data-open-species]');
  document.addEventListener('click', (e) => {
    const link = at(e);
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    open(link.dataset.openSpecies);
  }, true);
  // Enter or space on a name inside a row that listens for keys too.
  document.addEventListener('keydown', (e) => { if (at(e) && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation(); }, true);
}
