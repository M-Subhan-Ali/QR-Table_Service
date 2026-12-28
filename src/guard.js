// Spam control: mutes noisy tables, recognises phones and keeps the request log.
import { randomBytes } from 'node:crypto';

const COOKIE = 'tableside_device';
const DEVICE = /^[A-Za-z0-9_-]{22}$/;
export const MUTE_MS = 15 * 60_000;
export const LOG_MS = 30 * 24 * 60 * 60_000;

// The phone's ID, or null if it sent none. Clearing cookies gives a phone a new one.
export function deviceOf(request) {
  const value = request.cookies?.[COOKIE];
  return value && DEVICE.test(value) ? value : null;
}

export function giveDevice(request, reply, secure) {
  const known = deviceOf(request);
  if (known) return known;
  const device = randomBytes(16).toString('base64url');
  reply.setCookie(COOKIE, device, {
    httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: LOG_MS / 1000,
  });
  return device;
}

export function createGuard(data, publish, limits, log) {
  // Old entries go once at start and then every hour.
  const prune = () => {
    try {
      data.pruneGuestRequests(Date.now() - LOG_MS);
    } catch (error) {
      log.error(error);
    }
  };
  prune();
  const timer = setInterval(prune, 60 * 60_000);
  timer.unref();

  // Publishing tells every open dashboard.
  function setMute(table, type, until) {
    publish(table, type, () => {
      data.setMute(table.restaurantId, table.id, until);
      return { value: { tableId: table.id, tableLabel: table.label }, changed: true };
    });
  }

  return {
    mute: (table) => setMute(table, 'table.muted', Date.now() + MUTE_MS),
    unmute(table) {
      limits.table.reset(table.id); // or the next tap would mute it again
      setMute(table, 'table.unmuted', null);
    },
    record(request, table, action, status) {
      data.logGuest(table.restaurantId, table.id, { device: deviceOf(request), ip: request.ip, action, status });
    },
    stop: () => clearInterval(timer),
  };
}
