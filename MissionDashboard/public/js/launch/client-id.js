// Identity of this browser tab. It survives a reload, but a duplicated tab copies the
// stored id, and two tabs with one id would both believe they own the controller.
import { sleep } from '../lib/async.js';
import { makeId } from '../lib/id.js';
import { openChannel, readJson, writeJson } from '../lib/storage.js';

const KEY = 'neolabs.clientId';

export async function reserveClientId() {
  let clientId = readJson(KEY, 'sessionStorage');
  if (typeof clientId !== 'string') clientId = makeId();
  const channel = openChannel('neolabs-client-identity');
  if (channel) {
    const probe = makeId();
    let taken = false;
    channel.addEventListener('message', ({ data }) => {
      if (data?.clientId !== clientId || data.probe === probe) {
        if (data?.type === 'taken' && data.probe === probe) taken = true;
      } else if (data.type === 'probe') channel.postMessage({ type: 'taken', clientId, probe: data.probe });
    });
    channel.postMessage({ type: 'probe', clientId, probe });
    await sleep(100);
    if (taken) clientId = makeId();
  }
  writeJson(KEY, clientId, 'sessionStorage');
  return clientId;
}
