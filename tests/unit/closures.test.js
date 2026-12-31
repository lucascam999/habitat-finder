import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, kindOf } from '../../scripts/park-alerts.mjs';
import { spotClosure, closuresFor, norm } from '../../src/closures.js';
import { readFileSync } from 'node:fs';

// Made-up feed in the NPWS shape: one item per park, double-encoded HTML.
const FEED = `<?xml version="1.0"?><rss><channel><title>Fires, floods and park closures</title>
<item><title>Example Gully National Park</title><category>Closed areas</category><category>Fire bans</category>
<link>http://www.example.org/example-gully/local-alerts</link><pubDate>Fri, 18 Dec 2026 08:37:00 +1100</pubDate>
<description>&amp;lt;strong&amp;gt;Closed areas: Possum Gully Track&amp;lt;/strong&amp;gt;&amp;lt;p&amp;gt;Possum Gully Track is closed due to flood damage.&amp;lt;/p&amp;gt;&amp;lt;strong&amp;gt;Fire bans: Park fire ban&amp;lt;/strong&amp;gt;&amp;lt;p&amp;gt;No campfires.&amp;lt;/p&amp;gt;</description></item>
<item><title>Shut Range Nature Reserve</title><category>Closed parks</category>
<link>https://www.example.org/shut-range</link>
<description><![CDATA[<strong>Closed parks: Shut Range Nature Reserve</strong> The reserve is closed due to fire.]]></description></item>
<item><title>Somewhere Else National Park</title><category>Closed parks</category><description>closed</description></item>
</channel></rss>`;

const PARKS = new Set(['Example Gully National Park', 'Shut Range Nature Reserve']);

test('feed parser keeps closures for our parks, drops fire bans and other parks', () => {
  const alerts = parseFeed(FEED, PARKS, '2026-12-20');
  assert.deepEqual(alerts.map((a) => [a.park, a.kind, a.title]), [
    ['Example Gully National Park', 'area-closed', 'Possum Gully Track'],
    ['Shut Range Nature Reserve', 'park-closed', 'Shut Range Nature Reserve']
  ]);
  assert.match(alerts[0].text, /closed due to flood damage/);
  assert.equal(alerts[0].source.url, 'https://www.example.org/example-gully/local-alerts');
  assert.equal(alerts[0].source.checked, '2026-12-20');
  for (const a of alerts) assert.match(a.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('kindOf maps NPWS categories', () => {
  assert.equal(kindOf('Closed parks'), 'park-closed');
  assert.equal(kindOf('Closed areas'), 'area-closed');
  assert.equal(kindOf('Safety alerts'), 'other');
});

const access = [
  { id: 'eg', npwsPark: 'Example Gully National Park' },
  { id: 'sr', npwsPark: 'Shut Range Nature Reserve' },
  { id: 'council' }
];
const spot = (id, accessId, name, route) => ({ id, accessId, name, route: { name: route } });

test('a closed park closes every spot in it; a named track closes only its spot', () => {
  const alerts = parseFeed(FEED, PARKS, '2026-12-20');
  const spots = [
    spot('possum', 'eg', 'Possum Gully, lower pools', 'Possum Gully Tk'),
    spot('ridge', 'eg', 'Echidna Ridge', 'Echidna Ridge Fire Trail'),
    spot('shut', 'sr', 'Shut Range loop', 'Loop'),
    spot('town', 'council', 'Town reserve', 'Town Track')
  ];
  const c = closuresFor(spots, access, alerts);
  assert.equal(c.get('possum').status, 'closed');
  assert.match(c.get('possum').reason, /Possum Gully Track/);
  assert.equal(c.get('ridge').status, null);
  assert.equal(c.get('ridge').others.length, 1);
  assert.equal(c.get('shut').status, 'closed');
  assert.equal(c.has('town'), false);
});

test('generic names never match on their own', () => {
  const alerts = [{ park: 'Example Gully National Park', kind: 'area-closed', title: 'Some Other Track', text: 'The track is closed.' }];
  assert.equal(spotClosure(spot('x', 'eg', 'Track', 'Track'), access[0], alerts).status, null);
});

test('a road named only in the body, or a partial closure, is an alert, not a closure', () => {
  const alerts = [
    { park: 'Example Gully National Park', kind: 'area-closed', title: 'Lyrebird Falls access unsafe', text: 'Do not park on Gully Creek Rd to reach the falls.' },
    { park: 'Example Gully National Park', kind: 'area-closed', title: 'Possum Gully Track partial closure', text: 'Closed from the bridge to the lookout.' }
  ];
  const road = spotClosure(spot('r', 'eg', 'Gully Creek Rd cruise', 'Gully Creek Road'), access[0], alerts);
  assert.equal(road.status, 'alert');
  assert.equal(road.alerts.length, 1);
  assert.equal(spotClosure(spot('p', 'eg', 'Possum Gully', 'Possum Gully Track'), access[0], alerts).status, 'alert');
});

test('a road shut to cars but open on foot closes a road cruise, not a walk', () => {
  const alerts = [{ park: 'Example Gully National Park', kind: 'area-closed', title: 'Closure due to wet conditions: Possum Gully Road (partial: Possum Gully Rd Closed due to rain.. Cycling and Walkers permitted)', text: 'Shut to cars.' }];
  const s = spot('r', 'eg', 'Possum Gully Road cruise', 'Possum Gully Road');
  assert.equal(spotClosure({ ...s, methods: ['road-cruise'] }, access[0], alerts).status, 'closed');
  assert.equal(spotClosure({ ...s, methods: ['walk'] }, access[0], alerts).status, 'alert');
});

test('norm expands common road abbreviations', () => {
  assert.equal(norm('West Rd').trim(), 'west road');
  assert.equal(norm('Ck Tk').trim(), 'creek track');
});

test('bold text inside an alert body stays in that alert', () => {
  const xml = `<rss><channel><item><title>Example Gully National Park</title><category>Closed areas</category>
<description><![CDATA[<strong>Closed areas: Wombat Flat closed</strong> Wombat Flat is <strong>closed to the public between sunset and sunrise</strong> for made-up works. <strong>Penalties apply.</strong>]]></description></item></channel></rss>`;
  const alerts = parseFeed(xml, PARKS, '2026-12-20');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, 'Wombat Flat closed');
  assert.match(alerts[0].text, /closed to the public between sunset and sunrise for made-up works\. Penalties apply/);
});

// Made-up alerts API answer and park page, shaped like the parks website's own.
const PARK = '{AAAA-1111}';
const at = (id) => [{ ContentDataFeedItemId: id }];
const API = {
  Alerts: [
    { AlertId: 'a1', Type: 'Closure', Title: 'Closure due to rockfall', LocationDetail: '**Where:** All parts of [Example Creek Track](/things-to-do/walking-tracks/example) (see on map).', Description: '<p>Closed for <b>repairs</b>.</p>', AlertStatus: 'Current', FirstPublishDate: '2026-12-01T00:00:00Z', LastReviewedDate: '2026-12-20T00:00:00Z', Locations: at('cccc-3333') },
    { AlertId: 'a2', Type: 'Closure', Title: 'Closure due to flood damage', LocationDetail: '**Where:** All parts of [Example National Park](/visit-a-park/parks/example) (see on map).', Description: 'Flood damage.', AlertStatus: 'Current', Locations: at('AAAA-1111') },
    { AlertId: 'a7', Type: 'Closure', Title: 'Closure due to safety risk', LocationDetail: '**Where:** Some parts of [Example National Park](/visit-a-park/parks/example) (see on map). Only applies to: Example Lookout (see map). **When:** soon', Description: 'Lookout shut.', AlertStatus: 'Current', Locations: at('aaaa-1111') },
    { AlertId: 'a3', Type: 'Other alerts', Title: 'Total fire ban', Description: 'No fires.', AlertStatus: 'Current', Locations: at('aaaa-1111') },
    { AlertId: 'a8', Type: 'Other alerts', Title: 'Polluted water in Example Creek', Description: 'Do not swim.', AlertStatus: 'Current', Locations: at('aaaa-1111') },
    { AlertId: 'a4', Type: 'Fire', Title: 'Hazard reduction burn', Description: 'Smoke.', AlertStatus: 'Current', Locations: [] },
    { AlertId: 'a5', Type: 'Closed areas', Title: 'Future closure', Description: 'Soon.', AlertStatus: 'Upcoming', Locations: at('aaaa-1111') },
    { AlertId: 'a6', Type: 'Closed areas', Title: 'Other park track closed', Description: 'Elsewhere.', AlertStatus: 'Current', Locations: at('bbbb-2222') }
  ],
  AlertsMeta: { LocationAlerts: [
    { ContentDataFeedItemId: 'cccc-3333', ParentId: 'aaaa-1111', AlertIds: ['a1'] },
    { ContentDataFeedItemId: 'aaaa-1111', AlertIds: ['a2', 'a3', 'a4'] },
    { ContentDataFeedItemId: 'bbbb-2222', AlertIds: ['a6'] }
  ] }
};

test('alerts API parser keeps this park\'s closures and hazards (inside it too), drops upcoming, other notices and other parks', async () => {
  const { parseApi } = await import('../../scripts/park-alerts.mjs');
  const { normId } = await import('../../scripts/park-alerts.mjs');
  const got = parseApi(API, 'Example National Park', normId(PARK), 'https://example.org/p', '2026-12-26');
  assert.deepEqual(got.map((a) => [a.kind, a.title]), [
    ['area-closed', 'Closure due to rockfall: Example Creek Track'],
    ['park-closed', 'Closure due to flood damage: Example National Park'],
    ['area-closed', 'Closure due to safety risk: Example National Park (partial: Example Lookout)'],
    ['other', 'Polluted water in Example Creek'],
    ['other', 'Hazard reduction burn']]);
  assert.match(got[0].text, /^Where: All parts of Example Creek Track \(see on map\)\. Closed for repairs/);
  assert.equal(got[0].published, '2026-12-20T00:00:00Z');
  assert.equal(got[0].source.checked, '2026-12-26');
});

test('park pages: sitemap slug, alerts address and location id', async () => {
  const { parkPages, pageInfo } = await import('../../scripts/park-alerts.mjs');
  const xml = '<url><loc>https://www.nationalparks.nsw.gov.au/visit-a-park/parks/example-national-park</loc></url>';
  assert.deepEqual([...parkPages(xml, new Set(['Example National Park', 'Nowhere Reserve']))], [['Example National Park', 'example-national-park'], ['Nowhere Reserve', null]]);
  assert.deepEqual(pageInfo('<div id="root" data-alerts-url="https://api.example.org/alerts/ABC-123" data-location-id="{DEF-456}"></div>'), { alertsUrl: 'https://api.example.org/alerts/ABC-123', locationId: 'def-456' });
  assert.deepEqual(pageInfo('<div></div>'), { alertsUrl: null, locationId: null });
  assert.equal(parkPages('<loc>https://www.nationalparks.nsw.gov.au/visit-a-park/parks/sherwood-national-park</loc>', new Set(['Sherwood Nature Reserve'])).get('Sherwood Nature Reserve'), 'sherwood-national-park');
  assert.equal(parkPages('<loc>https://www.nationalparks.nsw.gov.au/visit-a-park/parks/the-rock-nature-reserve-kengal-aboriginal-place</loc>', new Set(['The Rock Nature Reserve'])).get('The Rock Nature Reserve'), 'the-rock-nature-reserve-kengal-aboriginal-place');
});

test('robots rules for every crawler are respected', async () => {
  const { robotsAllow } = await import('../../scripts/park-alerts.mjs');
  assert.equal(robotsAllow('User-agent: *\nDisallow: /api/', '/api/v1/x'), false);
  assert.equal(robotsAllow('User-agent: somebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private', '/api/v1/x'), true);
  assert.equal(robotsAllow('', '/api'), true);
});

test('feed date is the newest build or item date, so a stalled feed shows its age', async () => {
  const { feedDate, daysBetween, STALE_DAYS } = await import('../../scripts/park-alerts.mjs');
  const xml = '<rss><channel><lastBuildDate>Tue, 20 Oct 2026 19:09:41 +1100</lastBuildDate><item><pubDate>Mon, 19 Oct 2026 10:00:00 +1100</pubDate></item></channel></rss>';
  assert.equal(feedDate(xml), '2026-10-20');
  assert.ok(daysBetween(feedDate(xml), '2026-12-26') > STALE_DAYS);
});

test('only National Parks land names an npwsPark, so the closures job finds a page for it', () => {
  const access = JSON.parse(readFileSync(new URL('../../data/access.json', import.meta.url), 'utf8')).access;
  const wrong = access.filter((a) => a.npwsPark && !/National Parks and Wildlife Service/.test(a.landManager)).map((a) => `${a.id}: ${a.landManager}`);
  assert.deepEqual(wrong, []);
});
