import { EventEmitter } from 'events';

const MAX_PACKET_SIZE = 8 * 1024 * 1024;
const CONFIG_FLAG = 1n << 63n;
const KEY_FRAME_FLAG = 1n << 62n;
const PTS_MASK = KEY_FRAME_FLAG - 1n;

export interface ScreenPacketMetadata {
  configuration: boolean;
  keyframe: boolean;
  pts: number;
}

/** The pinned scrcpy server sends a dummy byte, codec/size, then framed Annex B H.264. */
export class ScrcpyProtocol extends EventEmitter {
  private buffer: Buffer = Buffer.alloc(0);
  private initialized = false;

  push(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!this.initialized) {
      if (this.buffer.length < 13) return;
      if (this.buffer[0] !== 0 || this.buffer.toString('ascii', 1, 5) !== 'h264') {
        throw new Error('scrcpy did not provide an H.264 video stream');
      }
      const width = this.buffer.readUInt32BE(5);
      const height = this.buffer.readUInt32BE(9);
      if (!width || !height || width > 16384 || height > 16384) {
        throw new Error('Invalid scrcpy video dimensions');
      }
      this.buffer = this.buffer.subarray(13);
      this.initialized = true;
      this.emit('metadata', { width, height });
    }
    while (this.buffer.length >= 12) {
      const flags = this.buffer.readBigUInt64BE(0);
      const size = this.buffer.readUInt32BE(8);
      if (!size || size > MAX_PACKET_SIZE) throw new Error('Invalid scrcpy video packet size');
      if (this.buffer.length < 12 + size) return;
      const metadata: ScreenPacketMetadata = {
        configuration: (flags & CONFIG_FLAG) !== 0n,
        keyframe: (flags & KEY_FRAME_FLAG) !== 0n,
        pts: Number(flags & PTS_MASK),
      };
      const packet = Buffer.from(this.buffer.subarray(12, 12 + size));
      this.buffer = this.buffer.subarray(12 + size);
      this.emit('packet', packet, metadata);
    }
  }
}
