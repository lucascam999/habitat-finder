// The Android signing key made from one secret text (app/signing-key.mjs). Made-up texts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identity, makeKeystore } from '../../app/signing-key.mjs';

const TEXT = 'made-up text for a test only 0123456789';

test('the same text gives the same key and certificate for good, and another text others', () => {
  const one = identity(TEXT);
  // Pinned: if this ever changes, installed apps can no longer be updated.
  assert.equal(one.cert.fingerprint256, '6E:70:DA:F2:8A:08:92:29:ED:4B:51:77:80:09:E2:F5:0B:FA:8C:58:D1:5B:53:D7:E7:FD:C0:EB:88:93:6F:03');
  assert.ok(one.cert.raw.equals(identity(` ${TEXT}\n`).cert.raw));
  assert.ok(!one.key.equals(identity(`${TEXT}!`).key));
});

test('plain or short texts are refused', () => {
  assert.throws(() => identity('short'), /too short/);
  assert.throws(() => identity('ab'.repeat(30)), /too plain/);
});

test('the key file opens, and nothing else is left behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sign-'));
  process.env.HF_KEYSTORE_PASSWORD = 'made-up';
  try {
    makeKeystore(TEXT, join(dir, 'app.p12'));
    assert.deepEqual(readdirSync(dir), ['app.p12']);
    assert.match(execFileSync('openssl', ['pkcs12', '-in', join(dir, 'app.p12'), '-passin', 'pass:made-up', '-nokeys'], { encoding: 'utf8' }), /friendlyName: herpfinder/);
  } finally {
    delete process.env.HF_KEYSTORE_PASSWORD;
    rmSync(dir, { recursive: true });
  }
});
