import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { mock, test } from 'node:test';
import { unzipSync, zipSync } from 'fflate';
import { verifyFdroidEntry } from '../src/services/fdroid-signature';

// Official entry.jar downloaded from https://f-droid.org/repo/entry.jar on 2026-11-28.
test('authenticates the real F-Droid signer and rejects tampering and an expired signed entry', async (t) => {
  t.after(() => mock.restoreAll());
  const jar = await readFile(path.join(__dirname, 'fixtures/fdroid-entry.jar'));
  const now = mock.method(Date, 'now', () => 1795648445236 + 1000);
  assert.equal((await verifyFdroidEntry(jar)).index.sha256, 'e112146fb58f636cc5202e32af6f7f2918e39281b2cbb61d736ed4664e87821a');
  for (const file of ['entry.json', 'META-INF/MANIFEST.MF', 'META-INF/CIARANG.SF', 'META-INF/CIARANG.RSA']) {
    const files = unzipSync(jar);
    files[file][Math.floor(files[file].length / 2)] ^= 1;
    await assert.rejects(verifyFdroidEntry(zipSync(files)));
  }
  now.mock.mockImplementation(() => 1795648445236 + 15 * 24 * 60 * 60 * 1000);
  await assert.rejects(verifyFdroidEntry(jar), /expired/);
});
