// Sends people's spot edits for approval and brings back the approved ones.
// What an edit may hold is in recce-core.js; who may do what is enforced by
// scripts/backup/firestore.rules, never by this file.
import { BACKUP } from './backup-config.js';
import { explain } from './backup.js';
import { createApi } from './backup-api.js';
import { CORRECT, REPORT, applyShared, cleanEdit, correctFor, loadRecce, newId, readShared, same, saveRecce, sharedHas, sharedHasId, threatenedNamed } from './recce-core.js';

export const SHARED_KEY = 'hf.spotEdits.v1';
const SHARED = 'public/spotEdits';
const ASKED = 'remove'; // in `sent`: asked to take this one down

/**
 * @param {object} o { backup (or null), spots, species, isApprover() -> show the approval list,
 *   onChange() when anything shown may differ, changed() asks for a sync soon }
 */
export function createSpotEdits({ backup = null, config = BACKUP, fetcher, storage = globalThis.localStorage, spots, species, isApprover = () => false, onChange = () => {}, changed = () => {} }) {
  const byId = new Map(spots.map((s) => [s.id, s]));
  const open = createApi(config, fetcher);
  let store = loadRecce(storage);
  let shared = readShared(storage.getItem(SHARED_KEY), byId);
  let queue = [];
  let problem = ''; // why the last try did not work
  let chain = Promise.resolve();
  const on = () => Boolean(backup?.status().on);
  const uid = () => backup?.status().uid;
  const approving = () => on() && isApprover();
  const blocked = (r) => (r.name ? threatenedNamed(r.name, species) : []);
  // One thing at a time, so two never write over each other.
  const later = (fn) => {
    const p = chain.then(fn).then(() => { problem = ''; onChange(); }, (err) => { problem = explain(err); onChange(); throw err; });
    chain = p.catch(() => {});
    return p;
  };

  function put(next) {
    if (!saveRecce(storage, next)) return false;
    store = next;
    return true;
  }
  function keepShared(text) {
    try { storage.setItem(SHARED_KEY, text); } catch { /* full: read again next time */ }
    shared = readShared(text, byId);
  }
  const print = (r) => JSON.stringify(r);

  /** Where one of this person's own edits is up to. */
  function stateOf(rec) {
    if (sharedHas(shared, rec)) return 'live';
    if (blocked(rec).length) return 'blocked';
    if (store.refused.includes(rec.id)) return 'refused';
    if (store.sent[rec.id] === print(rec)) return 'waiting';
    return 'here';
  }
  /** Everything to show at a spot: { rec, state, mine }, or state 'asked' on the approver's phone. */
  function entries(spotId, want) {
    const own = new Set(store.records.map((r) => r.id));
    return [
      ...shared.edits.filter((r) => r.spotId === spotId && want(r) && !own.has(r.id) && !store.removed.includes(r.id)).map((rec) => ({ rec, state: 'live', mine: false })),
      ...store.records.filter((r) => r.spotId === spotId && want(r)).map((rec) => ({ rec, state: stateOf(rec), mine: true })),
      ...(approving() ? queue.filter((q) => q.rec?.spotId === spotId && want(q.rec)).map((q) => ({ ...q, state: 'asked', mine: false })) : [])
    ];
  }

  const forSpot = (spotId) => entries(spotId, (r) => r.kind !== CORRECT && r.kind !== REPORT);
  const reports = (spotId) => entries(spotId, (r) => r.kind === REPORT);

  /** Save one of their own. False when the phone would not keep it. */
  function save(rec) {
    const ok = put({ ...store, records: [...store.records.filter((r) => r.id !== rec.id), rec], removed: store.removed.filter((id) => id !== rec.id), refused: store.refused.filter((id) => id !== rec.id) });
    if (ok) changed();
    return ok;
  }
  function remove(id) {
    const { [id]: was, ...sent } = store.sent;
    const online = was !== undefined || sharedHasId(shared, id);
    put({ ...store, records: store.records.filter((r) => r.id !== id), sent, refused: store.refused.filter((x) => x !== id), removed: online ? [...new Set([...store.removed, id])] : store.removed });
    changed();
  }
  function confirm(spotId, seenOn, right) {
    const old = store.records.find((r) => r.kind === CORRECT && r.spotId === spotId);
    return save({ id: old?.id || newId(CORRECT, seenOn), spotId, kind: CORRECT, seenOn, right });
  }

  function unconfirm(spotId) {
    const old = store.records.find((r) => r.kind === CORRECT && r.spotId === spotId);
    if (old) remove(old.id);
  }

  // ---- Online ----

  async function refresh() {
    if (!config.projectId) return;
    const doc = await open.find(null, SHARED);
    keepShared(doc?.json || '');
  }
  /** Change what everyone sees, together with dropping the decided requests. */
  async function change(s, edit, decided = []) {
    for (let go = 0; ; go++) {
      const doc = await s.api.find(s.token, SHARED);
      const json = JSON.stringify(applyShared(readShared(doc?.json, byId), edit));
      try {
        await s.api.commit(s.token, [{ path: SHARED, fields: { json }, when: doc ? doc.updateTime : 'new' }, ...decided.map((id) => ({ path: `edits/${id}`, remove: true }))]);
        keepShared(json);
        return;
      } catch (err) {
        if (go >= 2 || !['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED'].includes(err.code)) throw err;
      }
    }
  }
  async function readQueue(s) {
    const docs = await s.api.list(s.token, 'edits', ['json', 'at']);
    queue = docs.map((d) => {
      let body;
      try { body = JSON.parse(d.json); } catch { body = null; }
      const was = shared.edits.find((r) => r.id === d.id) || null;
      if (body?.remove === true) return { id: d.id, at: d.at, rec: was, takeBack: true };
      const rec = cleanEdit(body, d.id, byId);
      return { id: d.id, at: d.at, rec, was: was && !same(was, rec) ? was : null, named: rec ? blocked(rec) : [] };
    }).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  /** Send what is new, take back what was removed, bring in what was decided. */
  const sync = () => later(async () => {
    if (!on()) { queue = []; await refresh(); return; }
    const s = await backup.session();
    store = loadRecce(storage);
    const still = () => uid() === s.uid;
    const me = approving();
    const fresh = store.records.filter((r) => (r.kind !== CORRECT || r.right) && !blocked(r).length && !sharedHas(shared, r) && store.sent[r.id] !== print(r) && !store.refused.includes(r.id));
    const settle = (sent, gone) => {
      if (!still()) return;
      const now = loadRecce(storage); // they may have changed something meanwhile
      put({ ...now, sent: { ...now.sent, ...Object.fromEntries(sent.map((r) => [r.id, print(r)])) }, removed: now.removed.filter((id) => !gone.includes(id)) });
    };
    if (me) {
      // Lucas's own need no approval.
      if (fresh.length || store.removed.length) { const gone = [...store.removed]; await change(s, { add: fresh, remove: gone }); settle(fresh, gone); }
    } else {
      const at = new Date().toISOString();
      for (const r of fresh) {
        await s.api.commit(s.token, [{ path: `edits/${r.id}`, fields: { uid: s.uid, json: print(r), at } }]);
        settle([r], []);
      }
      for (const id of [...store.removed]) {
        const path = `edits/${id}`;
        if (!sharedHasId(shared, id)) {
          await s.api.commit(s.token, [{ path, remove: true }]);
          settle([], [id]);
        } else if (store.sent[id] !== ASKED) {
          // Already with everyone: ask for it to come down, and keep it hidden here meanwhile.
          await s.api.commit(s.token, [{ path, fields: { uid: s.uid, json: '{"remove":true}', at } }]);
          if (still()) { const now = loadRecce(storage); put({ ...now, sent: { ...now.sent, [id]: ASKED } }); }
        }
      }
    }
    // Decided means the request is gone: then it is either in the shared record or was turned down.
    const asked = me ? [] : store.records.filter((r) => store.sent[r.id] === print(r) && !store.refused.includes(r.id));
    const decided = [];
    for (const r of asked) if (!sharedHas(shared, r) && !(await s.api.find(s.token, `edits/${r.id}`))) decided.push(r);
    await refresh();
    if (still()) {
      const no = decided.filter((r) => !sharedHas(shared, r)).map((r) => r.id);
      if (no.length) { const now = loadRecce(storage); put({ ...now, refused: [...new Set([...now.refused, ...no])] }); }
    }
    if (me) await readQueue(s); else queue = [];
  });

  const decide = (fn) => later(async () => { const s = await backup.session(); await fn(s); await readQueue(s); });
  return {
    forSpot, reports, save, remove, confirm, unconfirm, sync,
    refresh: () => later(refresh),
    problem: () => problem,
    /** Threatened species named in these words, which are never sent. */
    named: (text) => threatenedNamed(text, species),
    correct: (spotId) => correctFor(shared, store.records, spotId),
    queue: () => (approving() ? queue : []),
    approving,
    canEdit: () => !backup || on(),
    reload: () => { store = loadRecce(storage); },
    /** Approve these requests. Ones that cannot be read or name a threatened species are left. */
    approve: (ids) => decide(async (s) => {
      const picked = queue.filter((q) => ids.includes(q.id) && (q.takeBack || (q.rec && !q.named.length)));
      if (picked.length) await change(s, { add: picked.filter((q) => !q.takeBack).map((q) => q.rec), remove: picked.filter((q) => q.takeBack).map((q) => q.id) }, picked.map((q) => q.id));
    }),
    reject: (id) => decide((s) => s.api.commit(s.token, [{ path: `edits/${id}`, remove: true }])),
    takeDown: (id) => decide((s) => change(s, { remove: [id] }))
  };
}
