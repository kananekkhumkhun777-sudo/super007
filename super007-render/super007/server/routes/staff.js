import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireCsrf, requireRole } from '../security.js';
import { addTable, closeTable, listTables, rotateTablePin } from '../services/tables.js';
import { listOrders, updateOrderStatus } from '../services/orders.js';
import { getReceipt, recordPayment } from '../services/payments.js';
import { publishEvent } from '../services/events.js';
import { createQrDataUrl } from '../qr.js';

const router = Router();
router.use(requireAuth, requireRole('staff', 'owner'));

function money(value) {
  return Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
}

router.get('/tables', (_req, res) => {
  const baseUrl = String(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const tables = listTables().map((table) => ({
    ...table,
    qrUrl: baseUrl + '/?table=' + encodeURIComponent(table.tableCode) + '&qr=' + encodeURIComponent(table.qrToken)
  }));
  res.json({ tables });
});

router.post('/tables', requireCsrf, async (req, res, next) => {
  try {
    const table = await addTable(req.body?.name, req.auth);
    publishEvent('table.updated', { tableCode: table.tableCode });
    res.status(201).json({ table });
  } catch (error) { next(error); }
});

router.get('/tables/:code/qr', async (req, res, next) => {
  try {
    const table = listTables().find((item) => item.tableCode === req.params.code.toUpperCase());
    if (!table) return res.status(404).json({ error: 'TABLE_NOT_FOUND' });
    const baseUrl = String(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const qrUrl = baseUrl + '/?table=' + encodeURIComponent(table.tableCode) + '&qr=' + encodeURIComponent(table.qrToken);
    res.json({ qrUrl, dataUrl: await createQrDataUrl(qrUrl) });
  } catch (error) { next(error); }
});

router.post('/tables/:code/close', requireCsrf, async (req, res, next) => {
  try {
    const result = await closeTable(req.params.code, req.auth);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    publishEvent('table.updated', { tableCode: req.params.code });
    res.json({ ok: true, nextPin: result.newPin });
  } catch (error) { next(error); }
});

router.post('/tables/:code/pin/rotate', requireCsrf, async (req, res, next) => {
  try {
    const result = await rotateTablePin(req.params.code, req.auth);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ pin: result.pin });
  } catch (error) { next(error); }
});

router.get('/orders', (_req, res) => {
  const orders = listOrders({ limit: 200 });
  res.json({ orders });
});

router.patch('/orders/:id/status', requireCsrf, (req, res, next) => {
  try {
    const order = updateOrderStatus(Number(req.params.id), String(req.body?.status || ''), req.auth);
    publishEvent('order.updated', { orderId: order.id, tableCode: order.tableCode });
    publishEvent('stock.updated');
    res.json({ order });
  } catch (error) { next(error); }
});

router.post('/orders/:id/payments', requireCsrf, (req, res, next) => {
  try {
    const order = recordPayment(Number(req.params.id), String(req.body?.method || ''), req.auth);
    publishEvent('payment.updated', { orderId: order.id });
    res.status(201).json({ order });
  } catch (error) { next(error); }
});

router.get('/orders/:id/receipt', (req, res) => {
  const receipt = getReceipt(Number(req.params.id));
  if (!receipt) return res.status(404).json({ error: 'ORDER_NOT_FOUND' });
  res.json({ receipt });
});

router.get('/products', (_req, res) => {
  const products = db.prepare(
    'SELECT id, name, category, description, price_satang AS priceSatang, stock, low_stock_at AS lowStockAt, is_alcoholic AS isAlcoholic, active FROM products ORDER BY category, name'
  ).all();
  res.json({ products });
});

router.post('/products', requireCsrf, (req, res, next) => {
  try {
    const input = req.body || {};
    const name = String(input.name || '').trim();
    const category = String(input.category || '').trim();
    const price = money(input.priceSatang);
    const stock = Number(input.stock);
    if (name.length < 2 || name.length > 120 || !category || category.length > 60 || price == null || !Number.isSafeInteger(stock) || stock < 0) {
      return res.status(400).json({ error: 'PRODUCT_INVALID', message: 'กรุณาตรวจชื่อ หมวด ราคา และสต็อกสินค้า' });
    }
    const now = new Date().toISOString();
    const id = db.prepare(
      'INSERT INTO products (name, category, description, price_satang, stock, low_stock_at, is_alcoholic, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
    ).run(name, category, String(input.description || '').slice(0, 300), price, stock, Math.max(0, Number(input.lowStockAt) || 0), input.isAlcoholic ? 1 : 0, now, now).lastInsertRowid;
    if (stock) db.prepare(
      'INSERT INTO stock_movements (product_id, quantity_delta, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, stock, 'initial_stock', req.auth.id, now);
    publishEvent('stock.updated', { productId: id });
    res.status(201).json({ id });
  } catch (error) { next(error); }
});

router.patch('/products/:id', requireCsrf, (req, res) => {
  const id = Number(req.params.id);
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product) return res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
  const input = req.body || {};
  const name = String(input.name ?? product.name).trim();
  const category = String(input.category ?? product.category).trim();
  const description = String(input.description ?? product.description).slice(0, 300);
  const price = input.priceSatang == null ? product.price_satang : money(input.priceSatang);
  const lowStockAt = input.lowStockAt == null ? product.low_stock_at : Number(input.lowStockAt);
  const active = input.active == null ? product.active : input.active ? 1 : 0;
  if (name.length < 2 || !category || price == null || !Number.isSafeInteger(lowStockAt) || lowStockAt < 0) return res.status(400).json({ error: 'PRODUCT_INVALID' });
  db.prepare(
    'UPDATE products SET name = ?, category = ?, description = ?, price_satang = ?, low_stock_at = ?, is_alcoholic = ?, active = ?, updated_at = ? WHERE id = ?'
  ).run(name, category, description, price, lowStockAt, input.isAlcoholic == null ? product.is_alcoholic : input.isAlcoholic ? 1 : 0, active, new Date().toISOString(), id);
  publishEvent('stock.updated', { productId: id });
  res.json({ ok: true });
});

router.post('/products/:id/stock', requireCsrf, (req, res) => {
  const id = Number(req.params.id);
  const delta = Number(req.body?.delta);
  const reason = String(req.body?.reason || '').trim().slice(0, 120);
  const product = db.prepare('SELECT id, stock FROM products WHERE id = ?').get(id);
  if (!product) return res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
  if (!Number.isSafeInteger(delta) || delta === 0 || product.stock + delta < 0) return res.status(400).json({ error: 'STOCK_CHANGE_INVALID' });
  const now = new Date().toISOString();
  const update = db.transaction(() => {
    db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?').run(delta, now, id);
    db.prepare('INSERT INTO stock_movements (product_id, quantity_delta, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, delta, reason || 'manual_adjustment', req.auth.id, now);
  });
  update();
  publishEvent('stock.updated', { productId: id });
  res.json({ stock: product.stock + delta });
});

export default router;
