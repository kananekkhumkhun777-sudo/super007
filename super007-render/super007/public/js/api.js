let csrfToken = '';

export function setCsrfToken(value) {
  csrfToken = typeof value === 'string' ? value : '';
}

export function getCsrfToken() {
  return csrfToken;
}

export async function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch('/api' + path, {
    method,
    headers,
    body,
    credentials: 'same-origin',
    cache: 'no-store'
  });
  let payload = {};
  try { payload = await response.json(); } catch { payload = {}; }
  if (payload.csrfToken) setCsrfToken(payload.csrfToken);
  if (!response.ok) {
    const error = new Error(payload.message || humanError(payload.error) || 'ทำรายการไม่สำเร็จ');
    error.status = response.status;
    error.code = payload.error;
    throw error;
  }
  return payload;
}

export function humanError(code) {
  const messages = {
    TABLE_ALREADY_OPEN: 'โต๊ะนี้เปิดใช้งานอยู่แล้ว กรุณาเรียกพนักงาน',
    MEMBER_HAS_ACTIVE_TABLE: 'บัญชีนี้มีโต๊ะที่เปิดอยู่ กรุณากลับไปยังโต๊ะเดิม',
    TABLE_CREDENTIAL_INVALID: 'รหัสโต๊ะหรือ PIN ไม่ถูกต้อง',
    TABLE_NOT_FOUND: 'ไม่พบรหัสโต๊ะนี้',
    AGE_RESTRICTED: 'บัญชีนี้ยังไม่ผ่านเกณฑ์อายุ 20 ปี',
    STOCK_UNAVAILABLE: 'สินค้ามีไม่พอ กรุณาปรับจำนวนแล้วลองอีกครั้ง',
    NO_ACTIVE_TABLE: 'ไม่พบโต๊ะที่เปิดอยู่',
    TABLE_HAS_UNFINISHED_ORDERS: 'ยังปิดโต๊ะไม่ได้ มีออเดอร์ที่กำลังทำหรือยังไม่ได้รับชำระ',
    PAYMENT_ALREADY_RECORDED: 'ออเดอร์นี้รับชำระแล้ว',
    ORDER_NOT_SERVED: 'รับชำระได้หลังจากเสิร์ฟออเดอร์แล้ว'
  };
  return messages[code] || '';
}

export function formatMoney(satang = 0) {
  return new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB', maximumFractionDigits: 2 }).format(Number(satang || 0) / 100);
}

export function formatDate(value, options = {}) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '—';
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok', ...options }).format(date);
}

export function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

export function toast(message, type = 'success') {
  const region = document.getElementById('toastRegion');
  if (!region) return;
  const item = document.createElement('div');
  item.className = 'toast' + (type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : '');
  item.textContent = message;
  region.append(item);
  setTimeout(() => item.remove(), 3600);
}
