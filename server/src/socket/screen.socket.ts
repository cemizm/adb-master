import { Namespace } from 'socket.io';
import { z } from 'zod';
import { serialParam } from '../validators/device.validator';
import { logger } from '../utils/logger';
import { inputService } from '../services/input.service';
import { ScreenStream } from '../services/screen-stream';

export function setupScreenSocket(nsp: Namespace): void {
  nsp.on('connection', (socket) => {
    logger.info(`Screen socket connected: ${socket.id}`);
    let currentStream: ScreenStream | null = null;
    let currentRequestId: number | undefined;
    let generation = 0;
    const stopStream = () => {
      generation++;
      const previous = currentStream;
      currentStream = null;
      currentRequestId = undefined;
      return previous?.stop();
    };

    const startSchema = z.object({
      serial: serialParam.shape.serial,
      requestId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
      fps: z.number().int().min(1).max(60).default(30),
      bitRate: z.number().int().min(500000).max(16000000).default(4000000),
      maxSize: z.number().int().min(320).max(2560).default(1280),
    });

    socket.on('screen:start', async (data: unknown) => {
      const parsed = startSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit('screen:error', { message: 'Invalid screen stream options' });
        return;
      }
      const stopped = stopStream();
      const request = generation;
      await stopped;
      if (request !== generation || !socket.connected) return;
      const stream = new ScreenStream();
      currentStream = stream;
      currentRequestId = parsed.data.requestId;
      stream.on('metadata', (metadata) => {
        if (currentStream === stream)
          socket.emit('screen:metadata', { ...metadata, requestId: parsed.data.requestId });
      });
      stream.on('frame', (buffer: Buffer, metadata) => {
        // H.264 interframes depend on earlier frames: never use volatile.emit here.
        if (currentStream === stream)
          socket.emit('screen:frame', buffer, { ...metadata, requestId: parsed.data.requestId });
      });
      stream.on('error', (error: Error) => {
        if (currentStream !== stream) return;
        logger.warn(`scrcpy stream failed for ${parsed.data.serial}: ${error.message}`);
        socket.emit('screen:error', { message: error.message, requestId: parsed.data.requestId });
        void stopStream();
      });
      await stream.start(parsed.data.serial, parsed.data);
    });

    const scrollSchema = z.object({
      requestId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      x: z.number().int().min(0),
      y: z.number().int().min(0),
      videoWidth: z.number().int().min(1).max(16384),
      videoHeight: z.number().int().min(1).max(16384),
      hScroll: z.number().finite().min(-16).max(16),
      vScroll: z.number().finite().min(-16).max(16),
    }).refine((data) => data.x < data.videoWidth && data.y < data.videoHeight);

    socket.on('input:scroll', (data: unknown) => {
      const parsed = scrollSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit('input:error', { message: 'Invalid scroll event' });
        return;
      }
      // Ignore events still in flight from a stopped/replaced stream.
      if (!currentStream || parsed.data.requestId !== currentRequestId) return;
      try {
        currentStream.scroll(parsed.data);
      } catch (error) {
        socket.emit('input:error', { message: (error as Error).message });
      }
    });

    // Input via socket — lower latency than REST for interactive use.
    // `false` means the device accepted the command but injection did not take
    // effect; a thrown error carries an actionable message (e.g. the Xiaomi
    // "USB debugging (Security settings)" hint). Surface both so interactive
    // input never fails silently.
    const reportInput = (ok: boolean) => {
      if (!ok) {
        socket.emit('input:error', {
          message:
            'The device did not accept the input event. Check that input ' +
            'injection is permitted for this device.',
        });
      }
    };

    socket.on('input:tap', async (data: { serial: string; x: number; y: number }) => {
      try {
        reportInput(await inputService.sendTap(data.serial, data.x, data.y));
      } catch (err: any) {
        socket.emit('input:error', { message: err.message });
      }
    });

    socket.on(
      'input:longtap',
      async (data: { serial: string; x: number; y: number; duration: number }) => {
        try {
          reportInput(await inputService.sendLongTap(data.serial, data.x, data.y, data.duration));
        } catch (err: any) {
          socket.emit('input:error', { message: err.message });
        }
      },
    );

    socket.on(
      'input:swipe',
      async (data: {
        serial: string;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        duration?: number;
      }) => {
        try {
          reportInput(
            await inputService.sendSwipe(
              data.serial,
              data.x1,
              data.y1,
              data.x2,
              data.y2,
              data.duration,
            ),
          );
        } catch (err: any) {
          socket.emit('input:error', { message: err.message });
        }
      },
    );

    socket.on('input:keyevent', async (data: { serial: string; keycode: number }) => {
      try {
        reportInput(await inputService.sendKeyEvent(data.serial, data.keycode));
      } catch (err: any) {
        socket.emit('input:error', { message: err.message });
      }
    });

    socket.on('input:text', async (data: { serial: string; text: string }) => {
      try {
        reportInput(await inputService.sendText(data.serial, data.text));
      } catch (err: any) {
        socket.emit('input:error', { message: err.message });
      }
    });

    socket.on('screen:stop', () => {
      stopStream();
    });

    socket.on('disconnect', () => {
      logger.info(`Screen socket disconnected: ${socket.id}`);
      stopStream();
    });
  });
}
