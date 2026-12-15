import { Router } from 'express';
import { existsSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { requireAuth, requireCsrf, requireRole } from '../security.js';
import { imageUpload, uploadDirectory } from '../middleware/uploads.js';
import { createPromotionPost, listCustomerPromotions, listPromotionRules, listStaffPosts, savePromotion, updatePromotionPost } from '../services/promotions.js';
import { publishEvent } from '../services/events.js';

const router = Router();

async function sanitizeImage(file) {
  let metadata;
  try {
    metadata = await sharp(file.path, { failOn: 'warning', limitInputPixels: 20_000_000 }).metadata();
  } catch {
    return null;
  }
  if (!['jpeg', 'png', 'webp'].includes(metadata.format) || !metadata.width || !metadata.height || metadata.width * metadata.height > 20_000_000) return null;

  const imageName = randomUUID() + '.webp';
  const savedPath = join(uploadDirectory, imageName);
  try {
    await sharp(file.path, { failOn: 'warning', limitInputPixels: 20_000_000, sequentialRead: true })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toFile(savedPath);
    if (statSync(savedPath).size > 5 * 1024 * 1024) {
      unlinkSync(savedPath);
      return null;
    }
    unlinkSync(file.path);
    return { imageName, savedPath };
  } catch {
    if (existsSync(savedPath)) unlinkSync(savedPath);
    return null;
  }
}

router.get('/promotions', (_req, res) => res.json(listCustomerPromotions()));

router.get('/staff/promotions/rules', requireAuth, requireRole('staff', 'owner'), (_req, res) => {
  res.json({ rules: listPromotionRules() });
});

router.post('/staff/promotions/rules', requireAuth, requireRole('staff', 'owner'), requireCsrf, (req, res, next) => {
  try {
    const result = savePromotion(req.body || {}, req.auth);
    publishEvent('promotion.published', { promotionId: result.id });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

router.patch('/staff/promotions/rules/:id', requireAuth, requireRole('staff', 'owner'), requireCsrf, (req, res, next) => {
  try {
    const result = savePromotion(req.body || {}, req.auth, Number(req.params.id));
    publishEvent('promotion.published', { promotionId: result.id });
    res.json(result);
  } catch (error) { next(error); }
});

router.get('/staff/promotions/posts', requireAuth, requireRole('staff', 'owner'), (_req, res) => {
  res.json({ posts: listStaffPosts() });
});

router.post('/staff/promotions/posts', requireAuth, requireRole('staff', 'owner'), requireCsrf, imageUpload.single('image'), async (req, res, next) => {
  let imageName = null;
  let savedPath = null;
  try {
    if (req.file) {
      const sanitized = await sanitizeImage(req.file);
      if (!sanitized) {
        unlinkSync(req.file.path);
        return res.status(400).json({ error: 'IMAGE_CONTENT_INVALID', message: 'ไฟล์นี้ไม่ใช่ภาพ JPEG, PNG หรือ WebP ที่รองรับ' });
      }
      imageName = sanitized.imageName;
      savedPath = sanitized.savedPath;
    }
    const result = createPromotionPost(req.body || {}, req.auth, imageName);
    publishEvent('promotion.published', { postId: result.id });
    res.status(201).json(result);
  } catch (error) {
    if (req.file && existsSync(req.file.path)) unlinkSync(req.file.path);
    if (savedPath && existsSync(savedPath)) unlinkSync(savedPath);
    next(error);
  }
});

router.patch('/staff/promotions/posts/:id', requireAuth, requireRole('staff', 'owner'), requireCsrf, (req, res, next) => {
  try {
    const result = updatePromotionPost(Number(req.params.id), req.body || {}, req.auth);
    publishEvent('promotion.published', { postId: result.id });
    res.json(result);
  } catch (error) { next(error); }
});

export default router;
