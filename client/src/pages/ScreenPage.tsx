import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { screenSocket } from '../socket/socket-client';
import { Button } from '../components/common/Button';
import { showToast } from '../components/common/Toast';
import { createScreenDecoder, ScreenPacketMetadata } from '../screen/decoder';
import { toDeviceCoordinates } from '../screen/coordinates';
import { attachWheelScroll } from '../screen/wheel';
import './ScreenPage.css';

const FPS_OPTIONS = [5, 15, 30, 60];
const BIT_RATE_OPTIONS = [2, 4, 8];
const SIZE_OPTIONS =
  typeof globalThis.VideoDecoder !== 'undefined' ? [720, 1280, 1920] : [720, 1280, 1600];
const KEY_BAR = [
  { labelKey: 'input.back', code: 4 },
  { labelKey: 'input.home', code: 3 },
  { labelKey: 'input.recents', code: 187 },
  { labelKey: 'input.volUp', code: 24 },
  { labelKey: 'input.volDown', code: 25 },
];
interface StreamSession {
  id: number;
  fps: number;
  bitRate: number;
  maxSize: number;
}
interface PointerState {
  clientX: number;
  clientY: number;
  deviceX: number;
  deviceY: number;
  time: number;
}

export const ScreenPage: React.FC = () => {
  const { t } = useTranslation();
  const { serial } = useParams<{ serial: string }>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceSize = useRef({ width: 0, height: 0 });
  const pointerDownRef = useRef<PointerState | null>(null);
  const nextSession = useRef(0);
  const activeRequestId = useRef(0);
  const [session, setSession] = useState<StreamSession | null>(null);
  const [fps, setFps] = useState(30);
  const [bitRate, setBitRate] = useState(4);
  const [maxSize, setMaxSize] = useState(1280);
  const [frameCount, setFrameCount] = useState(0);
  const [actualFps, setActualFps] = useState(0);
  const streaming = session !== null;
  const hasFrame = frameCount > 0;

  useEffect(() => {
    if (!session || !hasFrame || !canvasRef.current) return;
    return attachWheelScroll(canvasRef.current, (event) => {
      if (screenSocket.connected && activeRequestId.current) {
        screenSocket.emit('input:scroll', { ...event, requestId: activeRequestId.current });
      }
    });
  }, [serial, session, hasFrame]);

  useEffect(() => {
    if (!session || !serial || !canvasRef.current) return;
    // A device switch also needs a fresh wire ID to reject the previous tablet's packets.
    const requestId = ++nextSession.current;
    activeRequestId.current = requestId;
    let active = true;
    let decoder: Awaited<ReturnType<typeof createScreenDecoder>> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let firstFrameTimer: ReturnType<typeof setTimeout> | undefined;
    let pending = Promise.resolve();
    let queued = 0;
    let submitted = 0;
    setFrameCount(0);
    setActualFps(0);
    sourceSize.current = { width: 0, height: 0 };
    pointerDownRef.current = null;
    const fail = (error: { message: string; requestId?: number }) => {
      if (!active) return;
      if (error.requestId !== undefined && error.requestId !== requestId) return;
      active = false;
      showToast(error.message, 'error');
      setFrameCount(0);
      setSession(null);
    };
    const metadata = (data: { sourceWidth: number; sourceHeight: number; requestId: number }) => {
      if (data.requestId !== requestId) return;
      sourceSize.current = { width: data.sourceWidth, height: data.sourceHeight };
    };
    const frame = (data: ArrayBuffer, info: ScreenPacketMetadata) => {
      if (!active || !decoder) return;
      if (info.requestId !== requestId) return;
      // H.264 packets cannot be discarded individually without breaking decoding.
      if (!info.configuration) submitted++;
      if (++queued > 90 || submitted - decoder.framesProcessed > 90) {
        fail({ message: t('screen.decoderSlow') });
        return;
      }
      pending = pending
        .then(async () => {
          if (active) await decoder!.write(data, info);
        })
        .catch((error) => fail(error))
        .finally(() => {
          queued--;
        });
    };
    const start = () => {
      screenSocket.emit('screen:start', {
        serial,
        requestId,
        fps: session.fps,
        bitRate: session.bitRate * 1000000,
        maxSize: session.maxSize,
      });
      firstFrameTimer = setTimeout(() => {
        if (!decoder?.framesRendered) fail({ message: t('screen.noVideo') });
      }, 15000);
    };
    const inputError = (error: { message: string }) => showToast(error.message, 'error');
    const disconnected = () => fail({ message: t('screen.disconnected') });
    screenSocket.on('screen:metadata', metadata);
    screenSocket.on('screen:frame', frame);
    screenSocket.on('screen:error', fail);
    screenSocket.on('input:error', inputError);
    screenSocket.on('disconnect', disconnected);
    screenSocket.on('connect_error', fail);
    void createScreenDecoder(canvasRef.current, fail)
      .then((created) => {
        if (!active) {
          created.dispose();
          return;
        }
        decoder = created;
        let previousCount = 0;
        let previousTime = performance.now();
        timer = setInterval(() => {
          const count = decoder!.framesRendered;
          if (count) clearTimeout(firstFrameTimer);
          setFrameCount(count);
          const now = performance.now();
          if (now - previousTime >= 1000) {
            setActualFps(Math.round(((count - previousCount) * 1000) / (now - previousTime)));
            previousCount = count;
            previousTime = now;
          }
        }, 100);
        if (screenSocket.connected) start();
        else {
          screenSocket.once('connect', start);
          screenSocket.connect();
        }
      })
      .catch(fail);
    return () => {
      active = false;
      activeRequestId.current = 0;
      clearInterval(timer);
      clearTimeout(firstFrameTimer);
      screenSocket.off('connect', start);
      screenSocket.off('screen:metadata', metadata);
      screenSocket.off('screen:frame', frame);
      screenSocket.off('screen:error', fail);
      screenSocket.off('input:error', inputError);
      screenSocket.off('disconnect', disconnected);
      screenSocket.off('connect_error', fail);
      screenSocket.emit('screen:stop');
      decoder?.dispose();
    };
  }, [serial, session, t]);

  const handleStart = () => setSession({ id: ++nextSession.current, fps, bitRate, maxSize });
  const handleStop = () => {
    setSession(null);
    setFrameCount(0);
  };
  const restartStream = (options: Partial<StreamSession>) => {
    if (session) setSession({ ...session, ...options, id: ++nextSession.current });
  };
  const toDeviceCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    return toDeviceCoordinates(
      { x: clientX, y: clientY },
      canvas.getBoundingClientRect(),
      canvas,
      sourceSize.current,
    );
  };

  const SPECIAL_KEYS: Record<string, number> = {
    Backspace: 67,
    Enter: 66,
    Tab: 61,
    Delete: 112,
    Escape: 111,
    ArrowLeft: 21,
    ArrowRight: 22,
    ArrowUp: 19,
    ArrowDown: 20,
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!serial || !streaming) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // let browser shortcuts through
    e.preventDefault();
    if (SPECIAL_KEYS[e.key] !== undefined) {
      screenSocket.emit('input:keyevent', { serial, keycode: SPECIAL_KEYS[e.key] });
    } else if (e.key.length === 1) {
      screenSocket.emit('input:text', { serial, text: e.key });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!serial || !streaming) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus(); // grab keyboard focus so keydown events work immediately
    const { x, y } = toDeviceCoords(e.clientX, e.clientY);
    pointerDownRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      deviceX: x,
      deviceY: y,
      time: Date.now(),
    };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!serial || !streaming || !pointerDownRef.current) return;
    const down = pointerDownRef.current;
    pointerDownRef.current = null;

    const dClient = Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY);
    const duration = Date.now() - down.time;

    if (dClient < 8 && duration >= 300) {
      screenSocket.emit('input:longtap', { serial, x: down.deviceX, y: down.deviceY, duration });
    } else if (dClient < 8) {
      screenSocket.emit('input:tap', { serial, x: down.deviceX, y: down.deviceY });
    } else {
      const { x: x2, y: y2 } = toDeviceCoords(e.clientX, e.clientY);
      screenSocket.emit('input:swipe', {
        serial,
        x1: down.deviceX,
        y1: down.deviceY,
        x2,
        y2,
        duration,
      });
    }
  };

  const handlePointerCancel = () => {
    pointerDownRef.current = null;
  };

  const handleKeyEvent = (code: number) => {
    if (!serial) return;
    screenSocket.emit('input:keyevent', { serial, keycode: code });
  };

  return (
    <div className="page screen-page">
      <h2 className="page-title">{t('screen.title')}</h2>
      <div className="screen-toolbar">
        <div className="screen-fps-group">
          <span className="screen-fps-label">{t('screen.fps')}:</span>
          {FPS_OPTIONS.map((value) => (
            <button
              key={value}
              className={`screen-fps-btn${fps === value ? ' active' : ''}`}
              onClick={() => {
                setFps(value);
                restartStream({ fps: value });
              }}
            >
              {value}
            </button>
          ))}
        </div>
        <div className="screen-fps-group">
          <span className="screen-fps-label">{t('screen.bitRate')}:</span>
          {BIT_RATE_OPTIONS.map((value) => (
            <button
              key={value}
              className={`screen-fps-btn${bitRate === value ? ' active' : ''}`}
              onClick={() => {
                setBitRate(value);
                restartStream({ bitRate: value });
              }}
            >
              {value} Mbit/s
            </button>
          ))}
        </div>
        <div className="screen-fps-group">
          <span className="screen-fps-label">{t('screen.maxSize')}:</span>
          {SIZE_OPTIONS.map((value) => (
            <button
              key={value}
              className={`screen-fps-btn${maxSize === value ? ' active' : ''}`}
              onClick={() => {
                setMaxSize(value);
                restartStream({ maxSize: value });
              }}
            >
              {value}px
            </button>
          ))}
        </div>
        <div className="screen-actions">
          {!streaming ? (
            <Button onClick={handleStart}>{t('screen.start')}</Button>
          ) : (
            <Button variant="danger" onClick={handleStop}>
              {t('screen.stop')}
            </Button>
          )}
        </div>
        {streaming && (
          <div className="screen-stats">
            <span className="screen-stat mono">
              {frameCount} {t('screen.frames')}
            </span>
            <span className="screen-stat mono">{actualFps} fps</span>
          </div>
        )}
      </div>
      <div className="screen-canvas-wrapper">
        {frameCount === 0 && (
          <div className="screen-placeholder">
            {streaming ? t('screen.waiting') : t('screen.placeholder')}
          </div>
        )}
        <canvas
          key={`${serial}:${session?.id ?? 0}`}
          ref={canvasRef}
          className={`screen-canvas${streaming ? ' interactive' : ''}`}
          style={{ display: frameCount > 0 ? 'block' : 'none' }}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleKeyDown}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      <div className="screen-keybar">
        {KEY_BAR.map(({ labelKey, code }) => (
          <button
            key={code}
            className="screen-key-btn"
            onClick={() => handleKeyEvent(code)}
            disabled={!serial}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
};
