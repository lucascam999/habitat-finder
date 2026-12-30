// Snakebite help that works with no signal (Lucas, 30 Dec 2026): a call to 000,
// where the phone is to read out, and the first aid steps. Everything on it is
// in this file, so any phone that can open the app can open this. It opens from
// the red button on the map, a spot page and a walk being recorded, from the ?
// page and from a snake's page: anything with data-snakebite.
//
// First aid is only what the sources below say, each read in full. Change the
// words only after reading them again, and move the checked date.
import { pageNode as el, openPage } from './help.js';
import { ACTIVE_KEY, readStore } from './log-core.js';

export const SOURCES = [
  { title: 'healthdirect: Snake bites', url: 'https://www.healthdirect.gov.au/snake-bites', checked: '2026-12-30' },
  { title: 'ANZCOR Guideline 9.4.1: First aid management of Australian snake bite', url: 'https://www.anzcor.org/home/first-aid/guideline-9-4-1-first-aid-management-of-australian-snake-bite', checked: '2026-12-30' },
  { title: 'ANZCOR Guideline 9.4.8: Pressure immobilisation technique', url: 'https://www.anzcor.org/home/first-aid/guideline-9-4-8-envenomation-pressure-immobilisation-technique', checked: '2026-12-30' },
  { title: 'Telstra: If a Triple Zero call won\u2019t connect', url: 'https://www.telstra.com.au/support/mobiles-devices/triple-zero-calls', checked: '2026-12-30' },
  { title: 'Apple: Emergency SOS via satellite', url: 'https://support.apple.com/en-au/101573', checked: '2026-12-30' }
];

/** [what to do, the detail under it]. healthdirect's order, with ANZCOR's detail. */
export const STEPS = [
  ['Get away from the snake.', 'Don\u2019t try to catch or kill it.'],
  ['Call 000 and ask for an ambulance.', 'For every bite, even if it doesn\u2019t hurt or leave a mark.'],
  ['Keep the person still and calm.', 'Bring help to them. Don\u2019t walk them out if help can come.'],
  ['Bandage firmly over the bite.', 'A stretchy bandage 10 to 15 cm wide is best. If there isn\u2019t one, use clothing. Go over the top of clothes rather than taking them off.'],
  ['Bandage the whole arm or leg.', 'Start just above the fingers or toes and go up as far as you can. It should be tight enough that a finger won\u2019t easily slide under it.'],
  ['Splint it so it can\u2019t bend.', 'Use something stiff that reaches past the joints on both sides of the bite. Put an arm in a sling.'],
  ['Mark the bite and the times.', 'On the bandage, mark where the bite is. Write down when it happened and when the bandage went on.'],
  ['Stay with them until help arrives.', 'Leave the bandage and splint on until they are in hospital.']
];

export const DONT = 'Don\u2019t wash, cut or suck the bite, and don\u2019t use a tourniquet.';

const NEAR_AGAIN_M = 100; // moved this far: look for the nearest walk again
const OLD_MS = 60000;

/** Five decimals is about a metre, finer than any phone's GPS. */
export const coordText = (lat, lng) => ({ lat: lat.toFixed(5), lng: lng.toFixed(5) });

/** How far off the position may be, rounded up so it never sounds better than it is. */
export function goodTo(m) {
  if (!Number.isFinite(m)) return null;
  return m < 100 ? `${Math.max(1, Math.ceil(m))} m` : m < 1000 ? `${Math.ceil(m / 50) * 50} m` : `${(Math.ceil(m / 100) / 10).toFixed(1)} km`;
}

/** Take a new fix, unless it is much rougher than one from the last half minute. */
export const betterFix = (old, now) => (!old || now.accuracy <= old.accuracy || !(now.at - old.at < 30000) ? now : old);

/** The last point of a walk being recorded, shown until the phone finds itself. */
export function lastTrackFix(walk) {
  const p = walk?.track?.at?.(-1);
  const at = Date.parse(p?.[2]);
  return p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(at) ? { lat: p[0], lng: p[1], accuracy: NaN, at, track: true } : null;
}

const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111195, (a.lng - b.lng) * 111195 * Math.cos((a.lat * Math.PI) / 180));
const clock = (ms) => new Date(ms).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

/** @param {(fix: object) => Promise<{ name: string, suburb?: string, state: string, m: number }|null>} nearest */
function whereCard(nearest) {
  const geo = navigator.geolocation;
  const box = el('section', { class: 'sb-where', 'aria-label': 'Where you are' });
  let fix = lastTrackFix(readStore(localStorage, ACTIVE_KEY, null));
  let near = null; // { at: fix it was worked out for, hit }
  let problem = null;
  let watch = null;
  let shut = false;
  let asking = false;

  async function findNear() {
    if (asking || (near?.hit && metres(near.at, fix) < NEAR_AGAIN_M)) return;
    asking = true;
    const at = fix;
    try { near = { at, hit: await nearest(at) }; } catch (err) { console.warn('[habitat-finder] nearest walk skipped', err?.message); }
    asking = false;
    if (!shut) draw();
  }
  function draw() {
    const lines = [el('h3', {}, 'Where you are')];
    if (fix) {
      const c = coordText(fix.lat, fix.lng);
      const good = goodTo(fix.accuracy);
      const old = Date.now() - fix.at > OLD_MS;
      lines.push(
        el('p', { class: 'sb-say' }, 'Read this out:'),
        el('dl', { class: 'sb-coords' }, el('div', {}, el('dt', {}, 'Latitude'), el('dd', { 'data-lat': '' }, c.lat)), el('div', {}, el('dt', {}, 'Longitude'), el('dd', { 'data-lng': '' }, c.lng))),
        el('p', { class: 'meta', role: 'status', 'data-good': '' }, fix.track ? `The last point on your walk, at ${clock(fix.at)}. ${problem || 'Finding where you are now...'}`
          : `${good ? `Good to about ${good}.` : ''}${old ? ` From ${clock(fix.at)}.` : ''}${fix.accuracy > 100 ? ' Stand in the open and it should get better.' : ''}`));
      const hit = near?.hit;
      if (hit) lines.push(el('p', { class: 'sb-near', 'data-near': '' }, el('b', {}, 'Nearest walk: '), `${hit.name}, ${hit.m < 50 ? 'right here' : `about ${goodTo(hit.m)} away`}.${hit.suburb ? ` Its parking is in ${hit.suburb}, ${hit.state}.` : ` ${hit.state}.`}`));
    } else lines.push(el('p', { role: 'status', 'data-good': '' }, problem || 'Finding where you are. It works with no signal, but can take a minute. Stand in the open if you can.'));
    box.replaceChildren(...lines);
  }
  function start() {
    if (shut || watch !== null) return;
    problem = null;
    draw();
    watch = geo.watchPosition(({ coords, timestamp }) => {
      const now = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, at: timestamp || Date.now() };
      fix = fix?.track ? now : betterFix(fix, now);
      problem = null;
      draw();
      findNear();
    }, (err) => {
      problem = err.code === 1 ? 'Location is blocked. Allow it for this app in the phone\u2019s settings. Until then, tell 000 the track, park and nearest road.'
        : 'No GPS yet. Still trying. Stand in the open if you can, and tell 000 the track, park and nearest road.';
      draw();
    }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 });
  }
  draw();
  if (fix) findNear();
  if (!geo) { problem = 'This phone has no location. Tell 000 the track, park and nearest road.'; draw(); } else {
    // A question from the phone must not land on top of the call button, so it waits for a tap.
    Promise.resolve(navigator.permissions?.query({ name: 'geolocation' })).catch(() => null).then((p) => {
      if (shut) return;
      if (p?.state !== 'prompt') { start(); return; }
      const ask = el('button', { type: 'button', class: 'btn', 'data-locate': '' }, 'Show where I am');
      ask.addEventListener('click', start);
      box.replaceChildren(el('h3', {}, 'Where you are'), el('p', {}, 'Works with no signal. Your phone will ask first.'), ask);
    });
  }
  return { box, stop: () => { shut = true; if (watch !== null) geo.clearWatch(watch); } };
}

/** Keeps the screen on while this is open, where the phone allows it. */
function keepAwake() {
  let lock = null;
  let shut = false;
  const ask = async () => {
    if (shut || document.visibilityState !== 'visible') return;
    try { const got = await navigator.wakeLock?.request('screen'); if (shut) got?.release(); else lock = got; } catch { /* battery saver */ }
  };
  document.addEventListener('visibilitychange', ask); // the phone lets go of it during the call
  ask();
  return () => { shut = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}); };
}

export function openSnakebite({ nearest = async () => null } = {}) {
  if (document.getElementById('snakebite')) return;
  const where = whereCard(nearest);
  const letSleep = keepAwake();
  const call = (number, cls) => el('a', { href: `tel:${number}`, class: cls, 'data-call': number }, `Call ${number}`);
  const stuck = el('button', { type: 'button', class: 'sb-link', 'data-stuck': '' }, 'Call won\u2019t connect?');
  stuck.addEventListener('click', () => document.querySelector('#snakebite [data-no-signal]')?.scrollIntoView({ block: 'start' }));
  openPage({
    id: 'snakebite', title: 'Snakebite', label: 'Snakebite help', closeLabel: 'Close snakebite help',
    onClose: () => { where.stop(); letSleep(); },
    body: [
      call('000', 'sb-call'),
      el('p', { class: 'sb-under' }, 'Ask for an ambulance. Every snakebite can be life-threatening, even if you feel fine. ', stuck),
      where.box,
      el('section', { class: 'sb-cpr' }, el('h3', {}, 'Collapsed and not breathing normally?'), el('p', {}, 'Start CPR now. It comes before the bandage. Giving CPR can\u2019t pass the venom to you.')),
      el('h3', { class: 'sb-head' }, 'What to do'),
      el('ol', { class: 'sb-steps' }, ...STEPS.map(([what, how]) => el('li', {}, el('b', {}, what), el('span', {}, how)))),
      el('p', { class: 'sb-dont' }, DONT),
      el('p', {}, el('b', {}, 'Not on an arm or leg? '), 'Press firmly on the bite. Never press hard on the neck or head, or make it harder to breathe.'),
      el('section', { class: 'sb-signal', 'data-no-signal': '' },
        el('h3', {}, 'If the call won\u2019t connect'),
        el('ul', {},
          el('li', {}, 'Try 000 even if your phone shows no bars. It can use another company\u2019s network.'),
          el('li', {}, 'Hang up and try again straight away. Then stay on for up to a minute, even if it is silent.'),
          el('li', {}, 'Still nothing? ', call('112', 'sb-112'), ' instead. It also needs a mobile network.'),
          el('li', {}, 'iPhone 14 or later: with no network, it can text 000 by satellite. Try the call first, then tap Emergency Text via Satellite. You need a clear view of the sky.'),
          el('li', {}, 'Get help from anyone nearby, and bring it to the person who was bitten.'),
          el('li', {}, el('b', {}, 'Alone, and nobody can come? '), 'Press on the bite if you can, and go and get help yourself.'))),
      el('p', { class: 'meta' }, 'From ', ...SOURCES.flatMap((s, i) => [i ? (i === SOURCES.length - 1 ? ' and ' : ', ') : '', el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)]), '. Checked 30 December 2026. This page is a reminder, not first aid training.')
    ]
  });
}

/** Works from the moment the app opens, before any spots have loaded. */
export function mountSnakebite(options) {
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('[data-snakebite]')) return;
    document.querySelector('#help .help-x')?.click();
    openSnakebite(options);
  });
}
