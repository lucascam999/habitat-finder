// Me tab (layout B, Lucas picked 21 Dec 2026 from mockups/personal-tab/).
// A short profile strip, then one list at a time: Saved spots, Walks (the
// old Log tab), Targets and Life list. Settings holds the
// iNaturalist username and FrogID link, saved with the account.

import { siteRank } from './scoring/site.js';
import { hundred } from './scoring/scale.js';
import { loadFrogid, readFrogid } from './frogid.js';
import { canCheckFrogid, cleanFrogidUser, CONSENT, FROGID_ERRORS, frogidLine, getFrogidUser, setFrogidUser, syncFrogid } from './frogid-profile.js';
import { THEME_CHOICES, themeChoice, setThemeChoice } from './theme.js';
import { siteGo } from './scoring/go.js';
import { LOGS_KEY, readStore } from './log-core.js';
import { cleanInatLogin, getInatUser, lookupInatUser, repoWalksFor, setInatUser } from './inat-life.js';
import { loadSaved, toggleSaved } from './saved.js';
import { kmBetween } from './data.js';
import { home } from './home.js';
import { readJoined } from './shared-core.js';
import { spotView } from './scoring/view.js';
import { foundMark, targetMark } from './marks.js';

const PANES = [['saved', 'Saved'], ['walks', 'Log'], ['targets', 'Targets'], ['life', 'Life list']];
const PANE_KEY = 'hf.mePane';
function personIcon() {
  const span = document.createElement('span');
  span.className = 'me-person';
  span.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"/></svg>';
  return span;
}
const METHOD = { trail: 'Walk', creek: 'Creek walk', 'rock-wall': 'Rock walk', listening: 'Listening', 'road-cruise': 'Road cruise' };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/**
 * @param {HTMLElement} root
 * @param {object} data
 * @param {object} ctx { storage, renderWalks(el), getScorer(), getTargets(), lifeNodes(), getLife(),
 *   openSpot(id), openSpecies(id), onUserChange(), onSavedChange() }
 */
export function renderMe(root, data, ctx = {}) {
  const store = ctx.storage || globalThis.localStorage;
  const spots = new Map(data.spots.map((s) => [s.id, s]));
  const species = new Map(data.species.map((s) => [s.id, s]));
  let pane = (() => { try { const v = sessionStorage.getItem(PANE_KEY); return PANES.some(([k]) => k === v) ? v : 'saved'; } catch { return 'saved'; } })();
  let isNew = Boolean(ctx.isNewAccount?.()); // just made an account: Settings is open to add these
  let editOpen = isNew;
  let frogLink = null; // a FrogID link typed but not accepted yet
  let frogNote = ''; // about the link
  let note = '';
  let frogSaid = ''; // about the file just loaded
  let frogPlaced = ''; // and the walks it reached

  // The Walks pane keeps one Log instance so a live walk survives switching panes.
  const walksEl = el('div', { class: 'me-pane', 'data-pane': 'walks', id: 'tab-log' });
  ctx.renderWalks?.(walksEl);
  const paneEls = {
    saved: el('div', { class: 'me-pane', 'data-pane': 'saved' }),
    walks: walksEl,
    targets: el('div', { class: 'me-pane', 'data-pane': 'targets' }),
    life: el('div', { class: 'me-pane', 'data-pane': 'life' })
  };
  // Life list and target rows open the species in Intel.
  for (const p of [paneEls.life, paneEls.targets]) {
    p.addEventListener('click', (e) => {
      const row = e.target.closest('[data-species-id]');
      if (row) { ctx.openSpecies?.(row.dataset.speciesId, row.closest('[data-pane="life"]') ? 'life' : null); return; }
      if (e.target.closest('.in-sort button')) setTimeout(() => fillLife(), 0);
    });
  }

  const walkCount = () => {
    const local = readStore(store, LOGS_KEY, []);
    const ids = new Set(local.map((l) => l.id));
    return repoWalksFor(data, store).filter((l) => !ids.has(l.id)).length + local.length + readJoined(store).length;
  };

  function personalise() {
    const user = getInatUser(store);
    const input = el('input', { type: 'text', class: 'in-search me-input', id: 'me-inat-user', name: 'inat-user', value: user, placeholder: 'e.g. yourname', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'done' });
    const save = el('button', { type: 'submit', class: 'btn pri' }, user ? 'Change' : 'Save');
    const status = el('p', { class: 'meta me-status', role: 'status' }, note);
    note = '';
    const form = el('form', { class: 'me-form' },
      el('label', { class: 'meta', for: 'me-inat-user' }, 'iNaturalist username'),
      el('div', { class: 'me-row' }, input, save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const typed = input.value.trim();
      if (!typed) { status.textContent = 'Type a username first.'; return; }
      const login = cleanInatLogin(typed);
      if (!login) { status.textContent = 'That does not look like an iNaturalist username (letters, numbers, - and _ only).'; return; }
      save.disabled = true;
      status.textContent = 'Checking with iNaturalist...';
      const found = await lookupInatUser(login);
      save.disabled = false;
      if (!found.ok && found.reason === 'missing') { status.textContent = `No iNaturalist user called "${login}".`; return; }
      const saved = found.ok ? found.login : login;
      setInatUser(saved, store);
      note = found.ok
        ? `Saved. Your life list now uses @${saved}.`
        : `Saved @${saved}. Could not reach iNaturalist to check it, so the life list fills in once you are online.`;
      ctx.onUserChange?.(true);
      draw();
    });
    const parts = [form, status];
    if (user) {
      const remove = el('button', { type: 'button', class: 'linkish' }, 'Remove username');
      remove.addEventListener('click', () => {
        setInatUser('', store);
        note = 'Removed. The life list now only uses walks you logged here.';
        ctx.onUserChange?.(false);
        draw();
      });
      parts.push(el('p', { class: 'meta' }, el('a', { href: `https://www.inaturalist.org/people/${encodeURIComponent(user)}`, target: '_blank', rel: 'noopener' }, 'Open profile'), ' \u00b7 ', remove));
    }
    parts.push(el('p', { class: 'meta' }, 'Your public frog and reptile finds on iNaturalist fill your life list. No password needed.'));
    parts.push(frogidBox(), themePicker());
    return el('div', {}, el('section', { class: 'card me-edit', 'aria-label': 'Settings' }, el('h3', { class: 'label' }, 'Settings'), isNew ? el('p', {}, canCheckFrogid() ? 'Use iNaturalist or FrogID? Add yours below and your finds come in by themselves. Both are optional.' : 'Use iNaturalist? Add your username below and your finds come in by themselves. It is optional.') : null, ctx.homeCard?.(), ...parts, ctx.olderWalks?.()));
  }

  // A FrogID file, picked here or opened from another app (src/open-file.js).
  async function openFrogid(file) {
    frogSaid = await loadFrogid(file, store);
    frogPlaced = '';
    ctx.onFrogid?.();
    globalThis.dispatchEvent(new Event('hf-frogid')); // the Log puts them on walks, then calls frogsPlaced()
    draw();
  }
  function frogsPlaced(walks) {
    const added = walks.reduce((n, w) => n + w.added, 0);
    const names = walks.slice(0, 3).map((w) => `${w.name}, ${w.when}`).join('; ');
    frogPlaced = `On ${walks.length === 1 ? 'a walk' : `${walks.length} walks`}: ${names}${walks.length > 3 ? ' and more' : ''}. ${added ? `${added} frog${added === 1 ? '' : 's'} added or updated.` : 'Every frog was already there.'}`;
    ctx.onFrogid?.();
    draw();
  }

  // The person's own FrogID profile (src/frogid-profile.js). The first link needs a yes to CONSENT.
  async function linkFrogid(id) {
    frogLink = null;
    setFrogidUser(id, store);
    frogNote = 'Saved. Checking FrogID...';
    draw();
    const r = await syncFrogid({ store, force: true });
    if (getFrogidUser(store) !== id) return;
    frogNote = r?.error ? `Saved. ${FROGID_ERRORS[r.error]}` : 'Saved.';
    if (r?.changed) { ctx.onFrogid?.(); globalThis.dispatchEvent(new Event('hf-frogid')); }
    draw();
  }
  function frogidLink() {
    const id = getFrogidUser(store);
    if (!id && !canCheckFrogid()) return []; // a browser cannot ask FrogID: only the file
    if (frogLink) {
      const yes = el('button', { type: 'button', class: 'btn pri', 'data-frogid-accept': '' }, 'Accept');
      yes.addEventListener('click', () => linkFrogid(frogLink));
      const no = el('button', { type: 'button', class: 'linkish' }, 'Cancel');
      no.addEventListener('click', () => { frogLink = null; draw(); });
      return [el('p', { 'data-frogid-consent': '' }, CONSENT), el('div', { class: 'me-row' }, yes, no)];
    }
    const input = el('input', { type: 'text', class: 'in-search me-input', id: 'me-frogid-link', value: id, placeholder: 'e.g. frogid.net.au/p/your-name-123', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'done' });
    const status = el('p', { class: 'meta me-status', role: 'status' }, frogNote);
    const form = el('form', { class: 'me-form' }, el('label', { class: 'meta', for: 'me-frogid-link' }, 'FrogID profile link'),
      el('div', { class: 'me-row' }, input, el('button', { type: 'submit', class: 'btn pri', 'aria-label': `${id ? 'Change' : 'Save'} FrogID link` }, id ? 'Change' : 'Save')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = cleanFrogidUser(input.value);
      if (!next) { status.textContent = 'That does not look like a FrogID profile link. It ends in a number.'; return; }
      frogNote = '';
      if (id) { if (next !== id) linkFrogid(next); return; }
      frogLink = next;
      draw();
      root.querySelector('[data-frogid-accept]')?.focus();
    });
    const remove = id ? el('button', { type: 'button', class: 'linkish' }, 'Remove link') : null;
    remove?.addEventListener('click', () => { setFrogidUser('', store); frogNote = 'Removed. Frogs already on your walks and life list stay.'; draw(); });
    return [canCheckFrogid() ? form : null, status, id ? el('p', { class: 'meta' }, frogidLine(store), ' ', remove)
      : el('p', { class: 'meta' }, 'Log in at ', el('a', { href: 'https://www.frogid.net.au/login', target: '_blank', rel: 'noopener' }, 'frogid.net.au'), ', set your profile to public under Edit profile, then copy your public profile link. No password needed here.')];
  }

  // Frogs FrogID has confirmed, from the file it emails (Lucas, 27 Dec 2026).
  function frogidBox() {
    const status = el('p', { class: 'meta', role: 'status' });
    const input = el('input', { type: 'file', accept: '.zip,.csv', class: 'lg-file', 'aria-label': 'Load a FrogID file' });
    const have = Object.values(readFrogid(store));
    status.textContent = [frogSaid || (have.length ? `${have.length} confirmed recording${have.length === 1 ? '' : 's'} loaded.` : ''), frogPlaced].filter(Boolean).join(' ');
    status.hidden = !status.textContent;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      await openFrogid(file);
    });
    return el('div', { class: 'me-frogid' }, el('div', { class: 'label' }, 'FrogID'), ...frogidLink(),
      el('label', { class: 'btn lg-photo-btn' }, input, el('span', { 'aria-hidden': 'true' }, have.length ? 'Load a newer file' : 'Load FrogID file')), status,
      el('p', { class: 'meta' }, `${canCheckFrogid() ? 'No link? Ask' : 'Ask'} FrogID to email you your captures, then ${canCheckFrogid() ? 'load that file instead' : 'open or share that file with Herp Finder, or pick it here'}. Confirmed frogs go on your life list and on the walk they were recorded on, and are never counted twice.`));
  }

  // Light, dark, or whatever the phone is set to (Lucas, 22 Dec 2026).
  function themePicker() {
    const bar = el('div', { class: 'seg', role: 'group', 'aria-label': 'Light or dark' });
    for (const [id, label] of THEME_CHOICES) {
      const b = el('button', { type: 'button', 'data-theme-choice': id, 'aria-pressed': String(themeChoice() === id) }, label);
      b.addEventListener('click', () => {
        setThemeChoice(id);
        for (const x of bar.children) x.setAttribute('aria-pressed', String(x === b));
      });
      bar.append(b);
    }
    return el('div', { class: 'me-theme' }, el('div', { class: 'label' }, 'Light or dark'), bar);
  }

  function head() {
    const user = getInatUser(store);
    const life = ctx.getLife?.() || new Map();
    const walks = walkCount();
    const edit = el('button', { type: 'button', class: 'linkish me-editbtn', 'aria-expanded': String(editOpen) }, editOpen ? 'Done' : 'Settings');
    edit.addEventListener('click', () => { editOpen = !editOpen; isNew = false; draw(); });
    const who = user ? `@${user} \u00b7 ` : '';
    return el('div', { class: 'me-head' },
      el('div', { class: 'me-av', 'aria-hidden': 'true' }, user ? user[0].toUpperCase() : personIcon()),
      el('div', { class: 'me-who' }, el('h2', { tabindex: '-1' }, 'Me'),
        el('div', { class: 'meta' }, `${who}${life.size} species \u00b7 ${walks} walk${walks === 1 ? '' : 's'}`)),
      edit);
  }

  function seg() {
    const bar = el('div', { class: 'seg me-seg', role: 'group', 'aria-label': 'Me sections' });
    for (const [id, label] of PANES) {
      const b = el('button', { type: 'button', 'data-me-pane': id, 'aria-pressed': String(pane === id) }, label);
      b.addEventListener('click', () => {
        pane = id;
        try { sessionStorage.setItem(PANE_KEY, id); } catch { /* private mode */ }
        draw();
      });
      bar.append(b);
    }
    return bar;
  }

  // Saved spots with today's site score and the chance of any find, against
  // the best day or night (same numbers as Today).
  let scoring = false;
  function fillSaved() {
    const box = paneEls.saved;
    const ids = loadSaved(store).filter((id) => spots.has(id));
    if (!ids.length) {
      box.replaceChildren(el('div', { class: 'card empty muted' }, 'No saved spots yet. Tap the \u2606 on any spot page to save it here and keep an eye on its score.'));
      return;
    }
    const scorer = ctx.getScorer?.();
    const missing = scorer ? ids.filter((id) => !scorer.rows.has(id) && !scorer.unscored.has(id)).map((id) => spots.get(id)) : [];
    if (scorer && missing.length && !scoring) {
      scoring = true;
      scorer.scoreAll(missing).then(() => { scoring = false; if (pane === 'saved' && root.isConnected) fillSaved(); }, () => { scoring = false; });
    }
    const rows = ids.map((id) => {
      const spot = spots.get(id);
      const km = ctx.kmTo?.(spot) ?? Math.round(kmBetween(home(), spot.location) * 10) / 10;
      const row = scorer?.rows.get(id);
      const site = row ? scorer.site(id, km, ctx.getTime?.() ?? 'all') : null;
      const view = row ? spotView(row.score, species, { part: site.part }) : null;
      return { spot, km, site, view };
    });
    rows.sort((a, b) => (b.site ? siteRank(b.site) : -1) - (a.site ? siteRank(a.site) : -1) || (b.site?.ifCalm?.value ?? 0) - (a.site?.ifCalm?.value ?? 0));
    const cards = rows.map(({ spot, km, site, view }) => {
      const method = spot.methods.includes('road-cruise') ? METHOD['road-cruise'] : METHOD[spot.methods[0]] || 'Walk';
      const unstar = el('button', { type: 'button', class: 'me-star', 'aria-label': `Remove ${spot.name} from saved spots` }, '\u2605');
      unstar.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSaved(spot.id, store);
        ctx.onSavedChange?.();
        fillSaved();
      });
      const scoreLine = site
        ? el('div', { class: 'me-score' },
          el('span', { class: `go-${siteGo(site).level}` }, el('b', {}, String(hundred(site.ten))), el('small', {}, ` /100 ${site.part === 'day' ? 'by day' : 'tonight'}, ${siteGo(site).word.toLowerCase()}`)),
          el('span', { class: 'meta go-text' }, 'any find ', el('b', { class: `go-${siteGo(site).level}` }, `${view.pct}%`), ` \u00b7 best ${view.part} ${view.bestPct}%`))
        : el('div', { class: 'me-score meta' }, scorer?.unscored.has(spot.id) ? `Not scored today. ${scorer.unscored.get(spot.id)}.` : scorer ? 'Working out today\u2019s score...' : 'Scores load on the live data.');
      const bar = site ? el('div', { class: `me-bar go-${siteGo(site).level}`, 'aria-hidden': 'true' }, el('i', { style: `width:${hundred(site.ten)}%` })) : null;
      const open = el('button', { type: 'button', class: 'me-open', 'data-saved-spot': spot.id, 'aria-label': `${spot.name}${site ? `, ${hundred(site.ten)} out of 100 ${site.part === 'day' ? 'by day' : 'tonight'}` : ''}. Open spot.` },
        el('b', {}, spot.name),
        el('span', { class: 'meta' }, `${spot.suburb ? `${spot.suburb} \u00b7 ` : ''}${method} \u00b7 ${spot.difficulty.level}, ${spot.difficulty.distanceKm} km \u00b7 ${km} km away`));
      open.addEventListener('click', () => ctx.openSpot?.(spot.id));
      return el('li', { class: 'card me-saved' }, el('div', { class: 'me-saved-top' }, open, unstar), scoreLine, bar);
    });
    box.replaceChildren(
      el('p', { class: 'meta me-note' }, `${ids.length} saved spot${ids.length === 1 ? '' : 's'}, best first.`),
      el('ul', { class: 'me-list' }, ...cards));
  }

  function fillTargets() {
    const box = paneEls.targets;
    const life = ctx.getLife?.() || new Map();
    const ids = [...(ctx.getTargets?.() || [])].filter((id) => species.has(id));
    const rows = ids.map((id) => {
      const sp = species.get(id);
      const l = life.get(id);
      const state = l ? (l.seen ? 'Seen' : 'Heard') : 'Not seen';
      return el('li', {}, el('button', { type: 'button', class: 'in-row', 'data-species-id': id, 'aria-label': `${sp.commonName}, ${state.toLowerCase()}. Open overview.` },
        el('span', { class: 'in-row-body' },
          el('span', { class: 'in-row-top' }, el('span', { class: 'name' }, targetMark(id, ids), sp.commonName),
            l ? foundMark(l) : el('span', { class: 'in-when nt' }, state)),
          el('span', { class: 'meta in-sci' }, sp.scientificName))));
    });
    box.replaceChildren(
      ids.length ? el('ul', { class: 'in-list' }, ...rows) : el('div', { class: 'card empty muted' }, 'No targets yet. Tap the target symbol beside a species in Intel or the map\u2019s Target list.'),
      el('p', { class: 'meta me-note' }, 'Every list marks them. Targets only, under the filters on Map and Today, shows just the spots that suit them.'));
  }

  function fillLife() {
    paneEls.life.replaceChildren(...(ctx.lifeNodes?.() || []));
  }

  function draw() {
    const fill = { saved: fillSaved, targets: fillTargets, life: fillLife }[pane];
    fill?.();
    for (const [id, p] of Object.entries(paneEls)) p.hidden = id !== pane;
    root.replaceChildren(...[head(), ctx.inatCard?.(), ctx.accountCard?.(), ctx.shareCard?.(), ctx.editsCard?.(), editOpen ? personalise() : null, ctx.yearCard?.(), seg(), ...Object.values(paneEls)].filter(Boolean));
  }

  draw();
  return {
    refresh: () => draw(),
    frogsPlaced,
    /** An account was just made: offer the iNaturalist and FrogID details. */
    setUp: () => { isNew = true; editOpen = true; draw(); },
    /** A file opened with the app: shown where it can also be picked. */
    openFile: async (file) => { editOpen = true; await openFrogid(file); root.querySelector('.me-frogid')?.scrollIntoView({ block: 'center' }); },
    showPane: (id) => { if (PANES.some(([k]) => k === id)) { pane = id; draw(); } },
    resetWalks: () => { ctx.renderWalks?.(walksEl); }
  };
}
