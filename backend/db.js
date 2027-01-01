import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, 'decora.sqlite');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Base tables (compatible with existing installs)
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_slug TEXT DEFAULT NULL,
    pos TEXT NOT NULL DEFAULT 'tl',
    description TEXT NOT NULL DEFAULT '',
    img TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    cat TEXT NOT NULL REFERENCES categories(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
    name TEXT NOT NULL,
    sku TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    img TEXT NOT NULL DEFAULT '',
    images_json TEXT NOT NULL DEFAULT '[]',
    variants_json TEXT NOT NULL DEFAULT '[]',
    pos TEXT NOT NULL DEFAULT '50% 50%',
    visible INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS slides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    cta_label TEXT NOT NULL DEFAULT '',
    pos TEXT NOT NULL DEFAULT 'tl',
    img TEXT NOT NULL DEFAULT '',
    category_slug TEXT DEFAULT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payment_methods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'cod',
    instructions TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'Cash on Delivery',
    items_json TEXT NOT NULL,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL
  );
`);

// Non-destructive column migrations for existing databases
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('categories', 'parent_slug', 'TEXT DEFAULT NULL');
ensureColumn('categories', 'visible', 'INTEGER NOT NULL DEFAULT 1');

ensureColumn('products', 'sku', "TEXT NOT NULL DEFAULT ''");
ensureColumn('products', 'images_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('products', 'variants_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('products', 'visible', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('orders', 'payment_method', "TEXT NOT NULL DEFAULT 'Cash on Delivery'");

// Ensure unique SKU index (ignoring blank SKUs)
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_unique
  ON products(LOWER(TRIM(sku)))
  WHERE sku IS NOT NULL AND TRIM(sku) != ''
`);

// Seed initial settings if missing (no hardcoded contact info in UI; all editable in Admin)
const defaultSettings = [
  ['site_title_top', 'Rajpoot'],
  ['site_title_bottom', 'Decora'],
  ['announcement', 'New season: discover the Living Edit'],
  ['contact_email', 'hello@rajpootdecora.com'],
  ['contact_phone', ''],
  ['footer_text', 'Rajpoot Decora · Decoration for considered homes'],
];
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
db.transaction(() => {
  for (const [k, v] of defaultSettings) insertSetting.run(k, v);
  // Migrate spelling from Rajput -> Rajpoot for existing databases
  db.prepare("UPDATE settings SET value = 'Rajpoot' WHERE key = 'site_title_top' AND value = 'Rajput'").run();
  db.prepare("UPDATE settings SET value = REPLACE(value, 'Rajput', 'Rajpoot') WHERE key = 'footer_text' AND value LIKE '%Rajput%'").run();
  db.prepare("UPDATE settings SET value = 'hello@rajpootdecora.com' WHERE key = 'contact_email' AND value = 'hello@rajputdecora.com'").run();
})();

// Migrate/seed landing slides from existing top-level categories if slides table is empty
const slideCount = db.prepare('SELECT COUNT(*) AS c FROM slides').get().c;
if (slideCount === 0) {
  const existingCats = db
    .prepare('SELECT slug, name, pos, description, img, sort_order FROM categories WHERE parent_slug IS NULL ORDER BY sort_order ASC')
    .all();
  if (existingCats.length > 0) {
    const insertSlide = db.prepare(
      'INSERT INTO slides (title, subtitle, cta_label, pos, img, category_slug, sort_order, visible) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
    );
    db.transaction(() => {
      existingCats.forEach((c, idx) => {
        insertSlide.run(c.name, c.description, `View ${c.name.toLowerCase()}`, c.pos || 'tl', c.img, c.slug, idx);
      });
    })();
  }
}

// Seed default payment methods if empty
const pmCount = db.prepare('SELECT COUNT(*) AS c FROM payment_methods').get().c;
if (pmCount === 0) {
  const defaults = [
    ['Cash on Delivery', 'cod', 'Pay in cash when your order is delivered.', 0, 1],
    ['EasyPaisa', 'wallet', 'Send payment via EasyPaisa and include your transaction ID in order notes.', 1, 1],
    ['JazzCash', 'wallet', 'Send payment via JazzCash and include your transaction ID in order notes.', 2, 1],
    ['Bank Transfer', 'bank', 'Transfer to our bank account and share the receipt on WhatsApp.', 3, 1],
  ];
  const insertPm = db.prepare(
    'INSERT INTO payment_methods (name, type, instructions, sort_order, enabled) VALUES (?, ?, ?, ?, ?)'
  );
  db.transaction(() => {
    for (const row of defaults) insertPm.run(...row);
  })();
}

// Ensure configured admin account exists and remove old default dev username
const ADMIN_USER = 'Admin@gmail.com';
const ADMIN_PASS = 'admin12345@#';
const existingTargetAdmin = db.prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?)').get(ADMIN_USER);
if (!existingTargetAdmin) {
  const hash = bcrypt.hashSync(ADMIN_PASS, 12);
  db.prepare('DELETE FROM admins WHERE username = ?').run('admin');
  db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(ADMIN_USER, hash);
} else if (!bcrypt.compareSync(ADMIN_PASS, existingTargetAdmin.password_hash)) {
  const hash = bcrypt.hashSync(ADMIN_PASS, 12);
  db.prepare('UPDATE admins SET username = ?, password_hash = ? WHERE id = ?').run(ADMIN_USER, hash, existingTargetAdmin.id);
}

export default db;
