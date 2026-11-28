import type { ScrcpyVideoDecoder } from '@yume-chan/scrcpy-decoder-tinyh264';
import { ScrcpyVideoCodecId } from '@yume-chan/scrcpy';

export interface ScreenPacketMetadata {
  requestId: number;
  configuration: boolean;
  keyframe: boolean;
  pts: number;
}

export async function createScreenDecoder(
  canvas: HTMLCanvasElement,
  onError: (error: Error) => void,
) {
  let decoder: ScrcpyVideoDecoder;
  if (typeof globalThis.VideoDecoder !== 'undefined') {
    const { WebCodecsVideoDecoder, BitmapVideoFrameRenderer } = await import(
      '@yume-chan/scrcpy-decoder-webcodecs'
    );
    decoder = new WebCodecsVideoDecoder({
      codec: ScrcpyVideoCodecId.H264,
      renderer: new BitmapVideoFrameRenderer(canvas),
    });
  } else {
    // WebCodecs requires HTTPS/localhost. The worker decoder also supports LAN HTTP.
    const { TinyH264Decoder } = await import('@yume-chan/scrcpy-decoder-tinyh264');
    decoder = new TinyH264Decoder({ canvas });
  }
  const writer = decoder.writable.getWriter();
  let disposed = false;
  // Decoder errors can occur asynchronously, before the next packet is written.
  void writer.closed.catch((error) => {
    if (!disposed) onError(error);
  });
  return {
    get framesRendered() {
      return decoder.framesRendered;
    },
    get framesProcessed() {
      return decoder.framesRendered + decoder.framesSkipped;
    },
    async write(data: ArrayBuffer, metadata: ScreenPacketMetadata) {
      const bytes = new Uint8Array(data);
      if (metadata.configuration) {
        await writer.write({ type: 'configuration', data: bytes });
      } else {
        await writer.write({
          type: 'data',
          data: bytes,
          keyframe: metadata.keyframe,
          pts: BigInt(metadata.pts),
        });
      }
    },
    dispose() {
      disposed = true;
      // A worker may still be initializing its first configuration packet.
      // Finish aborting the in-flight write before releasing that decoder.
      void writer
        .abort()
        .catch(() => {})
        .finally(() => decoder.dispose());
    },
  };
}
