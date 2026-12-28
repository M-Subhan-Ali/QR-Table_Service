// Cloudflare Turnstile: a free check that a new phone is not a script.
import { deviceOf, giveDevice, LOG_MS } from './guard.js';

export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const VERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;
const COOKIE = 'tableside_human';

// Null when the keys are not set, which turns the check off.
export function createHumanCheck({ siteKey, secretKey, fetch = globalThis.fetch } = {}) {
  if (!siteKey || !secretKey) return null;
  return {
    siteKey,
    // The signed cookie names the phone, so it is no use with another device ID.
    passed(request) {
      const cookie = request.cookies?.[COOKIE];
      if (!cookie) return false;
      const { valid, value } = request.unsignCookie(cookie);
      return valid && value === deviceOf(request);
    },
    // Asks Cloudflare about the token. Throws if Cloudflare cannot be reached.
    async verify(token, ip) {
      const response = await fetch(VERIFY_URL, {
        method: 'POST',
        body: new URLSearchParams({ secret: secretKey, response: token, remoteip: ip }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Turnstile answered ${response.status}`);
      return (await response.json()).success === true;
    },
    remember(request, reply, secure) {
      reply.setCookie(COOKIE, giveDevice(request, reply, secure), {
        httpOnly: true, sameSite: 'lax', secure, signed: true, path: '/', maxAge: LOG_MS / 1000,
      });
    },
  };
}
