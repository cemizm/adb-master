import { test, expect } from '@playwright/test';
import { mockBackend } from './helpers';

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
  await page.goto('/devices');
});

test('device selector shows "No device" when no devices connected', async ({ page }) => {
  await expect(page.locator('.device-select')).toContainText('No device');
});

test('header contains device and display controls without a connection switcher', async ({ page }) => {
  await expect(page.locator('.header-right button')).toHaveCount(1);
  await expect(page.locator('.lang-select')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('clears old connection credentials and keeps API and sockets on the app origin', async ({ page }) => {
  await page.routeWebSocket('**/socket.io/**', (socket) => socket.close());
  await page.route('**/api/devices/AUDIT_DEVICE/apps*', (route) => route.fulfill({ json: { data: [] } }));
  await page.addInitScript(() => {
    localStorage.setItem('connection', JSON.stringify({
      mode: 'remote',
      relayUrl: 'https://obsolete.invalid',
      sessionId: 'old-session',
      password: 'old-password',
    }));
  });
  const requests: string[] = [];
  const sockets: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await page.goto('/apps/AUDIT_DEVICE');
  await expect(page.locator('.device-select')).toBeVisible();
  await expect.poll(() => requests.some((url) => new URL(url).pathname === '/api/devices/AUDIT_DEVICE/apps')).toBe(true);
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.getItem('connection'))).toBeNull();
  expect(requests.some((url) => url.includes('obsolete.invalid'))).toBe(false);
  expect(requests.filter((url) => new URL(url).pathname.startsWith('/api/'))
    .every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
  expect(sockets.every((url) => new URL(url).host === new URL(page.url()).host)).toBe(true);
});

test('theme toggle button is visible', async ({ page }) => {
  await expect(page.locator('.theme-toggle')).toBeVisible();
});

test('theme toggle switches between dark and light', async ({ page }) => {
  const html = page.locator('html');
  const initialTheme = await html.getAttribute('data-theme');

  await page.locator('.theme-toggle').click();

  const newTheme = await html.getAttribute('data-theme');
  expect(newTheme).not.toBe(initialTheme);
});

test('language selector is visible with EN option', async ({ page }) => {
  const langSelect = page.locator('.lang-select');
  await expect(langSelect).toBeVisible();
  await expect(langSelect).toHaveValue('en');
});

test('switching language to Russian updates UI text', async ({ page }) => {
  await page.locator('.lang-select').selectOption('ru');
  // Sidebar "Devices" translates to "Устройства" in Russian
  await expect(page.locator('.sidebar-nav').getByText('Устройства')).toBeVisible();
});
