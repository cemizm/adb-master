import { test, expect, Page } from '@playwright/test';
import { mockBackend } from './helpers';

async function setupTerminal(page: Page) {
  await mockBackend(page);
  const messages: { event: string; data: any }[] = [];
  let sendShell = (_event: string, _data: unknown = {}) => { throw new Error('Shell is not connected'); };
  let closeSocket = () => { throw new Error('Socket is not connected'); };
  await page.routeWebSocket('**/socket.io/**', (socket) => {
    socket.send(`0${JSON.stringify({ sid: 'terminal-engine', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1000000 })}`);
    closeSocket = () => socket.close();
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;
      if (message.startsWith('40')) {
        const namespace = message.slice(2).split(',')[0];
        socket.send(`40${namespace},{"sid":"mock-${namespace}"}`);
        if (namespace === '/shell') {
          sendShell = (event, data = {}) => socket.send(`42/shell,${JSON.stringify([event, data])}`);
        }
      }
      if (message.startsWith('42/shell,')) {
        const [event, data] = JSON.parse(message.slice('42/shell,'.length));
        messages.push({ event, data });
      }
    });
  });
  await page.goto('/terminal/tablet:5555');
  await expect.poll(() => messages.filter(({ event }) => event === 'shell:open').length).toBe(1);
  return { messages, send: (event: string, data: unknown = {}) => sendShell(event, data), disconnect: () => closeSocket() };
}

test('waits for the shell and forwards typing, Enter, arrows and Ctrl+C after it is ready', async ({ page }) => {
  const { messages, send } = await setupTerminal(page);
  await expect(page.locator('.connection-status')).toHaveText('Connecting...');
  send('shell:ready');
  send('shell:output', { data: 'tablet:/ $ ' });
  await expect(page.locator('.connection-status')).toHaveText('Shell connected');
  await expect(page.locator('.xterm-rows')).toContainText('tablet:/ $');
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('pwd');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Control+c');
  await expect.poll(() => messages.filter(({ event }) => event === 'shell:input').map(({ data }) => data.data).join(''))
    .toBe('pwd\r\x1b[A\x03');
  send('shell:output', { data: '\r\n/sdcard\r\ntablet:/ $ ' });
  await expect(page.locator('.xterm-rows')).toContainText('/sdcard');
});

test('shows startup errors and reconnects to a fresh shell', async ({ page }) => {
  const { messages, send } = await setupTerminal(page);
  send('shell:error', { message: 'device offline' });
  await expect(page.locator('.connection-status')).toHaveText('Shell disconnected');
  await expect(page.locator('.xterm-rows')).toContainText('device offline');
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect.poll(() => messages.filter(({ event }) => event === 'shell:open').length).toBe(2);
  send('shell:ready');
  await expect(page.locator('.connection-status')).toHaveText('Shell connected');
  send('shell:close');
  await expect(page.locator('.connection-status')).toHaveText('Shell disconnected');
});

test('opens a new shell after a transport disconnect', async ({ page }) => {
  const { messages, send, disconnect } = await setupTerminal(page);
  send('shell:ready');
  await expect(page.locator('.connection-status')).toHaveText('Shell connected');
  disconnect();
  await expect(page.locator('.connection-status')).toHaveText('Shell disconnected');
  await expect.poll(() => messages.filter(({ event }) => event === 'shell:open').length).toBe(2);
  send('shell:ready');
  await expect(page.locator('.connection-status')).toHaveText('Shell connected');
});
