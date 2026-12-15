import { randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { audit } from '../security.js';
import { getOrder } from './orders.js';

export function recordPayment(orderId, method, cashier) {
  if (!['cash', 'transfer', 'card', 'other'].includes(method)) {
    throw Object.assign(new Error('กรุณาเลือกช่องทางรับชำระ'), { status: 400, code: 'PAYMENT_METHOD_INVALID' });
  }
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw Object.assign(new Error('ไม่พบออเดอร์'), { status: 404, code: 'ORDER_NOT_FOUND' });
  if (order.status !== 'served') throw Object.assign(new Error('รับชำระได้หลังเสิร์ฟออเดอร์แล้ว'), { status: 409, code: 'ORDER_NOT_SERVED' });
  if (db.prepare('SELECT id FROM payments WHERE order_id = ?').get(orderId)) {
    throw Object.assign(new Error('ออเดอร์นี้บันทึกรับชำระแล้ว'), { status: 409, code: 'PAYMENT_ALREADY_RECORDED' });
  }
  const now = new Date().toISOString();
  const dateKey = now.slice(0, 10).replaceAll('-', '');
  const receiptNo = 'S7R-' + dateKey + '-' + randomBytes(4).toString('hex').toUpperCase();
  const save = db.transaction(() => {
    db.prepare(
      'INSERT INTO payments (order_id, amount_satang, method, receipt_no, cashier_id, paid_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(orderId, order.total_satang, method, receiptNo, cashier.id, now);
    audit('staff', cashier.id, 'payment.recorded', 'order', orderId, { receiptNo, method, amount: order.total_satang });
  });
  try {
    save();
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      throw Object.assign(new Error('ออเดอร์นี้บันทึกรับชำระแล้ว'), { status: 409, code: 'PAYMENT_ALREADY_RECORDED' });
    }
    throw error;
  }
  return getOrder(orderId);
}

export function getReceipt(orderId) {
  const order = getOrder(orderId);
  if (!order) return null;
  const cashier = order.receiptNo
    ? db.prepare('SELECT u.display_name AS name FROM payments p JOIN staff_users u ON u.id = p.cashier_id WHERE p.order_id = ?').get(orderId)
    : null;
  return { ...order, cashierName: cashier?.name || null };
}
