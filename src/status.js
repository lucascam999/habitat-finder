// Conservation status tags (Lucas, 27 Dec 2026): a solid coloured bubble with
// the letter inside, beside a species' name. Yellow NT, orange V, red E, dark
// red CE. The statuses come from scripts/conservation-status.py.

/** Most serious last. */
export const LEVELS = ['NT', 'V', 'E', 'CE'];
export const LEVEL_NAME = {
  NL: 'Not listed', DD: 'Too little known to say', LC: 'Least concern', NT: 'Near threatened',
  V: 'Vulnerable', E: 'Endangered', CE: 'Critically endangered'
};
const LISTS = [['nsw', 'NSW'], ['vic', 'Victoria'], ['qld', 'Queensland'], ['sa', 'South Australia'], ['wa', 'Western Australia'], ['tas', 'Tasmania'], ['national', 'Australia'], ['redList', 'Worldwide']];

/**
 * The level a species' tag shows, or null for no tag. The more serious of the
 * NSW and national lists, or of its own state's list when NSW does not have it.
 * The Red List only counts for an animal on neither.
 */
export function levelOf(sp) {
  const s = sp?.status;
  if (!s) return null;
  const worst = Math.max(-1, ...[...(s.nsw ? [s.nsw] : [s.vic, s.qld, s.sa, s.wa]), s.national].filter(Boolean).map((x) => LEVELS.indexOf(x.level)));
  if (worst >= 0) return LEVELS[worst];
  return LEVELS.includes(s.redList?.level) ? s.redList.level : null;
}

/** One line a list, for the species page: { name, level, listedAs, source }. */
export function listings(sp) {
  return LISTS.filter(([key]) => sp.status?.[key]).map(([key, name]) => ({ name, ...sp.status[key], level: LEVEL_NAME[sp.status[key].level] }));
}

/** The bubble for a level. Hidden from screen readers when the words are beside it. */
export function levelTag(level, { silent = false } = {}) {
  const tag = document.createElement('span');
  tag.className = `st-tag st-${level}`;
  tag.textContent = level;
  if (silent) tag.setAttribute('aria-hidden', 'true');
  else {
    tag.setAttribute('role', 'img');
    tag.setAttribute('aria-label', LEVEL_NAME[level]);
    tag.title = LEVEL_NAME[level];
  }
  return tag;
}

/** The bubble for a species, or null. */
export function statusTag(sp) {
  const level = levelOf(sp);
  return level && levelTag(level);
}
