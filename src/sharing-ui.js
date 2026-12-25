// Adding people to a walk (layout B, Lucas picked 25 Dec 2026 from
// mockups/shared-walk/): "Who was with you" in the night review, and the
// questions at the top of Me when someone adds you.
import { LINK_DAYS, cleanName, codeFrom, joinUrl, names } from './shared-core.js';
import { explainShare } from './sharing.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const avatar = (n) => el('span', { class: 'sh-av', 'aria-hidden': 'true' }, n.slice(0, 1).toUpperCase());
const day = (d) => { const t = new Date(`${d}T12:00:00`); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }); };
const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;
const about = (x) => el('div', { class: 'sh-walk' }, el('b', {}, x.place || 'A walk'), el('div', { class: 'meta' }, [day(x.date), `${x.hours} h`, plural(x.species, 'species', 'species')].filter(Boolean).join(', ')));

// ---- The join link ----
const CODE_KEY = 'hf.joinCode'; // this tab only, so it survives logging in
const readCode = () => { try { return sessionStorage.getItem(CODE_KEY); } catch { return null; } };
const setCode = (c) => { try { if (c) sessionStorage.setItem(CODE_KEY, c); else sessionStorage.removeItem(CODE_KEY); } catch { /* private mode */ } };
/** Take a join link out of the address bar. True when there was one. */
export function takeJoinLink() {
  if (!location.hash.startsWith('#join=')) return false;
  setCode(codeFrom(location.hash) || 'bad');
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}

/** Ask for a name once, before the first share or join. */
function nameForm(sharing, text, button, onDone) {
  const input = el('input', { type: 'text', class: 'in-search me-input', maxlength: '40', autocomplete: 'given-name', 'aria-label': 'Your first name', placeholder: 'Your first name' });
  const form = el('form', { class: 'me-form', 'data-share-name': '' }, el('p', { class: 'meta' }, text), el('div', { class: 'me-row' }, input, el('button', { type: 'submit', class: 'btn pri' }, button)));
  form.addEventListener('submit', (e) => { e.preventDefault(); if (!cleanName(input.value)) { input.focus(); return; } sharing.setName(input.value); onDone(); });
  return form;
}
/** Runs one thing at a time in a card and says what went wrong. */
function doer(redraw) {
  const s = { busy: false, note: '' };
  s.run = async (fn, done = '') => {
    if (s.busy) return;
    s.busy = true; s.note = ''; redraw();
    try { const out = await fn(); s.note = typeof out === 'string' ? out : done; } catch (err) { s.note = explainShare(err); }
    s.busy = false; redraw();
  };
  s.button = (label, fn, cls = 'btn', attrs = {}) => { const b = el('button', { type: 'button', class: cls, disabled: s.busy, ...attrs }, label); b.addEventListener('click', fn); return b; };
  return s;
}

/** "Who was with you" on his own walk. @param {() => object} getLog the walk as it is now */
export function peopleCard(sharing, getLog) {
  const box = el('section', { class: 'card tile rv-card', 'data-rv': 'people', 'aria-label': 'Who was with you' });
  let naming = null; // what to do once he has given a name
  let link = '';
  let confirm = '';
  const act = doer(() => draw());
  const named = (fn) => { if (sharing.name()) fn(); else { naming = fn; draw(); } };

  async function send() {
    const url = joinUrl(location.origin + location.pathname, await sharing.newLink(getLog()));
    link = url;
    if (navigator.share) { try { await navigator.share({ title: 'Habitat Finder', text: 'Join our walk on Habitat Finder', url }); return 'Link made.'; } catch { /* closed the share sheet: the link shows below */ } }
    return '';
  }
  function row(p) {
    const on = p.state !== 'off';
    const sub = p.state === 'joined' ? 'On this walk' : p.state === 'asked' ? 'Asked, not joined yet' : p.together ? `${plural(p.together, 'walk')} together` : 'Tap to add';
    const b = act.button('', () => {
      if (!on) { named(() => act.run(() => sharing.ask(getLog(), p), `${p.name} will be asked next time they open the app.`)); return; }
      if (confirm !== p.uid) { confirm = p.uid; draw(); return; }
      confirm = '';
      act.run(() => sharing.remove(getLog(), p), `${p.name} is off this walk. It goes from their log when their app next syncs.`);
    }, 'sh-row', { 'data-person': p.name, 'aria-pressed': String(on) });
    b.append(avatar(p.name), el('span', { class: 'sh-who' }, el('b', {}, p.name), el('span', { class: 'meta' }, confirm === p.uid ? 'Tap again to take them off' : sub)), el('span', { class: 'sh-tick', 'aria-hidden': 'true' }, on ? '\u2713' : ''));
    return b;
  }
  function draw() {
    if (!getLog()) return;
    const { people, links } = sharing.peopleFor(getLog().id);
    const url = link && links ? el('div', { class: 'me-row' }, el('input', { class: 'in-search me-input', readonly: true, value: link, 'aria-label': 'Join link' }), act.button('Copy', () => act.run(async () => { await navigator.clipboard.writeText(link); }, 'Copied. Send it to them.'), 'btn')) : null;
    box.replaceChildren(...[el('div', { class: 'label' }, 'Who was with you'),
      people.length ? el('div', { class: 'sh-people' }, ...people.map(row)) : null,
      naming ? nameForm(sharing, 'What should they see as your name?', 'Next', () => { const fn = naming; naming = null; draw(); fn(); })
        : act.button('+ Someone new', () => named(() => act.run(send)), 'btn', { 'data-share-new': '' }),
      url,
      links ? el('p', { class: 'meta' }, `${links === 1 ? 'A link has' : `${links} links have`} not been used yet. Each works for one person, for ${LINK_DAYS} days. `, act.button('Cancel', () => act.run(() => sharing.cancelLinks(getLog()), 'Cancelled.'), 'linkish')) : null,
      el('p', { class: 'meta' }, people.length ? 'They see the route, finds and photos. Your notes stay private.' : 'New people join by link once. After that you just tap their name. They see the route, finds and photos, not your notes.'),
      el('p', { class: 'meta', role: 'status' }, act.busy ? 'Working...' : act.note)].filter(Boolean));
  }
  draw();
  // The review keeps this card through redraws, so it refreshes when put back.
  return Object.assign(box, { redraw: () => { if (!naming || !box.contains(document.activeElement)) draw(); } });
}

/** Who else was on a walk he joined, and the way out. */
export function joinedCard(sharing, getJoined, onLeft) {
  const box = el('section', { class: 'card tile rv-card', 'data-rv': 'people', 'aria-label': 'On this walk' });
  let sure = false;
  const act = doer(() => draw());
  function draw() {
    const joined = getJoined();
    if (!joined) return;
    const others = joined.people.filter((n) => n !== sharing.name());
    box.replaceChildren(el('div', { class: 'label' }, 'On this walk'),
      el('p', {}, `${joined.by}\u2019s walk, with ${names(['you', ...others])}. Only ${joined.by} can change it.`),
      act.button(sure ? 'Tap again to leave' : 'Leave this walk', () => {
        if (!sure) { sure = true; draw(); return; }
        act.run(async () => { await sharing.leave(joined.sid); onLeft(); });
      }, 'linkish', { 'data-leave-walk': '' }),
      el('p', { class: 'meta', role: 'status' }, act.busy ? 'Leaving...' : act.note));
  }
  draw();
  return Object.assign(box, { redraw: draw });
}

/** At the top of Me: a join link that was opened, and walks others added him to. */
export function shareCard(sharing, backup) {
  const node = el('div', { 'data-share-card': '' });
  let invite = null;
  let looked = '';
  let naming = null;
  let failed = '';
  let offline = false;
  const act = doer(() => draw());
  const named = (fn) => { if (sharing.name()) fn(); else { naming = fn; draw(); } };
  const terms = (n) => el('p', { class: 'meta' }, `The route, finds and photos show in your log, and the species count on your life list. ${n} and others on the walk see your name, nothing else of yours.`);

  async function look(code) {
    looked = code;
    failed = '';
    try { invite = await sharing.openLink(code); } catch (err) {
      offline = err.code === 'OFFLINE';
      failed = explainShare(err);
    }
    draw();
  }
  const done = () => { setCode(null); invite = null; looked = ''; failed = ''; naming = null; };
  function draw() {
    const code = readCode();
    const on = backup.status().on && !backup.status().needsSignIn;
    const cards = [];
    const card = (label, ...kids) => cards.push(el('section', { class: 'card me-edit sh-card', 'aria-label': label }, ...kids));
    if (code && !on) card('Join a walk', el('b', {}, 'Someone added you to a walk'), el('p', { class: 'meta' }, 'Log in or make an account above to see it and join.'));
    else if (code) {
      const bad = code === 'bad' ? 'This link is not complete. Ask for it again.' : failed;
      if (bad) card('Join a walk', el('p', {}, bad), offline ? act.button('Try again', () => { looked = ''; failed = ''; offline = false; draw(); }) : act.button('OK', () => { done(); draw(); }));
      else if (!invite) {
        card('Join a walk', el('p', { class: 'meta' }, 'Opening the walk...'));
        if (looked !== code) look(code);
      } else {
        const v = invite;
        card('Join a walk', el('div', { class: 'sh-head' }, avatar(v.ownerName), el('b', {}, `${v.ownerName} added you to a walk`)), about(v), terms(v.ownerName),
          naming ? nameForm(sharing, 'What should they see as your name?', 'Join', () => { const fn = naming; naming = null; fn(); })
            : el('div', { class: 'me-row' }, act.button('Join this walk', () => named(() => act.run(async () => { await sharing.joinLink(v); done(); }, 'Joined. It is in your Log.')), 'btn pri'), act.button('No thanks', () => { done(); draw(); })));
      }
    }
    if (on) {
      for (const a of sharing.asks()) {
        card('Were you on this walk?', el('div', { class: 'sh-head' }, avatar(a.fromName), el('span', {}, el('b', {}, 'Were you on this walk?'), el('div', { class: 'meta' }, `${a.fromName} says you were there`))), about(a),
          el('div', { class: 'me-row' }, act.button('Yes, add it', () => act.run(() => sharing.accept(a).then(() => {}), 'Added to your Log.'), 'btn pri'), act.button('No', () => act.run(() => sharing.decline(a)))),
          act.button(`Don\u2019t let ${a.fromName} ask again`, () => act.run(() => sharing.decline(a, { stop: true })), 'linkish'));
      }
    }
    const status = act.busy ? 'Working...' : act.note;
    if (status) cards.push(el('p', { class: 'meta sh-status', role: 'status' }, status));
    if (naming && node.querySelector('[data-share-name]') && node.contains(document.activeElement)) return; // still typing
    node.replaceChildren(...cards);
  }
  backup.onChange(draw);
  draw();
  return { node, draw };
}
