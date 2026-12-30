import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyScroll } from '../../src/mouse.js';

test('keys that scroll a page do, and no others', () => {
  assert.equal(keyScroll('ArrowDown', 600), 60);
  assert.equal(keyScroll('PageDown', 600), 510);
  assert.equal(keyScroll(' ', 600, true), -510);
  assert.equal(keyScroll('End', 600), Infinity);
  assert.equal(keyScroll('a', 600), null);
  assert.equal(keyScroll('Enter', 600), null);
});
