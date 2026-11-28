import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScrcpyProtocol } from '../src/services/scrcpy-protocol';

function header(width = 800, height = 1280) {
  const data = Buffer.alloc(13);
  data.write('h264', 1);
  data.writeUInt32BE(width, 5);
  data.writeUInt32BE(height, 9);
  return data;
}

function packet(flags: bigint, data: Buffer) {
  const metadata = Buffer.alloc(12);
  metadata.writeBigUInt64BE(flags);
  metadata.writeUInt32BE(data.length, 8);
  return Buffer.concat([metadata, data]);
}

test('handles every TCP boundary and preserves codec configuration, keyframe and PTS', () => {
  const configuration = Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0, 0x28]);
  const frame = Buffer.from([0, 0, 0, 1, 0x65, 1, 2, 3]);
  const wire = Buffer.concat([
    header(),
    packet(1n << 63n, configuration),
    packet((1n << 62n) | 123456n, frame),
  ]);
  for (let split = 1; split < wire.length; split++) {
    const parser = new ScrcpyProtocol();
    const dimensions: unknown[] = [];
    const packets: unknown[] = [];
    parser.on('metadata', (data) => dimensions.push(data));
    parser.on('packet', (data, metadata) => packets.push({ data, metadata }));
    parser.push(wire.subarray(0, split));
    parser.push(wire.subarray(split));
    assert.deepEqual(dimensions, [{ width: 800, height: 1280 }]);
    assert.deepEqual(packets, [
      { data: configuration, metadata: { configuration: true, keyframe: false, pts: 0 } },
      { data: frame, metadata: { configuration: false, keyframe: true, pts: 123456 } },
    ]);
  }
});

test('accepts one byte at a time and multiple complete frames in a single chunk', () => {
  const parser = new ScrcpyProtocol();
  let frames = 0;
  parser.on('packet', () => frames++);
  const wire = Buffer.concat([
    header(),
    packet(1n, Buffer.from([1])),
    packet(2n, Buffer.from([2])),
  ]);
  for (const byte of wire) parser.push(Buffer.from([byte]));
  assert.equal(frames, 2);
});

test('rejects wrong codecs, invalid dimensions and oversized packets before buffering their payload', () => {
  const wrongCodec = header();
  wrongCodec.write('h265', 1);
  assert.throws(() => new ScrcpyProtocol().push(wrongCodec), /H.264/);
  assert.throws(() => new ScrcpyProtocol().push(header(0)), /dimensions/);
  const oversized = Buffer.alloc(12);
  oversized.writeUInt32BE(9 * 1024 * 1024, 8);
  assert.throws(
    () => new ScrcpyProtocol().push(Buffer.concat([header(), oversized])),
    /packet size/,
  );
});
