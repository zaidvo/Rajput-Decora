import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import XLSX from 'xlsx';
import AdmZip from 'adm-zip';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 4000;

// Fail fast if JWT_SECRET is missing or weak — no fallback secret allowed
const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 16) {
  console.error('FATAL: JWT_SECRET environment variable must be set and at least 16 characters long.');
  process.exit(1);
}

app.set('trust proxy', 1);

const uploadsDir = path.join(__dirname, 'uploads');
const productsUploadDir = path.join(uploadsDir, 'products');
fs.mkdirSync(productsUploadDir, { recursive: true });

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));

// Rate limiters
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
});

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order submissions. Please wait a few minutes.' },
});

// --- Helpers ---

function slugify(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function isValidImageBuffer(buf) {
  if (!buf || buf.length < 4) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WEBP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function saveValidatedImage(buffer, originalName) {
  const ext = path.extname(originalName || '.jpg').toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    throw new Error(`Unsupported image extension: ${ext || 'none'}`);
  }
  if (!isValidImageBuffer(buffer)) {
    throw new Error(`Invalid or corrupted image file: ${path.basename(originalName || 'file')}`);
  }
  const filename = `p-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(productsUploadDir, filename), buffer);
  return `/uploads/products/${filename}`;
}

function parseJsonArray(raw, fallback = []) {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function normalizeVariants(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map((v) => ({
        label: String(v?.label ?? v?.name ?? '').trim(),
        price_delta: Math.round(Number(v?.price_delta ?? v?.price_diff ?? 0)) || 0,
      }))
      .filter((v) => v.label);
  }
  const str = String(input).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    return normalizeVariants(parseJsonArray(str, []));
  }
  // Support formats like "Small:0, Medium:+500, Large:+1200" or "Small|0; Large|1000"
  return str
    .split(/[,;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [labelPart, deltaPart] = part.split(/[:|=]/);
      const label = (labelPart || '').trim();
      const delta = Math.round(Number(String(deltaPart || '0').replace(/[^0-9.-]/g, ''))) || 0;
      return { label, price_delta: delta };
    })
    .filter((v) => v.label);
}

function formatProduct(row) {
  const images = parseJsonArray(row.images_json, []);
  const primary = row.img || images[0] || '';
  const mergedImages = primary && !images.includes(primary) ? [primary, ...images] : images.length ? images : primary ? [primary] : [];
  return {
    id: row.id,
    cat: row.cat,
    name: row.name,
    sku: row.sku || '',
    price: row.price,
    desc: row.description ?? row.desc ?? '',
    details: row.details || '',
    img: primary,
    images: mergedImages,
    variants: normalizeVariants(parseJsonArray(row.variants_json, [])),
    pos: row.pos || '50% 50%',
    visible: row.visible !== 0,
  };
}

// Auth helpers
function getAdminFromReq(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const admin = getAdminFromReq(req);
  if (!admin) return res.status(401).json({ error: 'Authentication required' });
  req.admin = admin;
  next();
}

// Memory-based Multer for validated uploads
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024 },
});

// --- Public & Storefront API ---

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/settings', (_req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json(obj);
});

app.put('/api/settings', requireAdmin, (req, res) => {
  const body = req.body || {};
  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    for (const [k, v] of Object.entries(body)) {
      if (typeof k === 'string' && k.length <= 64) {
        upsert.run(k, String(v ?? '').trim());
      }
    }
  })();
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json(obj);
});

app.get('/api/slides', (req, res) => {
  const includeHidden = req.query.all === '1' && Boolean(getAdminFromReq(req));
  const sql = includeHidden
    ? 'SELECT * FROM slides ORDER BY sort_order ASC, id ASC'
    : 'SELECT * FROM slides WHERE visible = 1 ORDER BY sort_order ASC, id ASC';
  const rows = db.prepare(sql).all();
  res.json(rows.map((r) => ({ ...r, visible: r.visible !== 0 })));
});

app.post('/api/slides', requireAdmin, (req, res) => {
  const { title, subtitle = '', cta_label = '', pos = 'tl', img = '', category_slug = null, sort_order, visible = true } = req.body || {};
  if (!String(title || '').trim() || !String(img || '').trim()) {
    return res.status(400).json({ error: 'Slide title and image are required.' });
  }
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM slides').get().m;
  const order = sort_order !== undefined && sort_order !== '' ? Number(sort_order) : maxOrder + 1;
  const info = db
    .prepare(
      'INSERT INTO slides (title, subtitle, cta_label, pos, img, category_slug, sort_order, visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      String(title).trim(),
      String(subtitle).trim(),
      String(cta_label).trim(),
      ['rt', 'tl', 'mid'].includes(pos) ? pos : 'tl',
      String(img).trim(),
      category_slug || null,
      order,
      visible ? 1 : 0
    );
  const created = db.prepare('SELECT * FROM slides WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ ...created, visible: created.visible !== 0 });
});

app.put('/api/slides/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM slides WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Slide not found' });
  const {
    title = existing.title,
    subtitle = existing.subtitle,
    cta_label = existing.cta_label,
    pos = existing.pos,
    img = existing.img,
    category_slug = existing.category_slug,
    sort_order = existing.sort_order,
    visible = existing.visible !== 0,
  } = req.body || {};

  db.prepare(
    'UPDATE slides SET title = ?, subtitle = ?, cta_label = ?, pos = ?, img = ?, category_slug = ?, sort_order = ?, visible = ? WHERE id = ?'
  ).run(
    String(title).trim(),
    String(subtitle).trim(),
    String(cta_label).trim(),
    ['rt', 'tl', 'mid'].includes(pos) ? pos : 'tl',
    String(img).trim(),
    category_slug || null,
    Number(sort_order) || 0,
    visible ? 1 : 0,
    req.params.id
  );
  const updated = db.prepare('SELECT * FROM slides WHERE id = ?').get(req.params.id);
  res.json({ ...updated, visible: updated.visible !== 0 });
});

app.patch('/api/slides/reorder', requireAdmin, (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids)) return res.status(400).json({ error: 'ids array required' });
  const stmt = db.prepare('UPDATE slides SET sort_order = ? WHERE id = ?');
  db.transaction(() => {
    ids.forEach((id, idx) => stmt.run(idx, id));
  })();
  res.json({ ok: true });
});

app.delete('/api/slides/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM slides WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Slide not found' });
  res.json({ deleted: Number(req.params.id) });
});

// --- Categories & Subcategories ---

app.get('/api/categories', (req, res) => {
  const includeHidden = req.query.all === '1' && Boolean(getAdminFromReq(req));
  const sql = includeHidden
    ? `SELECT c.slug, c.name, c.parent_slug, c.pos, c.description AS desc, c.img, c.sort_order, c.visible,
        (SELECT COUNT(*) FROM products p WHERE p.cat = c.slug) AS product_count,
        (SELECT COUNT(*) FROM categories sub WHERE sub.parent_slug = c.slug) AS subcategory_count
       FROM categories c ORDER BY c.sort_order ASC, c.name ASC`
    : `SELECT c.slug, c.name, c.parent_slug, c.pos, c.description AS desc, c.img, c.sort_order, c.visible
       FROM categories c WHERE c.visible = 1 ORDER BY c.sort_order ASC, c.name ASC`;
  const rows = db.prepare(sql).all();
  res.json(rows.map((r) => ({ ...r, visible: r.visible !== 0 })));
});

app.post('/api/categories', requireAdmin, (req, res) => {
  const { name, slug: rawSlug, parent_slug = null, pos = 'tl', desc = '', img = '', sort_order, visible = true } = req.body || {};
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Category name is required.' });
  const slug = slugify(rawSlug || name);
  if (!slug || slug === 'admin' || slug === 'top') {
    return res.status(400).json({ error: 'Invalid or reserved category slug.' });
  }
  if (db.prepare('SELECT slug FROM categories WHERE slug = ?').get(slug)) {
    return res.status(409).json({ error: `Category slug "${slug}" already exists.` });
  }
  const parent = parent_slug ? String(parent_slug).trim() : null;
  if (parent && !db.prepare('SELECT slug FROM categories WHERE slug = ?').get(parent)) {
    return res.status(400).json({ error: `Parent category "${parent}" does not exist.` });
  }
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM categories').get().m;
  const order = sort_order !== undefined && sort_order !== '' ? Number(sort_order) : maxOrder + 1;

  db.prepare(
    'INSERT INTO categories (slug, name, parent_slug, pos, description, img, sort_order, visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    slug,
    String(name).trim(),
    parent,
    ['rt', 'tl', 'mid'].includes(pos) ? pos : 'tl',
    String(desc).trim(),
    String(img).trim(),
    order,
    visible ? 1 : 0
  );
  const created = db
    .prepare('SELECT slug, name, parent_slug, pos, description AS desc, img, sort_order, visible FROM categories WHERE slug = ?')
    .get(slug);
  res.status(201).json({ ...created, visible: created.visible !== 0 });
});

app.patch('/api/categories/reorder', requireAdmin, (req, res) => {
  const { slugs } = req.body || {};
  if (!Array.isArray(slugs)) return res.status(400).json({ error: 'slugs array required' });
  const stmt = db.prepare('UPDATE categories SET sort_order = ? WHERE slug = ?');
  db.transaction(() => {
    slugs.forEach((s, idx) => stmt.run(idx, s));
  })();
  res.json({ ok: true });
});

app.put('/api/categories/:slug', requireAdmin, (req, res) => {
  const oldSlug = req.params.slug;
  const existing = db.prepare('SELECT * FROM categories WHERE slug = ?').get(oldSlug);
  if (!existing) return res.status(404).json({ error: 'Category not found' });

  const {
    name = existing.name,
    slug: rawNewSlug = existing.slug,
    parent_slug = existing.parent_slug,
    pos = existing.pos,
    desc = existing.description,
    img = existing.img,
    sort_order = existing.sort_order,
    visible = existing.visible !== 0,
  } = req.body || {};

  const newSlug = slugify(rawNewSlug || name);
  if (!newSlug || newSlug === 'admin' || newSlug === 'top') {
    return res.status(400).json({ error: 'Invalid or reserved category slug.' });
  }
  if (newSlug !== oldSlug && db.prepare('SELECT slug FROM categories WHERE slug = ?').get(newSlug)) {
    return res.status(409).json({ error: `Category slug "${newSlug}" already exists.` });
  }

  const parent = parent_slug ? String(parent_slug).trim() : null;
  if (parent === oldSlug || parent === newSlug) {
    return res.status(400).json({ error: 'A category cannot be its own parent.' });
  }
  if (parent) {
    // Prevent cycles by walking up ancestor chain
    let cur = parent;
    const seen = new Set([oldSlug, newSlug]);
    while (cur) {
      if (seen.has(cur)) return res.status(400).json({ error: 'Circular category hierarchy is not allowed.' });
      seen.add(cur);
      const row = db.prepare('SELECT parent_slug FROM categories WHERE slug = ?').get(cur);
      if (!row) return res.status(400).json({ error: `Parent category "${parent}" does not exist.` });
      cur = row.parent_slug;
    }
  }

  db.transaction(() => {
    if (newSlug !== oldSlug) {
      db.pragma('foreign_keys = OFF');
      db.prepare(
        'UPDATE categories SET slug = ?, name = ?, parent_slug = ?, pos = ?, description = ?, img = ?, sort_order = ?, visible = ? WHERE slug = ?'
      ).run(
        newSlug,
        String(name).trim(),
        parent,
        ['rt', 'tl', 'mid'].includes(pos) ? pos : 'tl',
        String(desc).trim(),
        String(img).trim(),
        Number(sort_order) || 0,
        visible ? 1 : 0,
        oldSlug
      );
      db.prepare('UPDATE products SET cat = ? WHERE cat = ?').run(newSlug, oldSlug);
      db.prepare('UPDATE categories SET parent_slug = ? WHERE parent_slug = ?').run(newSlug, oldSlug);
      db.prepare('UPDATE slides SET category_slug = ? WHERE category_slug = ?').run(newSlug, oldSlug);
      db.pragma('foreign_keys = ON');
    } else {
      db.prepare(
        'UPDATE categories SET name = ?, parent_slug = ?, pos = ?, description = ?, img = ?, sort_order = ?, visible = ? WHERE slug = ?'
      ).run(
        String(name).trim(),
        parent,
        ['rt', 'tl', 'mid'].includes(pos) ? pos : 'tl',
        String(desc).trim(),
        String(img).trim(),
        Number(sort_order) || 0,
        visible ? 1 : 0,
        oldSlug
      );
    }
  })();

  const updated = db
    .prepare('SELECT slug, name, parent_slug, pos, description AS desc, img, sort_order, visible FROM categories WHERE slug = ?')
    .get(newSlug);
  res.json({ ...updated, visible: updated.visible !== 0 });
});

app.delete('/api/categories/:slug', requireAdmin, (req, res) => {
  const { slug } = req.params;
  const existing = db.prepare('SELECT slug FROM categories WHERE slug = ?').get(slug);
  if (!existing) return res.status(404).json({ error: 'Category not found' });

  const prodCount = db.prepare('SELECT COUNT(*) AS c FROM products WHERE cat = ?').get(slug).c;
  const subCount = db.prepare('SELECT COUNT(*) AS c FROM categories WHERE parent_slug = ?').get(slug).c;
  if (prodCount > 0 || subCount > 0) {
    return res.status(409).json({
      error: `Cannot delete category: it still contains ${prodCount} product(s) and ${subCount} subcategory(ies). Move them to another category first.`,
    });
  }

  db.prepare('UPDATE slides SET category_slug = NULL WHERE category_slug = ?').run(slug);
  db.prepare('DELETE FROM categories WHERE slug = ?').run(slug);
  res.json({ deleted: slug });
});

// --- Products ---

app.get('/api/products', (req, res) => {
  const includeHidden = req.query.all === '1' && Boolean(getAdminFromReq(req));
  const { cat } = req.query;
  let rows;
  if (cat) {
    rows = includeHidden
      ? db.prepare('SELECT * FROM products WHERE cat = ? ORDER BY rowid ASC').all(cat)
      : db
          .prepare(
            'SELECT p.* FROM products p JOIN categories c ON c.slug = p.cat WHERE p.cat = ? AND p.visible = 1 AND c.visible = 1 ORDER BY p.rowid ASC'
          )
          .all(cat);
  } else {
    rows = includeHidden
      ? db.prepare('SELECT * FROM products ORDER BY rowid ASC').all()
      : db
          .prepare(
            'SELECT p.* FROM products p JOIN categories c ON c.slug = p.cat WHERE p.visible = 1 AND c.visible = 1 ORDER BY p.rowid ASC'
          )
          .all();
  }
  res.json(rows.map(formatProduct));
});

app.post('/api/products', requireAdmin, (req, res) => {
  const {
    cat,
    name,
    sku = '',
    price,
    desc = '',
    details = '',
    img = '',
    images = [],
    variants = [],
    pos = '50% 50%',
    visible = true,
  } = req.body || {};

  if (!cat || !String(name || '').trim() || price === undefined || Number.isNaN(Number(price))) {
    return res.status(400).json({ error: 'Category, name, and valid price are required.' });
  }
  const cleanSku = String(sku || '').trim();
  const imgList = Array.isArray(images) ? images.map((x) => String(x).trim()).filter(Boolean) : [];
  const primaryImg = String(img || imgList[0] || '').trim();
  const finalImages = primaryImg && !imgList.includes(primaryImg) ? [primaryImg, ...imgList] : imgList;
  const cleanVariants = normalizeVariants(variants);

  const id = 'p' + Date.now() + crypto.randomBytes(2).toString('hex');
  try {
    db.prepare(
      `INSERT INTO products (id, cat, name, sku, price, description, details, img, images_json, variants_json, pos, visible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      cat,
      String(name).trim(),
      cleanSku,
      Math.max(0, Math.round(Number(price))),
      String(desc),
      String(details),
      primaryImg,
      JSON.stringify(finalImages),
      JSON.stringify(cleanVariants),
      String(pos || '50% 50%'),
      visible ? 1 : 0
    );
    const created = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.status(201).json(formatProduct(created));
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? `SKU "${cleanSku}" already exists.` : err.message });
  }
});

app.put('/api/products/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Product not found' });

  const {
    cat = existing.cat,
    name = existing.name,
    sku = existing.sku,
    price = existing.price,
    desc = existing.description,
    details = existing.details,
    img = existing.img,
    images,
    variants,
    pos = existing.pos,
    visible = existing.visible !== 0,
  } = req.body || {};

  const cleanSku = String(sku || '').trim();
  const imgList =
    images !== undefined
      ? (Array.isArray(images) ? images : []).map((x) => String(x).trim()).filter(Boolean)
      : parseJsonArray(existing.images_json, []);
  const primaryImg = String(img || imgList[0] || '').trim();
  const finalImages = primaryImg && !imgList.includes(primaryImg) ? [primaryImg, ...imgList] : imgList;
  const cleanVariants =
    variants !== undefined ? normalizeVariants(variants) : normalizeVariants(parseJsonArray(existing.variants_json, []));

  try {
    db.prepare(
      `UPDATE products
       SET cat = ?, name = ?, sku = ?, price = ?, description = ?, details = ?, img = ?, images_json = ?, variants_json = ?, pos = ?, visible = ?
       WHERE id = ?`
    ).run(
      cat,
      String(name).trim(),
      cleanSku,
      Math.max(0, Math.round(Number(price))),
      String(desc),
      String(details),
      primaryImg,
      JSON.stringify(finalImages),
      JSON.stringify(cleanVariants),
      String(pos || '50% 50%'),
      visible ? 1 : 0,
      id
    );
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json(formatProduct(updated));
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? `SKU "${cleanSku}" already exists.` : err.message });
  }
});

app.delete('/api/products/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Product not found' });
  res.json({ deleted: req.params.id });
});

// --- Validated Image Uploads ---

app.post('/api/upload', requireAdmin, imageUpload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image file provided' });
  try {
    const url = saveValidatedImage(req.file.buffer, req.file.originalname);
    res.json({ url });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/upload-multiple', requireAdmin, imageUpload.array('files', 12), (req, res) => {
  if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No image files provided' });
  try {
    const urls = req.files.map((f) => saveValidatedImage(f.buffer, f.originalname));
    res.json({ urls });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Bulk Import (Excel + ZIP of images) ---

app.post(
  '/api/import',
  requireAdmin,
  importUpload.fields([
    { name: 'excel', maxCount: 1 },
    { name: 'zip', maxCount: 1 },
  ]),
  (req, res) => {
    const mode = req.body?.mode === 'commit' ? 'commit' : 'preview';
    const excelFile = req.files?.excel?.[0];
    const zipFile = req.files?.zip?.[0];

    if (!excelFile) {
      return res.status(400).json({ error: 'Excel file (.xlsx, .xls, or .csv) is required.' });
    }

    let rows = [];
    try {
      const wb = XLSX.read(excelFile.buffer, { type: 'buffer' });
      const sheetName = wb.SheetNames[0];
      if (!sheetName) return res.status(400).json({ error: 'Excel file has no sheets.' });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    } catch (err) {
      return res.status(400).json({ error: 'Could not read Excel file: ' + err.message });
    }

    // Index ZIP entries by lowercase basename (preventing directory traversal)
    const zipMap = new Map();
    if (zipFile) {
      try {
        const zip = new AdmZip(zipFile.buffer);
        for (const entry of zip.getEntries()) {
          if (entry.isDirectory) continue;
          const base = path.basename(entry.entryName);
          if (!base || base.startsWith('.') || entry.entryName.includes('__MACOSX')) continue;
          zipMap.set(base.toLowerCase(), entry);
        }
      } catch (err) {
        return res.status(400).json({ error: 'Could not read ZIP file: ' + err.message });
      }
    }

    const existingCats = new Map(
      db.prepare('SELECT slug, name FROM categories').all().map((c) => [c.slug, c.name])
    );
    const findBySku = db.prepare('SELECT * FROM products WHERE LOWER(TRIM(sku)) = LOWER(TRIM(?))');
    const findByCatTitle = db.prepare('SELECT * FROM products WHERE cat = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))');

    const errors = [];
    const warnings = [];
    const newCategories = new Map();
    const parsedItems = [];

    const getField = (row, ...keys) => {
      for (const k of keys) {
        if (row[k] !== undefined && row[k] !== '') return row[k];
        const found = Object.keys(row).find((rk) => rk.trim().toLowerCase() === k.toLowerCase());
        if (found && row[found] !== undefined && row[found] !== '') return row[found];
      }
      return '';
    };

    rows.forEach((row, idx) => {
      const rowNum = idx + 2; // Excel row number (header = 1)
      const rawCat = String(getField(row, 'Category')).trim();
      const title = String(getField(row, 'Title', 'Name')).trim();
      const sku = String(getField(row, 'SKU')).trim();
      const rawPrice = getField(row, 'Price_Rs', 'Price');
      const price = Math.round(Number(String(rawPrice).replace(/[^0-9.-]/g, '')));
      const desc = String(getField(row, 'Description')).trim();
      const details = String(getField(row, 'Details')).trim();
      const rawVariants = getField(row, 'Variants');
      const imageFile = String(getField(row, 'Image_File')).trim();
      const allImageFilesRaw = String(getField(row, 'All_Image_Files')).trim();

      if (!rawCat) {
        errors.push({ row: rowNum, message: 'Missing Category' });
        return;
      }
      if (!title) {
        errors.push({ row: rowNum, message: 'Missing Title' });
        return;
      }
      if (rawPrice === '' || Number.isNaN(price) || price < 0) {
        errors.push({ row: rowNum, message: `Invalid Price_Rs "${rawPrice}"` });
        return;
      }

      const catSlug = slugify(rawCat);
      if (!catSlug || catSlug === 'admin' || catSlug === 'top') {
        errors.push({ row: rowNum, message: `Invalid Category "${rawCat}"` });
        return;
      }
      if (!existingCats.has(catSlug) && !newCategories.has(catSlug)) {
        newCategories.set(catSlug, rawCat);
      }

      const requestedFiles = [];
      if (imageFile) requestedFiles.push(imageFile);
      if (allImageFilesRaw) {
        allImageFilesRaw
          .split(/[,;|\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((f) => {
            if (!requestedFiles.includes(f)) requestedFiles.push(f);
          });
      }

      const missingImages = [];
      for (const f of requestedFiles) {
        if (f.startsWith('/uploads/') || f.startsWith('http://') || f.startsWith('https://')) continue;
        const entry = zipMap.get(path.basename(f).toLowerCase());
        if (!entry) {
          missingImages.push(f);
        } else {
          const ext = path.extname(entry.entryName).toLowerCase();
          if (!ALLOWED_IMAGE_EXTS.has(ext) || !isValidImageBuffer(entry.getData())) {
            errors.push({ row: rowNum, message: `Invalid image file in ZIP: ${f}` });
            return;
          }
        }
      }
      if (missingImages.length > 0) {
        warnings.push({ row: rowNum, message: `Image(s) not found in ZIP: ${missingImages.join(', ')}` });
      }

      const variants = normalizeVariants(rawVariants);
      const existing = sku ? findBySku.get(sku) : findByCatTitle.get(catSlug, title);

      parsedItems.push({
        row: rowNum,
        action: existing ? 'update' : 'create',
        existingId: existing?.id || null,
        catSlug,
        catName: rawCat,
        title,
        sku,
        price,
        desc,
        details,
        variants,
        requestedFiles,
      });
    });

    if (mode === 'preview') {
      return res.json({
        mode: 'preview',
        total: rows.length,
        toCreate: parsedItems.filter((i) => i.action === 'create').length,
        toUpdate: parsedItems.filter((i) => i.action === 'update').length,
        newCategories: [...newCategories.entries()].map(([slug, name]) => ({ slug, name })),
        errors,
        warnings,
        items: parsedItems.slice(0, 100),
      });
    }

    // Commit mode
    const savedZipUrls = new Map();
    const resolveImageUrl = (f) => {
      if (f.startsWith('/uploads/') || f.startsWith('http://') || f.startsWith('https://')) return f;
      const key = path.basename(f).toLowerCase();
      if (savedZipUrls.has(key)) return savedZipUrls.get(key);
      const entry = zipMap.get(key);
      if (!entry) return null;
      const url = saveValidatedImage(entry.getData(), entry.entryName);
      savedZipUrls.set(key, url);
      return url;
    };

    let created = 0;
    let updated = 0;

    const insertCat = db.prepare(
      'INSERT OR IGNORE INTO categories (slug, name, parent_slug, pos, description, img, sort_order, visible) VALUES (?, ?, NULL, ?, ?, ?, ?, 1)'
    );
    const insertProd = db.prepare(
      `INSERT INTO products (id, cat, name, sku, price, description, details, img, images_json, variants_json, pos, visible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '50% 50%', 1)`
    );
    const updateProd = db.prepare(
      `UPDATE products SET cat = ?, name = ?, sku = ?, price = ?, description = ?, details = ?, img = ?, images_json = ?, variants_json = ?
       WHERE id = ?`
    );

    db.transaction(() => {
      let nextOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM categories').get().m + 1;
      for (const [slug, name] of newCategories.entries()) {
        insertCat.run(slug, name, 'tl', '', '', nextOrder++);
      }

      for (const item of parsedItems) {
        const urls = item.requestedFiles.map(resolveImageUrl).filter(Boolean);
        // Re-check match inside transaction in case duplicate rows appeared in the same sheet
        const existing = item.sku
          ? findBySku.get(item.sku)
          : findByCatTitle.get(item.catSlug, item.title);

        if (existing) {
          const prevImgs = parseJsonArray(existing.images_json, []);
          const finalImgs = urls.length ? urls : prevImgs;
          const primary = finalImgs[0] || existing.img || '';
          updateProd.run(
            item.catSlug,
            item.title,
            item.sku || existing.sku || '',
            item.price,
            item.desc || existing.description,
            item.details || existing.details,
            primary,
            JSON.stringify(finalImgs),
            JSON.stringify(item.variants.length ? item.variants : parseJsonArray(existing.variants_json, [])),
            existing.id
          );
          updated++;
        } else {
          const id = 'p' + Date.now() + crypto.randomBytes(3).toString('hex');
          const primary = urls[0] || '';
          insertProd.run(
            id,
            item.catSlug,
            item.title,
            item.sku,
            item.price,
            item.desc,
            item.details,
            primary,
            JSON.stringify(urls),
            JSON.stringify(item.variants)
          );
          created++;
        }
      }
    })();

    res.json({
      mode: 'commit',
      created,
      updated,
      skipped: errors.length,
      errors,
      warnings,
    });
  }
);

// --- Payment Methods ---

app.get('/api/payment-methods', (req, res) => {
  const includeDisabled = req.query.all === '1' && Boolean(getAdminFromReq(req));
  const sql = includeDisabled
    ? 'SELECT * FROM payment_methods ORDER BY sort_order ASC, id ASC'
    : 'SELECT * FROM payment_methods WHERE enabled = 1 ORDER BY sort_order ASC, id ASC';
  const rows = db.prepare(sql).all();
  res.json(rows.map((r) => ({ ...r, enabled: r.enabled !== 0 })));
});

app.post('/api/payment-methods', requireAdmin, (req, res) => {
  const { name, type = 'manual', instructions = '', enabled = true } = req.body || {};
  if (!String(name || '').trim()) {
    return res.status(400).json({ error: 'Payment method name is required.' });
  }
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM payment_methods').get().m;
  const info = db
    .prepare('INSERT INTO payment_methods (name, type, instructions, sort_order, enabled) VALUES (?, ?, ?, ?, ?)')
    .run(String(name).trim(), String(type || 'manual').trim(), String(instructions || '').trim(), maxOrder + 1, enabled ? 1 : 0);
  const created = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ ...created, enabled: created.enabled !== 0 });
});

app.put('/api/payment-methods/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Payment method not found' });
  const {
    name = existing.name,
    type = existing.type,
    instructions = existing.instructions,
    enabled = existing.enabled !== 0,
  } = req.body || {};
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Payment method name is required.' });
  db.prepare('UPDATE payment_methods SET name = ?, type = ?, instructions = ?, enabled = ? WHERE id = ?').run(
    String(name).trim(),
    String(type || 'manual').trim(),
    String(instructions || '').trim(),
    enabled ? 1 : 0,
    req.params.id
  );
  const updated = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(req.params.id);
  res.json({ ...updated, enabled: updated.enabled !== 0 });
});

app.delete('/api/payment-methods/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM payment_methods WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Payment method not found' });
  res.json({ deleted: Number(req.params.id) });
});

// --- Orders (server-calculated prices + data-driven payment method) ---

app.post('/api/orders', orderLimiter, (req, res) => {
  const { customer_name, phone, email = '', city = '', address, notes = '', payment_method = '', items } = req.body || {};
  if (!String(customer_name || '').trim() || !String(phone || '').trim() || !String(address || '').trim()) {
    return res.status(400).json({ error: 'Name, phone, and delivery address are required.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Your cart is empty.' });
  }

  // Validate payment method against enabled payment methods
  const enabledMethods = db.prepare('SELECT name FROM payment_methods WHERE enabled = 1 ORDER BY sort_order ASC, id ASC').all();
  let chosenMethod = enabledMethods.find((m) => m.name.toLowerCase() === String(payment_method).trim().toLowerCase())?.name;
  if (!chosenMethod) {
    chosenMethod = enabledMethods[0]?.name || 'Cash on Delivery';
  }

  const getProd = db.prepare('SELECT id, name, sku, price, variants_json FROM products WHERE id = ? AND visible = 1');
  const verifiedItems = [];
  let total = 0;

  for (const line of items) {
    const prod = getProd.get(line.id || line.productId || line.key);
    if (!prod) continue;
    const qty = Math.min(20, Math.max(1, parseInt(line.q, 10) || 1));
    const variants = normalizeVariants(parseJsonArray(prod.variants_json, []));
    const chosenVariant = line.variant
      ? variants.find((v) => v.label.toLowerCase() === String(line.variant).trim().toLowerCase())
      : null;
    const unitPrice = Math.max(0, prod.price + (chosenVariant ? chosenVariant.price_delta : 0));

    verifiedItems.push({
      id: prod.id,
      sku: prod.sku || '',
      name: prod.name,
      variant: chosenVariant ? chosenVariant.label : '',
      price: unitPrice,
      q: qty,
    });
    total += unitPrice * qty;
  }

  if (verifiedItems.length === 0) {
    return res.status(400).json({ error: 'No valid products found in order.' });
  }

  const result = db
    .prepare(
      `INSERT INTO orders (customer_name, phone, email, city, address, notes, payment_method, items_json, total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(customer_name).trim(),
      String(phone).trim(),
      String(email).trim(),
      String(city).trim(),
      String(address).trim(),
      String(notes).trim(),
      chosenMethod,
      JSON.stringify(verifiedItems),
      total
    );

  res.status(201).json({
    id: result.lastInsertRowid,
    total,
    payment_method: chosenMethod,
    status: 'pending',
    items: verifiedItems,
  });
});

// --- Admin Auth & Orders ---

app.post('/api/auth/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  const admin = db.prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?)').get(String(username).trim());
  if (!admin || !bcrypt.compareSync(String(password), admin.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = jwt.sign({ id: admin.id, username: admin.username }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: admin.username });
});

app.get('/api/auth/me', requireAdmin, (req, res) => {
  res.json({ username: req.admin.username });
});

app.get('/api/orders', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  res.json(
    rows.map((r) => ({
      ...r,
      items: parseJsonArray(r.items_json, []),
    }))
  );
});

app.patch('/api/orders/:id', requireAdmin, (req, res) => {
  const { status } = req.body || {};
  const allowed = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Order not found' });
  res.json({ id: Number(req.params.id), status });
});

// --- Serve built React frontend in production ---
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err.message || 'Request failed' });
});

app.listen(PORT, () => {
  console.log(`Rajput Decora backend running on http://localhost:${PORT}`);
});
