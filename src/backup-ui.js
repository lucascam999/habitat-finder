// The account card at the top of Me: log in, make an account, log out.
import { explain } from './backup.js';
import { BACKUP } from './backup-config.js';

const RULES_PAGE = `https://console.firebase.google.com/project/${BACKUP.projectId}/firestore/rules`;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const when = (iso) => new Date(iso).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Shown once after the page starts again for another person. */
const NOTE_KEY = 'hf.accountNote';
export const leaveNote = (text) => { try { sessionStorage.setItem(NOTE_KEY, text); } catch { /* private mode */ } };
const takeNote = () => { try { const t = sessionStorage.getItem(NOTE_KEY) || ''; sessionStorage.removeItem(NOTE_KEY); return t; } catch { return ''; } };

/** True once, on the page an account was just made on: Me opens Settings for the iNaturalist and FrogID details. */
const NEW_KEY = 'hf.accountNew';
export const takeNewAccount = () => { try { const n = sessionStorage.getItem(NEW_KEY); sessionStorage.removeItem(NEW_KEY); return n !== null; } catch { return false; } };

/**
 * @param {object} backup createBackup() result
 * @param {(id: string) => string} walkName
 * @param {{ setup?: () => boolean, copyRules?: () => Promise<string>, onNew?: () => void }} o onNew: an account was just made. setup: show the app owner's own
 *   setup tools (copyRules copies the database rules). Nothing in the app links to them.
 * @returns {{ node: HTMLElement, older: HTMLElement, draw: () => void }} older: deleted walks, for Settings
 */
export function accountCard(backup, walkName = (id) => id, { setup = () => false, copyRules = null, onNew = () => {} } = {}) {
  const older = el('div', { class: 'me-older' });
  const box = el('section', { class: 'card me-edit me-account', 'aria-label': 'Account', 'data-backup': '' });
  let note = takeNote();
  let open = false; // the log in form
  let readerKey = '';
  let kept = null;
  let ask = null; // a choice to make first: 'walks' at log in, 'logout'
  let typed = { email: '', pass: '' };
  const button = (label, fn, cls = 'btn') => {
    const b = el('button', { type: 'button', class: cls }, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      note = '';
      try { await fn(); } catch (err) { note = explain(err); }
      draw();
    });
    return b;
  };
  // While the phone changes hands nothing else can be tapped or saved.
  async function switching(text, fn) {
    note = text;
    draw();
    document.body.inert = true;
    try { return await fn(); } finally { document.body.inert = false; }
  }

  async function enter(how, options) {
    const { email, pass } = typed;
    if (!email || !pass) { note = 'Type your email and a password.'; return; }
    if (how === 'signUp' && pass.length < 10) { note = 'Use a password of at least 10 characters.'; return; }
    if (how === 'signIn' && !options && backup.guestWalks()) { ask = 'walks'; return; }
    leaveNote(how === 'signUp' ? 'Account made. You are logged in.' : 'You are logged in.');
    if (how === 'signUp') try { sessionStorage.setItem(NEW_KEY, '1'); } catch { /* private mode */ }
    try {
      const out = await switching(how === 'signUp' ? 'Making your account...' : 'Logging in and getting your walks...', () => backup[how](email, pass, options));
      open = false;
      typed = { email: '', pass: '' };
      note = out?.switched ? note : takeNote(); // after a switch the page starts again and shows it
      if (!out?.switched && takeNewAccount()) onNew();
    } catch (err) { note = ''; takeNote(); takeNewAccount(); throw err; } finally { ask = null; }
  }

  function loggedOut(s) {
    if (!open && !s.needsSignIn) {
      return [el('div', { class: 'me-acc-row' },
        el('span', {}, el('b', {}, 'Not logged in'), el('span', { class: 'meta' }, 'Log in to record walks and keep them safe.')),
        button('Log in or join', () => { open = true; }, 'btn pri'))];
    }
    if (ask === 'walks') {
      const n = backup.guestWalks();
      const walks = n === 1 ? 'a walk' : `${n} walks`;
      return [el('p', {}, `This phone has ${walks} recorded with no login. Add ${n === 1 ? 'it' : 'them'} to ${typed.email}?`),
        el('div', { class: 'me-row' }, button('Yes, add', () => enter('signIn', { addWalks: true }), 'btn pri'), button('No, keep separate', () => enter('signIn', { addWalks: false }))),
        button('Cancel', () => { ask = null; }, 'linkish')];
    }
    const email = el('input', { type: 'email', class: 'in-search me-input', name: 'email', autocomplete: 'username', autocapitalize: 'none', 'aria-label': 'Email', placeholder: 'Email', value: typed.email || s.email || '' });
    const pass = el('input', { type: 'password', class: 'in-search me-input', name: 'password', autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Password, 10 or more characters', value: typed.pass });
    const go = (how) => () => { typed = { email: email.value.trim(), pass: pass.value }; return enter(how); };
    const signIn = button('Log in', go('signIn'), 'btn pri');
    const form = el('form', { class: 'me-form' }, email, pass, el('div', { class: 'me-row' }, signIn, s.on ? null : button('Create account', go('signUp'))));
    form.addEventListener('submit', (e) => { e.preventDefault(); signIn.click(); });
    return [
      el('p', { class: 'meta' }, 'Your walks, photos, targets and saved spots go with your account, on any phone. You stay logged in until you log out.'),
      form,
      el('div', { class: 'me-row' }, button('Forgot password', async () => {
        typed.email = email.value.trim();
        if (!typed.email) { note = 'Type your email first.'; return; }
        await backup.resetPassword(typed.email);
        note = 'If that email has an account, a reset link is on its way.';
      }, 'linkish'), s.needsSignIn ? null : button('Close', () => { open = false; typed = { email: '', pass: '' }; }, 'linkish'))
    ];
  }

  async function logOut(anyway) {
    leaveNote(anyway ? 'Logged out. What was not uploaded yet is put away on this phone and comes back when you log in here again.' : 'Logged out. Your walks are safe in your account.');
    try {
      const out = await switching('Uploading anything new, then logging out...', () => backup.signOut({ anyway }));
      if (out.waiting) { ask = 'logout'; note = ''; takeNote(); }
    } catch (err) { note = ''; takeNote(); throw err; }
  }

  function claude(s) {
    if (readerKey) {
      const copy = button('Copy key', async () => { await navigator.clipboard.writeText(readerKey); note = 'Copied.'; }, 'btn pri');
      return [el('p', { class: 'meta' }, 'This key can read your walks but not change them. Paste it into Claude\u2019s private environment settings as HF_BACKUP_READER, never into a chat. It is shown once.'),
        el('input', { class: 'in-search me-input', readonly: true, value: readerKey, 'aria-label': 'Reader key' }), copy, button('Done', async () => { readerKey = ''; }, 'btn')];
    }
    return s.reader
      ? [el('p', { class: 'meta' }, 'Claude can read your backup (read only).'), button('Stop Claude reading it', () => backup.removeReaders(), 'linkish')]
      : [button('Let Claude read my walks', async () => { readerKey = await backup.addReader(); }, 'btn')];
  }

  function keptRows() {
    if (!kept) return button('Deleted walks and older versions', async () => { kept = await backup.kept(); }, 'linkish');
    if (!kept.length) return el('p', { class: 'meta' }, 'No deleted walks or older versions.');
    return el('ul', { class: 'me-list' }, ...kept.map((k) => el('li', { class: 'me-row' },
      el('span', { class: 'meta' }, `${walkName(k.walkId)}, ${k.kind === 'deleted' ? 'deleted' : `version from ${when(k.changedAt)}`}`),
      button(k.kind === 'deleted' ? 'Bring back' : 'Use this one', async () => { await backup.restore(k); kept = null; note = 'Done.'; }))));
  }

  function draw() {
    const s = backup.status();
    const state = s.error || (s.busy ? 'Backing up...' : s.on && s.lastOk ? `Backed up ${when(s.lastOk)}.` : '');
    const line = document.body.inert ? note : [note, note === state ? '' : state].filter(Boolean).join(' ');
    const body = !s.on || s.needsSignIn ? [...loggedOut(s), s.on && s.needsSignIn && !ask ? button('Log out', () => logOut(false), 'linkish') : null]
      : ask === 'logout' ? [
        el('p', { 'data-logout-warning': '' }, 'Some of your things have not been uploaded yet. If you log out now they are put away on this phone and come back when you log in here again.'),
        el('div', { class: 'me-row' }, button('Stay logged in', () => { ask = null; }, 'btn pri'), button('Log out anyway', () => logOut(true)))]
        : [
          el('div', { class: 'me-acc-row' }, el('span', {}, el('b', {}, 'Logged in'), el('span', { class: 'meta' }, s.email)), button('Log out', () => logOut(false))),
          s.clashes ? el('p', { class: 'meta' }, 'A walk was changed in two places. The newer one is in your log and the other is in Settings.') : null,
          setup() ? setupTools(s) : null];
    if (ask === 'logout' && s.needsSignIn) body.unshift(el('div', { class: 'me-row' }, button('Log out anyway', () => logOut(true))));
    // It uploads by itself, so the button is only there when that failed.
    if (s.on && s.error && !s.needsSignIn && !ask) body.push(button('Try again', () => backup.sync(), 'linkish'));
    box.replaceChildren(...[...body, el('p', { class: 'meta me-status', role: 'status' }, line)].filter(Boolean));
    older.replaceChildren(...(s.on && !s.needsSignIn ? [keptRows()] : []));
  }
  // Only at the address ending in #setup, and only for the app's owner.
  const setupTools = (s) => el('section', { class: 'me-setup', 'data-setup': '' }, el('h3', { class: 'label' }, 'Setup, only you see this'),
    copyRules ? button('Copy database rules', async () => { note = await copyRules(); }) : null,
    copyRules ? el('a', { class: 'linkish', href: RULES_PAGE, target: '_blank', rel: 'noopener' }, 'Open the Firebase rules page') : null,
    ...claude(s));
  // Leave the card alone while he is typing in it.
  backup.onChange(() => { if (box.isConnected && !box.contains(document.activeElement?.closest?.('input'))) draw(); });
  draw();
  return { node: box, older, draw };
}
