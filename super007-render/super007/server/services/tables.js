import { randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from '../db.js';
import { audit, hashSecret, verifySecret } from '../security.js';

function equalToken(received, expected) {
  const left = Buffer.from(String(received || ''));
  const right = Buffer.from(String(expected || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function verifyTableAccess(input) {
  const hasPin = typeof input.tablePin === 'string' && input.tablePin.length > 0;
  const hasQr = typeof input.qrToken === 'string' && input.qrToken.length > 0;
  if (hasPin === hasQr) return { ok: false, status: 400, error: 'TABLE_CREDENTIAL_REQUIRED' };
  const table = db.prepare('SELECT * FROM tables WHERE table_code = ?').get(String(input.tableCode || '').trim().toUpperCase());
  if (!table) return { ok: false, status: 404, error: 'TABLE_NOT_FOUND' };
  const valid = hasPin
    ? await verifySecret(input.tablePin, table.pin_hash)
    : equalToken(input.qrToken, table.qr_token);
  if (!valid) return { ok: false, status: 401, error: 'TABLE_CREDENTIAL_INVALID' };
  if (table.status !== 'available') return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
  return { ok: true, table: { id: table.id, code: table.table_code, name: table.name } };
}

export async function openTable(tableCode, memberId) {
  const table = db.prepare('SELECT id, table_code, name, status FROM tables WHERE table_code = ?')
    .get(String(tableCode || '').trim().toUpperCase());
  if (!table) return { ok: false, status: 404, error: 'TABLE_NOT_FOUND' };
  if (table.status !== 'available') return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
  const existing = db.prepare('SELECT id, table_id FROM table_sessions WHERE member_id = ? AND status = ?').get(memberId, 'active');
  if (existing) return { ok: false, status: 409, error: 'MEMBER_HAS_ACTIVE_TABLE' };
  const now = new Date().toISOString();
  try {
    const activate = db.transaction(() => {
      const updated = db.prepare('UPDATE tables SET status = ? WHERE id = ? AND status = ?').run('active', table.id, 'available');
      if (!updated.changes) return null;
      const sessionId = db.prepare(
        'INSERT INTO table_sessions (table_id, member_id, status, opened_at) VALUES (?, ?, ?, ?)'
      ).run(table.id, memberId, 'active', now).lastInsertRowid;
      audit('member', memberId, 'table.opened', 'table', table.id, { sessionId });
      return { sessionId, tableId: table.id, tableCode: table.table_code, tableName: table.name, openedAt: now };
    });
    const session = activate();
    if (!session) return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
    return { ok: true, session };
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
    }
    throw error;
  }
}

export async function closeTable(tableCode, actor) {
  const table = db.prepare('SELECT * FROM tables WHERE table_code = ?').get(String(tableCode || '').toUpperCase());
  if (!table || table.status !== 'active') return { ok: false, status: 409, error: 'TABLE_NOT_ACTIVE' };
  const nextPin = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
  const nextPinHash = await hashSecret(nextPin);
  const now = new Date().toISOString();
  const close = db.transaction(() => {
    const currentTable = db.prepare('SELECT id, status FROM tables WHERE id = ?').get(table.id);
    if (!currentTable || currentTable.status !== 'active') return { ok: false, status: 409, error: 'TABLE_NOT_ACTIVE' };
    const activeSession = db.prepare('SELECT id FROM table_sessions WHERE table_id = ? AND status = ?').get(table.id, 'active');
    if (!activeSession) return { ok: false, status: 409, error: 'TABLE_SESSION_MISSING' };
    const incomplete = db.prepare(
      'SELECT COUNT(*) AS count FROM orders o LEFT JOIN payments p ON p.order_id = o.id WHERE o.table_session_id = ? AND (o.status IN (?, ?) OR (o.status = ? AND p.id IS NULL))'
    ).get(activeSession.id, 'pending', 'preparing', 'served').count;
    if (incomplete) return { ok: false, status: 409, error: 'TABLE_HAS_UNFINISHED_ORDERS' };
    db.prepare('UPDATE table_sessions SET status = ?, closed_at = ? WHERE id = ? AND status = ?')
      .run('closed', now, activeSession.id, 'active');
    const updated = db.prepare('UPDATE tables SET status = ?, pin_hash = ? WHERE id = ? AND status = ?')
      .run('available', nextPinHash, table.id, 'active');
    if (!updated.changes) throw Object.assign(new Error('โต๊ะเปลี่ยนสถานะแล้ว'), { code: 'TABLE_CLOSE_RACE' });
    audit('staff', actor.id, 'table.closed', 'table', table.id, { sessionId: activeSession.id });
    return { ok: true, sessionId: activeSession.id };
  });
  const result = close();
  return result.ok ? { ...result, newPin: nextPin } : result;
}

export async function rotateTablePin(tableCode, actor) {
  const table = db.prepare('SELECT id, status FROM tables WHERE table_code = ?').get(String(tableCode || '').toUpperCase());
  if (!table) return { ok: false, status: 404, error: 'TABLE_NOT_FOUND' };
  if (table.status === 'active') return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
  const pin = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
  const pinHash = await hashSecret(pin);
  const updated = db.prepare('UPDATE tables SET pin_hash = ? WHERE id = ? AND status = ?').run(pinHash, table.id, 'available');
  if (!updated.changes) return { ok: false, status: 409, error: 'TABLE_ALREADY_OPEN' };
  audit('staff', actor.id, 'table.pin_rotated', 'table', table.id);
  return { ok: true, pin };
}

export async function addTable(name, actor) {
  const pin = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
  const pinHash = await hashSecret(pin);
  const existing = db.prepare('SELECT table_code FROM tables').all();
  let number = 1;
  while (existing.some((row) => row.table_code === 'T' + String(number).padStart(2, '0'))) number += 1;
  const tableCode = 'T' + String(number).padStart(2, '0');
  const qrToken = randomBytes(24).toString('base64url');
  const displayName = String(name || 'โต๊ะ ' + tableCode).slice(0, 60);
  const id = db.prepare(
    'INSERT INTO tables (table_code, name, status, pin_hash, qr_token, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(tableCode, displayName, 'available', pinHash, qrToken, new Date().toISOString()).lastInsertRowid;
  audit('staff', actor.id, 'table.created', 'table', id, { tableCode });
  return { id, tableCode, name: displayName, pin, qrToken };
}

export function listTables() {
  return db.prepare(
    'SELECT t.id, t.table_code AS tableCode, t.name, t.status, s.id AS sessionId, s.opened_at AS openedAt, m.name AS memberName, (SELECT COUNT(*) FROM orders o WHERE o.table_session_id = s.id AND o.status != ?) AS orderCount, t.qr_token AS qrToken FROM tables t LEFT JOIN table_sessions s ON s.table_id = t.id AND s.status = ? LEFT JOIN members m ON m.id = s.member_id ORDER BY t.table_code'
  ).all('cancelled', 'active');
}
