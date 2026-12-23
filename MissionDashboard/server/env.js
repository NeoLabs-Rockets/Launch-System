// Minimal .env loader. Lines starting with # are comments; variables that are
// already set win. Imported first by config.js, for its side effect.
import fs from 'node:fs';

try {
  const raw = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8');
  for (const line of raw.split('\n')) {
    const text = line.trim();
    const eq = text.indexOf('=');
    if (!text || text.startsWith('#') || eq < 1) continue;
    const key = text.slice(0, eq).trim();
    if (!(key in process.env)) process.env[key] = text.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (error) {
  if (error.code !== 'ENOENT') console.warn('[env] could not read .env:', error.message);
}
