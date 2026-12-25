import argon2 from 'argon2';

export const COOKIE = 'tableside_session';
const LIFETIME_MS = 12 * 60 * 60 * 1000; // one long shift

export const hashPassword = (password) => argon2.hash(password);

// Unknown emails are checked against this, so they take as long as wrong passwords.
const dummyHash = await argon2.hash('no such user');

export async function checkLogin(data, email, password) {
  const user = data.staffByEmail(email);
  const ok = await argon2.verify(user?.passwordHash ?? dummyHash, password);
  return ok && user && !user.disabledAt ? user : null;
}

export function setSession(reply, user, secure) {
  const value = `${user.restaurantId}:${user.id}:${Date.now() + LIFETIME_MS}:${user.sessionVersion}`;
  reply.setCookie(COOKIE, value, {
    signed: true, httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: LIFETIME_MS / 1000,
  });
}

// Returns the signed-in staff member, or null. Re-reads the row so disabling works at once.
export function readSession(app, data, cookieHeader) {
  const raw = app.parseCookie(cookieHeader ?? '')[COOKIE];
  if (!raw) return null;
  const { valid, value } = app.unsignCookie(raw);
  if (!valid) return null;
  const [restaurantId, staffId, expiresAt, version] = value.split(':').map(Number);
  if (!(expiresAt > Date.now())) return null;
  const user = data.staff(restaurantId, staffId);
  return user && !user.disabledAt && user.sessionVersion === version ? { ...user, expiresAt } : null;
}
