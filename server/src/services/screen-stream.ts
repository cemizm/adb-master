import { EventEmitter } from 'events';
import { ChildProcess } from 'child_process';
import { access } from 'fs/promises';
import { randomInt } from 'crypto';
import { createConnection, Socket } from 'net';
import path from 'path';
import { adbService } from './adb.service';
import { ScrcpyProtocol } from './scrcpy-protocol';
import { ScrollEvent, serializeScrollEvent } from './scrcpy-control';

const { version: SCRCPY_VERSION } = require('../../scrcpy-server.json') as { version: string };
const SERVER_PATH = path.resolve(__dirname, '../../vendor/scrcpy-server.jar');
const activeStreams = new Set<ScreenStream>();

export async function stopScreenStreams(): Promise<void> {
  await Promise.all([...activeStreams].map((stream) => stream.stop()));
}

export interface ScreenStreamOptions {
  fps: number;
  bitRate: number;
  maxSize: number;
}

/** One scrcpy video session. ADB pairing remains owned by the existing ADB server. */
export class ScreenStream extends EventEmitter {
  private proc: ChildProcess | null = null;
  private socket: Socket | null = null;
  private controlSocket: Socket | null = null;
  private running = false;
  private serial = '';
  private port: number | null = null;
  private serverLog = '';
  private startupTimer: NodeJS.Timeout | undefined;

  async start(serial: string, options: ScreenStreamOptions): Promise<void> {
    if (this.running) return;
    this.running = true;
    activeStreams.add(this);
    this.serial = serial;
    const id = randomInt(1, 0x7fffffff).toString(16).padStart(8, '0');
    const remotePath = `/data/local/tmp/adb-master-scrcpy-${id}.jar`;
    try {
      await access(SERVER_PATH);
      await this.execute(['push', SERVER_PATH, remotePath]);
      if (!this.running) return;
      const dimensions = await this.execute(['shell', 'wm', 'size']);
      const sizes = [...dimensions.matchAll(/(\d+)x(\d+)/g)];
      if (!sizes.length) throw new Error('Cannot determine device screen size');
      const size = sizes[sizes.length - 1];
      const sourceWidth = Number(size[1]);
      const sourceHeight = Number(size[2]);
      if (!this.running) return;
      this.port = Number(
        (await this.execute(['forward', 'tcp:0', `localabstract:scrcpy_${id}`])).trim(),
      );
      if (!Number.isInteger(this.port) || this.port < 1 || this.port > 65535) {
        this.port = null;
        throw new Error('ADB did not allocate a scrcpy video port');
      }
      if (!this.running) {
        await this.removeForward();
        return;
      }
      this.proc = adbService.spawnProcess(serial, [
        'shell',
        `CLASSPATH=${remotePath}`,
        'app_process',
        '/',
        'com.genymobile.scrcpy.Server',
        SCRCPY_VERSION,
        `scid=${id}`,
        'log_level=warn',
        'audio=false',
        'control=true',
        'tunnel_forward=true',
        'send_device_meta=false',
        'send_dummy_byte=true',
        'send_codec_meta=true',
        'send_frame_meta=true',
        'video_codec=h264',
        'video_codec_options=profile=1,level=2048',
        `max_size=${options.maxSize}`,
        `max_fps=${options.fps}`,
        `video_bit_rate=${options.bitRate}`,
        'power_on=false',
        'clipboard_autosync=false',
      ]);
      const appendLog = (data: Buffer) => {
        this.serverLog = (this.serverLog + data.toString()).slice(-4096);
      };
      this.proc.stdout?.on('data', appendLog);
      this.proc.stderr?.on('data', appendLog);
      this.proc.once('error', (error) => this.fail(error));
      this.proc.once('close', () => this.fail(new Error('scrcpy screen stream ended')));
      this.startupTimer = setTimeout(
        () => this.fail(new Error('scrcpy video startup timed out')),
        15000,
      );

      const protocol = new ScrcpyProtocol();
      protocol.on('metadata', (metadata) => {
        clearTimeout(this.startupTimer);
        this.emit('metadata', { ...metadata, sourceWidth, sourceHeight });
      });
      protocol.on('packet', (packet, metadata) => this.emit('frame', packet, metadata));
      const receive = (chunk: Buffer) => {
        try {
          protocol.push(chunk);
        } catch (error) {
          this.fail(error as Error);
        }
      };
      const connection = await this.connectVideo(this.port);
      if (!this.running) {
        connection.socket.destroy();
        return;
      }
      this.socket = connection.socket;
      this.socket.on('data', receive);
      this.socket.on('error', (error) => this.fail(error));
      this.socket.on('close', () => this.fail(new Error('scrcpy video connection closed')));
      // With audio disabled, the second connection to the same forward is control.
      // Open it after the video's dummy byte, before the server sends video metadata.
      const control = createConnection({ host: '127.0.0.1', port: this.port });
      this.controlSocket = control;
      control.setNoDelay(true);
      control.on('error', (error) => this.fail(error));
      control.on('close', () => this.fail(new Error('scrcpy control connection closed')));
      control.resume();
      await new Promise<void>((resolve, reject) => {
        control.once('connect', resolve);
        control.once('error', reject);
        control.once('close', () => reject(new Error('scrcpy control connection closed')));
      });
      if (!this.running) return;
      receive(connection.first);
      connection.socket.resume();
    } catch (error) {
      this.fail(error as Error);
    } finally {
      if (!this.running) {
        await adbService
          .executeForDevice(serial, ['shell', 'rm', '-f', remotePath])
          .catch(() => {});
      }
    }
  }

  scroll(event: ScrollEvent): void {
    if (!this.running || this.controlSocket?.readyState !== 'open') {
      throw new Error('scrcpy control channel is not ready');
    }
    this.controlSocket.write(serializeScrollEvent(event));
  }

  private async execute(args: string[]): Promise<string> {
    const result = await adbService.executeForDevice(this.serial, args, 15000);
    if (result.exitCode !== 0)
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'ADB command failed');
    return result.stdout;
  }

  private async connectVideo(port: number): Promise<{ socket: Socket; first: Buffer }> {
    for (let attempt = 0; attempt < 80 && this.running; attempt++) {
      const connected = await new Promise<{ socket: Socket; first: Buffer } | null>((resolve) => {
        const socket = createConnection({ host: '127.0.0.1', port });
        const failed = () => {
          socket.destroy();
          resolve(null);
        };
        socket.setTimeout(500, failed);
        socket.once('error', failed);
        socket.once('close', () => resolve(null));
        socket.once('data', (first) => {
          socket.setTimeout(0);
          socket.removeListener('error', failed);
          socket.pause();
          resolve({ socket, first });
        });
      });
      if (connected) return connected;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Cannot connect to scrcpy video server');
  }

  private fail(error: Error): void {
    if (!this.running) return;
    const message = this.serverLog.trim();
    void this.stop();
    this.emit('error', new Error(message ? `${error.message}: ${message}` : error.message));
  }

  private async removeForward(): Promise<void> {
    const port = this.port;
    this.port = null;
    if (port !== null) {
      await adbService
        .executeForDevice(this.serial, ['forward', '--remove', `tcp:${port}`])
        .catch(() => {});
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    activeStreams.delete(this);
    clearTimeout(this.startupTimer);
    this.socket?.destroy();
    this.socket = null;
    this.controlSocket?.destroy();
    this.controlSocket = null;
    this.proc?.kill('SIGTERM');
    this.proc = null;
    await this.removeForward();
  }
}
