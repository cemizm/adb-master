import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeScrollEvent } from '../src/services/scrcpy-control';

test('encodes fractional scrolling and both signed scroll limits for scrcpy 3.3.4', () => {
  const position = { x: 0, y: 0, videoWidth: 1280, videoHeight: 800 };
  const small = serializeScrollEvent({ ...position, hScroll: 0.125, vScroll: -0.25 });
  assert.equal(small.readInt16BE(13), 256);
  assert.equal(small.readInt16BE(15), -512);
  const limits = serializeScrollEvent({ ...position, hScroll: 16, vScroll: -16 });
  assert.equal(limits.readInt16BE(13), 32767);
  assert.equal(limits.readInt16BE(15), -32768);
});
