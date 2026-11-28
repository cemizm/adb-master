import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import dns from 'node:dns/promises';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { mock, test } from 'node:test';
import { createApp } from '../src/app';
import { deviceService } from '../src/services/device.service';
import { adbService } from '../src/services/adb.service';
import { appCatalogService, compatibleVersion, stableVersions } from '../src/services/app-catalog.service';
import { RemoteApkService, remoteApkService } from '../src/services/remote-apk.service';
import * as downloads from '../src/services/apk-download';

test('downloads pin public DNS, validate redirects, enforce byte limits and checksums', async (t) => {
  t.after(() => mock.restoreAll());
  const directory = await mkdtemp(path.join(os.tmpdir(), 'adbmaster-download-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  let headers: Record<string, string> = {};
  let statusCode = 200;
  let chunks = [Buffer.from('APK data')];
  const request = mock.method(https, 'get', (_url, options, callback) => {
    options.lookup('example.org', {}, (error: Error | null, address: string) => {
      assert.equal(error, null); assert.equal(address, '8.8.8.8');
    });
    const response = Object.assign(Readable.from(chunks), { headers, statusCode });
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  const destination = path.join(directory, 'test.apk');
  await downloads.downloadFile('https://example.org/test.apk', destination, 100);
  assert.equal(await readFile(destination, 'utf8'), 'APK data');
  await assert.rejects(downloads.downloadFile('https://example.org/test.apk', destination, 100, '0'.repeat(64)), /checksum/);
  chunks = [Buffer.alloc(10), Buffer.alloc(10)];
  await assert.rejects(downloads.downloadFile('https://example.org/test.apk', destination, 15), /size limit/);
  headers = { 'content-length': '101' };
  await assert.rejects(downloads.downloadFile('https://example.org/test.apk', destination, 100), /size limit/);
  headers = { location: 'https://127.0.0.1/private.apk' }; statusCode = 302;
  await assert.rejects(downloads.downloadFile('https://example.org/test.apk', destination, 100), /public Internet/);
  const count = request.mock.callCount();
  for (const url of ['http://example.org/a.apk', 'file:///etc/passwd', 'https://user:pass@example.org/a.apk', 'https://[::1]/a.apk', 'https://169.254.169.254/latest']) {
    await assert.rejects(downloads.downloadFile(url, destination, 100));
  }
  assert.equal(request.mock.callCount(), count);
  for (const address of ['10.0.0.1', '192.168.1.1', '172.16.0.1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1']) assert.equal(downloads.isPublicAddress(address), false);
});

test('URL installation calls adb install and removes downloads after success, rejection and invalid content', async (t) => {
  t.after(() => mock.restoreAll());
  let payload = Buffer.from('PK\x03\x04fake apk');
  let downloadedPath = '';
  const installer = new RemoteApkService(async (_url: string, destination: string) => {
    downloadedPath = destination; await writeFile(destination, payload);
  });
  let exitCode = 0;
  const adb = mock.method(adbService, 'executeForDevice', async () => ({ exitCode, stdout: exitCode ? 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]' : 'Success\n', stderr: '' }));
  assert.equal((await installer.install('tablet:5555', 'https://example.org/app.apk')).success, true);
  assert.deepEqual(adb.mock.calls[0].arguments.slice(0, 2), ['tablet:5555', ['install', '-r', downloadedPath]]);
  await assert.rejects(readdir(path.dirname(downloadedPath)), /ENOENT/);
  exitCode = 1;
  assert.equal((await installer.install('tablet:5555', 'https://example.org/app.apk')).success, false);
  await assert.rejects(readdir(path.dirname(downloadedPath)), /ENOENT/);
  payload = Buffer.from('<html>Store page</html>');
  await assert.rejects(installer.install('tablet:5555', 'https://example.org/app.apk'), /direct APK download/);
  await assert.rejects(readdir(path.dirname(downloadedPath)), /ENOENT/);
  assert.equal(adb.mock.callCount(), 2);
});

test('catalog excludes beta, vulnerable and alternate signer builds, then chooses a compatible APK', () => {
  const version = (code: number, minSdkVersion = 24, nativecode = ['arm64-v8a']) => ({
    file: { name: `/org.example_${code}.apk`, sha256: 'a'.repeat(64), size: 100 },
    manifest: { versionName: `${code}`, versionCode: code, usesSdk: { minSdkVersion }, nativecode, signer: { sha256: ['trusted'] } },
  });
  const versions = stableVersions({ metadata: { preferredSigner: 'trusted' }, versions: {
    a: version(1, 21), b: version(2, 28), c: { ...version(3), releaseChannels: ['Beta'] },
    d: { ...version(4), antiFeatures: { KnownVuln: {} } },
    e: { ...version(5), manifest: { ...version(5).manifest, signer: { sha256: ['other'] } } },
  } });
  assert.deepEqual(versions.map((item) => item.manifest.versionCode), [2, 1]);
  assert.equal(compatibleVersion(versions, 25, ['arm64-v8a'])?.manifest.versionCode, 1);
  assert.equal(compatibleVersion(versions, 35, ['arm64-v8a'])?.manifest.versionCode, 2);
  assert.equal(compatibleVersion(versions, 35, ['x86_64']), undefined);
  assert.equal(compatibleVersion(versions, 19, ['arm64-v8a']), undefined);
});

test('install APIs validate payloads and devices and resolve catalog checksums only on the server', async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(deviceService, 'getDevices', async () => [{ serial: 'tablet:5555', state: 'device', model: 'Tablet', product: '', transportId: '1' }]);
  const install = mock.method(remoteApkService, 'install', async () => ({ success: false, action: 'install', message: 'Installation failed' }));
  const resolve = mock.method(appCatalogService, 'resolve', async () => ({ url: 'https://f-droid.org/repo/app.apk', sha256: 'a'.repeat(64), size: 42 }));
  const search = mock.method(appCatalogService, 'search', async () => ({ apps: [], total: 0, categories: [], page: 2, pageSize: 24, updatedAt: 1 }));
  const server = createServer(createApp());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const post = (route: string, body: unknown) => fetch(`${base}/devices/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await post('tablet:5555/apps/install-url', { url: 'https://example.org/app.apk' });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).data.success, false);
  assert.deepEqual(install.mock.calls[0].arguments, ['tablet:5555', 'https://example.org/app.apk']);
  for (const body of [{}, { url: 'file:///etc/passwd' }, { url: 'https://user:pass@example.org/a.apk' }]) assert.equal((await post('tablet:5555/apps/install-url', body)).status, 400);
  assert.equal((await post('missing/apps/install-url', { url: 'https://example.org/app.apk' })).status, 404);
  assert.equal((await post('tablet:5555/apps/install-catalog', { packageName: 'org.example', sha256: 'untrusted' })).status, 200);
  assert.deepEqual(resolve.mock.calls[0].arguments, ['tablet:5555', 'org.example']);
  assert.deepEqual(install.mock.calls[1].arguments, ['tablet:5555', 'https://f-droid.org/repo/app.apk', 'a'.repeat(64)]);
  assert.equal((await post('tablet:5555/apps/install-catalog', { packageName: '../bad' })).status, 400);
  assert.equal((await fetch(`${base}/app-catalog?q=browser&category=Internet&page=2`)).status, 200);
  assert.deepEqual(search.mock.calls[0].arguments, ['browser', 'Internet', 2]);
  assert.equal((await fetch(`${base}/app-catalog?page=-1`)).status, 400);
});
