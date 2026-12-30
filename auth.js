import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const slow = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sign = (secret, text) => createHmac('sha256', secret).update(text).digest('base64url');
export const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const hash = t => createHash('sha256').update(t).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return salt.toString('base64') + ':' + (await slow(password.normalize('NFKC'), salt, 32, COST)).toString('base64');
}

export async function checkPassword(password, stored) {
  const [salt, want] = stored.split(':').map(s => Buffer.from(s, 'base64'));
  return timingSafeEqual(await slow(password.normalize('NFKC'), salt, 32, COST), want);
}

/** Counts events per key, and says when there have been too many. */
export function limiter(max, ms) {
  const seen = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of seen) if (v.until < now) seen.delete(k); }, 60_000).unref();
  return {
    blocked: k => { const v = seen.get(k); return !!v && v.until > Date.now() && v.n >= max; },
    hit(k) {
      const now = Date.now(), v = seen.get(k);
      if (!v || v.until < now) seen.set(k, { n: 1, until: now + ms }); else v.n++;
      return seen.get(k).n > max;
    },
    clear: k => seen.delete(k),
  };
}

/** The signed pass LiveKit wants from anyone joining a call, or from this server managing one. */
export function livekitToken(key, secret, video, { identity, name, seconds = 600 } = {}) {
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part({ iss: key, sub: identity, name, nbf: now - 10, exp: now + seconds, video });
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}
