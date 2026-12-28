// The Android signing key made from one secret text (app/signing-key.mjs). Made-up texts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFrom, makeKeystore } from '../../app/signing-key.mjs';

const TEXT = 'made-up text for a test only 0123456789';

test('the same text gives the same key, and plain or short ones are refused', () => {
  assert.ok(keyFrom(TEXT).equals(keyFrom(` ${TEXT}\n`)));
  assert.ok(!keyFrom(TEXT).equals(keyFrom(`${TEXT}!`)));
  assert.throws(() => keyFrom('short'), /too short/);
  assert.throws(() => keyFrom('ab'.repeat(30)), /too plain/);
});

test('the certificate is made once, then kept, and another text cannot use it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sign-'));
  process.env.HF_KEYSTORE_PASSWORD = 'made-up';
  try {
    const cert = join(dir, 'cert.pem');
    const out = join(dir, 'app.p12');
    assert.equal(makeKeystore({ text: TEXT, out, cert }), true);
    assert.equal(makeKeystore({ text: TEXT, out, cert }), false);
    assert.match(execFileSync('openssl', ['pkcs12', '-in', out, '-passin', 'pass:made-up', '-nokeys'], { encoding: 'utf8' }), /friendlyName: herpfinder/);
    assert.throws(() => makeKeystore({ text: `${TEXT}!`, out, cert }), /not the one/);
  } finally {
    delete process.env.HF_KEYSTORE_PASSWORD;
    rmSync(dir, { recursive: true });
  }
});
