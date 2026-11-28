import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../middleware/error-handler';
import { downloadFile } from './apk-download';
import { verifyFdroidEntry } from './fdroid-signature';
import { adbService } from './adb.service';
import { CatalogApp, CatalogResult } from '../types/app';

const REPOSITORY = 'https://f-droid.org/repo';
const CACHE_DIRECTORY = path.join(os.homedir(), '.adb-master', 'fdroid');
const MAX_INDEX_AGE = 14 * 24 * 60 * 60 * 1000;

interface RepositoryVersion {
  file: { name: string; sha256: string; size: number };
  manifest: {
    versionName: string;
    versionCode: number;
    nativecode?: string[];
    usesSdk?: { minSdkVersion?: number; maxSdkVersion?: number };
    signer?: { sha256: string[] };
  };
  releaseChannels?: string[];
  antiFeatures?: Record<string, unknown>;
}

interface RepositoryApp {
  metadata: {
    name?: Record<string, string>;
    summary?: Record<string, string>;
    categories?: string[];
    preferredSigner?: string;
  };
  versions: Record<string, RepositoryVersion>;
}

interface CatalogRecord { app: CatalogApp; versions: RepositoryVersion[] }
interface Catalog { records: CatalogRecord[]; updatedAt: number }

function localized(values?: Record<string, string>): string {
  return values?.['en-US'] || values?.en || Object.values(values || {})[0] || '';
}

export function stableVersions(app: RepositoryApp): RepositoryVersion[] {
  return Object.values(app.versions).filter((version) =>
    !version.releaseChannels?.length && !version.antiFeatures?.KnownVuln &&
    (!app.metadata.preferredSigner || version.manifest.signer?.sha256.includes(app.metadata.preferredSigner)) &&
    /^\/[a-zA-Z0-9_.+-]+\.apk$/.test(version.file.name) && /^[a-f0-9]{64}$/.test(version.file.sha256)
  ).sort((a, b) => b.manifest.versionCode - a.manifest.versionCode);
}

export function compatibleVersion(versions: RepositoryVersion[], sdk: number, abis: string[]): RepositoryVersion | undefined {
  return versions.find(({ manifest }) =>
    (manifest.usesSdk?.minSdkVersion || 1) <= sdk &&
    (!manifest.usesSdk?.maxSdkVersion || manifest.usesSdk.maxSdkVersion >= sdk) &&
    (!manifest.nativecode?.length || manifest.nativecode.some((abi) => abis.includes(abi)))
  );
}

export class AppCatalogService {
  private catalog?: Catalog;
  private checkedAt = 0;
  private pending?: Promise<Catalog>;

  private async readIndex(entryJar: Buffer, indexPath: string): Promise<Catalog> {
    const entry = await verifyFdroidEntry(entryJar);
    const index = await readFile(indexPath);
    if (index.length !== entry.index.size || createHash('sha256').update(index).digest('hex') !== entry.index.sha256) {
      throw new Error('Invalid F-Droid index checksum');
    }
    const data = JSON.parse(index.toString('utf8')) as { packages: Record<string, RepositoryApp> };
    const records: CatalogRecord[] = [];
    for (const [packageName, item] of Object.entries(data.packages)) {
      const versions = stableVersions(item);
      if (!versions.length) continue;
      // Keep only the fields needed for browsing and choosing an APK, not descriptions/screenshots.
      const compactVersions = versions.map(({ file, manifest }) => ({ file, manifest: {
        versionCode: manifest.versionCode, versionName: manifest.versionName,
        nativecode: manifest.nativecode, usesSdk: manifest.usesSdk,
      } }));
      records.push({
        app: {
          packageName, name: localized(item.metadata.name) || packageName,
          summary: localized(item.metadata.summary), categories: item.metadata.categories || [],
          versionName: versions[0].manifest.versionName, sizeBytes: versions[0].file.size,
          url: `https://f-droid.org/packages/${encodeURIComponent(packageName)}/`,
        },
        versions: compactVersions,
      });
    }
    records.sort((a, b) => a.app.name.localeCompare(b.app.name));
    return { records, updatedAt: entry.timestamp };
  }

  private async refresh(): Promise<Catalog> {
    await mkdir(CACHE_DIRECTORY, { recursive: true });
    const directory = await mkdtemp(path.join(CACHE_DIRECTORY, 'update-'));
    const cachedIndex = path.join(CACHE_DIRECTORY, 'index-v2.json');
    const cachedEntry = path.join(CACHE_DIRECTORY, 'entry.jar');
    try {
      const entryPath = path.join(directory, 'entry.jar');
      await downloadFile(`${REPOSITORY}/entry.jar`, entryPath, 64 * 1024);
      const jar = await readFile(entryPath);
      const entry = await verifyFdroidEntry(jar);
      let catalog: Catalog;
      try {
        catalog = await this.readIndex(jar, cachedIndex);
      } catch {
        const indexPath = path.join(directory, 'index.json');
        await downloadFile(`${REPOSITORY}${entry.index.name}`, indexPath, entry.index.size, entry.index.sha256);
        catalog = await this.readIndex(jar, indexPath);
        await rename(indexPath, cachedIndex);
      }
      await rename(entryPath, cachedEntry);
      this.catalog = catalog;
      this.checkedAt = Date.now();
      return catalog;
    } catch (error) {
      if (this.catalog && Date.now() - this.catalog.updatedAt < MAX_INDEX_AGE) {
        this.checkedAt = Date.now() - 6 * 60 * 60 * 1000 + 5 * 60 * 1000;
        return this.catalog;
      }
      try {
        this.catalog = await this.readIndex(await readFile(cachedEntry), cachedIndex);
        this.checkedAt = Date.now() - 6 * 60 * 60 * 1000 + 5 * 60 * 1000;
        return this.catalog;
      } catch {
        throw new AppError(502, `Could not load the verified F-Droid catalog: ${(error as Error).message}`);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async load(): Promise<Catalog> {
    if (this.catalog && Date.now() - this.catalog.updatedAt < MAX_INDEX_AGE && Date.now() - this.checkedAt < 6 * 60 * 60 * 1000) return this.catalog;
    if (!this.pending) this.pending = this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  async search(query: string, category: string, page: number): Promise<CatalogResult> {
    const catalog = await this.load();
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = catalog.records.filter(({ app }) => {
      const text = `${app.name} ${app.packageName} ${app.summary} ${app.categories.join(' ')}`.toLowerCase();
      return (!category || app.categories.includes(category)) && terms.every((term) => text.includes(term));
    });
    return {
      apps: matches.slice((page - 1) * 24, page * 24).map(({ app }) => app),
      total: matches.length, page, pageSize: 24, updatedAt: catalog.updatedAt,
      categories: [...new Set(catalog.records.flatMap(({ app }) => app.categories))].sort(),
    };
  }

  async resolve(serial: string, packageName: string) {
    const catalog = await this.load();
    const record = catalog.records.find(({ app }) => app.packageName === packageName);
    if (!record) throw new AppError(404, 'App not found in the F-Droid catalog');
    const [sdkResult, abiResult] = await Promise.all([
      adbService.shell(serial, 'getprop ro.build.version.sdk'),
      adbService.shell(serial, 'getprop ro.product.cpu.abilist'),
    ]);
    const sdk = Number(sdkResult.stdout.trim());
    const abis = abiResult.stdout.trim().split(',').filter(Boolean);
    if (!Number.isInteger(sdk) || sdk < 1 || !abis.length) throw new AppError(422, 'Could not determine the tablet Android version and CPU architecture');
    const version = compatibleVersion(record.versions, sdk, abis);
    if (!version) throw new AppError(422, 'No compatible stable APK is available for this tablet in F-Droid');
    if (version.file.size > config.maxApkSize) throw new AppError(413, 'APK exceeds the 500 MB size limit');
    return { url: `${REPOSITORY}${version.file.name}`, sha256: version.file.sha256, size: version.file.size };
  }
}

export const appCatalogService = new AppCatalogService();
