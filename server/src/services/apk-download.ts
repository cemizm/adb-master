import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import ipaddr from 'ipaddr.js';
import { AppError } from '../middleware/error-handler';

export function downloadUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new AppError(400, 'Enter a valid HTTPS download URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new AppError(400, 'Use a public HTTPS download URL without credentials or a fragment');
  }
  return url;
}

export function isPublicAddress(address: string): boolean {
  try { return ipaddr.process(address).range() === 'unicast'; } catch { return false; }
}

/** Pin the validated DNS result to the connection, including every redirect. */
async function openDownload(value: string, signal: AbortSignal, redirects = 0): Promise<import('node:http').IncomingMessage> {
  const url = downloadUrl(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new AppError(400, 'Downloads must use a public Internet address');
  }
  const address = addresses[0];
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const request = https.get(url, {
      signal,
      agent: false,
      family: address.family,
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
      headers: { 'User-Agent': 'ADB-Master/1.0', 'Accept-Encoding': 'identity' },
    }, resolve);
    request.on('error', reject);
  });
  if ([301, 302, 303, 307, 308].includes(response.statusCode || 0)) {
    response.destroy();
    if (!response.headers.location || redirects >= 5) throw new AppError(502, 'Too many download redirects');
    return openDownload(new URL(response.headers.location, url).href, signal, redirects + 1);
  }
  if (response.statusCode !== 200) {
    response.destroy();
    throw new AppError(502, `Download server returned HTTP ${response.statusCode}`);
  }
  return response;
}

/** Stream to disk with a hard byte limit; never buffer a whole APK in memory. */
export async function downloadFile(url: string, destination: string, maxBytes: number, expectedSha256?: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5 * 60 * 1000);
  timer.unref();
  let response: import('node:http').IncomingMessage | undefined;
  try {
    response = await openDownload(url, controller.signal);
    if (Number(response.headers['content-length']) > maxBytes) throw new AppError(413, 'Download exceeds the size limit');
    const hash = createHash('sha256');
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maxBytes) return callback(new AppError(413, 'Download exceeds the size limit'));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(response, limit, createWriteStream(destination, { mode: 0o600 }));
    if (!size) throw new AppError(422, 'The downloaded file is empty');
    if (expectedSha256 && hash.digest('hex') !== expectedSha256.toLowerCase()) {
      throw new AppError(422, 'Downloaded file does not match the F-Droid checksum');
    }
  } finally {
    clearTimeout(timer);
    response?.destroy();
  }
}
