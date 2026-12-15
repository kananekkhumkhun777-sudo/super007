import Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const databasePath = resolve(process.env.DATABASE_PATH || './data/super007.sqlite');
mkdirSync(dirname(databasePath), { recursive: true });

export const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function initializeDatabase() {
  const schema = readFileSync(resolve(here, 'schema.sql'), 'utf8');
  db.exec(schema);
  seedTables();
  seedProducts();
}

function seedTables() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM tables').get().count;
  if (count) return;
  const insert = db.prepare(
    'INSERT INTO tables (table_code, name, status, pin_hash, qr_token, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  const unavailablePinHash = () => {
    const salt = randomBytes(16);
    return 'scrypt$' + salt.toString('hex') + '$' + scryptSync(randomBytes(32).toString('hex'), salt, 64).toString('hex');
  };
  const create = db.transaction(() => {
    for (let number = 1; number <= 12; number += 1) {
      const code = String(number).padStart(2, '0');
      insert.run('T' + code, 'โต๊ะ ' + code, 'available', unavailablePinHash(), randomBytes(24).toString('base64url'), now);
    }
  });
  create();
}

function seedProducts() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (count) return;
  const insert = db.prepare(
    'INSERT INTO products (name, category, description, price_satang, stock, low_stock_at, is_alcoholic, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
  );
  const now = new Date().toISOString();
  const products = [
    ['เบียร์ลาเกอร์', 'เบียร์', 'เสิร์ฟเย็น • ขวด', 8900, 48, 8, 1],
    ['เบียร์พรีเมียม', 'เบียร์', 'เสิร์ฟเย็น • ขวด', 12900, 30, 6, 1],
    ['วิสกี้โซดา', 'ค็อกเทล', 'วิสกี้ • โซดา • มะนาว', 15900, 20, 5, 1],
    ['โมฮิโต้', 'ค็อกเทล', 'มิ้นต์ • มะนาว • โซดา', 18900, 18, 5, 1],
    ['น้ำอัดลม', 'ไม่มีแอลกอฮอล์', 'ขวดเย็น', 3500, 36, 8, 0],
    ['โซดา', 'ไม่มีแอลกอฮอล์', 'ขวดแก้ว', 2500, 36, 8, 0],
    ['เฟรนช์ฟรายส์', 'ของทานเล่น', 'ทอดกรอบพร้อมซอส', 9900, 24, 5, 0],
    ['ปีกไก่ทอด', 'ของทานเล่น', 'ซอสสูตรพิเศษ', 12900, 18, 4, 0]
  ];
  const seed = db.transaction(() => products.forEach((row) => insert.run(...row, now, now)));
  seed();
}
