// Access for further devices. A session is granted only after the connected
// controller itself confirmed the launch code.
import crypto from 'node:crypto';

const TTL_MS = 12 * 60 * 60 * 1000;
const COOKIE = 'neolabs_session';
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 60000;

function readCookie(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}

export class Sessions {
  constructor(hub) {
    this.hub = hub;
    this.sessions = new Map();
    this.attempts = new Map();
  }

  grant(res, ownerId) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(token, { ownerId, expiresAt: Date.now() + TTL_MS });
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TTL_MS / 1000}`);
  }

  valid(req) {
    const token = readCookie(req);
    const session = token && this.sessions.get(token);
    if (!session || session.expiresAt < Date.now() || (this.hub.ownerAlive() && session.ownerId !== this.hub.ownerId)) {
      if (token) this.sessions.delete(token);
      return false;
    }
    session.expiresAt = Date.now() + TTL_MS;
    return true;
  }

  // An attempt counts from the moment it starts. Otherwise a burst of wrong codes
  // would all see the same old count and slip past the limit together.
  beginAttempt(key) {
    const now = Date.now();
    let entry = this.attempts.get(key);
    if (!entry || (entry.until <= now && !entry.pending)) entry = { failed: 0, pending: 0, until: now + ATTEMPT_WINDOW_MS };
    if (entry.failed + entry.pending >= MAX_ATTEMPTS) {
      return { retryAfterMs: entry.failed >= MAX_ATTEMPTS ? Math.max(1000, entry.until - now) : 1000 };
    }
    entry.pending++;
    this.attempts.set(key, entry);
    return {
      finish: ok => {
        entry.pending--;
        if (ok) entry.failed = 0; else entry.failed++;
        if (ok && !entry.pending) this.attempts.delete(key);
        return Math.max(0, MAX_ATTEMPTS - entry.failed - entry.pending);
      }
    };
  }

  cleanUp() {
    const now = Date.now();
    for (const [token, session] of this.sessions) if (session.expiresAt < now) this.sessions.delete(token);
    for (const [key, entry] of this.attempts) if (entry.until < now && !entry.pending) this.attempts.delete(key);
  }
}
