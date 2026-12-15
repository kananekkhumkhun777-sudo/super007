import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';

const scrypt = promisify(scryptCallback);
export const STAFF_COOKIE = 's7_staff';
export const CUSTOMER_COOKIE = 's7_customer';
const SESSION_DAYS = 7;

export async function hashSecret(secret) {
  const salt = randomBytes(16);
  const derived = await scrypt(String(secret), salt, 64);
  return 'scrypt$' + salt.toString('hex') + '$' + derived.toString('hex');
}

export async function verifySecret(secret, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return false;
  const [, saltHex, digestHex] = stored.split('$');
  if (!saltHex || !digestHex) return false;
  try {
    const expected = Buffer.from(digestHex, 'hex');
    const actual = await scrypt(String(secret), Buffer.from(saltHex, 'hex'), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hashToken(token) {
  const secret = process.env.SESSION_SECRET || 'local-session-hash-key';
  return createHmac('sha256', secret).update(token).digest('hex');
}

export function isActiveSessionToken(token, userType, userId) {
  if (!token) return false;
  const session = db.prepare(
    'SELECT user_type, user_id, expires_at FROM sessions WHERE token_hash = ?'
  ).get(hashToken(token));
  if (!session || session.user_type !== userType || session.user_id !== userId || Date.parse(session.expires_at) <= Date.now()) return false;
  if (userType === 'staff') return Boolean(db.prepare('SELECT id FROM staff_users WHERE id = ? AND active = 1').get(userId));
  return Boolean(db.prepare('SELECT id FROM members WHERE id = ?').get(userId));
}

export function createSession(req, res, userType, userId) {
  const oldTokens = [req.cookies?.[STAFF_COOKIE], req.cookies?.[CUSTOMER_COOKIE]].filter(Boolean);
  for (const oldToken of oldTokens) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(oldToken));
  res.clearCookie(userType === 'staff' ? CUSTOMER_COOKIE : STAFF_COOKIE, { path: '/', sameSite: 'strict' });
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  const createdAt = new Date().toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_type, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(hashToken(token), userType, userId, csrfToken, expiresAt, createdAt);
  const cookieName = userType === 'staff' ? STAFF_COOKIE : CUSTOMER_COOKIE;
  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_DAYS * 86400000
  });
  return csrfToken;
}

export function destroySession(req, res) {
  const tokens = [req.cookies?.[STAFF_COOKIE], req.cookies?.[CUSTOMER_COOKIE]].filter(Boolean);
  for (const token of tokens) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  res.clearCookie(STAFF_COOKIE, { path: '/', sameSite: 'strict' });
  res.clearCookie(CUSTOMER_COOKIE, { path: '/', sameSite: 'strict' });
}

export function loadSession(req, _res, next) {
  const tokens = [req.cookies?.[STAFF_COOKIE], req.cookies?.[CUSTOMER_COOKIE]].filter(Boolean);
  for (const token of tokens) {
    const tokenHash = hashToken(token);
    const session = db.prepare(
      'SELECT user_type, user_id, csrf_token, expires_at FROM sessions WHERE token_hash = ?'
    ).get(tokenHash);
    if (!session || Date.parse(session.expires_at) <= Date.now()) {
      if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      continue;
    }
    if (session.user_type === 'staff') {
      const user = db.prepare('SELECT id, username, display_name, role, active FROM staff_users WHERE id = ?').get(session.user_id);
      if (user?.active) req.auth = { type: 'staff', id: user.id, username: user.username, displayName: user.display_name, role: user.role, csrfToken: session.csrf_token };
    } else {
      const user = db.prepare('SELECT id, name, phone, birthday FROM members WHERE id = ?').get(session.user_id);
      if (user) req.auth = { type: 'member', id: user.id, displayName: user.name, phone: user.phone, birthday: user.birthday, csrfToken: session.csrf_token };
    }
    if (req.auth) break;
  }
  next();
}

export function requireAuth(req, res, next) {
  if (req.auth?.type !== 'staff') return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'กรุณาเข้าสู่ระบบพนักงาน' });
  next();
}

export function requireCustomer(req, res, next) {
  if (req.auth?.type !== 'member') return res.status(401).json({ error: 'CUSTOMER_REQUIRED', message: 'กรุณาเข้าสู่ระบบสมาชิก' });
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (req.auth?.type !== 'staff') return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'กรุณาเข้าสู่ระบบพนักงาน' });
    if (!roles.includes(req.auth.role)) return res.status(403).json({ error: 'FORBIDDEN', message: 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้' });
    next();
  };
}

export function requireCsrf(req, res, next) {
  const supplied = req.get('x-csrf-token');
  const expected = req.auth?.csrfToken;
  if (!supplied || !expected || supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(403).json({ error: 'CSRF_INVALID', message: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
  }
  next();
}

export function verifyOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return res.status(403).json({ error: 'ORIGIN_REQUIRED', message: 'คำขอนี้ต้องส่งจากหน้า SUPER007' });
  try {
    if (new URL(origin).host !== req.get('host')) {
      return res.status(403).json({ error: 'ORIGIN_INVALID', message: 'ไม่สามารถส่งคำขอนี้จากเว็บไซต์อื่นได้' });
    }
  } catch {
    return res.status(403).json({ error: 'ORIGIN_INVALID', message: 'คำขอไม่ถูกต้อง' });
  }
  next();
}

export function audit(actorType, actorId, action, entityType, entityId, details = {}) {
  db.prepare(
    'INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(actorType, actorId ?? null, action, entityType, entityId == null ? null : String(entityId), JSON.stringify(details), new Date().toISOString());
}

