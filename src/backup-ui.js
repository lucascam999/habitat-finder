// The backup card in Me > Edit.
import { explain } from './backup.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const when = (iso) => new Date(iso).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** @param {object} backup createBackup() result  @param {(id: string) => string} walkName */
export function backupCard(backup, walkName = (id) => id) {
  const box = el('section', { class: 'card me-edit', 'aria-label': 'Online backup', 'data-backup': '' });
  let note = '';
  let readerKey = '';
  let kept = null;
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

  function signedOut(s) {
    const email = el('input', { type: 'email', class: 'in-search me-input', name: 'email', autocomplete: 'username', autocapitalize: 'none', 'aria-label': 'Email', placeholder: 'Email', value: s.email || '' });
    const pass = el('input', { type: 'password', class: 'in-search me-input', name: 'password', autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Password, 10 or more characters' });
    const go = (how) => async () => {
      const [e, p] = [email.value.trim(), pass.value];
      if (!e || !p) { note = 'Type your email and a password.'; return; }
      if (how === 'signUp' && p.length < 10) { note = 'Use a password of at least 10 characters.'; return; }
      await backup[how](e, p);
    };
    const signIn = button('Sign in', go('signIn'), 'btn pri');
    const form = el('form', { class: 'me-form' }, email, pass, el('div', { class: 'me-row' }, signIn, s.on ? null : button('Create account', go('signUp'))));
    form.addEventListener('submit', (e) => { e.preventDefault(); signIn.click(); });
    return [
      el('p', { class: 'meta' }, 'Save your walks, routes, pins and photos to a private online database, so losing this phone does not lose them. Only you can open it, plus Claude if you allow it. The app works the same without it.'),
      form,
      button('Forgot password', async () => {
        if (!email.value.trim()) { note = 'Type your email first.'; return; }
        await backup.resetPassword(email.value.trim());
        note = 'If that email has an account, a reset link is on its way.';
      }, 'linkish')
    ];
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
    const line = note || s.error || (s.busy ? 'Backing up...' : s.on && s.lastOk ? `Backed up ${when(s.lastOk)}.` : '');
    const body = !s.on || s.needsSignIn ? signedOut(s) : [
      el('p', { class: 'meta' }, `Your walks, routes, pins and photos are on this phone and in your private online backup, signed in as ${s.email}.`),
      s.clashes ? el('p', { class: 'meta' }, 'A walk was changed in two places. The newer one is in your log and the other is kept below.') : null,
      button('Back up now', () => backup.sync()), ...claude(s), keptRows(),
      button('Turn off on this phone', async () => { backup.signOut(); kept = null; readerKey = ''; note = 'Off. Your walks stay on this phone and in the backup.'; }, 'linkish')];
    box.replaceChildren(...[el('h3', { class: 'label' }, 'Online backup'), el('p', { class: 'meta me-status', role: 'status' }, line), ...body].filter(Boolean));
  }
  // Leave the card alone while he is typing in it.
  backup.onChange(() => { if (box.isConnected && !box.contains(document.activeElement?.closest?.('input'))) draw(); });
  draw();
  return box;
}
