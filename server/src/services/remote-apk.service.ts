import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../middleware/error-handler';
import { downloadFile } from './apk-download';
import { appService } from './app.service';

export class RemoteApkService {
  constructor(private readonly download = downloadFile) {}

  async install(serial: string, url: string, sha256?: string) {
    await mkdir(config.uploadDir, { recursive: true });
    const directory = await mkdtemp(path.join(config.uploadDir, 'remote-'));
    const apk = path.join(directory, 'app.apk');
    try {
      await this.download(url, apk, config.maxApkSize, sha256);
      const file = await open(apk, 'r');
      const header = Buffer.alloc(4);
      try { await file.read(header, 0, 4, 0); } finally { await file.close(); }
      if (!header.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
        throw new AppError(422, 'The URL did not return an APK. Use the direct APK download link, not a website or store page.');
      }
      return await appService.installApp(serial, apk);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export const remoteApkService = new RemoteApkService();
