// The "Listen for frogs" switch and list on the live walk (layout A, Lucas's
// pick, 27 Dec 2026; mockups/frog-sounds). Shows what is calling now, where to
// look for it and a button to add it. A sound guess goes on the walk as likely
// heard: it never counts on the life list or in the scores (src/log-core.js).
import { HIT, createHeard, matchLabels } from './frog-sound.js';
import { RATE, TOTAL, createListener, isSaved } from './frog-listen.js';
import { photoUrl } from './species-photos.js';
import { speciesNear } from './species-range.js';

const NEAR_KM = 25;
const BARS = 32;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** The first where-to-look tip that suits any weather. */
export const lookTip = (tips = []) => (tips.find((t) => t.about === 'look' && !t.if) || tips.find((t) => t.about === 'look'))?.title ?? null;

/**
 * @param {object} o { data, spot, isOn() -> remembered switch, setOn(on), found() -> { id: find },
 *   onAdd(id, call) with call { samples, rate, at }, onRemove(id), onSend(id) }
 */
export function createFrogPanel({ data, spot, isOn, setOn, found, onAdd, onRemove, onSend }) {
  const byId = new Map(data.species.map((s) => [s.id, s]));
  const tips = new Map((data['field-tips'] || []).map((r) => [r.id, lookTip(r.tips)]));
  const photos = new Map((data['species-photos'] || []).map((r) => [r.id, r.photos[0]]));
  const near = spot ? speciesNear(data['species-ranges'], spot.location, NEAR_KM) : null;
  // Frogs this spot is known for that the model has never learnt.
  const frogsHere = [...new Set((spot?.zones || []).flatMap((z) => z.targets).filter((t) => t.group === 'frogs').map((t) => t.speciesId))];
  const best = new Map(); // species id -> its clearest moment so far { score, samples, at }
  let names = [];
  let heard = null;
  let deaf = [];
  let shut = false;

  const sub = el('small', {});
  const toggle = el('button', { type: 'button', role: 'switch', class: 'fl-switch', 'data-wk-listen': '', 'aria-checked': 'false' }, el('span', {}, el('b', {}, 'Listen for frogs'), sub), el('i', { 'aria-hidden': 'true' }));
  const bars = el('div', { class: 'fl-bars', 'aria-hidden': 'true' }, ...Array.from({ length: BARS }, () => el('i')));
  const status = el('p', { class: 'meta', role: 'status' });
  const list = el('ul', { class: 'fl-list', 'aria-label': 'Frogs heard' });
  const foot = el('p', { class: 'meta' });
  const box = el('section', { class: 'fl', 'aria-label': 'Frog listening' }, toggle, bars, status, list, foot);

  const listener = createListener({
    onLabels: (labels) => {
      const rows = matchLabels(labels, data.species);
      const known = new Set(rows.filter(Boolean).map((s) => s.id));
      deaf = frogsHere.filter((id) => !known.has(id)).map((id) => byId.get(id)?.commonName).filter(Boolean);
      names = rows.map((s) => s?.id);
      heard ??= createHeard(rows, near);
    },
    onScores: (scores, at, clip) => {
      heard?.add(scores, at);
      let samples = null;
      scores.forEach((score, i) => {
        if (names[i] && score >= HIT && score >= (best.get(names[i])?.score ?? 0)) best.set(names[i], { score, at, samples: samples ??= clip() });
      });
    },
    onChange: () => draw()
  });

  const rows = new Map(); // species id -> its row, kept so a redraw never eats a tap
  function row(id) {
    const sp = byId.get(id);
    const photo = photos.get(id);
    const img = photo ? el('img', { src: photoUrl(photo, 'square'), alt: '', width: 52, height: 52 }) : null;
    img?.addEventListener('error', () => { img.style.visibility = 'hidden'; }); // no signal
    const tag = el('span', { class: 'fl-tag' });
    const when = el('span', { class: 'meta' });
    const add = el('button', { type: 'button', class: 'btn', 'data-fl-add': id });
    add.addEventListener('click', () => { const f = found()[id]; if (!f) { const b = best.get(id); onAdd(id, b ? { samples: b.samples, rate: RATE, at: new Date(b.at).toISOString() } : null); } else if (f.guess) onRemove(id); draw(); });
    const send = el('button', { type: 'button', class: 'linkish', 'data-fl-send': id }, 'Send to iNaturalist');
    send.addEventListener('click', () => onSend(id));
    const li = el('li', { 'data-frog': id }, img, el('div', { class: 'fl-name' }, el('b', {}, sp.commonName), el('div', {}, tag, ' ', when), tips.get(id) ? el('small', {}, tips.get(id)) : null, send), add);
    return { li, tag, when, add, send };
  }
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  function draw() {
    if (shut) return;
    const s = listener.state();
    toggle.setAttribute('aria-checked', String(s.on));
    box.dataset.phase = s.phase;
    bars.hidden = s.phase !== 'listen';
    if (s.phase === 'listen') put(sub, 'Suggests what is calling now');
    const frogs = heard?.list(Date.now()) ?? [];
    put(status, {
      off: '', error: s.error, away: 'Paused.', start: 'Starting...',
      download: `Downloading once, ${Math.round(s.done * 100)}% of ${Math.round(TOTAL / 1e6)} MB. After this it works with no signal.`,
      listen: s.silent ? 'No sound is coming in. Another app may be using the microphone.' : frogs.length ? '' : 'Listening. Frogs show here as they call.'
    }[s.phase]);
    status.hidden = !status.textContent;
    const show = s.on ? frogs : [];
    const finds = found();
    show.forEach((f, i) => {
      if (!rows.has(f.id)) rows.set(f.id, row(f.id));
      const r = rows.get(f.id);
      put(r.tag, f.level === 'likely' ? 'Likely' : 'Possible');
      r.tag.dataset.level = f.level;
      put(r.when, f.when);
      const has = finds[f.id];
      r.send.hidden = !(has?.guess && best.has(f.id));
      put(r.add, has ? 'Added' : 'Add');
      r.add.setAttribute('aria-pressed', String(Boolean(has)));
      r.add.setAttribute('aria-label', `${has ? 'Added' : 'Add'}: ${byId.get(f.id).commonName}`);
      if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] || null);
    });
    while (list.children.length > show.length) list.lastChild.remove();
    list.hidden = !show.length;
    put(foot, `Best guesses from sound, never certain. Only calls you add are kept, on this phone.${deaf.length ? ` It can\u2019t pick up ${deaf.join(', ')}.` : ''}`);
    foot.hidden = s.phase !== 'listen';
  }
  toggle.addEventListener('click', () => { const on = !listener.state().on; setOn(on); if (on) listener.start(); else listener.stop(); });
  const tick = setInterval(() => {
    const s = listener.state();
    if (s.phase !== 'listen') return;
    [...bars.children].forEach((b, i) => { b.style.height = `${Math.round(100 * Math.min(1, Math.max(0.08, 1 + Math.log10(Math.max(s.loud[i] ?? 0, 1e-5)) / 4)))}%`; });
  }, 150);
  const slow = setInterval(draw, 5000); // "2 min ago" moves on

  isSaved().then((yes) => { sub.textContent = yes ? 'Suggests what is calling now' : `Suggests what is calling now. First time downloads ${Math.round(TOTAL / 1e6)} MB`; }).catch(() => {});
  draw();
  // Back from another app that made Android close this page: carry on by itself.
  if (isOn()) listener.start();
  return { el: box, draw, close: () => { shut = true; clearInterval(tick); clearInterval(slow); listener.stop(); } };
}
