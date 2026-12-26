// Adding people to a walk (Lucas, 25 Dec 2026, layout B): link someone once,
// then tap their name on later walks. They always say yes first, they get a
// separate copy of that one walk, and it goes from their phone when either
// side ends it. The rules that enforce this are in scripts/backup/firestore.rules.
import { BackupError } from './backup-api.js';
import { LOGS_KEY, readStore, writeStore } from './log-core.js';
import { JOINED_KEY, LINK_DAYS, NAME_KEY, cleanName, fromShared, joinedId, readJoined, sharedPrint, toShared } from './shared-core.js';

export const SHARING_KEY = 'hf.sharing.v1';
const MAX_BYTES = 1000000;
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
const parse = (t, fallback) => { try { return JSON.parse(t) ?? fallback; } catch { return fallback; } };

export function explainShare(err) {
  const code = err?.code || '';
  if (code === 'OFFLINE') return 'That needs a connection. Try again with signal.';
  if (code === 'NEEDS_LINK') return 'They need to join by link again before you can add them by name.';
  if (code === 'LINK_GONE') return 'This link does not work any more. Ask for a new one.';
  if (code === 'ALREADY_ON') return 'You are already on this walk. It is in your Log.';
  if (code === 'LINK_USED') return 'This link has already been used. Ask for a new one.';
  if (code === 'LINK_OLD') return 'This link has run out. Ask for a new one.';
  if (code === 'OWN_LINK') return 'This link is for the person you walked with. You already have this walk.';
  if (code === 'TOO_BIG') return 'This walk is too big to share.';
  if (['SIGN_IN', 'UNAUTHENTICATED'].includes(code)) return 'Please log in again first.';
  if (code === 'RESOURCE_EXHAUSTED') return 'The free daily limit is used up. Try again tomorrow.';
  if (['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED'].includes(code)) return 'Something changed meanwhile. Try again.';
  return `That did not work (${code || err?.message || 'unknown'}). Try again.`;
}

/**
 * @param {object} o { backup, storage, photos (photo-store.js), titleOf(log),
 *   canApply() -> false while a form is open, onChange() when anything shown may differ }
 */
export function createSharing({ backup, storage = globalThis.localStorage, photos = null, titleOf = (l) => l.spotId, canApply = () => true, onChange = () => {} }) {
  let chain = Promise.resolve();
  let newPhotos = false;
  const shown = () => `${storage.getItem(SHARING_KEY)}|${storage.getItem(JOINED_KEY)}`;
  let freshMembers = false; // who joined is asked for once per app open, then when a walk is opened
  const uidNow = () => backup.status().uid;
  const state = () => { const s = readStore(storage, SHARING_KEY, null); return s && s.uid === uidNow() ? s : { uid: uidNow(), walks: {}, people: {}, asks: [] }; };
  const save = (s) => { if (s.uid !== uidNow()) throw new BackupError('SIGN_IN'); if (!writeStore(storage, SHARING_KEY, s)) throw new BackupError('STORAGE'); };
  const localLog = (id) => readStore(storage, LOGS_KEY, []).find((l) => l.id === id);
  const name = () => cleanName(readStore(storage, NAME_KEY, ''));

  /** One job at a time, each with a login that must not change under it. */
  function job(fn) {
    const next = chain.then(async () => {
      const s = await backup.session();
      const before = shown();
      const still = () => { if (uidNow() !== s.uid) throw new BackupError('SIGN_IN'); };
      const out = await fn({ ...s, still, my: (p) => `users/${s.uid}/${p}` });
      if (shown() !== before || newPhotos) onChange();
      newPhotos = false;
      return out;
    });
    chain = next.catch(() => {});
    return next;
  }

  const readRecord = (doc) => ({ sid: doc.sid, hash: doc.hash, asked: parse(doc.asked, []), links: parse(doc.links, []), photos: parse(doc.photos, []) });
  const record = (r) => ({ sid: r.sid, hash: r.hash, asked: JSON.stringify(r.asked), links: JSON.stringify(r.links), photos: JSON.stringify(r.photos) });
  function shareDoc(uid, log, members, photoIds) {
    const copy = toShared(log, { by: name() || 'Someone', title: titleOf(log), people: members.map((m) => m.name), photos: photoIds });
    const json = JSON.stringify(copy);
    if (new TextEncoder().encode(json).length > MAX_BYTES) throw new BackupError('TOO_BIG');
    return { owner: uid, json, hash: sharedPrint(copy) };
  }
  const summary = (log) => ({ place: titleOf(log).slice(0, 200), date: log.date, hours: String(log.hours), species: String(log.found?.length || 0) });
  const remember = (walkId, r, members) => { const s = state(); s.walks[walkId] = { ...r, members }; save(s); };

  /** The sharing record of a walk, made on first use. */
  async function ensure(s, log) {
    const path = s.my(`sharing/${log.id}`);
    const doc = await s.api.find(s.token, path);
    if (doc) return { r: readRecord(doc), when: doc.updateTime, path };
    const sid = hex();
    const share = shareDoc(s.uid, log, [], []);
    const r = { sid, hash: share.hash, asked: [], links: [], photos: [] };
    const [, res] = await s.api.commit(s.token, [{ path: `shares/${sid}`, fields: share, when: 'new' }, { path, fields: record(r), when: 'new' }]);
    s.still();
    remember(log.id, r, []);
    return { r, when: res.updateTime, path };
  }
  const membersOf = (s, sid) => s.api.list(s.token, `shares/${sid}/members`, ['name', 'joinedAt']).then((xs) => xs.map((m) => ({ uid: m.id, name: cleanName(m.name) || 'Someone', joinedAt: m.joinedAt })));

  /** Bring the shared copy up to the walk as it is now. */
  async function push(s, log, r, when, members) {
    const path = s.my(`sharing/${log.id}`);
    const pics = photos ? await photos.photosFor(log.id) : [];
    const ids = pics.map((p) => p.id);
    for (const p of pics) {
      if (r.photos.includes(p.id)) continue;
      const base64 = await photos.toBase64(p.blob, MAX_BYTES);
      s.still();
      await s.api.commit(s.token, [{ path: `shares/${r.sid}/photos/${p.id}`, fields: { type: 'image/jpeg', bytes: { base64 } } }]);
    }
    const share = shareDoc(s.uid, log, members, ids);
    const gone = r.photos.filter((p) => !ids.includes(p));
    const next = { ...r, hash: share.hash, photos: ids };
    s.still();
    await s.api.commit(s.token, [{ path: `shares/${r.sid}`, fields: share }, { path, fields: record(next), when }, ...gone.map((p) => ({ path: `shares/${r.sid}/photos/${p}`, remove: true }))]);
    return next;
  }

  /** End sharing for good: members, asks, links, photos and the copy, together. */
  async function endShare(s, walkId, r) {
    const members = await membersOf(s, r.sid);
    await s.api.commit(s.token, [
      ...members.map((m) => ({ path: `shares/${r.sid}/members/${m.uid}`, remove: true })),
      ...r.asked.map((p) => ({ path: `users/${p.uid}/asks/${r.sid}`, remove: true })),
      ...r.links.map((l) => ({ path: `invites/${l.code}`, remove: true })),
      ...r.photos.map((p) => ({ path: `shares/${r.sid}/photos/${p}`, remove: true })),
      { path: `shares/${r.sid}`, remove: true }, { path: s.my(`sharing/${walkId}`), remove: true }]);
  }

  // ---- Walks of mine that others joined ----
  async function refreshMine(s, docs, only) {
    const st = state();
    const walks = {};
    const met = new Map();
    for (const doc of docs) {
      const walkId = doc.id;
      let r = readRecord(doc);
      let when = doc.updateTime;
      const old = st.walks[walkId];
      const log = localLog(walkId);
      if (!log && !only) {
        // Only a walk marked deleted online ends its sharing. Missing here can just mean not loaded yet.
        const online = await s.api.find(s.token, s.my(`walks/${walkId}`));
        if (online?.deleted === true) { await endShare(s, walkId, r); continue; }
      }
      let members = old?.members;
      if (!members || !freshMembers || only === walkId) {
        members = await membersOf(s, r.sid);
        for (const m of members) met.set(m.uid, m.name);
        const asked = r.asked.filter((p) => !members.some((m) => m.uid === p.uid));
        const seen = r.links.length ? await s.api.findMany(s.token, r.links.map((l) => `invites/${l.code}`), ['usedBy']) : [];
        const links = r.links.filter((l) => Number(l.expires) > Date.now() && seen.some((d) => d?.id === l.code && d.usedBy === ''));
        if (asked.length !== r.asked.length || links.length !== r.links.length) {
          const drop = r.links.filter((l) => !links.includes(l));
          r = { ...r, asked, links };
          const out = await s.api.commit(s.token, [{ path: s.my(`sharing/${walkId}`), fields: record(r), when }, ...drop.map((l) => ({ path: `invites/${l.code}`, remove: true }))]);
          when = out[0].updateTime;
        }
      }
      if (log) {
        const ids = photos ? (await photos.photosFor(walkId)).map((p) => p.id) : [];
        if (shareDoc(s.uid, log, members, ids).hash !== r.hash) r = await push(s, log, r, when, members);
      }
      walks[walkId] = { ...r, members };
    }
    // Someone who joined by link can be tapped by name from now on, unless switched off before.
    const add = [...met].filter(([uid]) => !st.people[uid]);
    if (add.length) await s.api.commit(s.token, add.map(([uid, n]) => ({ path: s.my(`people/${uid}`), fields: { name: n, blocked: false } })));
    s.still();
    const next = state();
    next.walks = only ? { ...next.walks, ...walks } : walks;
    for (const [uid, n] of add) next.people[uid] = { name: n, blocked: false };
    save(next);
  }

  // ---- Walks I joined ----
  function dropJoined(s, gone) {
    s.still();
    if (!writeStore(storage, JOINED_KEY, readJoined(storage).filter((l) => !gone.includes(l.joined?.sid)))) throw new BackupError('STORAGE');
    return Promise.all(gone.map((sid) => photos?.removePhotos(joinedId(sid))));
  }
  async function refreshJoined(s, sids) {
    const have = new Map(readJoined(storage).map((l) => [l.joined.sid, l]));
    const gone = [...have.keys()].filter((sid) => !sids.includes(sid));
    const live = [];
    for (let i = 0; i < sids.length; i += 10) {
      const part = sids.slice(i, i + 10);
      const mine = await s.api.findMany(s.token, part.map((sid) => `shares/${sid}/members/${s.uid}`), ['joinedAt']);
      const still = part.filter((_, k) => mine[k]);
      const ended = part.filter((_, k) => !mine[k]);
      if (ended.length) { await s.api.commit(s.token, ended.map((sid) => ({ path: s.my(`joined/${sid}`), remove: true }))); gone.push(...ended); }
      if (still.length) live.push(...(await s.api.findMany(s.token, still.map((sid) => `shares/${sid}`), ['hash'])).filter(Boolean));
    }
    if (gone.length) await dropJoined(s, gone);
    for (const { id: sid, hash } of live) {
      if (have.get(sid)?.joined.hash !== hash) {
        const doc = await s.api.get(s.token, `shares/${sid}`);
        const log = fromShared(sid, parse(doc.json, null));
        if (!log) continue;
        log.joined.hash = doc.hash;
        s.still();
        if (!writeStore(storage, JOINED_KEY, [...readJoined(storage).filter((l) => l.joined.sid !== sid), log])) throw new BackupError('STORAGE');
        have.set(sid, log);
      }
      if (!photos) continue;
      const want = have.get(sid).joined.photos;
      const here = (await photos.photosFor(joinedId(sid))).map((p) => p.id);
      for (const id of here) if (!want.some((w) => `${sid}-${w}` === id)) await photos.removePhoto(id);
      for (const w of want) {
        if (here.includes(`${sid}-${w}`)) continue;
        const p = await s.api.find(s.token, `shares/${sid}/photos/${w}`);
        s.still();
        if (p) newPhotos = true;
        if (p) await photos.putPhoto({ id: `${sid}-${w}`, logId: joinedId(sid), added: '', blob: photos.fromBase64(p.bytes.base64, 'image/jpeg') });
      }
    }
  }

  async function refreshAll(s) {
    const [people, asks, mine, joined] = await Promise.all([
      s.api.list(s.token, s.my('people'), ['name', 'blocked']), s.api.list(s.token, s.my('asks'), ['from', 'fromName', 'place', 'date', 'hours', 'species']),
      s.api.list(s.token, s.my('sharing'), ['sid', 'hash', 'asked', 'links', 'photos']), s.api.list(s.token, s.my('joined'), ['owner'])]);
    s.still();
    const st = state();
    st.people = Object.fromEntries(people.map((p) => [p.id, { name: cleanName(p.name) || 'Someone', blocked: Boolean(p.blocked) }]));
    const sids = joined.map((j) => j.id);
    st.asks = asks.filter((a) => !sids.includes(a.id)).map((a) => ({ sid: a.id, from: a.from, fromName: cleanName(a.fromName) || 'Someone', place: a.place, date: a.date, hours: a.hours, species: a.species }));
    save(st);
    await refreshMine(s, mine);
    freshMembers = true;
    if (canApply()) await refreshJoined(s, sids);
  }

  async function join(s, { sid, owner, ownerName, code = '', extra }) {
    const joinedAt = new Date().toISOString();
    await s.api.commit(s.token, [extra, { path: `shares/${sid}/members/${s.uid}`, fields: { name: name() || 'Someone', code, joinedAt }, when: 'new' },
      { path: s.my(`joined/${sid}`), fields: { owner, joinedAt } }, { path: s.my(`people/${owner}`), fields: { name: ownerName, blocked: false } }]);
    s.still();
    const st = state();
    st.asks = st.asks.filter((a) => a.sid !== sid);
    st.people[owner] = { name: ownerName, blocked: false };
    save(st);
    await refreshJoined(s, [...new Set([...readJoined(storage).map((l) => l.joined.sid), sid])]);
    return joinedId(sid);
  }

  return {
    name,
    setName(n) { writeStore(storage, NAME_KEY, cleanName(n)); globalThis.dispatchEvent?.(new Event('hf-logs-changed')); },
    asks: () => state().asks,
    /** Everyone to show on a walk: who is on it, who was asked, and who can be tapped. */
    peopleFor(walkId) {
      const st = state();
      const w = st.walks[walkId] || { members: [], asked: [], links: [] };
      const together = (uid, n) => Object.values(st.walks).filter((x) => x.members.some((m) => m.uid === uid)).length + readJoined(storage).filter((l) => l.joined.by === n).length;
      const rows = new Map(Object.entries(st.people).filter(([, p]) => !p.blocked).map(([uid, p]) => [uid, { uid, name: p.name, state: 'off' }]));
      for (const p of w.asked) rows.set(p.uid, { ...p, state: 'asked' });
      for (const m of w.members) rows.set(m.uid, { uid: m.uid, name: m.name, state: 'joined' });
      return { people: [...rows.values()].map((p) => ({ ...p, together: together(p.uid, p.name) })).sort((a, b) => b.together - a.together || a.name.localeCompare(b.name)), links: w.links.length };
    },
    sync: () => (backup.status().on ? job(refreshAll) : Promise.resolve()),
    /** See who has joined, when a shared walk is opened. */
    look: (walkId) => (backup.status().on && state().walks[walkId] ? job(async (s) => {
      const doc = await s.api.find(s.token, s.my(`sharing/${walkId}`));
      if (doc) await refreshMine(s, [doc], walkId);
    }) : Promise.resolve()),
    ask: (log, person) => job(async (s) => {
      const { r, when, path } = await ensure(s, log);
      const next = { ...r, asked: [...r.asked.filter((p) => p.uid !== person.uid), { uid: person.uid, name: person.name }] };
      try {
        await s.api.commit(s.token, [{ path: `users/${person.uid}/asks/${r.sid}`, fields: { from: s.uid, fromName: name() || 'Someone', ...summary(log) } }, { path, fields: record(next), when }]);
      } catch (err) { throw err.code === 'PERMISSION_DENIED' ? new BackupError('NEEDS_LINK') : err; }
      remember(log.id, next, state().walks[log.id]?.members || []);
    }),
    /** Take someone off a walk, or take back an ask. */
    remove: (log, person) => job(async (s) => {
      const { r, when, path } = await ensure(s, log);
      const members = (await membersOf(s, r.sid)).filter((m) => m.uid !== person.uid);
      const next = { ...r, asked: r.asked.filter((p) => p.uid !== person.uid) };
      const out = await s.api.commit(s.token, [{ path, fields: record(next), when }, { path: `shares/${r.sid}/members/${person.uid}`, remove: true }, { path: `users/${person.uid}/asks/${r.sid}`, remove: true }]);
      remember(log.id, await push(s, log, next, out[0].updateTime, members), members);
    }),
    /** A secret for one new person, good for a week. */
    newLink: (log) => job(async (s) => {
      const { r, when, path } = await ensure(s, log);
      const link = { code: hex(), expires: String(Date.now() + LINK_DAYS * 86400000) };
      const next = { ...r, links: [...r.links, link] };
      await s.api.commit(s.token, [{ path: `invites/${link.code}`, fields: { owner: s.uid, ownerName: name() || 'Someone', sid: r.sid, usedBy: '', expires: link.expires, ...summary(log) }, when: 'new' }, { path, fields: record(next), when }]);
      remember(log.id, next, state().walks[log.id]?.members || []);
      return link.code;
    }),
    cancelLinks: (log) => job(async (s) => {
      const { r, when, path } = await ensure(s, log);
      const next = { ...r, links: [] };
      await s.api.commit(s.token, [{ path, fields: record(next), when }, ...r.links.map((l) => ({ path: `invites/${l.code}`, remove: true }))]);
      remember(log.id, next, state().walks[log.id]?.members || []);
    }),
    /** What a link is for, before saying yes. */
    openLink: (code) => job(async (s) => {
      const v = await s.api.find(s.token, `invites/${code}`);
      if (!v) throw new BackupError('LINK_GONE');
      if (v.owner === s.uid) throw new BackupError('OWN_LINK');
      if (readJoined(storage).some((l) => l.joined.sid === v.sid)) throw new BackupError('ALREADY_ON');
      if (v.usedBy) throw new BackupError('LINK_USED');
      if (Number(v.expires) < Date.now()) throw new BackupError('LINK_OLD');
      return { ...v, ownerName: cleanName(v.ownerName) || 'Someone' };
    }),
    joinLink: (v) => job(async (s) => {
      const { id: code, updateTime, ...fields } = v;
      if (readJoined(storage).some((l) => l.joined.sid === v.sid)) return joinedId(v.sid);
      return join(s, { sid: v.sid, owner: v.owner, ownerName: v.ownerName, code, extra: { path: `invites/${code}`, fields: { ...fields, usedBy: s.uid }, when: updateTime } });
    }),
    accept: (a) => job((s) => join(s, { sid: a.sid, owner: a.from, ownerName: a.fromName, extra: { path: s.my(`asks/${a.sid}`), remove: true } })),
    /** No to an ask. `stop` also means this person cannot ask by name again. */
    decline: (a, { stop = false } = {}) => job(async (s) => {
      await s.api.commit(s.token, [{ path: s.my(`asks/${a.sid}`), remove: true }, ...(stop ? [{ path: s.my(`people/${a.from}`), fields: { name: a.fromName, blocked: true } }] : [])]);
      s.still();
      const st = state();
      st.asks = st.asks.filter((x) => x.sid !== a.sid);
      if (stop) st.people[a.from] = { name: a.fromName, blocked: true };
      save(st);
    }),
    leave: (sid) => job(async (s) => {
      await s.api.commit(s.token, [{ path: `shares/${sid}/members/${s.uid}`, remove: true }, { path: s.my(`joined/${sid}`), remove: true }]);
      await dropJoined(s, [sid]);
    })
  };
}
