// Accounts: each person's walks, photos and settings, saved online (Lucas,
// 24 Dec 2026: "Private backup first"; 25 Dec: every person their own). Off
// until someone logs in. The phone copy stays the working copy, so everything
// works logged out or with no signal, and walks made offline go up the next
// time the app is open with a connection.
//
// Logging out clears that person off the phone, but only once every walk,
// photo and setting is known to be online. Anything else is put away under
// their name and comes back at their next login (src/account-data.js).

import { onReturn } from './away.js';
import { LOGS_KEY, writeStore } from './log-core.js';
import { changedAt, planSync, prints, readLocal } from './backup-core.js';
import { BackupError, createApi } from './backup-api.js';
import { BACKUP } from './backup-config.js';
import { ACCOUNT_KEY, GUEST, STATE_KEY, bringBack, clearPersonal, hasAside, looseKeys, mergeProfile, putAside, readProfile, sameProfile, walkRunning, writeProfile } from './account-data.js';

export { ACCOUNT_KEY, STATE_KEY };
// The settings record sits beside the kept versions, where the database rules
// already let only its owner write.
const PROFILE_ID = 'profile';
const LOGOUT_WAIT_MS = 20000;
const MAX_BYTES = 1000000; // one Firestore record holds 1 MiB

const read = (store, key) => { try { return JSON.parse(store?.getItem(key) || 'null'); } catch { return null; } };
export const backupReady = () => Boolean(BACKUP.projectId && BACKUP.apiKey);
export const backupOn = (store = globalThis.localStorage) => backupReady() && Boolean(read(store, ACCOUNT_KEY)?.refreshToken);
/** Tell the backup that the walks on the phone changed. */
export const logsChanged = () => globalThis.dispatchEvent?.(new Event('hf-logs-changed'));

const SIGN_IN_AGAIN = new Set(['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN', 'MISSING_REFRESH_TOKEN', 'UNAUTHENTICATED', 'SIGN_IN']);
export function explain(err) {
  const code = err?.code || '';
  if (code === 'OFFLINE') return 'No connection. It will back up next time you open the app with signal.';
  if (SIGN_IN_AGAIN.has(code)) return 'Please log in again to keep backing up. Your walks are still on this phone.';
  if (code === 'RESOURCE_EXHAUSTED') return 'The free daily limit is used up. It will try again tomorrow.';
  if (code === 'PERMISSION_DENIED') return 'The database refused. Its access rules may not be set up yet.';
  if (code === 'EMAIL_EXISTS') return 'That email already has an account. Tap Log in instead.';
  if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND'].includes(code)) return 'That email and password do not match.';
  if (code === 'INVALID_EMAIL') return 'That does not look like an email address.';
  if (code.startsWith('TOO_MANY_ATTEMPTS')) return 'Too many tries. Wait a few minutes.';
  if (['ADMIN_ONLY_OPERATION', 'OPERATION_NOT_ALLOWED'].includes(code)) return 'New accounts are switched off in Firebase.';
  if (code === 'WALK_ON') return 'You have a walk running. Finish it first.';
  if (code === 'STORAGE') return 'This phone is out of storage, so some walks could not be saved here.';
  return `Backup did not work this time (${code || err?.message || 'unknown'}). Your walks are still on this phone.`;
}

/**
 * @param {object} o { storage, photos (photo-store.js), config, fetcher,
 *   canApply() -> false while a walk form is open, onApplied(),
 *   onProfile() when settings changed under the app, onSwitch() when another
 *   person's things are now on the phone, so the page must start again }
 */
export function createBackup({ storage = globalThis.localStorage, photos = null, config = BACKUP, fetcher, canApply = () => true, onApplied = () => {}, onProfile = () => {}, onSwitch = () => {} } = {}) {
  const api = createApi(config, fetcher);
  let session = null;
  let running = null;
  let again = false;
  let photosListed = null; // ids online, listed once per app open
  const listeners = new Set();
  const afterSync = []; // each runs on its own, so one failing never stops the next
  const status = { busy: false, error: '', needsSignIn: false };
  const tell = () => { for (const f of listeners) f(); };

  const account = () => read(storage, ACCOUNT_KEY);
  const readState = () => {
    const s = read(storage, STATE_KEY);
    return s && s.uid === account()?.uid ? s : { uid: account()?.uid, base: {} };
  };
  // Never writes for someone who has logged out meanwhile.
  const saveState = (s) => { if (account()?.uid !== s.uid) throw new BackupError('SIGN_IN'); return writeStore(storage, STATE_KEY, s); };

  function keep(s, email) {
    session = s;
    const old = account();
    if (!writeStore(storage, ACCOUNT_KEY, { ...(old?.uid === s.uid ? old : {}), uid: s.uid, email: email || old?.email, refreshToken: s.refreshToken })) throw new BackupError('STORAGE');
  }
  async function idToken() {
    const a = account();
    if (!a?.refreshToken) throw new BackupError('SIGN_IN');
    if (!session || session.uid !== a.uid || Date.now() > session.until) {
      const s = await api.refresh(a.refreshToken);
      if (account()?.uid !== a.uid) throw new BackupError('SIGN_IN'); // signed out meanwhile
      keep(s);
    }
    return session.idToken;
  }
  const at = (rest) => `users/${account().uid}/${rest}`;

  const local = () => readLocal(storage.getItem(LOGS_KEY));
  const localPrint = (id) => { const l = local().logs.find((x) => x.id === id); return l ? prints(l).hash : null; };
  // Change one walk on the phone, only if it is still what the plan saw.
  function applyLocal(id, log, seenHash, uid = account()?.uid) {
    if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
    if (localPrint(id) !== seenHash) return false;
    const rest = local().logs.filter((x) => x.id !== id);
    if (!writeStore(storage, LOGS_KEY, log ? [...rest, log] : rest)) throw new BackupError('STORAGE');
    return true;
  }
  const record = (log, deleted = false) => {
    const text = JSON.stringify(log);
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new BackupError('WALK_TOO_BIG');
    return { json: text, ...prints(log), date: log.date, changedAt: changedAt(log), deleted };
  };
  const version = (log) => ({ path: at(`versions/${log.id}.${prints(log).hash}`), fields: { ...record(log), walkId: log.id, savedAt: new Date().toISOString() } });

  async function once() {
    const token = await idToken();
    const uid = account().uid;
    const list = await api.list(token, at('walks'), ['hash', 'core', 'changedAt', 'deleted']);
    if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
    const remote = new Map(list.map((r) => [r.id, r]));
    const state = readState();
    const { logs, lost, corrupt } = local();
    if (corrupt) writeStore(storage, `${LOGS_KEY}.unreadable`, corrupt);
    const byId = new Map(logs.map((l) => [l.id, l]));
    const problems = [];
    let applied = false;
    let retry = false;
    const setBase = (id, log) => { state.base[id] = prints(log); };
    if (lost) state.base = {};
    for (const { id, act } of planSync(logs, remote, state.base)) {
      if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
      const log = byId.get(id);
      const seen = log ? prints(log).hash : null;
      const r = remote.get(id);
      const pathOf = at(`walks/${id}`);
      const down = async () => {
        const doc = await api.get(token, pathOf);
        const theirs = JSON.parse(doc.json);
        if (theirs.id !== id || prints(theirs).hash !== doc.hash) throw new BackupError('BAD_COPY');
        return theirs;
      };
      try {
        if (act === 'adopt') setBase(id, log);
        else if (act === 'forget') delete state.base[id];
        else if (act === 'upload') {
          await api.commit(token, [{ path: pathOf, fields: record(log), when: r ? r.updateTime : 'new' }]);
          setBase(id, log);
        } else if (act === 'keepLocal') {
          await api.commit(token, [version(await down()), { path: pathOf, fields: record(log), when: r.updateTime }]);
          setBase(id, log);
          state.clashes = true;
        } else if (act === 'markDeleted') {
          await api.commit(token, [{ path: pathOf, fields: record(await down(), true), when: r.updateTime }]);
          delete state.base[id];
        } else if (!canApply()) {
          continue; // a walk form is open: change nothing under it, next sync does it
        } else if (act === 'removeLocal') {
          if (applyLocal(id, null, seen, uid)) { delete state.base[id]; applied = true; } else retry = true;
        } else {
          const theirs = await down();
          if (act === 'keepRemote') { await api.commit(token, [version(log)]); state.clashes = true; }
          if (applyLocal(id, theirs, seen, uid)) { setBase(id, theirs); applied = true; } else retry = true;
        }
      } catch (err) {
        // Someone else wrote first: look again. One bad walk never blocks the rest.
        if (err.code === 'FAILED_PRECONDITION' || err.code === 'ALREADY_EXISTS') retry = true;
        else if (['WALK_TOO_BIG', 'BAD_COPY'].includes(err.code)) problems.push(`${id}: ${err.code === 'BAD_COPY' ? 'the online copy could not be read, so nothing was changed' : 'too big to back up'}`);
        else { saveState(state); if (applied) onApplied(); throw err; }
      }
      if (!saveState(state)) throw new BackupError('STORAGE');
    }
    if (applied) onApplied();
    await syncProfile(token, uid, state);
    if (photos) await syncPhotos(token, uid);
    return { problems, retry };
  }

  async function syncProfile(token, uid, state) {
    const path = at(`versions/${PROFILE_ID}`);
    const doc = await api.find(token, path);
    if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
    const theirs = doc ? JSON.parse(doc.json) : null;
    const mine = readProfile(storage);
    const next = mergeProfile(state.profile, mine, theirs);
    if (!theirs || !sameProfile(next, theirs)) {
      const savedAt = new Date().toISOString();
      await api.commit(token, [{ path, fields: { json: JSON.stringify(next), savedAt }, when: doc ? doc.updateTime : 'new' }]);
      if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
    }
    if (!sameProfile(readProfile(storage), mine)) { again = true; return; } // changed while saving: go round again
    const changed = !sameProfile(next, mine);
    if (changed) { try { writeProfile(storage, next); } catch { throw new BackupError('STORAGE'); } }
    state.profile = next;
    saveState(state);
    if (changed) onProfile();
  }

  async function syncPhotos(token, uid) {
    photosListed ||= new Map((await api.list(token, at('photos'), ['logId'])).map((p) => [p.id, p.logId]));
    const walks = new Set(local().logs.map((l) => l.id));
    const here = (await photos.allPhotos()).filter((p) => walks.has(p.logId));
    const have = new Set(here.map((p) => p.id));
    for (const p of here) {
      if (photosListed.has(p.id)) continue;
      const base64 = await photos.toBase64(p.blob, MAX_BYTES);
      if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
      try {
        await api.commit(token, [{ path: at(`photos/${p.id}`), fields: { logId: p.logId, added: p.added || '', type: 'image/jpeg', bytes: { base64 } }, when: 'new' }]);
      } catch (err) { if (!['ALREADY_EXISTS', 'FAILED_PRECONDITION'].includes(err.code)) throw err; }
      photosListed.set(p.id, p.logId);
    }
    let fetched = false;
    for (const [id, logId] of photosListed) {
      if (have.has(id) || !walks.has(logId)) continue;
      const doc = await api.get(token, at(`photos/${id}`));
      if (account()?.uid !== uid) throw new BackupError('SIGN_IN');
      await photos.putPhoto({ id, logId, added: doc.added, blob: photos.fromBase64(doc.bytes.base64, doc.type) });
      fetched = true;
    }
    if (fetched && canApply()) onApplied();
  }

  async function run() {
    status.busy = true;
    status.error = '';
    status.needsSignIn = false;
    tell();
    try {
      let out;
      for (let i = 0; i < 3; i++) { again = false; out = await once(); if (!out.retry && !again) break; }
      const s = readState();
      if (out.problems.length) status.error = `Not backed up: ${out.problems.join('; ')}.`;
      else if (out.retry) status.error = 'Walks changed while backing up. It will finish next time.';
      else s.lastOk = new Date().toISOString();
      saveState(s);
    } catch (err) {
      if (!(err instanceof BackupError)) console.warn('[habitat-finder] backup', err);
      status.error = explain(err);
      status.needsSignIn = SIGN_IN_AGAIN.has(err.code);
      if (err.code === 'UNAUTHENTICATED') session = null;
    }
    status.busy = false;
    tell();
  }
  // One sync at a time, also across two open tabs.
  function sync() {
    if (!account()?.refreshToken) return Promise.resolve();
    if (running) { again = true; return running; }
    const locks = globalThis.navigator?.locks;
    running = (locks ? locks.request('hf-backup', run) : run()).finally(() => { running = null; });
    // What follows a backup (shared walks) runs on its own, so it never holds up or fails one.
    running.then(() => { if (!status.error) for (const f of afterSync) Promise.resolve().then(f).catch((err) => console.info('[habitat-finder] after backup', err.code || err.message)); });
    return running;
  }

  // Whose things are on the phone now. Older versions left a person's walks
  // here after they logged out, and the sync state still says whose they are.
  const owner = () => account()?.uid || read(storage, STATE_KEY)?.uid || GUEST;
  const walkIds = () => local().logs.map((l) => l.id);
  /** Walks made with no login, which someone logging in must choose about. */
  const guestWalks = () => (owner() === GUEST ? walkIds().length : 0);

  /** addWalks: put walks made with no login into this account. Otherwise they wait for the next log out. */
  async function enter(how, email, password, { addWalks = how === 'signUp' } = {}) {
    if (walkRunning(storage)) throw new BackupError('WALK_ON');
    const s = await api[how](email, password);
    if (running) await running;
    if (walkRunning(storage)) throw new BackupError('WALK_ON');
    const from = owner();
    let switched = false;
    if (from !== s.uid) {
      const back = hasAside(storage, s.uid);
      const add = from === GUEST && addWalks;
      if (!add || back) {
        const extra = add ? local().logs : [];
        if (!add) await photos?.setAside(walkIds(), from);
        try { putAside(storage, from); } catch { await photos?.bringBack(from); throw new BackupError('STORAGE'); }
        bringBack(storage, s.uid);
        if (extra.length) {
          const have = new Set(walkIds());
          if (!writeStore(storage, LOGS_KEY, [...local().logs, ...extra.filter((l) => !have.has(l.id))])) throw new BackupError('STORAGE');
          storage.removeItem(`hf.of.${GUEST}|${LOGS_KEY}`);
        }
        switched = true;
      }
    }
    photosListed = null;
    keep(s, email);
    globalThis.navigator?.storage?.persist?.()?.catch?.(() => {}); // ask the browser not to clear it
    await photos?.bringBack(s.uid);
    await sync();
    if (switched) onSwitch();
    return { switched };
  }

  /** Is every walk, photo and setting of this person known to be online? */
  async function allUp() {
    const s = readState();
    const logs = local().logs;
    if (status.error || status.busy || local().corrupt || looseKeys(storage).length) return false;
    if (Object.keys(s.base).length !== logs.length || !logs.every((l) => s.base[l.id]?.hash === prints(l).hash)) return false;
    if (!s.profile || !sameProfile(s.profile, readProfile(storage))) return false;
    if (!photos) return true;
    const ids = new Set(logs.map((l) => l.id));
    return Boolean(photosListed) && (await photos.allPhotos()).every((p) => !ids.has(p.logId) || photosListed.has(p.id));
  }

  return {
    status: () => ({ ...status, uid: account()?.uid, email: account()?.email, on: Boolean(account()?.refreshToken), lastOk: readState().lastOk, reader: Boolean(account()?.reader), clashes: Boolean(readState().clashes) }),
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    sync,
    /** A login for src/sharing.js to use: { api, token, uid }. */
    async session() { const token = await idToken(); return { api, token, uid: account().uid }; },
    /** Run something after every backup that worked. Can be called more than once. */
    onSynced(fn) { afterSync.push(fn); },
    signUp: (email, password) => enter('signUp', email, password),
    signIn: (email, password, how) => enter('signIn', email, password, how),
    guestWalks,
    /** After a page load: finish bringing back photos if the last switch was cut off. */
    settle: async () => { if (await photos?.bringBack(owner())) onApplied(); },
    resetPassword: (email) => api.resetPassword(email),
    /**
     * Log out: back up, then clear this person off the phone. Whatever could
     * not be confirmed online is put away here instead, never dropped.
     * @param {{ anyway?: boolean }} o  without `anyway`, stops and says so when something is not online yet
     * @returns {Promise<{ waiting?: boolean, kept?: boolean }>} waiting: still logged in, ask first.
     *   kept: something is put away on this phone until the next log in
     */
    async signOut({ anyway = false } = {}) {
      if (walkRunning(storage)) throw new BackupError('WALK_ON');
      const uid = account()?.uid;
      if (!uid) return { kept: false };
      const done = await Promise.race([sync().then(() => true), new Promise((r) => setTimeout(r, LOGOUT_WAIT_MS, false))]);
      const clean = done && await allUp();
      if (!clean && !anyway) return { waiting: true };
      const ids = walkIds();
      if (!clean) {
        await photos?.setAside(ids, uid);
        try { putAside(storage, uid); } catch { await photos?.bringBack(uid); throw new BackupError('STORAGE'); }
      } else clearPersonal(storage);
      session = null;
      photosListed = null;
      storage.removeItem(ACCOUNT_KEY);
      Object.assign(status, { error: '', needsSignIn: false });
      if (clean && photos) for (const id of ids) await photos.removePhotos(id);
      // Photos of walks they joined are only copies.
      if (photos) for (const id of new Set((await photos.allPhotos()).map((p) => p.logId).filter((x) => x.startsWith('joined-')))) await photos.removePhotos(id);
      bringBack(storage, GUEST);
      await photos?.bringBack(GUEST);
      tell();
      onSwitch();
      return { kept: !clean };
    },
    /** Deleted walks and the older side of any clash, newest first. */
    async kept() {
      const token = await idToken();
      const [walks, versions] = await Promise.all([api.list(token, at('walks'), ['date', 'deleted', 'changedAt']), api.list(token, at('versions'), ['date', 'walkId', 'savedAt', 'changedAt'])]);
      return [...walks.filter((w) => w.deleted).map((w) => ({ path: `walks/${w.id}`, walkId: w.id, date: w.date, changedAt: w.changedAt, kind: 'deleted' })),
        ...versions.filter((v) => v.id !== PROFILE_ID).map((v) => ({ path: `versions/${v.id}`, walkId: v.walkId, date: v.date, changedAt: v.changedAt, kind: 'version' }))]
        .sort((a, b) => b.date.localeCompare(a.date));
    },
    /** Put a kept walk back. The one it replaces is kept online as a version. */
    async restore(item) {
      const token = await idToken();
      const log = JSON.parse((await api.get(token, at(item.path))).json);
      const now = local().logs.find((l) => l.id === log.id);
      if (now) await api.commit(token, [version(now)]);
      const next = { ...log, editedAt: new Date().toISOString() };
      if (!applyLocal(log.id, next, now ? prints(now).hash : null)) throw new BackupError('CHANGED_MEANWHILE');
      onApplied();
      return sync();
    },
    /**
     * Make a login that can only read, for Claude. The key is shown once and
     * goes in Claude's private environment settings, never the repo or chat.
     */
    async addReader() {
      const token = await idToken();
      const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
      const email = `reader-${hex(6)}@habitat-finder.example`;
      const password = hex(24);
      const r = await api.signUp(email, password);
      await api.commit(token, [{ path: at(`readers/${r.uid}`), fields: { email, added: new Date().toISOString() } }]);
      writeStore(storage, ACCOUNT_KEY, { ...account(), reader: true });
      tell();
      return `${email}:${password}:${account().uid}`;
    },
    async removeReaders() {
      const token = await idToken();
      const list = await api.list(token, at('readers'), ['email']);
      if (list.length) await api.commit(token, list.map((r) => ({ path: at(`readers/${r.id}`), remove: true })));
      writeStore(storage, ACCOUNT_KEY, { ...account(), reader: false });
      tell();
    }
  };
}

/** Back up on opening, on coming back online or after a long time away, and after changes. */
export function watchBackup(backup, wait = 4000) {
  let timer = null;
  const soon = (ms) => { clearTimeout(timer); timer = setTimeout(() => { if (navigator.onLine !== false) backup.sync(); }, ms); };
  addEventListener('hf-logs-changed', () => soon(wait));
  addEventListener('online', () => soon(500));
  // A quick look at another app fetches nothing, unless the last try was cut off or a walk is on.
  onReturn((long) => { if (long || backup.status().error || walkRunning(localStorage)) soon(500); });
  soon(1500);
  // Someone logged in or out in another tab: this one is showing the wrong person.
  let uid = backup.status().uid;
  addEventListener('storage', (e) => {
    if (e.key !== ACCOUNT_KEY && e.key !== null) return;
    if (backup.status().uid !== uid) location.reload();
  });
  backup.onChange(() => { uid = backup.status().uid; });
}
