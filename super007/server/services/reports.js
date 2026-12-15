import { db } from '../db.js';

function queryBounds(from, to) {
  const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  const today = todayParts.year + '-' + todayParts.month + '-' + todayParts.day;
  const start = String(from || today);
  const end = String(to || today);
  const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!validDate(start) || !validDate(end) || start > end) {
    throw Object.assign(new Error('กรุณาเลือกช่วงวันที่ให้ถูกต้อง'), { status: 400, code: 'REPORT_RANGE_INVALID' });
  }
  return {
    start,
    end,
    startUtc: new Date(start + 'T00:00:00+07:00').toISOString(),
    endUtc: new Date(end + 'T23:59:59.999+07:00').toISOString()
  };
}

export function getSalesReport(from, to) {
  const range = queryBounds(from, to);
  const paid = db.prepare(
    'SELECT COUNT(*) AS orders, COALESCE(SUM(p.amount_satang), 0) AS amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.paid_at BETWEEN ? AND ? AND o.status = ?'
  ).get(range.startUtc, range.endUtc, 'served');
  const unpaid = db.prepare(
    'SELECT COUNT(*) AS orders, COALESCE(SUM(o.total_satang), 0) AS amount FROM orders o LEFT JOIN payments p ON p.order_id = o.id WHERE o.status = ? AND p.id IS NULL AND o.created_at BETWEEN ? AND ?'
  ).get('served', range.startUtc, range.endUtc);
  const categories = db.prepare(
    'SELECT oi.category, SUM(oi.quantity) AS quantity, SUM(oi.line_total_satang) AS amount FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN payments p ON p.order_id = o.id WHERE o.status = ? AND p.paid_at BETWEEN ? AND ? GROUP BY oi.category ORDER BY amount DESC'
  ).all('served', range.startUtc, range.endUtc);
  const topItems = db.prepare(
    'SELECT oi.product_name AS name, SUM(oi.quantity) AS quantity, SUM(oi.line_total_satang) AS amount FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN payments p ON p.order_id = o.id WHERE o.status = ? AND p.paid_at BETWEEN ? AND ? GROUP BY oi.product_name ORDER BY quantity DESC LIMIT 8'
  ).all('served', range.startUtc, range.endUtc);
  return {
    range: { from: range.start, to: range.end },
    paid: { orders: paid.orders, amountSatang: paid.amount },
    unpaid: { orders: unpaid.orders, amountSatang: unpaid.amount },
    categories: categories.map((row) => ({ ...row, amountSatang: row.amount })),
    topItems: topItems.map((row) => ({ ...row, amountSatang: row.amount }))
  };
}

export function saveReport(report, ownerId) {
  return db.prepare(
    'INSERT INTO reports (range_start, range_end, payload_json, created_by, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(report.range.from, report.range.to, JSON.stringify(report), ownerId, new Date().toISOString()).lastInsertRowid;
}
