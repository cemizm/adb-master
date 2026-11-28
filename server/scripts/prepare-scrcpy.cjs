const { createHash } = require('node:crypto');
const { mkdir, readFile, writeFile, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const manifest = require('../scrcpy-server.json');

async function prepare() {
  const directory = path.resolve(__dirname, '../vendor');
  const target = path.join(directory, 'scrcpy-server.jar');
  const digest = data => createHash('sha256').update(data).digest('hex');
  try {
    if (digest(await readFile(target)) === manifest.sha256) return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const response = await fetch(manifest.url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`scrcpy download failed: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (digest(data) !== manifest.sha256) throw new Error('scrcpy server checksum mismatch');
  await mkdir(directory, { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, data);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`Prepared scrcpy server ${manifest.version}`);
}

prepare().catch(error => { console.error(error.message); process.exitCode = 1; });
