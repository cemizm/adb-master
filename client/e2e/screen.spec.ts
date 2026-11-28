import { test, expect } from '@playwright/test';
import { mockBackend } from './helpers';
import { toDeviceCoordinates } from '../src/screen/coordinates';

test('shows scrcpy encoding controls with useful defaults', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/screen/tablet:5555');
  const selected = page.locator('.screen-fps-btn.active');
  await expect(selected).toHaveText(['30', '4 Mbit/s', '1280px']);
  await expect(page.getByRole('button', { name: '60', exact: true })).toBeVisible();
});

test('stop during decoder startup restores the start state', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/screen/tablet:5555');
  await page.getByRole('button', { name: 'Start Stream' }).click();
  await page.getByRole('button', { name: 'Stop Stream' }).click();
  await expect(page.getByText('Press Start Stream to begin')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Stream' })).toBeVisible();
});

test('software decoding offers a compatible maximum resolution', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, 'VideoDecoder', { value: undefined }),
  );
  await mockBackend(page);
  await page.goto('/screen/tablet:5555');
  await expect(page.getByRole('button', { name: '1600px', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '1920px', exact: true })).toHaveCount(0);
});

test('maps scaled portrait and landscape video back to device input coordinates', () => {
  const source = { width: 1200, height: 1920 };
  expect(
    toDeviceCoordinates(
      { x: 300, y: 520 },
      { left: 100, top: 200, width: 400, height: 640 },
      { width: 800, height: 1280 },
      source,
    ),
  ).toEqual({ x: 600, y: 960 });
  expect(
    toDeviceCoordinates(
      { x: 420, y: 400 },
      { left: 100, top: 200, width: 640, height: 400 },
      { width: 1280, height: 800 },
      source,
    ),
  ).toEqual({ x: 960, y: 600 });
  expect(
    toDeviceCoordinates(
      { x: 9999, y: -10 },
      { left: 0, top: 0, width: 400, height: 640 },
      { width: 800, height: 1280 },
      source,
    ),
  ).toEqual({ x: 1199, y: 0 });
});
