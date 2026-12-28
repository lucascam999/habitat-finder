// The question mark page: what the app does, where things are, what the
// numbers mean and where the data comes from. Explanations live here so the
// tabs stay clean. Safety and closing-time warnings stay on the spots.
// Keep it matching docs/research/scoring-model.md.
import { canCheckFrogid } from './frogid-profile.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const list = (rows, cls = 'help-list') => el('ul', { class: cls }, ...rows.map(([name, text]) => el('li', {}, el('b', {}, name), ` ${text}`)));
const steps = (...rows) => el('ol', { class: 'help-steps' }, ...rows.map((t) => el('li', {}, t)));
const p = (text) => el('p', {}, text);
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

/** [id, heading, content]. The first one starts open. */
function sections({ spotCount, speciesCount, warnings }) {
  return [
    ['start', 'Quick start', () => [steps(
      'Set your home on Me. To start somewhere else, tap the place name at the top.',
      'Open Today. The best spots are listed first. Tap the bubbles at the top for day or night, and for frogs, lizards or snakes.',
      'Tap a spot, then Open spot for the route, parking and closing times.',
      'Not a good day or night? Open Plan to find a better one this week.')]],
    ['tabs', 'What each tab does', () => [list([
      ['Map', 'The best spots near you, numbered. Tap green bush to see the habitat.'],
      ['Today', 'Every spot ranked for today, by day or after dark, and the best hours to be out.'],
      ['Plan', 'How good each of the next 7 days and nights is, for everything or one animal.'],
      ['Explore', 'Regions worth a trip, with photos, the best months, what lives there and the walks to do.'],
      ['Me', 'Your saved spots, walk log, targets and life list.'],
      ['Intel', `A guide to ${speciesCount} local species, with photos, lookalikes and how to find each one. Field tips at the top is a checklist for any trip.`]])]],
    ['find', 'How do I...', () => [list([
      ['Chase one animal?', 'Map, then Target. Everything re-ranks for it.'],
      ['Show only saved spots, frogs, snakes, easy walks or drives?', 'Map, then Filter.'],
      ['Stay out as late as I like?', 'Pick Late night. It shows only spots where no gate should lock your car in or out. If that could not be checked, the spot is left out. A park can still have a closing time, so read the spot page.'],
      ['Save a spot?', 'Open it and tap the star.'],
      ['See more of the map on a spot?', 'Drag the small bar under the map up or down.'],
      ['Pick targets?', 'Tap the target symbol beside a species in Intel.'],
      ['Record a walk?', 'Log in on the Me tab, then open a spot and tap Log a walk. When you finish, tick what it was like out there, or skip it.'],
      ['Add someone to a walk?', 'Me, then Log. Tap Review on the walk and pick who was with you. New people get a link first.'],
      ['Log in or out?', 'Top of the Me tab. You stay logged in until you log out.'],
      ['Get back a deleted walk?', 'Me, then Settings.'],
      ['Use it with no signal?', 'Tap the cloud at the top and download the state while you have Wi-Fi. It stays on your phone and only changes are fetched after that. Leave Topo map near me on, and set your start point to where you are going before you leave.'],
      ['Add my iNaturalist finds?', 'Me, then Settings. Type your username, no password needed. After a walk, upload to iNaturalist, then tap Refresh my data on Me. Your frogs and reptiles go on the walks they are from. Everything else waits under Pending observations, at the top of Log.'],
      ['Add my FrogID frogs?', canCheckFrogid() ? 'Me, then Settings. Paste your FrogID profile link once. Herp Finder then checks it by itself and puts confirmed frogs on the walks they are from. Or load the file FrogID emails you. Nothing is counted twice.' : 'Ask FrogID to email you your captures, then open or share that file with Herp Finder. Or pick it in Me, then Settings. Only confirmed frogs count, and a newer file never doubles them up.']])]],
    ['numbers', 'What the numbers and colours mean', () => [list([
      ['Score out of 10', 'How worthwhile the whole trip is. 10 would be perfect. Day and night are scored apart, each on its own animals; All shows the better one.'],
      ['Scores on a spot page', 'Day beside night, for all animals and for frogs, lizards and snakes. Tap a box to see why, the most likely species, and the weather beside what those animals like best.'],
      ['Usually found here', 'On each spot page: the animals people have recorded around that spot over the years, most often first. It does not change with the weather or the time of day.'],
      ['Percent', 'The chance of finding that animal, or any in that group, in about 2 hours of looking.'],
      ['Words and colours', 'Good, Fair and so on rate a day or a night. Red means don\u2019t bother, green means go. It compares today with 10 years of Sydney days or nights, and the spot with others nearby. A rare snake can be green at 5%.'],
      ['Species names', 'Tap a species name on Today, Plan or a spot to open its page in Intel. Back takes you to where you were.'],
      ['Best times chart', 'The best time to go today: the average of all the spots in your range, from sunrise until late. It uses the forecast and when animals are usually out. Day reptiles until dusk, night animals after. It follows the bubbles above it.'],
      ['Lizards and Snakes', 'Every kind, day and night: Lizards is geckos after dark and skinks, dragons and monitors by day. Pick Day or Night to count only those. Turtles are under All.'],
      ['How close to ideal weather', 'The dashed lines cross at the forecast. The nearer a bubble, the better it suits that animal. The side of the chart changes with the animals: rain for frogs, sun for day reptiles, rain falling while you are out for night snakes, wind for geckos. On Plan, tap a day and the lines move to that day.'],
      ['Red on the map', 'Pick a Target and red shows where people report that animal, out past your circle. Darker means it makes up more of all the frogs, or all the reptiles, reported there, so busy places don\u2019t win just for being busy. It is not a count of how many live there, and no red can mean nobody has looked. Threatened and rarely seen animals show as broad areas only. It does not change any score.'],
      ['Bars in Intel', 'The months a species is easiest to find. Brightest is its best.'],
      ['Likely, possible, occasional', 'How well the habitat suits a species.']]),
      p('These are estimates, never a guarantee.')]],
    ['how', 'How it works them out', () => [list([
      ['1. Habitat', 'Which species should live in this kind of bush. This decides most.'],
      ['2. Season and weather', 'Temperature, rain, humidity, wind and moon from 8 to 11pm, or the warmth, sun and rain of the best 3 hours by day, set for each kind of animal from published studies and past records.'],
      ['3. Sightings', 'They back up the habitat. Few sightings means unknown, not empty.'],
      ['4. The trip', 'Driving time and how hard the walk is.'],
      ['Safety', 'Likely storms (at least 2 of 3 forecasts agree), gusts over 40 km/h or very heavy rain set the score to 0.']])]],
    ['data', 'Where the data comes from', () => [el('ul', { class: 'help-list' },
      el('li', {}, el('b', {}, 'Weather'), ' ', link('https://open-meteo.com/', 'Open-Meteo')),
      el('li', {}, el('b', {}, 'Sightings and photos'), ' ', link('https://www.inaturalist.org/', 'iNaturalist'), '. Photos in a downloaded state are smaller copies.'),
      el('li', {}, el('b', {}, 'Frog calls'), ' ', link('https://doi.org/10.15468/wazqft', 'FrogID, Australian Museum'), ' (CC BY-NC 4.0), through the Atlas of Living Australia'),
      el('li', {}, el('b', {}, 'Habitat and rock'), ' NSW Government vegetation and geology maps'),
      el('li', {}, el('b', {}, 'Closures and hours'), ' ', link('https://www.nationalparks.nsw.gov.au/alerts', 'NSW National Parks'), ', ', link('https://www.parks.vic.gov.au/coc-listing', 'Parks Victoria'), ', ', link('https://parks.qld.gov.au/park-alerts', 'Queensland Parks'), ' and councils. Not tracked in the ACT'),
      el('li', {}, el('b', {}, 'Map and tracks'), ' OpenStreetMap and NSW Government'),
      el('li', {}, el('b', {}, 'Species facts'), ' Museums and published papers, linked on each Intel page')),
      p(`${spotCount} spots so far, in NSW, the ACT, Victoria and Queensland. Most were checked from maps and official pages, not on foot, so always follow the signs.`)]],
    ['safe', 'Before you head out', () => [el('ul', { class: 'help-list' },
      el('li', {}, 'Look, don\u2019t touch. Never handle a snake, and stand well back. Several here are deadly, and most of those are out by day.'),
      el('li', {}, 'Wear closed shoes and carry a torch, a spare light, water and a charged phone.'),
      el('li', {}, 'Tell someone where you are going, or go with a mate.'),
      el('li', {}, 'Check ', link(warnings(), 'official weather warnings'), '. The scores do not read them.'),
      el('li', {}, 'Read the closing times on the spot page. Some gates lock at night.'),
      el('li', {}, 'Snake bite: keep still, bandage firmly over the bite and up the limb, and call 000.'))]],
    ['disclaimer', 'Estimates and your safety', () => [
      p('Scores and species chances are estimates, not guarantees. Spots are checked using maps, park information and aerial photos, but most haven\u2019t been visited in person.'),
      p('Tracks, gates, parking, closures and weather can change, so check conditions and signs before you go. You go at your own risk.'),
      p('Don\u2019t touch or handle wildlife, and call 000 in an emergency.')]],
    ['privacy', 'Your information', () => [
      p('You can look around without an account. Your home stays on this phone until you log in, then it goes with your account.'),
      p('Recording walks needs an account. Your walks, photos, targets, saved spots and home go with it. Logging out clears them from the phone. Other users cannot see them, except a walk you add them to: they get its route, finds and photos, not your notes. The person who runs the app can reach the online copy.')]]
  ];
}

export function openHelp(info) {
  if (document.getElementById('help')) return;
  const from = document.activeElement;
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close help' }, '\u00d7');
  const box = el('div', { id: 'help', class: 'help', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How the app works' },
    el('div', { class: 'help-top' }, el('h2', {}, 'How it works'), close),
    el('div', { class: 'help-body' },
      p('This app tells you when to go looking for wild frogs, snakes and lizards, by day or after dark, and where to look.'),
      ...sections(info).map(([id, title, body], i) => el('details', { class: 'card help-part', 'data-help': id, open: i === 0 }, el('summary', {}, title), ...body()))));
  const shut = () => { box.remove(); document.removeEventListener('keydown', onKey); from?.focus?.(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { shut(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the page while it covers the app.
    const all = [...box.querySelectorAll('button, summary, a')].filter((x) => x.offsetParent);
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  };
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  close.focus();
}

export function mountHelp(info) {
  document.getElementById('help-btn')?.addEventListener('click', () => openHelp(info));
}
