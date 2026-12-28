// Makes the Android signing key from one long secret text, so there is no key file
// to keep: the same text always gives the same key and the same certificate, to the
// last byte, and Android then installs each new version over the one before.
// Usage: APP_SIGNING_TEXT=... HF_KEYSTORE_PASSWORD=... node app/signing-key.mjs <out.p12>
import { execFileSync } from 'node:child_process';
import { X509Certificate, createECDH, createHash, createPrivateKey, createPublicKey, scryptSync } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n; // of P-256
const APP = 'io.github.lucascam999.herpfinder';

const big = (b) => BigInt(`0x${b.toString('hex')}`);
const bytes = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
/** A secret number from 1 to the order less 1, always the same for the same text and use. */
const number = (secret, use) => (big(scryptSync(secret, use, 48, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 })) % (ORDER - 1n)) + 1n;
function point(n) {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(bytes(n));
  const p = pair.getPublicKey();
  return { x: p.subarray(1, 33), y: p.subarray(33) };
}
function inverse(a) { // Fermat: a to the power of ORDER less 2
  let out = 1n;
  for (let e = ORDER - 2n, b = a; e > 0n; e >>= 1n, b = (b * b) % ORDER) if (e & 1n) out = (out * b) % ORDER;
  return out;
}

// Just enough DER for one plain certificate.
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
}
const seq = (...parts) => der(0x30, ...parts);
const integer = (n) => { const hex = n.toString(16); const b = Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex'); return der(2, b[0] > 127 ? Buffer.concat([Buffer.from([0]), b]) : b); };
const ECDSA_SHA256 = seq(Buffer.from('06082a8648ce3d040302', 'hex'));

/** The private key and its certificate. Neither ever changes for the same text. */
export function identity(text) {
  const secret = text.trim();
  // Anyone can test guesses against an app they have, so it has to be long and random.
  if (secret.length < 30 || new Set(secret).size < 12) throw new Error('APP_SIGNING_TEXT is too short or too plain: 30 or more random letters and numbers');
  const d = number(secret, `${APP} key`);
  const { x, y } = point(d);
  const part = (b) => b.toString('base64url');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: part(bytes(d)), x: part(x), y: part(y) } });

  const name = seq(der(0x31, seq(Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('Herp Finder')))));
  const dates = seq(der(0x17, Buffer.from('260101000000Z')), der(0x18, Buffer.from('21260101000000Z')));
  const says = seq(der(0xa0, integer(2n)), integer(1n), ECDSA_SHA256, name, dates, name, createPublicKey(key).export({ type: 'spki', format: 'der' }));
  // node signs differently each time, so this one signature is worked out here. Its
  // number k is as secret as the key, and used for these words only.
  const hash = createHash('sha256').update(says).digest();
  const k = number(secret, `${APP} certificate ${hash.toString('hex')}`);
  const r = big(point(k).x) % ORDER;
  const s = (inverse(k) * ((big(hash) + r * d) % ORDER)) % ORDER;
  const cert = new X509Certificate(seq(says, ECDSA_SHA256, der(3, Buffer.from([0]), seq(integer(r), integer(s)))));
  if (!cert.verify(cert.publicKey) || !cert.checkPrivateKey(key)) throw new Error('The certificate did not come out right');
  return { key, cert };
}

export function makeKeystore(text, out) {
  const { key, cert } = identity(text);
  const file = `${out}.pem`; // openssl reads them from a file only: gone again below
  try {
    writeFileSync(file, key.export({ type: 'pkcs8', format: 'pem' }) + cert.toString(), { mode: 0o600 });
    execFileSync('openssl', ['pkcs12', '-export', '-in', file, '-name', 'herpfinder', '-passout', 'env:HF_KEYSTORE_PASSWORD', '-out', out]);
  } finally { rmSync(file, { force: true }); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) makeKeystore(process.env.APP_SIGNING_TEXT || '', process.argv[2]);
