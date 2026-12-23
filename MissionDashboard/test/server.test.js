import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { config } from '../server/config.js';

let server, close, base, dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neolabs-test-'));
  const created = createApp({ ...config, dataDir });
  close = created.close;
  server = await new Promise(resolve => { const s = created.app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

/** Opens the live stream. next(type) waits for the next message of that type. */
async function listen(clientId) {
  const abort = new AbortController();
  const response = await fetch(`${base}/api/launch-stream?clientId=${clientId}`, { signal: abort.signal });
  const messages = [], waiting = [];
  (async () => {
    let text = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const parts = (text += chunk).split('\n\n');
      text = parts.pop();
      for (const part of parts) if (part.startsWith('data: ')) messages.push(JSON.parse(part.slice(6)));
      waiting.splice(0).forEach(check => check());
    }
  })().catch(() => {});
  return {
    close: () => abort.abort(),
    async next(type) {
      for (;;) {
        const i = messages.findIndex(message => message.type === type);
        if (i >= 0) return messages.splice(i, 1)[0];
        await new Promise(resolve => waiting.push(resolve));
      }
    }
  };
}

test('views share one page, and a missing file stays a 404', async () => {
  const page = await fetch(`${base}/live.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /view-live/);
  assert.equal((await fetch(`${base}/js/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/api/missing`)).status, 404);
});

test('one owner, one launch code, and commands reach only the owner', { timeout: 10000 }, async () => {
  const owner = await listen('owner'), viewer = await listen('viewer');
  assert.equal((await post('/api/auth/owner', { clientId: 'owner', deviceName: 'NeoLabs' })).status, 200);
  assert.equal((await post('/api/auth/owner', { clientId: 'viewer' })).status, 409);

  const command = { clientId: 'viewer', commandId: 'c1', command: 'hold', args: {} };
  assert.equal((await post('/api/launch-command', command)).status, 401, 'no command without the code');
  assert.equal((await fetch(`${base}/api/aircraft?lat=51&lon=10&dist=44`)).status, 401);

  const wrong = post('/api/auth/login', { code: '111111' });
  await post('/api/auth/result', { clientId: 'owner', requestId: (await owner.next('auth_request')).requestId, valid: false });
  assert.equal((await wrong).status, 401);
  const right = post('/api/auth/login', { code: '123456' });
  await post('/api/auth/result', { clientId: 'owner', requestId: (await owner.next('auth_request')).requestId, valid: true });
  const cookie = (await right).headers.get('set-cookie').split(';')[0];

  assert.equal((await post('/api/launch-command', command, { Cookie: cookie })).ok, true);
  assert.equal((await owner.next('remote_command')).command, 'hold');

  await post('/api/launch-event', { clientId: 'owner', type: 'countdown_start', left: 10, leftMs: 10000, eventId: 'e1', at: Date.now() });
  assert.equal((await viewer.next('countdown_start')).eventId, 'e1');
  await post('/api/launch-event', { clientId: 'owner', type: 'hold', leftMs: 7000, eventId: 'e2', at: Date.now() });
  await viewer.next('hold');
  const { countdown } = await (await fetch(`${base}/api/launch-state?clientId=viewer`)).json();
  assert.deepEqual([countdown.active, countdown.held, countdown.heldMs], [false, true, 7000]);

  await post('/api/auth/owner/release', { clientId: 'owner' });
  owner.close(); viewer.close();
});

test('the launch log is saved once and survives a restart', async () => {
  const entries = [{ id: 'entry-0001', type: 'armed', at: 1000, device: 'Test', text: 'Armed' }];
  await post('/api/launch-log', { entries });
  await post('/api/launch-log', { entries });
  assert.equal((await (await fetch(`${base}/api/launch-log`)).json()).entries.length, 1);
  const again = createApp({ ...config, dataDir });
  assert.equal(again.log.list().length, 1);
  again.close();
});

test('a recording is put together from its pieces and deleted afterwards', async () => {
  const url = `${base}/api/recordings/recording-1234`;
  for (const variant of ['main', 'green']) {
    for (const [i, text] of ['ab', 'cd'].entries()) {
      const response = await fetch(`${url}/${variant}/chunks/${i}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: text });
      assert.equal(response.ok, true);
    }
  }
  assert.equal((await post('/api/recordings/recording-1234/complete', { chunks: { main: 3, green: 2 } })).status, 409);
  assert.equal((await post('/api/recordings/recording-1234/complete', { chunks: { main: 2, green: 2 }, mimeType: 'video/webm' })).ok, true);
  assert.equal(await (await fetch(`${url}/main`)).text(), 'abcd');
  for (const variant of ['main', 'green']) await fetch(`${url}/${variant}`, { method: 'DELETE' });
  assert.equal((await fetch(`${url}/main`)).ok, false);
});
