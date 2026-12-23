export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function postJson(url, body, options = {}) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...options });
}

const RETRY_DELAYS_MS = [250, 700, 1500];

/** Resolves to { data, attempts }. The error of the last attempt carries its HTTP status. */
export async function fetchJsonWithRetry(url, { timeoutMs = 6500, retries = RETRY_DELAYS_MS.length } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      return { data: await response.json(), attempts: attempt + 1 };
    } catch (error) {
      if (attempt >= retries) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}
