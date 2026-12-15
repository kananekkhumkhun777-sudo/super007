import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { emitKeypressEvents } from 'node:readline';
import { createInterface as createPrompt } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { resolve } from 'node:path';

const envPath = resolve('.env');
if (existsSync(envPath)) {
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator > 0) {
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

function askHidden(label) {
  return new Promise((resolveValue, reject) => {
    if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
      reject(new Error('ต้องเปิด setup ใน Terminal แบบโต้ตอบเพื่อกรอกรหัสผ่านอย่างปลอดภัย'));
      return;
    }
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdout.write(label);
    let value = '';
    const onKey = (character, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        stdin.setRawMode(false);
        stdin.off('keypress', onKey);
        reject(new Error('ยกเลิกการตั้งค่า'));
      } else if (key.name === 'return' || key.name === 'enter') {
        stdin.setRawMode(false);
        stdin.off('keypress', onKey);
        stdout.write('\n');
        resolveValue(value);
      } else if (key.name === 'backspace') {
        value = value.slice(0, -1);
      } else if (character && !key.ctrl && !key.meta) {
        value += character;
      }
    };
    stdin.on('keypress', onKey);
  });
}

function makeSecret() {
  return randomBytes(48).toString('base64url');
}

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  process.env.SESSION_SECRET = makeSecret();
  const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const kept = existing.split(/\r?\n/).filter((line) => !line.startsWith('SESSION_SECRET=')).join('\n').trim();
  writeFileSync(envPath, (kept ? kept + '\n' : '') + 'SESSION_SECRET=' + process.env.SESSION_SECRET + '\n', { mode: 0o600 });
  console.log('สร้าง SESSION_SECRET ในไฟล์ .env แล้ว');
}

const { db, initializeDatabase } = await import('./db.js');
const { hashSecret } = await import('./security.js');
initializeDatabase();
const prompt = createPrompt({ input: stdin, output: stdout });

async function createAccount(role, label) {
  const username = (await prompt.question(label + ' username: ')).trim().toLowerCase();
  const displayName = (await prompt.question(label + ' ชื่อที่แสดง: ')).trim();
  const password = await askHidden(label + ' password (อย่างน้อย 10 ตัวอักษร): ');
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error('username ใช้ a–z, 0–9, จุด, ขีดกลางหรือขีดล่าง 3–40 ตัวอักษร');
  if (displayName.length < 2 || displayName.length > 80) throw new Error('กรุณากรอกชื่อที่แสดงให้ถูกต้อง');
  if (password.length < 10) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร');
  const passwordHash = await hashSecret(password);
  db.prepare(
    'INSERT INTO staff_users (username, password_hash, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(username, passwordHash, displayName, role, new Date().toISOString());
  console.log('เพิ่มบัญชี' + label + 'แล้ว');
}

async function setInitialTablePin() {
  const pin = await askHidden('T01 PIN (6 หลัก): ');
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN โต๊ะ T01 ต้องเป็นตัวเลข 6 หลัก');
  const pinHash = await hashSecret(pin);
  const updated = db.prepare('UPDATE tables SET pin_hash = ? WHERE table_code = ? AND status = ?')
    .run(pinHash, 'T01', 'available');
  if (!updated.changes) throw new Error('ไม่พบโต๊ะ T01 ที่พร้อมใช้งาน');
}

try {
  const existing = db.prepare('SELECT role FROM staff_users').all();
  if (!existing.some((row) => row.role === 'staff')) await createAccount('staff', 'พนักงาน');
  if (!existing.some((row) => row.role === 'owner')) await createAccount('owner', 'เจ้าของร้าน');
  await setInitialTablePin();
  console.log('ตั้งค่าระบบเรียบร้อย เริ่มใช้งานด้วยคำสั่ง npm start');
} catch (error) {
  console.error('ตั้งค่าไม่สำเร็จ: ' + error.message);
  process.exitCode = 1;
} finally {
  prompt.close();
  db.close();
}
