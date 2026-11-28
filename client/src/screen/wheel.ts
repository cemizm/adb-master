export interface ScreenScroll {
  x: number;
  y: number;
  videoWidth: number;
  videoHeight: number;
  hScroll: number;
  vScroll: number;
}

/** Normalize mouse/trackpad deltas and coalesce them once per rendered browser frame. */
export function attachWheelScroll(canvas: HTMLCanvasElement, send: (event: ScreenScroll) => void) {
  let pending: ScreenScroll | undefined;
  let animationFrame: number | undefined;
  const clamp = (value: number) => Math.max(-16, Math.min(16, value));
  const wheel = (event: WheelEvent) => {
    // Preserve browser zoom shortcuts, including a trackpad pinch (Ctrl+wheel).
    if (event.ctrlKey || event.metaKey || (!event.deltaX && !event.deltaY)) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !canvas.width || !canvas.height) return;
    event.preventDefault();
    const unitX = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.width : 1;
    const unitY = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    const shiftHorizontal = event.shiftKey && !event.deltaX;
    const horizontal = shiftHorizontal ? event.deltaY * unitY : event.deltaX * unitX;
    const vertical = shiftHorizontal ? 0 : event.deltaY * unitY;
    pending = {
      x: Math.max(0, Math.min(canvas.width - 1, Math.round(((event.clientX - rect.left) * canvas.width) / rect.width))),
      y: Math.max(0, Math.min(canvas.height - 1, Math.round(((event.clientY - rect.top) * canvas.height) / rect.height))),
      videoWidth: canvas.width,
      videoHeight: canvas.height,
      hScroll: clamp((pending?.hScroll ?? 0) + horizontal / 100),
      // Android's vertical scroll axis is positive upwards; DOM deltaY is downwards.
      vScroll: clamp((pending?.vScroll ?? 0) - vertical / 100),
    };
    animationFrame ??= requestAnimationFrame(() => {
      const scroll = pending!;
      pending = undefined;
      animationFrame = undefined;
      if (scroll.hScroll || scroll.vScroll) send(scroll);
    });
  };
  // React's delegated wheel listener is passive; use a local non-passive listener.
  canvas.addEventListener('wheel', wheel, { passive: false });
  return () => {
    canvas.removeEventListener('wheel', wheel);
    if (animationFrame !== undefined) cancelAnimationFrame(animationFrame);
  };
}
