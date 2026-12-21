import crypto from 'crypto';
import { cookies } from 'next/headers';
import { getDb } from './db';

export const COOKIE = 'gogi_sid';
const TTL = 30 * 864e5;

export async function currentUser() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const row = await db
    .prepare(`SELECT u.id,u.email,u.name,u.role,u.avatar FROM sessions s JOIN users u ON u.id=s.user_id
              WHERE s.token=? AND s.expires_at>? AND u.active=1`)
    .get(token, Date.now());
  return row || null;
}

export async function createSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  await (await getDb()).prepare('INSERT INTO sessions(token,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(token, userId, now, now + TTL);
  const store = await cookies();
  store.set(COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: TTL / 1000 });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (token) await (await getDb()).prepare('DELETE FROM sessions WHERE token=?').run(token);
  store.delete(COOKIE);
}
