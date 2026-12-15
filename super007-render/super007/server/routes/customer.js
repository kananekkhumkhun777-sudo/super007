import { Router } from 'express';
import { db } from '../db.js';
import { requireCsrf, requireCustomer } from '../security.js';
import { verifyTableAccess, openTable } from '../services/tables.js';
import { currentCustomerSession, createOrder, updatePendingOrder, cancelPendingOrder, listOrders } from '../services/orders.js';
import { listCustomerPromotions } from '../services/promotions.js';
import { publishEvent } from '../services/events.js';

const router = Router();
const pinAttempts = new Map();
const PIN_WINDOW_MS = 10 * 60 * 1000;

function limitedPinAttempt(key) {
  const now = Date.now();
  const entry = pinAttempts.get(key);
  if (!entry || entry.until <= now) {
    pinAttempts.set(key, { count: 1, until: now + PIN_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > 8;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of pinAttempts.entries()) if (entry.until <= now) pinAttempts.delete(key);
}, PIN_WINDOW_MS).unref();

router.post('/table/verify', async (req, res) => {
  if (req.body?.tablePin) {
    const key = 'table-pin:' + req.ip;
    if (limitedPinAttempt(key)) return res.status(429).json({ error: 'TABLE_PIN_RATE_LIMIT', message: 'ลองกรอกรหัสโต๊ะใหม่อีกครั้งในอีกสักครู่' });
  }
  const result = await verifyTableAccess(req.body || {});
  if (req.body?.tablePin && result.ok) pinAttempts.delete('table-pin:' + req.ip);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  res.json({ table: result.table });
});

router.post('/table/open', requireCustomer, requireCsrf, async (req, res) => {
  if (req.body?.tablePin) {
    const key = 'table-pin:' + req.ip;
    if (limitedPinAttempt(key)) return res.status(429).json({ error: 'TABLE_PIN_RATE_LIMIT', message: 'ลองกรอกรหัสโต๊ะใหม่อีกครั้งในอีกสักครู่' });
  }
  const verified = await verifyTableAccess(req.body || {});
  if (!verified.ok) return res.status(verified.status).json({ error: verified.error });
  if (req.body?.tablePin) pinAttempts.delete('table-pin:' + req.ip);
  const opened = await openTable(verified.table.code, req.auth.id);
  if (!opened.ok) return res.status(opened.status).json({ error: opened.error });
  publishEvent('table.updated', { tableCode: opened.session.tableCode });
  res.status(201).json({ session: opened.session });
});

router.get('/session', requireCustomer, (_req, res) => {
  const session = currentCustomerSession(_req.auth.id);
  if (!session) return res.status(404).json({ error: 'NO_ACTIVE_TABLE' });
  res.json({ session });
});

router.get('/menu', (_req, res) => {
  const products = db.prepare(
    'SELECT id, name, category, description, price_satang AS priceSatang, stock, low_stock_at AS lowStockAt, is_alcoholic AS isAlcoholic FROM products WHERE active = 1 ORDER BY category, name'
  ).all();
  res.json({ products });
});

router.get('/promotions', (_req, res) => {
  res.json(listCustomerPromotions());
});

router.get('/orders', requireCustomer, (req, res) => {
  res.json({ orders: listOrders({ memberId: req.auth.id, limit: 50 }) });
});

router.post('/orders', requireCustomer, requireCsrf, (req, res, next) => {
  try {
    const order = createOrder(req.auth.id, req.body || {});
    publishEvent('order.updated', { orderId: order.id, tableCode: order.tableCode });
    publishEvent('stock.updated');
    res.status(201).json({ order });
  } catch (error) {
    next(error);
  }
});

router.patch('/orders/:id', requireCustomer, requireCsrf, (req, res, next) => {
  try {
    const order = updatePendingOrder(req.auth.id, Number(req.params.id), req.body || {});
    publishEvent('order.updated', { orderId: order.id });
    publishEvent('stock.updated');
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

router.post('/orders/:id/cancel', requireCustomer, requireCsrf, (req, res, next) => {
  try {
    const order = cancelPendingOrder(req.auth.id, Number(req.params.id));
    publishEvent('order.updated', { orderId: order.id });
    publishEvent('stock.updated');
    res.json({ order });
  } catch (error) {
    next(error);
  }
});

router.post('/staff-request', requireCustomer, requireCsrf, (req, res) => {
  const session = currentCustomerSession(req.auth.id);
  if (!session) return res.status(409).json({ error: 'NO_ACTIVE_TABLE' });
  publishEvent('staff.requested', { tableCode: session.tableCode });
  db.prepare(
    'INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run('member', req.auth.id, 'staff.requested', 'table', String(session.tableId), JSON.stringify({ tableCode: session.tableCode }), new Date().toISOString());
  res.json({ ok: true });
});

export default router;
