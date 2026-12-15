import { randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { audit } from '../security.js';

function ageFromBirthday(birthday) {
  const value = String(birthday || '');
  const date = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return -1;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  const localToday = parts.year + '-' + parts.month + '-' + parts.day;
  let age = Number(parts.year) - Number(value.slice(0, 4));
  if (localToday.slice(5) < value.slice(5)) age -= 1;
  if (value > localToday) return -1;
  return age;
}

function currentDiscount(product, nowIso) {
  const rows = db.prepare(
    'SELECT discount_percent FROM promotions WHERE active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?) AND (target = ? OR (target = ? AND product_id = ?))'
  ).all(nowIso, nowIso, 'ALL', 'PRODUCT', product.id);
  return rows.reduce((highest, row) => Math.max(highest, row.discount_percent), 0);
}

function createOrderNo() {
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return 'S7-' + day + '-' + randomBytes(3).toString('hex').toUpperCase();
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 30) throw Object.assign(new Error('กรุณาเลือกสินค้า 1–30 รายการ'), { status: 400, code: 'INVALID_ITEMS' });
  const normalized = new Map();
  for (const item of items) {
    const id = Number(item.productId);
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 50) {
      throw Object.assign(new Error('จำนวนสินค้าไม่ถูกต้อง'), { status: 400, code: 'INVALID_QUANTITY' });
    }
    normalized.set(id, (normalized.get(id) || 0) + quantity);
  }
  if ([...normalized.values()].some((quantity) => quantity > 50)) throw Object.assign(new Error('สั่งสินค้าได้ไม่เกิน 50 ชิ้นต่อรายการ'), { status: 400, code: 'INVALID_QUANTITY' });
  return normalized;
}

function buildItems(items, memberId) {
  const normalized = normalizeItems(items);
  const now = new Date().toISOString();
  const rows = [];
  const birthday = db.prepare('SELECT birthday FROM members WHERE id = ?').get(memberId)?.birthday;
  const memberAge = ageFromBirthday(birthday);
  for (const [productId, quantity] of normalized) {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(productId);
    if (!product) throw Object.assign(new Error('มีสินค้าที่ไม่พร้อมขาย'), { status: 409, code: 'PRODUCT_UNAVAILABLE' });
    if (product.stock < quantity) throw Object.assign(new Error('สินค้า ' + product.name + ' มีไม่พอ'), { status: 409, code: 'STOCK_UNAVAILABLE' });
    if (product.is_alcoholic && memberAge < 20) {
      throw Object.assign(new Error('บัญชีนี้ไม่ผ่านเกณฑ์อายุสำหรับสินค้าแอลกอฮอล์'), { status: 403, code: 'AGE_RESTRICTED' });
    }
    const base = product.price_satang * quantity;
    const discountPercent = currentDiscount(product, now);
    const discount = Math.round(base * discountPercent / 100);
    rows.push({
      product,
      quantity,
      discount,
      lineTotal: base - discount
    });
  }
  return rows;
}

function saveOrderItems(orderId, rows) {
  const insert = db.prepare(
    'INSERT INTO order_items (order_id, product_id, product_name, category, quantity, unit_price_satang, discount_satang, line_total_satang, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const takeStock = db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?');
  const movement = db.prepare(
    'INSERT INTO stock_movements (product_id, quantity_delta, reason, created_at) VALUES (?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  for (const row of rows) {
    const changed = takeStock.run(row.quantity, now, row.product.id, row.quantity);
    if (!changed.changes) throw Object.assign(new Error('สินค้า ' + row.product.name + ' เพิ่งหมด'), { status: 409, code: 'STOCK_UNAVAILABLE' });
    movement.run(row.product.id, -row.quantity, 'order', now);
    insert.run(orderId, row.product.id, row.product.name, row.product.category, row.quantity, row.product.price_satang, row.discount, row.lineTotal, '');
  }
}

export function createOrder(memberId, input) {
  const session = db.prepare('SELECT id, table_id FROM table_sessions WHERE member_id = ? AND status = ?').get(memberId, 'active');
  if (!session) throw Object.assign(new Error('ยังไม่มีโต๊ะที่เปิดอยู่'), { status: 409, code: 'NO_ACTIVE_TABLE' });
  const rows = buildItems(input.items || [], memberId);
  const subtotal = rows.reduce((sum, row) => sum + row.product.price_satang * row.quantity, 0);
  const discount = rows.reduce((sum, row) => sum + row.discount, 0);
  const total = subtotal - discount;
  const now = new Date().toISOString();
  const create = db.transaction(() => {
    const orderNo = createOrderNo();
    const id = db.prepare(
      'INSERT INTO orders (order_no, table_session_id, member_id, status, subtotal_satang, discount_satang, total_satang, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(orderNo, session.id, memberId, 'pending', subtotal, discount, total, String(input.note || '').slice(0, 500), now, now).lastInsertRowid;
    saveOrderItems(id, rows);
    audit('member', memberId, 'order.created', 'order', id, { orderNo, total });
    return getOrder(id);
  });
  return create();
}

export function updatePendingOrder(memberId, orderId, input) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND member_id = ?').get(orderId, memberId);
  if (!order || order.status !== 'pending') throw Object.assign(new Error('แก้ไขได้เฉพาะออเดอร์ที่รอยืนยัน'), { status: 409, code: 'ORDER_NOT_EDITABLE' });
  const now = new Date().toISOString();
  const update = db.transaction(() => {
    const oldItems = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(orderId);
    for (const item of oldItems) {
      if (!item.product_id) continue;
      db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?').run(item.quantity, now, item.product_id);
      db.prepare('INSERT INTO stock_movements (product_id, quantity_delta, reason, created_at) VALUES (?, ?, ?, ?)')
        .run(item.product_id, item.quantity, 'order_edit_restore', now);
    }
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(orderId);
    const rows = buildItems(input.items || [], memberId);
    const subtotal = rows.reduce((sum, row) => sum + row.product.price_satang * row.quantity, 0);
    const discount = rows.reduce((sum, row) => sum + row.discount, 0);
    const total = subtotal - discount;
    db.prepare('UPDATE orders SET subtotal_satang = ?, discount_satang = ?, total_satang = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(subtotal, discount, total, String(input.note || '').slice(0, 500), now, orderId);
    saveOrderItems(orderId, rows);
    audit('member', memberId, 'order.updated', 'order', orderId, { total });
    return getOrder(orderId);
  });
  return update();
}

export function cancelPendingOrder(memberId, orderId, actorType = 'member', actorId = memberId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND member_id = ?').get(orderId, memberId);
  if (!order || order.status !== 'pending') throw Object.assign(new Error('ยกเลิกได้เฉพาะออเดอร์ที่รอยืนยัน'), { status: 409, code: 'ORDER_NOT_CANCELLABLE' });
  const now = new Date().toISOString();
  const cancel = db.transaction(() => {
    const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(orderId);
    for (const item of items) {
      if (!item.product_id) continue;
      db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?').run(item.quantity, now, item.product_id);
      db.prepare('INSERT INTO stock_movements (product_id, quantity_delta, reason, created_at) VALUES (?, ?, ?, ?)')
        .run(item.product_id, item.quantity, 'order_cancel_restore', now);
    }
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run('cancelled', now, orderId, 'pending');
    audit(actorType, actorId, 'order.cancelled', 'order', orderId);
  });
  cancel();
  return getOrder(orderId);
}

export function updateOrderStatus(orderId, nextStatus, actor) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw Object.assign(new Error('ไม่พบออเดอร์'), { status: 404, code: 'ORDER_NOT_FOUND' });
  const allowed = { pending: ['preparing', 'cancelled'], preparing: ['served'], served: [], cancelled: [] };
  if (!allowed[order.status]?.includes(nextStatus)) throw Object.assign(new Error('เปลี่ยนสถานะออเดอร์นี้ไม่ได้'), { status: 409, code: 'ORDER_TRANSITION_INVALID' });
  if (nextStatus === 'cancelled') {
    cancelPendingOrder(order.member_id, order.id, 'staff', actor.id);
  } else {
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run(nextStatus, new Date().toISOString(), order.id, order.status);
    audit('staff', actor.id, 'order.status_changed', 'order', order.id, { from: order.status, to: nextStatus });
  }
  return getOrder(order.id);
}

export function getOrder(id) {
  const order = db.prepare(
    'SELECT o.*, t.table_code AS tableCode, t.name AS tableName, m.name AS memberName, p.receipt_no AS receiptNo, p.method AS paymentMethod, p.paid_at AS paidAt FROM orders o JOIN table_sessions s ON s.id = o.table_session_id JOIN tables t ON t.id = s.table_id JOIN members m ON m.id = o.member_id LEFT JOIN payments p ON p.order_id = o.id WHERE o.id = ?'
  ).get(id);
  if (!order) return null;
  order.items = db.prepare(
    'SELECT id, product_id AS productId, product_name AS name, category, quantity, unit_price_satang AS unitPrice, discount_satang AS discount, line_total_satang AS lineTotal, note FROM order_items WHERE order_id = ? ORDER BY id'
  ).all(id);
  order.paid = Boolean(order.receiptNo);
  return order;
}

export function listOrders({ memberId, limit = 100 } = {}) {
  const rows = memberId == null
    ? db.prepare('SELECT id FROM orders ORDER BY created_at DESC LIMIT ?').all(limit)
    : db.prepare('SELECT id FROM orders WHERE member_id = ? ORDER BY created_at DESC LIMIT ?').all(memberId, limit);
  return rows.map((row) => getOrder(row.id));
}

export function currentCustomerSession(memberId) {
  const session = db.prepare(
    'SELECT s.id AS sessionId, s.opened_at AS openedAt, t.id AS tableId, t.table_code AS tableCode, t.name AS tableName FROM table_sessions s JOIN tables t ON t.id = s.table_id WHERE s.member_id = ? AND s.status = ?'
  ).get(memberId, 'active');
  if (!session) return null;
  session.orders = listOrders({ memberId, limit: 30 }).filter((order) => order.table_session_id === session.sessionId);
  return session;
}
