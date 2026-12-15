import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const envPath = resolve(root, '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envPath);

const [{ default: express }, { default: helmet }, { initializeDatabase, db }, { loadSession, verifyOrigin }, { uploadDirectory }, authModule, customerModule, staffModule, ownerModule, promotionsModule, eventsModule] = await Promise.all([
  import('express'),
  import('helmet'),
  import('./db.js'),
  import('./security.js'),
  import('./middleware/uploads.js'),
  import('./routes/auth.js'),
  import('./routes/customer.js'),
  import('./routes/staff.js'),
  import('./routes/owner.js'),
  import('./routes/promotions.js'),
  import('./routes/events.js')
]);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET ต้องมีอย่างน้อย 32 ตัวอักษร กรุณารัน npm run setup');
  process.exit(1);
}

initializeDatabase();
const app = express();
const port = Number(process.env.PORT || 3000);
const publicDirectory = resolve(root, 'public');
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: '64kb' }));
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
app.use((req, _res, next) => {
  const header = req.headers.cookie || '';
  req.cookies = Object.fromEntries(header.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const separator = part.indexOf('=');
    return [decodeURIComponent(part.slice(0, separator)), decodeURIComponent(part.slice(separator + 1))];
  }));
  next();
});
app.use(loadSession);
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return verifyOrigin(req, res, next);
  next();
});
app.get('/health', (_req, res) => res.json({ status: 'ok', brand: 'SUPER007' }));
app.use('/api/auth', authModule.default);
app.use('/api/customer', customerModule.default);
app.use('/api/staff', staffModule.default);
app.use('/api', promotionsModule.default);
app.use('/api/owner', ownerModule.default);
app.use('/api/events', eventsModule.default);
app.use('/uploads/promotions', express.static(uploadDirectory, {
  dotfiles: 'deny',
  index: false,
  maxAge: '7d',
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
  }
}));
app.use(express.static(publicDirectory, { extensions: ['html'], index: 'index.html', dotfiles: 'deny' }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'API_NOT_FOUND', message: 'ไม่พบรายการที่เรียก' }));
app.get(/.*/, (_req, res) => res.sendFile(resolve(publicDirectory, 'index.html')));
app.use((error, _req, res, _next) => {
  if (res.headersSent) return;
  if (error?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'IMAGE_TOO_LARGE', message: 'รูปต้องมีขนาดไม่เกิน 5 MB' });
  if (error?.code === 'IMAGE_TYPE_INVALID') return res.status(400).json({ error: 'IMAGE_TYPE_INVALID', message: error.message });
  const status = Number(error?.status) || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: error?.code || 'SERVER_ERROR', message: status >= 500 ? 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่' : error.message });
});

const cleanup = setInterval(() => {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}, 60 * 60 * 1000);
cleanup.unref();
const server = app.listen(port, () => console.log('SUPER007 พร้อมใช้งานที่ http://localhost:' + port));
process.on('SIGINT', () => server.close(() => { db.close(); process.exit(0); }));
process.on('SIGTERM', () => server.close(() => { db.close(); process.exit(0); }));
