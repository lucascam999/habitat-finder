// Private online backup of walk logs and their photos (Lucas, 24 Dec 2026:
// "Private backup first"). Off until he signs in. The phone copy stays the
// working copy, so everything works signed out or with no signal, and walks
// made offline go up the next time the app is open with a connection.

import { LOGS_KEY, writeStore } from './log-core.js';
import { changedAt, planSync, prints, readLocal } from './backup-core.js';
import { BackupError, createApi } from './backup-api.js';
import { BACKUP } from './backup-config.js';

export const ACCOUNT_KEY = 'hf.backup.account.v1';
export const STATE_KEY = 'hf.backup.state.v1';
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
  if (SIGN_IN_AGAIN.has(code)) return 'Please sign in again to keep backing up. Your walks are still on this phone.';
  if (code === 'RESOURCE_EXHAUSTED') return 'The free daily limit is used up. It will try again tomorrow.';
  if (code === 'PERMISSION_DENIED') return 'The database refused. Its access rules may not be set up yet.';
  if (code === 'EMAIL_EXISTS') return 'That email already has a backup account. Tap Sign in instead.';
  if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND'].includes(code)) return 'That email and password do not match.';
  if (code === 'INVALID_EMAIL') return 'That does not look like an email address.';
  if (code.startsWith('TOO_MANY_ATTEMPTS')) return 'Too many tries. Wait a few minutes.';
  if (['ADMIN_ONLY_OPERATION', 'OPERATION_NOT_ALLOWED'].includes(code)) return 'New accounts are switched off in Firebase.';
  if (code === 'STORAGE') return 'This phone is out of storage, so some walks could not be saved here.';
  return `Backup did not work this time (${code || err?.message || 'unknown'}). Your walks are still on this phone.`;
}

/**
 * @param {object} o { storage, photos (photo-store.js), config, fetcher,
 *   canApply() -> false while a walk form is open, onApplied() }
 */
export function createBackup({ storage = globalThis.localStorage, photos = null, config = BACKUP, fetcher, canApply = () => true, onApplied = () => {} } = {}) {
  const api = createApi(config, fetcher);
  let session = null;
  let running = null;
  let again = false;
  let photosListed = null; // ids online, listed once per app open
  const listeners = new Set();
  const status = { busy: false, error: '', needsSignIn: false };
  const tell = () => { for (const f of listeners) f(); };

  const account = () => read(storage, ACCOUNT_KEY);
  const readState = () => {
    const s = read(storage, STATE_KEY);
    return s && s.uid === account()?.uid ? s : { uid: account()?.uid, base: {} };
  };
  const saveState = (s) => writeStore(storage, STATE_KEY, s);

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
  function applyLocal(id, log, seenHash) {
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
          if (applyLocal(id, null, seen)) { delete state.base[id]; applied = true; } else retry = true;
        } else {
          const theirs = await down();
          if (act === 'keepRemote') { await api.commit(token, [version(log)]); state.clashes = true; }
          if (applyLocal(id, theirs, seen)) { setBase(id, theirs); applied = true; } else retry = true;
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
    if (photos) await syncPhotos(token, uid);
    return { problems, retry };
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
    return running;
  }

  async function enter(how, email, password) {
    const s = await api[how](email, password);
    photosListed = null;
    keep(s, email);
    return sync();
  }

  return {
    status: () => ({ ...status, email: account()?.email, on: Boolean(account()?.refreshToken), lastOk: readState().lastOk, reader: Boolean(account()?.reader), clashes: Boolean(readState().clashes) }),
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    sync,
    signUp: (email, password) => enter('signUp', email, password),
    signIn: (email, password) => enter('signIn', email, password),
    resetPassword: (email) => api.resetPassword(email),
    /** Stop backing up on this phone. Walks stay here and online. */
    signOut() {
      session = null;
      photosListed = null;
      writeStore(storage, ACCOUNT_KEY, null);
      Object.assign(status, { error: '', needsSignIn: false });
      tell();
    },
    /** Deleted walks and the older side of any clash, newest first. */
    async kept() {
      const token = await idToken();
      const [walks, versions] = await Promise.all([api.list(token, at('walks'), ['date', 'deleted', 'changedAt']), api.list(token, at('versions'), ['date', 'walkId', 'savedAt', 'changedAt'])]);
      return [...walks.filter((w) => w.deleted).map((w) => ({ path: `walks/${w.id}`, walkId: w.id, date: w.date, changedAt: w.changedAt, kind: 'deleted' })),
        ...versions.map((v) => ({ path: `versions/${v.id}`, walkId: v.walkId, date: v.date, changedAt: v.changedAt, kind: 'version' }))]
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

/** Back up on opening, on coming back to the app or online, and after changes. */
export function watchBackup(backup, wait = 4000) {
  let timer = null;
  const soon = (ms) => { clearTimeout(timer); timer = setTimeout(() => { if (navigator.onLine !== false) backup.sync(); }, ms); };
  addEventListener('hf-logs-changed', () => soon(wait));
  addEventListener('online', () => soon(500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(500); });
  soon(1500);
}
