import { Router } from 'express';
import { db } from '../db.js';
import { createSession, destroySession, hashSecret, requireCsrf, verifySecret } from '../security.js';

const router = Router();
const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function isLimited(key) {
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.until <= now) {
    attempts.set(key, { count: 1, until: now + WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > MAX_ATTEMPTS;
}

function clearAttempts(key) {
  attempts.delete(key);
}

function isAdult(birthday) {
  const value = String(birthday || '');
  const date = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return false;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  const localToday = parts.year + '-' + parts.month + '-' + parts.day;
  let age = Number(parts.year) - Number(value.slice(0, 4));
  if (localToday.slice(5) < value.slice(5)) age -= 1;
  return age >= 20 && value <= localToday;
}

router.post('/login', async (req, res) => {
  const key = 'staff:' + (req.ip || 'unknown');
  if (isLimited(key)) return res.status(429).json({ error: 'LOGIN_RATE_LIMIT', message: 'ลองเข้าสู่ระบบใหม่อีกครั้งในอีกสักครู่' });
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT id, username, password_hash, display_name, role, active FROM staff_users WHERE username = ? COLLATE NOCASE').get(username);
  if (!user || !user.active || !(await verifySecret(password, user.password_hash))) {
    return res.status(401).json({ error: 'LOGIN_FAILED', message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  }
  clearAttempts(key);
  const csrfToken = createSession(req, res, 'staff', user.id);
  res.json({ user: { username: user.username, displayName: user.display_name, role: user.role }, csrfToken });
});

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.auth) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  if (req.auth.type === 'staff') {
    return res.json({ user: { id: req.auth.id, username: req.auth.username, displayName: req.auth.displayName, role: req.auth.role }, csrfToken: req.auth.csrfToken });
  }
  res.json({ user: { id: req.auth.id, displayName: req.auth.displayName, phone: req.auth.phone, role: 'member' }, csrfToken: req.auth.csrfToken });
});

router.post('/customer/register', async (req, res) => {
  const { name, phone, birthday, pin } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (cleanName.length < 2 || cleanName.length > 80) return res.status(400).json({ error: 'INVALID_NAME', message: 'กรุณากรอกชื่อ 2–80 ตัวอักษร' });
  if (!/^0\d{8,9}$/.test(cleanPhone)) return res.status(400).json({ error: 'INVALID_PHONE', message: 'กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง' });
  if (!isAdult(birthday)) return res.status(403).json({ error: 'AGE_RESTRICTED', message: 'ระบบรับเฉพาะสมาชิกอายุ 20 ปีขึ้นไป' });
  if (!/^\d{6}$/.test(String(pin || ''))) return res.status(400).json({ error: 'INVALID_PIN', message: 'PIN สมาชิกต้องมี 6 หลัก' });
  const ipKey = 'member-register-ip:' + req.ip;
  const phoneKey = 'member-register-phone:' + cleanPhone;
  if (isLimited(ipKey) || isLimited(phoneKey)) return res.status(429).json({ error: 'LOGIN_RATE_LIMIT', message: 'ลองใหม่อีกครั้งในอีกสักครู่' });
  if (db.prepare('SELECT id FROM members WHERE phone = ?').get(cleanPhone)) {
    return res.status(409).json({ error: 'MEMBER_EXISTS', message: 'เบอร์นี้สมัครไว้แล้ว กรุณาเข้าสู่ระบบ' });
  }
  const pinHash = await hashSecret(pin);
  let id;
  try {
    id = db.prepare('INSERT INTO members (name, phone, birthday, pin_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(cleanName, cleanPhone, birthday, pinHash, new Date().toISOString()).lastInsertRowid;
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'MEMBER_EXISTS', message: 'เบอร์นี้สมัครไว้แล้ว กรุณาเข้าสู่ระบบ' });
    }
    throw error;
  }
  const csrfToken = createSession(req, res, 'member', id);
  res.status(201).json({ user: { id, displayName: cleanName, phone: cleanPhone, role: 'member' }, csrfToken });
});

router.post('/customer/login', async (req, res) => {
  const phone = String(req.body?.phone || '').replace(/\D/g, '');
  const pin = String(req.body?.pin || '');
  const ipKey = 'member-login-ip:' + req.ip;
  const phoneKey = 'member-login-phone:' + phone;
  if (isLimited(ipKey) || isLimited(phoneKey)) return res.status(429).json({ error: 'LOGIN_RATE_LIMIT', message: 'ลองเข้าสู่ระบบใหม่อีกครั้งในอีกสักครู่' });
  const member = db.prepare('SELECT id, name, phone, birthday, pin_hash FROM members WHERE phone = ?').get(phone);
  if (!/^0\d{8,9}$/.test(phone) || !member || !(await verifySecret(pin, member.pin_hash))) {
    return res.status(401).json({ error: 'LOGIN_FAILED', message: 'เบอร์โทรศัพท์หรือ PIN ไม่ถูกต้อง' });
  }
  clearAttempts(ipKey);
  clearAttempts(phoneKey);
  const csrfToken = createSession(req, res, 'member', member.id);
  res.json({ user: { id: member.id, displayName: member.name, phone: member.phone, role: 'member' }, csrfToken });
});

router.post('/customer/logout', requireCsrf, (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of attempts.entries()) if (value.until <= now) attempts.delete(key);
}, WINDOW_MS).unref();

export default router;
