import { test, expect, Page } from '@playwright/test';
import { mockBackend } from './helpers';
import type { ScreenScroll } from '../src/screen/wheel';

async function setupCanvas(page: Page) {
  await mockBackend(page);
  await page.goto('/screen/tablet:5555');
  await page.evaluate(async (modulePath) => {
    const { attachWheelScroll } = await import(/* @vite-ignore */ modulePath);
    const canvas = document.createElement('canvas');
    canvas.id = 'wheel-test';
    canvas.width = 1280;
    canvas.height = 800;
    canvas.style.cssText = 'position:fixed;left:100px;top:100px;width:640px;height:400px;z-index:9999';
    document.body.append(canvas);
    const state = window as unknown as { scrollEvents: ScreenScroll[]; stopWheel: () => void };
    state.scrollEvents = [];
    state.stopWheel = attachWheelScroll(canvas, (event: ScreenScroll) => state.scrollEvents.push(event));
  }, '/src/screen/wheel.ts');
}

const events = (page: Page) => page.evaluate(() => (window as unknown as { scrollEvents: ScreenScroll[] }).scrollEvents);

test('mouse wheel targets the scaled video and prevents page scrolling', async ({ page }) => {
  await setupCanvas(page);
  await page.mouse.move(420, 300);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => events(page)).toEqual([
    { x: 640, y: 400, videoWidth: 1280, videoHeight: 800, hScroll: 0, vScroll: -1 },
  ]);
  const prevented = await page.locator('#wheel-test').evaluate((canvas) => {
    const event = new WheelEvent('wheel', { deltaY: -100, cancelable: true });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});

test('normalizes line/page deltas and Shift+wheel, coalesces trackpad events and preserves zoom', async ({ page }) => {
  await setupCanvas(page);
  await page.locator('#wheel-test').evaluate((canvas) => {
    for (const options of [
      { deltaY: 1, deltaMode: 1 },
      { deltaY: 1, deltaMode: 2 },
      { deltaX: 0.5, deltaY: -0.5 },
      { deltaY: 100, shiftKey: true },
    ]) canvas.dispatchEvent(new WheelEvent('wheel', { ...options, clientX: 420, clientY: 300, cancelable: true }));
    for (const options of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = new WheelEvent('wheel', { ...options, deltaY: 100, cancelable: true });
      canvas.dispatchEvent(event);
      if (event.defaultPrevented) throw new Error('Browser zoom was suppressed');
    }
  });
  await expect.poll(async () => (await events(page)).length).toBe(1);
  const [scroll] = await events(page);
  expect(scroll.hScroll).toBeCloseTo(1.005);
  expect(scroll.vScroll).toBeCloseTo(-4.155);
});

test('stopping cancels pending wheel events and removes the listener', async ({ page }) => {
  await setupCanvas(page);
  const prevented = await page.locator('#wheel-test').evaluate((canvas) => {
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    (window as unknown as { stopWheel: () => void }).stopWheel();
    const afterStop = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    canvas.dispatchEvent(afterStop);
    return afterStop.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(await events(page)).toEqual([]);
});
