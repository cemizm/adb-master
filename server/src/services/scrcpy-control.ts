export interface ScrollEvent {
  x: number;
  y: number;
  videoWidth: number;
  videoHeight: number;
  hScroll: number;
  vScroll: number;
}

/** scrcpy 3.3.4 INJECT_SCROLL_EVENT: video position, signed fixed-point axes, buttons. */
export function serializeScrollEvent(event: ScrollEvent): Buffer {
  const message = Buffer.alloc(21);
  message[0] = 3;
  message.writeUInt32BE(event.x, 1);
  message.writeUInt32BE(event.y, 5);
  message.writeUInt16BE(event.videoWidth, 9);
  message.writeUInt16BE(event.videoHeight, 11);
  const axis = (value: number) => Math.max(-32768, Math.min(32767, Math.round(value * 2048)));
  message.writeInt16BE(axis(event.hScroll), 13);
  message.writeInt16BE(axis(event.vScroll), 15);
  // No mouse buttons are held while scrolling.
  return message;
}
