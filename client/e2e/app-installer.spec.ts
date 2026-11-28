import { test, expect } from '@playwright/test';
import { mockBackend } from './helpers';

const devices = [
  { serial: 'tablet-a:5555', model: 'Tablet', name: 'Elif', state: 'device', product: '', transportId: '1' },
  { serial: 'tablet-b:5555', model: 'Tablet', name: 'Emir', state: 'device', product: '', transportId: '2' },
];
const app = { packageName: 'org.example.browser', name: 'Example Browser', summary: 'A browser for testing', versionName: '1.2', sizeBytes: 1048576, url: 'https://f-droid.org/packages/org.example.browser/', categories: ['Internet'] };

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
  await page.route('/api/devices', (route) => route.fulfill({ json: { data: devices } }));
  await page.route('**/api/devices/*/apps?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.routeWebSocket('**/socket.io/**', (socket) => {
    let polling: ReturnType<typeof setInterval> | undefined;
    socket.onClose(() => { if (polling) clearInterval(polling); });
    socket.send(`0${JSON.stringify({ sid: 'mock-engine', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1000000 })}`);
    socket.onMessage((message) => {
      if (typeof message !== 'string' || !message.startsWith('40')) return;
      const namespace = message.slice(2).split(',')[0];
      socket.send(`40${namespace},{"sid":"mock-${namespace}"}`);
      if (namespace === '/devices') {
        const publish = () => socket.send(`42/devices,${JSON.stringify(['devices:changed', devices])}`);
        publish();
        if (polling) clearInterval(polling);
        polling = setInterval(publish, 250);
      }
    });
  });
  await page.route('/api/app-catalog**', (route) => route.fulfill({ json: { data: { apps: [app], total: 1, page: 1, pageSize: 24, categories: ['Internet'], updatedAt: Date.now() } } }));
  await page.goto('/devices');
});

test('browses the catalog, installs on selected tablets and retries only actual failures', async ({ page }) => {
  const requests: { serial: string; body: unknown }[] = [];
  let retried = false;
  await page.route('**/api/devices/*/apps/install-catalog', (route) => {
    const serial = route.request().url().includes('tablet-a') ? 'tablet-a' : 'tablet-b';
    requests.push({ serial, body: route.request().postDataJSON() });
    const success = serial === 'tablet-b' || retried;
    return route.fulfill({ json: { data: { success, action: 'install', message: success ? 'App installed successfully' : 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' } } });
  });
  await page.getByText('Select All', { exact: true }).click();
  await page.locator('.bulk-toolbar').getByRole('button', { name: 'Install apps' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.installer-target')).toHaveCount(2);
  await dialog.getByRole('textbox', { name: 'Search apps or package names' }).fill('browser');
  await expect(dialog.getByRole('heading', { name: 'Example Browser' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await dialog.getByRole('button', { name: 'Install on 2 tablet(s)', exact: true }).click();
  await expect(dialog.locator('.installer-result.error')).toContainText('INSTALL_FAILED_UPDATE_INCOMPATIBLE');
  await expect(dialog.locator('.installer-result.success')).toContainText('Emir');
  retried = true;
  await dialog.getByRole('button', { name: 'Retry failed tablets' }).click();
  await expect(dialog.locator('.installer-result.success')).toHaveCount(2);
  expect(requests).toEqual([
    { serial: 'tablet-a', body: { packageName: app.packageName } },
    { serial: 'tablet-b', body: { packageName: app.packageName } },
    { serial: 'tablet-a', body: { packageName: app.packageName } },
  ]);
});

test('URL installation freezes its target while pending and surfaces download errors', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const requests: unknown[] = [];
  await page.route('**/api/devices/*/apps/install-url', async (route) => {
    requests.push({ url: route.request().url(), body: route.request().postDataJSON() });
    await pending;
    await route.fulfill({ status: 422, json: { error: 'The URL did not return an APK' } });
  });
  await page.locator('.device-card').first().getByRole('button', { name: 'Install apps' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'APK URL', exact: true }).click();
  await dialog.getByLabel('Direct APK download URL').fill('http://example.org/app.apk');
  await dialog.getByRole('button', { name: 'Install on 1 tablet(s)' }).click();
  await expect(dialog.getByRole('alert')).toContainText('public HTTPS');
  expect(requests).toHaveLength(0);
  await dialog.getByLabel('Direct APK download URL').fill('https://github.com/example/app/releases/download/v1/app.apk');
  const sent = page.waitForRequest('**/apps/install-url');
  await dialog.getByRole('button', { name: 'Install on 1 tablet(s)' }).click();
  await sent;
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('tab', { name: 'Upload APK' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => { history.pushState({}, '', '/apps/tablet-b:5555'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(dialog.locator('.installer-target')).toContainText('Elif');
  release();
  await expect(dialog.locator('.installer-result.error')).toContainText('The URL did not return an APK');
  expect(requests).toEqual([{ url: expect.stringContaining('tablet-a:5555/apps/install-url'), body: { url: 'https://github.com/example/app/releases/download/v1/app.apk' } }]);
});

test('validates a local APK and uploads the chosen file', async ({ page }) => {
  let body = '';
  await page.route('**/api/devices/*/apps/install', (route) => {
    body = route.request().postDataBuffer()!.toString();
    return route.fulfill({ json: { data: { success: true, action: 'install', message: 'App installed successfully' } } });
  });
  await page.locator('.device-card').first().getByRole('button', { name: 'Install apps' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Upload APK' }).click();
  await dialog.getByLabel('Upload APK', { exact: true }).setInputFiles({ name: 'app.txt', mimeType: 'text/plain', buffer: Buffer.from('not an apk') });
  await expect(dialog.getByRole('alert')).toContainText('non-empty .apk');
  await expect(dialog.getByRole('button', { name: 'Install on 1 tablet(s)' })).toBeDisabled();
  await dialog.getByLabel('Upload APK', { exact: true }).setInputFiles({ name: 'app.apk', mimeType: 'application/vnd.android.package-archive', buffer: Buffer.from('PK\x03\x04test') });
  await dialog.getByRole('button', { name: 'Install on 1 tablet(s)' }).click();
  await expect(dialog.locator('.installer-result.success')).toContainText('App installed successfully');
  expect(body).toContain('filename="app.apk"');
});

test('opens installer while the installed app list is still loading', async ({ page }) => {
  await page.route('**/api/devices/*/apps?**', () => new Promise<void>(() => {}));
  await page.goto('/apps/tablet-a:5555');
  await page.getByRole('button', { name: 'Install apps', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('.installer-target')).toContainText('Elif');
});
