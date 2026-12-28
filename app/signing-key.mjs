// Makes the Android signing key from one long secret text, so there is no key file
// to keep: the same text always gives the same key, and Android then installs each
// new version over the last. Only the certificate is kept (signing-cert.pem). It is
// public, as every copy of the app carries it, but it must never change.
// Usage: APP_SIGNING_TEXT=... HF_KEYSTORE_PASSWORD=... node app/signing-key.mjs <out.p12> <cert.pem>
import { execFileSync } from 'node:child_process';
import { X509Certificate, createECDH, createPrivateKey, createPublicKey, scryptSync } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n; // of P-256

export function keyFrom(text) {
  const secret = text.trim();
  // Anyone can test guesses against the public certificate, so it has to be long and random.
  if (secret.length < 30 || new Set(secret).size < 12) throw new Error('APP_SIGNING_TEXT is too short or too plain: 30 or more random letters and numbers');
  const raw = scryptSync(secret, 'io.github.lucascam999.herpfinder', 48, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  const d = Buffer.from(((BigInt(`0x${raw.toString('hex')}`) % (ORDER - 1n)) + 1n).toString(16).padStart(64, '0'), 'hex');
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(d);
  const open = pair.getPublicKey();
  const part = (b) => b.toString('base64url');
  return createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: part(d), x: part(open.subarray(1, 33)), y: part(open.subarray(33)) } });
}

export function makeKeystore({ text, out, cert }) {
  const key = keyFrom(text);
  const pem = key.export({ type: 'pkcs8', format: 'pem' });
  const made = !existsSync(cert);
  const file = `${out}.key`; // openssl reads keys from files only: gone again below
  const openssl = (args) => {
    writeFileSync(file, pem, { mode: 0o600 });
    try { execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'inherit'] }); } finally { rmSync(file); }
  };
  if (made) openssl(['req', '-x509', '-new', '-key', file, '-sha256', '-days', '36500', '-subj', '/CN=Herp Finder', '-out', cert]);
  if (!new X509Certificate(readFileSync(cert)).publicKey.equals(createPublicKey(key))) {
    throw new Error('APP_SIGNING_TEXT is not the one this app was first signed with (app/signing-cert.pem)');
  }
  openssl(['pkcs12', '-export', '-inkey', file, '-in', cert, '-name', 'herpfinder', '-passout', 'env:HF_KEYSTORE_PASSWORD', '-out', out]);
  return made;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [out, cert] = process.argv.slice(2);
  const made = makeKeystore({ text: process.env.APP_SIGNING_TEXT || '', out, cert });
  console.log(made ? '::warning::New signing certificate. Commit app/signing-cert.pem from the android-app file before the next build.' : 'Signed with the lasting key.');
}
