import { test, expect } from '@playwright/test';
import { mockBackend } from './helpers';

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
  await page.route('/api/devices', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/devices');
});

test('pairs with the dialog port, then connects using the separate connection port', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('/api/devices/pair', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { data: { success: true, message: 'Successfully paired' } } });
  });
  await page.route('/api/devices/connect', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { data: { success: true, message: 'Connected' } } });
  });
  await page.getByRole('button', { name: 'Pair WiFi', exact: true }).click();
  await page.getByLabel('IP Address', { exact: true }).fill('192.168.1.42');
  await page.getByLabel('Pairing port', { exact: true }).fill('38001');
  await page.getByLabel('Six-digit pairing code', { exact: true }).fill('012345');
  await page.getByRole('button', { name: 'Pair device', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Paired successfully');
  await expect(page.getByLabel('IP Address', { exact: true })).toHaveValue('192.168.1.42');
  await expect(page.getByLabel('Six-digit pairing code', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Port', { exact: true })).toHaveValue('');
  await page.getByLabel('Port', { exact: true }).fill('35125');
  await page.getByRole('button', { name: 'Connect WiFi', exact: true }).last().click();
  await expect(page.locator('.modal-overlay')).toHaveCount(0);
  expect(requests).toEqual([{ host: '192.168.1.42', port: 38001, code: '012345' }, { host: '192.168.1.42', port: 35125 }]);
});

test('validates the code, surfaces a rejected code and permits retrying', async ({ page }) => {
  let attempts = 0;
  await page.route('/api/devices/pair', (route) => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 400, json: { error: 'Incorrect code' } })
      : route.fulfill({ json: { data: { success: true } } });
  });
  await page.getByRole('button', { name: 'Pair WiFi', exact: true }).click();
  await page.getByLabel('IP Address', { exact: true }).fill('192.168.1.42');
  await page.getByLabel('Pairing port', { exact: true }).fill('38001');
  await page.getByLabel('Six-digit pairing code', { exact: true }).fill('123');
  await page.getByRole('button', { name: 'Pair device', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('six-digit code');
  expect(attempts).toBe(0);
  await page.getByLabel('Six-digit pairing code', { exact: true }).fill('012345');
  await page.getByRole('button', { name: 'Pair device', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect code');
  await page.getByLabel('Six-digit pairing code', { exact: true }).fill('654321');
  await page.getByRole('button', { name: 'Pair device', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Paired successfully');
  expect(attempts).toBe(2);
});

test('closing a pending pair attempt does not reopen the connection dialog later', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('/api/devices/pair', async (route) => {
    await pending;
    await route.fulfill({ json: { data: { success: true } } });
  });
  await page.getByRole('button', { name: 'Pair WiFi', exact: true }).click();
  await page.getByLabel('IP Address', { exact: true }).fill('192.168.1.42');
  await page.getByLabel('Pairing port', { exact: true }).fill('38001');
  await page.getByLabel('Six-digit pairing code', { exact: true }).fill('012345');
  const sent = page.waitForRequest('/api/devices/pair');
  await page.getByRole('button', { name: 'Pair device', exact: true }).click();
  await sent;
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const finished = page.waitForResponse('/api/devices/pair');
  release();
  await finished;
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.modal-overlay')).toHaveCount(0);
});
