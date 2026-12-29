import 'dotenv/config';
import bcrypt from 'bcryptjs';
import db from '../db.js';

const [, , username, password] = process.argv;

if (!username || !password || password.length < 8) {
  console.error('Usage: node scripts/create-admin.js <username> <password (min 8 chars)>');
  process.exit(1);
}

const hash = bcrypt.hashSync(password, 12);
const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
if (existing) {
  db.prepare('UPDATE admins SET password_hash = ? WHERE username = ?').run(hash, username);
  console.log(`Updated password for admin "${username}".`);
} else {
  db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(username, hash);
  console.log(`Created admin "${username}".`);
}
