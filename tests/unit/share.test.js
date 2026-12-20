import test from 'node:test';
import assert from 'node:assert/strict';
import { nightCard, shareText, forecastText } from '../../src/share.js';

const spot = { name: 'Test Gully Walk', parking: { name: 'Test car park', lat: -33.7, lng: 151.1 } };

test('night card: date, window, top chances, parking, forecast, directions', () => {
  const c = nightCard({
    spot, date: '2026-12-19', site: { ten: 7.84 },
    species: [{ name: 'Test Frog', pct: 64 }, { name: 'Test Gecko', pct: 22 }, { name: 'Rare Thing', pct: 1 }],
    weather: { tempWindow: 20.6, rainDuring: 0, rain72: 0, gustMax: 14.6 }
  });
  assert.equal(c.when, 'Sat 19 Dec, 8 to 11pm');
  assert.equal(c.score, '7.8');
  assert.deepEqual(c.targets, ['Test Frog 64%', 'Test Gecko 22%']);
  assert.equal(c.forecast, '21\u00b0C, dry, gusts 15 km/h');
  assert.match(c.directions, /destination=-33.7,151.1/);
  const t = shareText(c);
  assert.match(t, /^Herping Sat 19 Dec, 8 to 11pm\nTest Gully Walk\nPark: Test car park/);
  assert.match(t, /never a guarantee/);
});

test('forecast text copes with no forecast and with rain', () => {
  assert.equal(forecastText(null), 'No forecast yet');
  assert.equal(forecastText({ tempWindow: 18, rainDuring: 1.2 }), '18\u00b0C, rain 1.2 mm/h');
});
