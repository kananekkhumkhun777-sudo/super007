import { db } from '../db.js';
import { audit } from '../security.js';

export function listCustomerPromotions() {
  const now = new Date().toISOString();
  const rules = db.prepare(
    'SELECT p.id, p.name, p.discount_percent AS discountPercent, p.target, p.product_id AS productId, pr.name AS productName, p.starts_at AS startsAt, p.ends_at AS endsAt FROM promotions p LEFT JOIN products pr ON pr.id = p.product_id WHERE p.active = 1 AND (p.starts_at IS NULL OR p.starts_at <= ?) AND (p.ends_at IS NULL OR p.ends_at >= ?) ORDER BY p.discount_percent DESC'
  ).all(now, now);
  const posts = db.prepare(
    'SELECT id, message, image_path AS imagePath, alt_text AS altText, created_at AS createdAt FROM promotion_posts WHERE published = 1 AND archived = 0 ORDER BY created_at DESC LIMIT 20'
  ).all().map((post) => ({ ...post, imageUrl: post.imagePath ? '/uploads/promotions/' + post.imagePath : null }));
  return { rules, posts };
}

export function listPromotionRules() {
  return db.prepare(
    'SELECT p.id, p.name, p.discount_percent AS discountPercent, p.target, p.product_id AS productId, pr.name AS productName, p.starts_at AS startsAt, p.ends_at AS endsAt, p.active FROM promotions p LEFT JOIN products pr ON pr.id = p.product_id ORDER BY p.active DESC, p.id DESC'
  ).all();
}

export function savePromotion(input, actor, id = null) {
  const name = String(input.name || '').trim();
  const discount = Number(input.discountPercent);
  const target = input.target === 'PRODUCT' ? 'PRODUCT' : 'ALL';
  const productId = target === 'PRODUCT' ? Number(input.productId) : null;
  if (name.length < 2 || name.length > 100) throw Object.assign(new Error('ชื่อโปรโมชั่นต้องยาว 2–100 ตัวอักษร'), { status: 400, code: 'PROMOTION_NAME_INVALID' });
  if (!Number.isInteger(discount) || discount < 1 || discount > 80) throw Object.assign(new Error('ส่วนลดต้องอยู่ระหว่าง 1–80%'), { status: 400, code: 'PROMOTION_DISCOUNT_INVALID' });
  if (target === 'PRODUCT' && !db.prepare('SELECT id FROM products WHERE id = ?').get(productId)) {
    throw Object.assign(new Error('ไม่พบสินค้าที่เลือก'), { status: 400, code: 'PROMOTION_PRODUCT_INVALID' });
  }
  const toIso = (value) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) throw Object.assign(new Error('วันและเวลาโปรโมชั่นไม่ถูกต้อง'), { status: 400, code: 'PROMOTION_DATES_INVALID' });
    return date.toISOString();
  };
  const startsAt = toIso(input.startsAt);
  const endsAt = toIso(input.endsAt);
  if (startsAt && endsAt && startsAt > endsAt) throw Object.assign(new Error('วันสิ้นสุดต้องอยู่หลังวันเริ่ม'), { status: 400, code: 'PROMOTION_DATES_INVALID' });
  const active = input.active === false || input.active === 'false' ? 0 : 1;
  if (id == null) {
    const result = db.prepare(
      'INSERT INTO promotions (name, discount_percent, target, product_id, starts_at, ends_at, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(name, discount, target, productId, startsAt, endsAt, active, new Date().toISOString());
    audit('staff', actor.id, 'promotion.created', 'promotion', result.lastInsertRowid);
    return { id: result.lastInsertRowid };
  }
  const result = db.prepare(
    'UPDATE promotions SET name = ?, discount_percent = ?, target = ?, product_id = ?, starts_at = ?, ends_at = ?, active = ? WHERE id = ?'
  ).run(name, discount, target, productId, startsAt, endsAt, active, id);
  if (!result.changes) throw Object.assign(new Error('ไม่พบโปรโมชั่น'), { status: 404, code: 'PROMOTION_NOT_FOUND' });
  audit('staff', actor.id, 'promotion.updated', 'promotion', id);
  return { id };
}

export function createPromotionPost(input, actor, imagePath) {
  const message = String(input.message || '').trim().slice(0, 800);
  const altText = String(input.altText || '').trim().slice(0, 160);
  if (!message && !imagePath) throw Object.assign(new Error('กรุณาใส่ข้อความหรือเลือกรูปอย่างน้อยหนึ่งอย่าง'), { status: 400, code: 'PROMOTION_POST_EMPTY' });
  const now = new Date().toISOString();
  const result = db.prepare(
    'INSERT INTO promotion_posts (message, image_path, alt_text, published, archived, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, 0, ?, ?, ?)'
  ).run(message, imagePath || null, altText, actor.id, now, now);
  audit('staff', actor.id, 'promotion.post_published', 'promotion_post', result.lastInsertRowid);
  return { id: result.lastInsertRowid };
}

export function updatePromotionPost(id, input, actor) {
  const published = input.published === false || input.published === 'false' ? 0 : 1;
  const archived = input.archived === true || input.archived === 'true' ? 1 : 0;
  const result = db.prepare(
    'UPDATE promotion_posts SET published = ?, archived = ?, updated_at = ? WHERE id = ?'
  ).run(published, archived, new Date().toISOString(), id);
  if (!result.changes) throw Object.assign(new Error('ไม่พบประกาศ'), { status: 404, code: 'PROMOTION_POST_NOT_FOUND' });
  audit('staff', actor.id, 'promotion.post_updated', 'promotion_post', id, { published, archived });
  return { id: Number(id), published: Boolean(published), archived: Boolean(archived) };
}

export function listStaffPosts() {
  return db.prepare(
    'SELECT id, message, image_path AS imagePath, alt_text AS altText, published, archived, created_at AS createdAt FROM promotion_posts ORDER BY created_at DESC LIMIT 100'
  ).all().map((post) => ({ ...post, imageUrl: post.imagePath ? '/uploads/promotions/' + post.imagePath : null }));
}
