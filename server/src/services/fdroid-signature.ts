import { createHash, X509Certificate } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';

// Official F-Droid repository signer, also published at:
// https://f-droid.org/docs/Release_Channels_and_Signing_Keys/
const REPOSITORY_FINGERPRINT = '43238d512c1e5eb2d6569f4a3afbf5523418b82e0a3ed1552770abb9a9c9ccab';
const execute = promisify(execFile);
const digest = (value: Uint8Array) => createHash('sha256').update(value).digest('base64');
const attributes = (value: Uint8Array) => Buffer.from(value).toString('utf8').replace(/\r?\n /g, '');

export interface FdroidEntry {
  timestamp: number;
  maxAge: number;
  index: { name: string; sha256: string; size: number };
}

/** Authenticate the CMS signer, .SF manifest digest and entry.json digest. */
export async function verifyFdroidEntry(jar: Uint8Array): Promise<FdroidEntry> {
  const files = unzipSync(jar, { filter: (file) => file.originalSize <= 64 * 1024 });
  const manifest = files['META-INF/MANIFEST.MF'];
  const sf = files['META-INF/CIARANG.SF'];
  const signature = files['META-INF/CIARANG.RSA'];
  const entry = files['entry.json'];
  if (!manifest || !sf || !signature || !entry) throw new Error('Invalid F-Droid signed entry');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adbmaster-fdroid-signature-'));
  try {
    await Promise.all([
      writeFile(path.join(directory, 'signature.der'), signature),
      writeFile(path.join(directory, 'signature.sf'), sf),
    ]);
    // JAR signers use a pinned self-signed certificate; CA trust is irrelevant here.
    // CMS still verifies the signature and signed attributes before exposing the signer.
    await execute('openssl', ['cms', '-verify', '-binary', '-inform', 'DER',
      '-in', path.join(directory, 'signature.der'), '-content', path.join(directory, 'signature.sf'),
      '-noverify', '-signer', path.join(directory, 'signer.pem'), '-out', path.join(directory, 'verified.sf')],
    { timeout: 10_000 });
    const signer = new X509Certificate(await readFile(path.join(directory, 'signer.pem')));
    if (signer.fingerprint256.replace(/:/g, '').toLowerCase() !== REPOSITORY_FINGERPRINT) {
      throw new Error('Unrecognized F-Droid repository signer');
    }
    const manifestDigest = attributes(sf).match(/^SHA-256-Digest-Manifest: (.+)$/m)?.[1].trim();
    const entrySection = attributes(manifest).split(/\r?\n\r?\n/).find((section) => /^Name: entry\.json\r?$/m.test(section));
    const entryDigest = entrySection?.match(/^SHA-256-Digest: (.+)$/m)?.[1].trim();
    if (manifestDigest !== digest(manifest) || entryDigest !== digest(entry)) throw new Error('Invalid F-Droid entry digest');
    const result = JSON.parse(Buffer.from(entry).toString('utf8')) as FdroidEntry;
    if (!Number.isFinite(result.timestamp) || result.timestamp > Date.now() + 24 * 60 * 60 * 1000 ||
        Date.now() - result.timestamp > 14 * 24 * 60 * 60 * 1000 ||
        result.index?.name !== '/index-v2.json' || !/^[a-f0-9]{64}$/.test(result.index.sha256) ||
        !Number.isInteger(result.index.size) || result.index.size < 1 || result.index.size > 150 * 1024 * 1024) {
      throw new Error('F-Droid index is expired or invalid');
    }
    return result;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
