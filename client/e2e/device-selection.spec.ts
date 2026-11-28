import { test, expect, Page } from '@playwright/test';
import { mockBackend } from './helpers';
import { Device } from '../src/types';

const first = 'tablet-one:5555';
const second = 'tablet-two:37947';

async function setupDevices(page: Page) {
  await mockBackend(page);
  const devices: Device[] = [
    { serial: first, hardwareSerial: 'HARDWARE-ONE', name: 'Elif', model: 'Fire', product: 'Fire', transportId: '1', state: 'device' },
    { serial: second, hardwareSerial: 'HARDWARE-TWO', name: 'Emir', model: 'Fire', product: 'Fire', transportId: '2', state: 'device' },
  ];
  const messages: { event: string; data: any }[] = [];
  let publishDevices: () => void = () => { throw new Error('Device socket is not connected'); };
  await page.route('/api/devices', (route) => route.fulfill({ json: { data: devices } }));
  await page.route('**/api/devices/*/name', async (route) => {
    const serial = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]);
    const device = devices.find((device) => device.serial === serial)!;
    device.name = route.request().postDataJSON().name.trim() || undefined;
    await route.fulfill({ json: { data: device } });
  });
  await page.route('**/api/devices/*/apps*', (route) => {
    const serial = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]);
    return route.fulfill({ json: { data: [{ packageName: serial === first ? 'com.first.app' : 'com.second.app', appName: serial === first ? 'First tablet app' : 'Second tablet app', type: 'user', enabled: true, sizeBytes: 0, dataSizeBytes: 0, cacheSizeBytes: 0 }] } });
  });
  await page.route('**/api/devices/*/settings/**', (route) => route.fulfill({ json: { data: [] } }));
  await page.routeWebSocket('**/socket.io/**', (socket) => {
    socket.send(`0${JSON.stringify({ sid: 'mock-engine', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1000000 })}`);
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;
      if (message.startsWith('40')) {
        const namespace = message.slice(2).split(',')[0];
        socket.send(`40${namespace},{"sid":"mock-${namespace}"}`);
        if (namespace === '/devices') {
          publishDevices = () => socket.send(`42/devices,${JSON.stringify(['devices:changed', devices])}`);
          publishDevices();
        }
      }
      if (message.startsWith('42/screen,')) {
        const [event, data] = JSON.parse(message.slice(10));
        messages.push({ event, data });
        if (event === 'screen:start') {
          socket.send(`42/screen,${JSON.stringify(['screen:metadata', { requestId: data.requestId, width: 1280, height: 800, sourceWidth: 1920, sourceHeight: 1200 }])}`);
        }
      }
    });
  });
  return { devices, messages, publishDevices: () => publishDevices() };
}

test('shows automatic reconnection and keeps the selected tablet after its WiFi port changes', async ({ page }) => {
  const { devices, publishDevices } = await setupDevices(page);
  devices[1].autoReconnect = true;
  await page.goto('/devices');
  await expect(page.getByText('Automatic WiFi reconnection', { exact: true })).toBeVisible();
  await page.locator('.device-select').selectOption(second);
  const newAddress = '192.168.1.43:45001';
  devices[1].serial = newAddress;
  publishDevices();
  await expect(page.locator('.device-select')).toHaveValue(newAddress);
  await expect(page.locator('.device-card.selected .device-model')).toHaveText('Emir');
});

test('saves a name on the card and selector, reloads it and can clear it', async ({ page }) => {
  await setupDevices(page);
  await page.goto('/devices');
  const card = page.locator('.device-card').filter({ hasText: first });
  await card.getByRole('button', { name: 'Edit name' }).click();
  await page.getByLabel('Device name', { exact: true }).fill('Elifs Tablet');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(card.locator('.device-model')).toHaveText('Elifs Tablet');
  await expect(page.locator('.device-select option').first()).toContainText('Elifs Tablet');
  await page.reload();
  await expect(card.locator('.device-model')).toHaveText('Elifs Tablet');
  await card.getByRole('button', { name: 'Edit name' }).click();
  await page.getByLabel('Device name', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(card.locator('.device-model')).toHaveText('Fire');
  await expect(page.locator('.device-select option').first()).toContainText('Fire');
});

test('keeps the previous name visible when saving fails', async ({ page }) => {
  await setupDevices(page);
  await page.route('**/api/devices/*/name', (route) => route.fulfill({ status: 500, json: { error: 'Storage unavailable' } }));
  await page.goto('/devices');
  const card = page.locator('.device-card').filter({ hasText: first });
  await card.getByRole('button', { name: 'Edit name' }).click();
  await page.getByLabel('Device name', { exact: true }).fill('New name');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('alert')).toHaveText('Storage unavailable');
  await expect(card.locator('.device-model')).toHaveText('Elif');
});

test('switches the current app view immediately and resets device-specific forms', async ({ page }) => {
  await setupDevices(page);
  await page.goto(`/apps/${first}`);
  await expect(page.getByText('First tablet app', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Search apps...').fill('First');
  await page.locator('.device-select').selectOption(second);
  await expect(page).toHaveURL(`/apps/${encodeURIComponent(second)}`);
  await expect(page.getByText('Second tablet app', { exact: true })).toBeVisible();
  await expect(page.getByText('First tablet app', { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder('Search apps...')).toHaveValue('');
  await expect(page.locator('.sidebar-link').filter({ hasText: 'Screen' })).toHaveAttribute('href', `/screen/${encodeURIComponent(second)}`);
});

test('keeps deep links, browser history and the selection consistent on nested device pages', async ({ page }) => {
  await setupDevices(page);
  await page.goto(`/devices/${second}/input?test=1#keys`);
  await expect(page.locator('.device-select')).toHaveValue(second);
  await page.locator('.device-select').selectOption(first);
  await expect(page).toHaveURL(`/devices/${encodeURIComponent(first)}/input?test=1#keys`);
  await page.goBack();
  await expect(page.locator('.device-select')).toHaveValue(second);
  await page.goForward();
  await expect(page.locator('.device-select')).toHaveValue(first);
  await page.locator('.sidebar-link').filter({ hasText: 'Settings' }).click();
  await page.locator('.device-select').selectOption(second);
  await expect(page).toHaveURL(`/devices/${encodeURIComponent(second)}/settings`);
});

test('reconnects an active Screen stream immediately with a fresh request ID', async ({ page }) => {
  const { messages } = await setupDevices(page);
  await page.goto(`/screen/${first}`);
  await page.getByRole('button', { name: 'Start Stream', exact: true }).click();
  await expect.poll(() => messages.filter((message) => message.event === 'screen:start').length).toBe(1);
  await page.locator('.device-select').selectOption(second);
  await expect(page).toHaveURL(`/screen/${encodeURIComponent(second)}`);
  await expect.poll(() => messages.filter((message) => message.event === 'screen:start').length).toBe(2);
  const starts = messages.filter((message) => message.event === 'screen:start');
  expect(starts.map((message) => message.data.serial)).toEqual([first, second]);
  expect(starts[1].data.requestId).toBeGreaterThan(starts[0].data.requestId);
  expect(messages.some((message) => message.event === 'screen:stop')).toBe(true);
  await expect(page.getByRole('button', { name: 'Stop Stream', exact: true })).toBeVisible();
});
