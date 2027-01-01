// The question mark page, written for someone who has never used the app
// (Lucas, 28 Dec 2026): how to start, how the scores work, where things are.
// Keep it short: a chart or button that needs a paragraph here should explain
// itself where it is. Safety and closing-time warnings stay on the spots.
// Keep it matching docs/research/scoring-model.md.
import { canCheckFrogid } from './frogid-profile.js';
import { CLEAN_BOOTS } from './cautions.js';
import { ATLAS_PAGE } from './frogid-records.js';
import { BITE_MORE, BITE_SOURCES, BITE_STEPS } from './venom.js';

export function pageNode(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const el = pageNode;
const list = (rows, cls = 'help-list') => el('ul', { class: cls }, ...rows.map(([name, text]) => el('li', {}, el('b', {}, name), ` ${text}`)));
const steps = (...rows) => el('ol', { class: 'help-steps' }, ...rows.map((t) => el('li', {}, t)));
const p = (text) => el('p', {}, text);
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

/** [id, heading, content]. The first one starts open. */
function sections({ spotCount, speciesCount, warnings }) {
  return [
    ['start', 'Quick start', () => [steps(
      'Check the place name at the top. That is where your trips start and how far out the app looks. Tap it to change either.',
      'Open Today. The best spots are at the top of the list. Tap Day or Night, or Frogs, Lizards or Snakes, to narrow it down.',
      'Tap a spot, then Open spot, for the walk, where to park and closing times.',
      'Not a good day? Plan shows which of the next 7 days is better.')]],
    ['scoring', 'How does scoring work?', () => [
      p('Every spot gets a score out of 100 for how good it is that day. 100 means as good as it really gets anywhere in Australia, so very few spots come close, and only on their best nights. It is not a percentage; the chances of finding each animal are shown separately with a % sign. Four things go into it:'),
      list([
        ['What should live there.', 'The app looks at the kind of bush, water and rock along the walk, backed up by past sightings.'],
        ['Season and weather.', 'Each animal has its own favourite conditions, so a warm wet night suits frogs and a sunny morning suits lizards.'],
        ['How many good finds are likely.', 'A fair chance of something rare can count as much as a good chance of something common, and more kinds of animals means a higher score.'],
        ['The walk.', 'A hard track or a long walk in past a locked gate takes a little off. How far it is from you does not change the score.']]),
      p('Day and night get their own scores, because different animals are out. If the weather looks unsafe (storms, strong gusts, very heavy rain or extreme heat), the score stays, but the app says going out is not advised.'),
      el('h3', {}, 'What you will see'),
      list([
        ['Percentages', 'are the chance of finding at least one in about 2 hours of looking. Frogs 40% means about 4 trips in 10 would find a frog.'],
        ['Good, Fair or Poor', 'on Today and Plan is about the day or night across your whole area, not one spot. It compares it with past years.'],
        ['Colours', 'go from red (don\u2019t bother) to green (go) and follow the score: 80 or more is Definitely go, 60 Good, 40 Fair, 20 Poor. Pick one animal and it gets its own score out of 100, with its chance beside it.'],
        ['120 species', 'under the place name, or beside a spot or region, is how many kinds could live there, day and night, all year. It counts those on record and those the habitat suits, so nobody finds them all.']]),
      p('To see why a spot scored what it did, open it and tap any of its scores. They are all estimates, never a guarantee.')]],
    ['tabs', 'What each tab does', () => [list([
      ['Map', 'The best spots near you, numbered. The switch under Filter goes between day and night. Tap the coloured bush to see what grows there.'],
      ['Today', 'Every spot near you ranked for today, and the best time to go. Some are walks. Others are road cruises: a slow drive at night or on a warm day, looking for animals on the road.'],
      ['Plan', 'The same for each of the next 7 days.'],
      ['Explore', 'Places further away that are worth a trip, when to go and what lives there.'],
      ['Me', 'Your saved spots, your walks, your targets (animals you most want to find) and your life list (every kind you have found). A blue tick beside a name means you have seen it.'],
      ['Intel', `A guide to ${speciesCount} kinds of frogs, snakes, lizards and turtles: photos, lookalikes and how to find each one. Nocturnal means active at night, diurnal by day, and crepuscular around dusk and dawn.`]])]],
    ['find', 'How do I...', () => [list([
      ['Find a spot by name?', 'Tap the magnifying glass at the top and type a name, suburb, park or animal. It looks through every spot, however far away.'],
      ['Look for one animal?', 'On Map, tap Target and pick it. Spots are ranked for that animal, and red shows where people have reported it.'],
      ['Save a spot?', 'Open it and tap the star. It is then on Me.'],
      ['Stay out late?', 'Turn on Late night, under Filter on Map, Today or Plan. It leaves out spots where a gate locks at night, or where nobody could find out. A park can still close without a gate, so read the spot page.'],
      ['Record a walk?', 'Log in on Me, then open a spot and tap Log a walk.'],
      ['Add a friend to a walk?', 'On Me, tap Log, then Review on the walk, and pick who was with you.'],
      ['Get back a deleted walk?', 'On Me, tap Settings.'],
      ['Use it with no signal?', 'While you have Wi-Fi, tap the cloud at the top and download your state.'],
      ['Add my iNaturalist finds?', 'On Me, tap Settings and type your username. After a new walk, tap Refresh my data on Me. Finds it can\u2019t match to a walk wait at the top of Log.'],
      ['Add my FrogID frogs?', canCheckFrogid() ? 'On Me, tap Settings and paste your FrogID profile link, or load the file FrogID emails you. Only frogs FrogID has confirmed are added.' : 'Ask FrogID to email you your captures, then on Me, tap Settings and pick that file. Only frogs FrogID has confirmed are added.']])]],
    ['safe', 'Staying safe', () => [el('ul', { class: 'help-list' },
      el('li', {}, 'Look, don\u2019t touch. Never handle a snake, and stand well back. Some are deadly.'),
      el('li', {}, 'Wear closed shoes. Take a torch, a spare light, water and a charged phone.'),
      el('li', {}, 'Clean and dry your boots before each spot, and never touch or move a frog. Mud and water on boots can spread ', link(CLEAN_BOOTS.source.url, 'chytrid, a disease that kills frogs'), ', and mud can carry root rot that kills native plants.'),
      el('li', {}, 'Go with someone, or tell someone where you are going.'),
      el('li', {}, 'Check ', link(warnings(), 'official weather warnings'), '. The scores do not read them.'),
      el('li', {}, 'Read the closing times on the spot page. Some gates lock at night.'),
      el('li', {}, 'The faint tracks on the map are private or closed, so stay off them. Some of the others come from older government maps and may have grown over.'),
      el('li', {}, 'Know what to do about a snakebite before you go. The steps are just below, and work with no signal.')),
      p('Spots are checked using maps, park information and aerial photos, but most haven\u2019t been visited in person. Tracks, gates, parking and weather can change, so check conditions and follow the signs. You go at your own risk.')]],
    ['bite', 'Snakebite first aid', () => [
      p('Every snakebite can be life-threatening, even if the person feels fine.'),
      el('ol', { class: 'help-steps' }, ...BITE_STEPS.map(([what, how]) => el('li', {}, el('b', {}, what), ` ${how}`))),
      list(BITE_MORE),
      el('p', {}, 'From ', ...BITE_SOURCES.flatMap((s, i) => [i ? (i === BITE_SOURCES.length - 1 ? ' and ' : ', ') : '', link(s.url, s.title)]), '. Checked 30 December 2026. This is a reminder, not first aid training.')]],
    ['data', 'Where the information comes from', () => [el('ul', { class: 'help-list' },
      el('li', {}, el('b', {}, 'Weather'), ' ', link('https://open-meteo.com/', 'Open-Meteo'), ', the average of ECMWF, DWD and UK Met Office forecasts (', link('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0'), ')'),
      el('li', {}, el('b', {}, 'Sightings and photos'), ' ', link('https://www.inaturalist.org/', 'iNaturalist')),
      el('li', {}, el('b', {}, 'Frog calls'), ' ', link('https://doi.org/10.15468/wazqft', 'FrogID, Australian Museum'), ' (CC BY-NC 4.0), through the Atlas of Living Australia'),
      el('li', {}, el('b', {}, 'Wildlife surveys'), ' ', link(ATLAS_PAGE, 'State wildlife atlases, museums and survey groups'), ', through the Atlas of Living Australia'),
      el('li', {}, el('b', {}, 'Bush and rock'), ' Government vegetation and geology maps, satellite land cover (', link('https://esa-worldcover.org/', 'ESA WorldCover 2021'), ', CC BY 4.0) and the national ', link('https://doi.org/10.25814/2w2p-ph98', 'land use map'), ' (\u00a9 Commonwealth of Australia 2024, ABARES, CC BY 4.0)'),
      el('li', {}, el('b', {}, 'Closures and hours'), ' ', link('https://www.nationalparks.nsw.gov.au/alerts', 'NSW National Parks'), ', ', link('https://www.parks.vic.gov.au/coc-listing', 'Parks Victoria'), ', ', link('https://parks.qld.gov.au/park-alerts', 'Queensland Parks'), ', ', link('https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts', 'National Parks SA'), ' and councils. ACT closures are not tracked, so check the park\u2019s own page'),
      el('li', {}, el('b', {}, 'Maps and tracks'), ' ', link('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors'), ', NSW, Victorian, Queensland, South Australian, Tasmanian, ACT and Western Australian governments (creeks, tracks and fire trails), Geoscience Australia (hills)'),
      el('li', {}, el('b', {}, 'Animal facts'), ' Museums and published studies, linked on each animal\u2019s page in Intel')),
      p(`${spotCount} spots so far, in NSW, the ACT, Victoria, Queensland, South Australia, Tasmania and Western Australia.`)]],
    ['privacy', 'Your privacy', () => [
      p('You can look around without an account. Your home stays on this phone until you log in.'),
      p('Recording walks needs an account. Your walks, photos, targets, saved spots and home are kept with it, and logging out clears them from the phone.'),
      p('Other users cannot see any of it, except a walk you add them to: they get its route, finds and photos, not your notes. The person who runs the app can reach the online copy.'),
      p('Details you add to a spot, and anything you report with Something\u2019s wrong here, are looked over first. If they are passed on, everyone can see them, without your name.')]]
  ];
}

/** A page over the whole app, with a close button. Used here and by src/confirm-ui.js. */
export function openPage({ id, title, label, closeLabel, body, onClose = () => {} }) {
  const from = document.activeElement;
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': closeLabel }, '\u00d7');
  const box = el('div', { id, class: 'help', role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    el('div', { class: 'help-top' }, el('h2', {}, title), close),
    el('div', { class: 'help-body' }, ...body));
  const shut = () => { box.remove(); document.removeEventListener('keydown', onKey); onClose(); from?.focus?.(); };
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

/** at: the part to open and show first, else Quick start. */
export function openHelp(info, at = null) {
  if (document.getElementById('help')) return;
  openPage({
    id: 'help', title: 'How it works', label: 'How the app works', closeLabel: 'Close help',
    body: [
      p('Herp Finder tells you when and where to look for wild frogs, snakes and lizards, by day or after dark. \u201cHerp\u201d is short for herpetofauna: reptiles and amphibians.'),
      ...sections(info).map(([id, title, body], i) => el('details', { class: 'card help-part', 'data-help': id, open: at ? id === at : i === 0 }, el('summary', {}, title), ...body()))]
  });
  if (at) document.querySelector(`#help [data-help="${at}"]`)?.scrollIntoView({ block: 'start' });
}

export function mountHelp(info) {
  document.getElementById('help-btn')?.addEventListener('click', () => openHelp(info));
  // A link from another page straight to one part, such as First aid steps on a snake.
  document.addEventListener('click', (e) => {
    const part = e.target.closest?.('[data-help-part]')?.dataset.helpPart;
    if (part) openHelp(info, part);
  });
}
