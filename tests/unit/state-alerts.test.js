import test from 'node:test';
import assert from 'node:assert/strict';
import { actAlerts, metresToLine, parseQldAlert, parseQldList, parseQldRoads, parseSaList, parseSaNotice, qldDates, qldReportDate, readState, saKind, spotsOnRoad, vicAlerts, vicKind, vicParks, withoutOpen } from '../../scripts/state-alerts.mjs';
import { withLast } from '../../scripts/park-alerts.mjs';
import { spotClosure, trackingOf } from '../../src/closures.js';
import { STATES } from '../../src/states.js';

// Every park, track and notice here is made up, in the shape of the real pages.
const notice = (title, body) => `<h3 class="change-of-conditions__title change-of-conditions__title--warning"><span class="change-of-conditions__title-text">${title}</span></h3><div class="change-of-conditions__content"><p>${body}</p></div>`;
const vicPark = (name, ...notices) => `<li class="item search__content item--coc" id="x"><h4>${name}</h4>${notices.join('')}</li>`;
const VIC = vicPark('Example-Gully (Test) National Park',
  notice('Changing access', '<div>Possum Track is currently closed.</div>'),
  notice('Changing access', '<div>Possum Track is currently closed.</div>'),
  notice('Campground toilets closed', 'Out of order.'),
  notice('Ground shooting operations targeting deer', 'The Park will remain open to visitors.'))
  + vicPark('Shut State Park', notice('Shut State Park closed due to bushfire', 'Closed to all visitors.'))
  + vicPark('Somewhere Else Park', notice('Track closed', 'Not ours.'));

test('Victoria: notices for our parks only, facilities dropped, bodies kept apart', () => {
  const got = vicAlerts(VIC, ['Example-Gully National Park', 'Shut State Park'], '2026-12-28');
  assert.deepEqual(got.map((a) => [a.park, a.kind, a.title]), [
    ['Example-Gully National Park', 'area-closed', 'Changing access'],
    ['Example-Gully National Park', 'area-closed', 'Changing access'],
    ['Example-Gully National Park', 'other', 'Ground shooting operations targeting deer'],
    ['Shut State Park', 'park-closed', 'Shut State Park closed due to bushfire']]);
  assert.equal(got[0].text, 'Possum Track is currently closed.');
});

test('Victoria: only a title that shuts the whole park closes it', () => {
  const kind = (title) => vicKind('Test National Park', title);
  assert.equal(kind('Test National Park is temporarily closed'), 'park-closed');
  assert.equal(kind('Park closed'), 'park-closed');
  assert.equal(kind('Part park closure due to flooding'), 'area-closed');
  assert.equal(kind('Test National Park Toilets - closed'), 'area-closed');
  assert.equal(kind('Lookout Walk Reopening'), 'other');
});

test('Victoria: a name that matches no park page or notice is not counted as covered', () => {
  const park = (name, slug, landManager = 'Parks Victoria') => ({ name, landManager, sources: [{ url: `https://www.parks.vic.gov.au/places-to-see/parks/${slug}` }] });
  const page = 'example---gully-national-park';
  assert.deepEqual(vicParks([park('Example-Gully (Test) National Park', page), park('Exmaple Gully National Park', page), park('Noticed Park', 'x'), park('Example Gully National Park', page, 'Test Council')], ['Noticed Park']),
    ['Example-Gully (Test) National Park', 'Noticed Park']);
});

test('Queensland: the dates an alert applies', () => {
  assert.deepEqual(qldDates('22&ndash;29 Dec 2026'), ['2026-12-22', '2026-12-29']);
  assert.deepEqual(qldDates('5 Jan to 2 Apr 2027'), ['2027-01-05', '2027-04-02']);
  assert.deepEqual(qldDates('10 Dec 2023 to 1 Jan 2027'), ['2023-12-10', '2027-01-01']);
  assert.equal(qldDates('until further notice'), null);
});

test('Queensland: list rows are read once each, with their parks', () => {
  const row = '<dt data-id="9"><span class="fas"></span> 14 Dec 2026</dt><dd><h4><a href="https://example.org/park-alerts/123">Test damage</a></h4><dl><dt>Applies:</dt> <dd>1 Dec 2026 to 5 Jan 2027</dd><dt>Affected parks:</dt><dd><ul class="parks"><li>Test Falls, Test National Park (CYPAL)</li></ul></dd></dl></dd>';
  assert.deepEqual(parseQldList(row + row), [{ number: '123', title: 'Test damage', updated: '14 Dec 2026', dates: ['2026-12-01', '2027-01-05'], parks: ['Test Falls, Test National Park (CYPAL)'] }]);
});

test('Queensland: an alert page loses its list of what is still open', () => {
  const page = (status) => `<p class="status closure"><span>Closure status:</span> ${status}</p><p class="introduction">Damage.</p><p>Closed areas:</p><ul><li>Possum circuit</li></ul><p>Alternative (open) facilities are available at:</p>\n<ul><li>Glider circuit</li></ul><p>Obey signs.</p><div id="parks-map"></div>`;
  const part = parseQldAlert(page('A facility or feature within the park is closed'));
  assert.deepEqual([part.whole, part.closes], [false, true]);
  assert.match(part.text, /Possum circuit/);
  assert.doesNotMatch(part.text, /Glider/);
  assert.equal(parseQldAlert(page('Entire park is closed to the public')).whole, true);
  assert.equal(parseQldAlert('<html>something else</html>'), null);
});

test('Queensland: open areas split under smaller headings are left out too', () => {
  const text = withoutOpen('<p><strong>CLOSED Areas:</strong></p><p><em><strong>North section</strong></em></p><ul><li>Possum circuit</li></ul><p><strong>OPEN Areas:</strong></p><ul><li>Border walk</li></ul><p><em><strong>North section</strong></em></p><ul><li>Glider circuit</li></ul><p>Permits are suspended.</p><ul><li>Quoll track</li></ul>');
  for (const kept of ['Possum', 'Permits', 'Quoll']) assert.match(text, new RegExp(kept));
  for (const gone of ['Border', 'Glider', 'OPEN']) assert.doesNotMatch(text, new RegExp(gone));
});

test('Queensland roads: only roads shut to everyone, matched by full road name', () => {
  const tr = (road, status) => `<tr><td><img/></td><td>${road}</td><td>Testville (Test Shire)</td><td></td><td></td><td>${status}</td><td>Flooding</td><td>1/1/2027</td><td>South Coast</td><td>77</td></tr>`;
  const got = parseQldRoads(`<table>${tr('Possum Creek Road', 'Road closed to all traffic')}${tr('Glider Road', 'Road closed to through traffic')}</table>`);
  assert.deepEqual(got.map((r) => [r.road, r.place, r.number]), [['Possum Creek Road', 'Testville (Test Shire)', '77']]);
  assert.equal(qldReportDate('<h2>Update <br/>as at 1:00am 28 December 2026</h2>'), '2026-12-28');
  const spots = [{ id: 'a', name: 'Test cruise', route: { name: 'Possum Creek Rd' } }, { id: 'b', name: 'Creek Road walk', parking: { name: 'Creek Road' } }];
  assert.deepEqual(spotsOnRoad('Possum Creek Road', spots).map((s) => s.id), ['a']);
});

test('ACT: trail works and burns reach only the walks beside them, while they last', () => {
  const spots = [{ id: 'near', accessId: 'r' }, { id: 'far', accessId: 'r' }];
  const routes = new Map([['near', { options: [{ path: [[-35.3, 149], [-35.3, 149.01]] }] }], ['far', { options: [{ path: [[-35.4, 149], [-35.4, 149.01]] }] }]]);
  const input = { spots, routes, access: [{ id: 'r', name: 'Test Nature Reserve' }], checked: '2026-12-28' };
  const trail = (end) => ({ attributes: { START_DATE: Date.parse('2026-06-01'), END_DATE: Date.parse(end), DISRUPTION_TYPE: 'Test works', GENERAL_REMARKS: 'This trail is <b>temporarily closed</b>.' }, geometry: { paths: [[[149.005, -35.31], [149.005, -35.29]]] } });
  const burn = (status) => ({ attributes: { BURN_NAME: 'Test Hill', BURN_STATUS: status, PLANNED_BURN_AREA: 7.6 }, geometry: { rings: [[[148.9, -35.35], [149.1, -35.35], [149.1, -35.25], [148.9, -35.25], [148.9, -35.35]]] } });
  const got = actAlerts({ trails: [trail('2027-02-27'), trail('2026-12-01')], burns: [burn('In progress'), burn('Proposed'), burn('Completed')] }, input);
  assert.deepEqual(got.map((a) => [a.kind, a.title, a.spots]), [['area-closed', 'Test works', ['near']], ['other', 'Test Hill, under way', ['near']]]);
  assert.ok(Math.abs(metresToLine([-35.3, 149], [[-35.31, 149.001], [-35.29, 149.001]]) - 90.75) < 1);
});

test('a state that can not be read keeps its last alerts and their date', async () => {
  const old = { states: { VIC: { checked: '2026-12-20', parks: ['P'] } }, alerts: [{ id: 'v', state: 'VIC' }, { id: 'q', state: 'QLD' }] };
  const got = await readState('VIC', async () => { throw new Error('HTTP 403'); }, { checked: '2026-12-28' }, old);
  assert.deepEqual([got.info.checked, got.alerts.map((a) => a.id), got.error], ['2026-12-20', ['v'], 'HTTP 403']);
});

test('NSW: a park that can not be read keeps its last alerts, and the date does not move on', () => {
  const old = { dataAsOf: '2026-12-26', alerts: [{ park: 'A', id: 'old-a' }, { park: 'B', id: 'old-b' }] };
  assert.deepEqual(withLast({ alerts: [{ park: 'A', id: 'new-a' }], read: ['A'] }, old), { alerts: [{ park: 'A', id: 'new-a' }, { park: 'B', id: 'old-b' }], dataAsOf: '2026-12-26' });
});

test('a notice outside NSW warns on the walk it names and never closes it, unless the whole park is shut', () => {
  const spot = { id: 's', state: 'VIC', name: 'Possum Track', route: { name: 'Possum Track' } };
  const access = { name: 'Test National Park' };
  const alert = (o) => ({ state: 'VIC', park: 'Test National Park', kind: 'area-closed', title: 'Possum Track closed', text: '', ...o });
  assert.equal(spotClosure(spot, access, [alert()]).status, 'alert');
  assert.equal(spotClosure(spot, access, [alert({ kind: 'park-closed' })]).status, 'closed');
  assert.equal(spotClosure(spot, access, [alert({ title: 'Other Walk closed' })]).others.length, 1);
  assert.equal(spotClosure(spot, access, [alert({ state: 'QLD' })]).others.length, 0);
  assert.equal(spotClosure(spot, access, [alert({ title: 'Road', spots: ['s'] })]).status, 'alert');
  assert.equal(spotClosure(spot, access, [alert({ spots: ['other'] })]).status, null);
  assert.equal(spotClosure({ ...spot, state: undefined }, { ...access, npwsPark: 'Test National Park' }, [alert()]).status, null);
});

test('a place no source covers is never taken as open', () => {
  const states = { VIC: { checked: '2026-12-28', parks: ['Test National Park'] } };
  assert.equal(trackingOf({ id: 's' }, {}, states), null);
  assert.deepEqual(trackingOf({ state: 'VIC' }, { name: 'Test National Park' }, states), { tracked: true, checked: '2026-12-28' });
  assert.equal(trackingOf({ state: 'VIC' }, { name: 'Test State Forest' }, states).tracked, false);
  assert.equal(trackingOf({ state: 'ACT' }, { name: 'Test Reserve' }, states).tracked, false);
  for (const [id, s] of Object.entries(STATES)) if (id !== 'NSW') assert.match(s.closures.page[1], /^https:/, id);
});

const saNotice = (park, reason, text, slug) => `<div class="c-text"><p class="font-bold">${park}</p><a href="https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts/park-closure-descriptions#x" class="a"> ${reason} </a><br /> ${text} <br /><a href="https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts/${slug}">Details &gt;</a></div>`;

test('South Australia: the notices page gives each park, its words and its own page', () => {
  const html = `<h1>Closures</h1>${saNotice('Example Conserva\u00adtion Park', 'Pub\u00adlic&nbsp;safety', 'The west gate is closed.', 'example-1')}${saNotice('Test National Park, Other National Park', 'Introduced', 'Bees are about.', 'bees')}`;
  assert.deepEqual(parseSaList(html), [
    { park: 'Example Conservation Park', reason: 'Public safety', text: 'The west gate is closed.', url: 'https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts/example-1' },
    { park: 'Test National Park, Other National Park', reason: 'Introduced', text: 'Bees are about.', url: 'https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts/bees' }]);
  assert.deepEqual(parseSaNotice('<nav>x</nav><h1 class="a"> Part closure </h1><div><p> Published: 01 October 2026 </p><div><div class="c-text light"><p>Gully Track is shut.</p></div></div></div></main><aside>menu</aside>'),
    { title: 'Part closure', published: '01 October 2026', text: 'Gully Track is shut.' });
});

test('South Australia: only an open-ended closure of the whole park shuts it', () => {
  const kind = (text) => saKind('Example Conservation Park', text);
  assert.equal(kind('Example Conservation Park is closed until further notice for public safety.'), 'park-closed');
  assert.equal(kind('Example Conservation Park will be closed from 6pm until midnight every Wednesday.'), 'area-closed');
  assert.equal(kind('Parts of Example Conservation Park remain closed until further notice.'), 'area-closed');
  assert.equal(kind('Kangaroo ticks are common in the park.'), 'other');
});
