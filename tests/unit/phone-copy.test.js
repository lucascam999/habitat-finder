// The Android app's second copy of the walks (src/phone-copy.js), with a made-up phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPhoneCopy } from '../../src/phone-copy.js';

const LOGS = 'hf.walkLogs.v1';
const ACCOUNT = 'hf.backup.account.v1';
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
/** A page's storage, with its own prototype as a browser has. */
function storage(from = {}) {
  const m = new Map(Object.entries(from));
  class Store {
    getItem(k) { return m.get(k) ?? null; }
    setItem(k, v) { m.set(k, String(v)); }
    removeItem(k) { m.delete(k); }
  }
  return Object.assign(new Store(), { all: () => Object.fromEntries(m) });
}
function phone() {
  const p = { count: 0, values: {}, dropped: false, saves: 0 };
  p.files = {
    async keep(count, values) {
      p.saves += 1;
      p.count = count;
      for (const [k, v] of Object.entries(values)) { if (v === null) delete p.values[k]; else p.values[k] = v; }
    },
    read: async (count) => ({ count: p.count, dropped: p.dropped, values: p.count > count ? { ...p.values } : {} })
  };
  return p;
}
const page = () => { const d = { visibilityState: 'visible', on: [], addEventListener: (_, f) => d.on.push(f) }; d.hide = () => { d.visibilityState = 'hidden'; d.on.forEach((f) => f()); }; return d; };

test('a browser keeps no second copy', async () => {
  const store = storage();
  assert.equal(await startPhoneCopy({ files: null, store }), false);
  assert.deepEqual(store.all(), {});
});

test('a walk saved just before Android closed the app comes back', async () => {
  const p = phone();
  const store = storage({ [LOGS]: '[1]' });
  await startPhoneCopy({ files: p.files, store, doc: page(), wait: 5 });
  const onDisk = store.all(); // the web view wrote this much, then nothing more
  store.setItem(LOGS, '[1,2]');
  store.setItem('hf-heat', 'not kept');
  await settle();
  assert.equal(p.saves, 2);
  const again = storage(onDisk);
  await startPhoneCopy({ files: p.files, store: again, doc: page(), wait: 5 });
  assert.equal(again.getItem(LOGS), '[1,2]');
  assert.ok(!('hf-heat' in p.values));
});

test('what the page has is left alone when it is as new, and a removed one stays removed', async () => {
  const p = phone();
  const store = storage({ [LOGS]: '[1]', 'hf.activeWalk.v1': '{}' });
  await startPhoneCopy({ files: p.files, store, doc: page(), wait: 5 });
  store.removeItem('hf.activeWalk.v1');
  await settle();
  p.values[LOGS] = 'would be wrong to use';
  const again = storage(store.all());
  await startPhoneCopy({ files: p.files, store: again, doc: page() });
  assert.equal(again.getItem(LOGS), '[1]');
  assert.equal(again.getItem('hf.activeWalk.v1'), null);
});

test('going out of sight saves at once, and a drop is told', async () => {
  const p = phone();
  const doc = page();
  const store = storage();
  await startPhoneCopy({ files: p.files, store, doc, wait: 60000 });
  store.setItem(LOGS, '[3]');
  doc.hide();
  assert.equal(p.values[LOGS], '[3]');
  store.setItem('hf-place', '{"view":"plan"}');
  assert.equal(p.values['hf-place'], '{"view":"plan"}');
  p.dropped = true;
  assert.equal(await startPhoneCopy({ files: p.files, store: storage(), doc: page() }), true);
});

test('one person\u2019s walks never go back in under another\u2019s login', async () => {
  const p = phone();
  const store = storage({ [ACCOUNT]: '{"uid":"a"}', [LOGS]: '[1]' });
  await startPhoneCopy({ files: p.files, store, doc: page(), wait: 5 });
  const other = storage({ [ACCOUNT]: '{"uid":"b"}', [LOGS]: '[9]' });
  await startPhoneCopy({ files: p.files, store: other, doc: page(), wait: 5 });
  assert.equal(other.getItem(LOGS), '[9]');
  assert.equal(p.values[LOGS], '[9]');
});

test('a copy that cannot be read or written never stops the app', async () => {
  const no = async () => { throw new Error('disk'); };
  assert.equal(await startPhoneCopy({ files: { read: no, keep: no }, store: storage(), doc: page() }), false);
  const store = storage({ [LOGS]: '[1]' });
  await startPhoneCopy({ files: { read: async () => ({ count: 0, values: {} }), keep: no }, store, doc: page() });
  await settle(5);
  assert.equal(store.getItem(LOGS), '[1]');
});
