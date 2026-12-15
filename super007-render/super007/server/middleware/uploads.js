import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const uploadDirectory = resolve(process.env.UPLOAD_DIR || './uploads/promotions');
mkdirSync(uploadDirectory, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, done) => done(null, uploadDirectory),
  filename: (_req, _file, done) => done(null, randomUUID() + '.upload')
});

export const imageUpload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8, parts: 10 },
  fileFilter: (_req, file, done) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      done(Object.assign(new Error('รองรับเฉพาะ JPEG, PNG และ WebP'), { code: 'IMAGE_TYPE_INVALID' }));
      return;
    }
    done(null, true);
  }
});
