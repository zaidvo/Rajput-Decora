import 'dotenv/config';
import * as XLSX from 'xlsx';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_DIR = '/home/zaid/Desktop/decora/plants_catalog/plants_export';
const EXCEL_PATH = path.join(SOURCE_DIR, 'plants_catalog.xlsx');
const DEST_IMG_DIR = path.join(__dirname, '..', 'uploads', 'products', 'plants');

fs.mkdirSync(DEST_IMG_DIR, { recursive: true });

function slugify(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseVariants(raw) {
  const str = String(raw || '').trim();
  if (!str) return [];
  const body = str.replace(/^(size|design|color|option)\s*:\s*/i, '').trim();
  if (!body) return [];
  const parts = body.split(/,(?!\d{3}\b)/).map((s) => s.trim()).filter(Boolean);
  return parts
    .map((part) => {
      const m = part.match(/^(.*?)\s*([+-])\s*Rs\.?\s*([\d,]+)\s*$/i);
      if (m) {
        const label = m[1].trim();
        const sign = m[2] === '-' ? -1 : 1;
        const delta = sign * parseInt(m[3].replace(/,/g, ''), 10);
        return { label, price_delta: Number.isNaN(delta) ? 0 : delta };
      }
      return { label: part, price_delta: 0 };
    })
    .filter((v) => v.label);
}

function isValidImage(buf) {
  if (!buf || buf.length < 4) return false;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true; // GIF
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

const wb = XLSX.read(fs.readFileSync(EXCEL_PATH));
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });

const parentPlants = db.prepare("SELECT slug FROM categories WHERE slug = 'plants'").get();
if (!parentPlants) {
  throw new Error('Parent category "plants" not found in SQLite database.');
}

const getCat = db.prepare('SELECT slug, img FROM categories WHERE slug = ?');
const insertCat = db.prepare(
  'INSERT INTO categories (slug, name, parent_slug, pos, description, img, sort_order, visible) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
);
const updateCatImg = db.prepare("UPDATE categories SET img = ? WHERE slug = ? AND (img IS NULL OR img = '')");

const findBySku = db.prepare('SELECT * FROM products WHERE LOWER(TRIM(sku)) = LOWER(TRIM(?))');
const findByCatTitle = db.prepare('SELECT * FROM products WHERE cat = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))');

const insertProd = db.prepare(
  `INSERT INTO products (id, cat, name, sku, price, description, details, img, images_json, variants_json, pos, visible)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '50% 50%', 1)`
);
const updateProd = db.prepare(
  `UPDATE products SET cat = ?, name = ?, sku = ?, price = ?, description = ?, details = ?, img = ?, images_json = ?, variants_json = ?, visible = 1
   WHERE id = ?`
);

let categoriesCreated = 0;
let productsCreated = 0;
let productsUpdated = 0;
let imagesCopied = 0;
let zeroPriceCount = 0;
const unmatchedImages = [];
const failedRows = [];

const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
let nextCatOrder = maxOrder + 1;

db.transaction(() => {
  rows.forEach((row, idx) => {
    const rowNum = idx + 2;
    const rawCat = String(row.Category || '').trim();
    const catSlug = rawCat.toLowerCase() === 'plants' ? 'plants' : slugify(rawCat);
    const title = String(row.Title || '').trim();
    const sku = String(row.SKU || '').trim();
    const parsedPrice = Math.round(Number(String(row.Price_Rs ?? '').replace(/[^0-9.-]/g, '')));
    const price = Number.isNaN(parsedPrice) || parsedPrice < 0 ? 0 : parsedPrice;
    const desc = String(row.Description || '').trim();
    const variants = parseVariants(row.Variants);

    if (!catSlug || !title) {
      failedRows.push({ rowNum, title, reason: 'Missing category or title' });
      return;
    }
    if (price === 0) zeroPriceCount++;

    // Collect all image files in order
    const rawFiles = [];
    if (row.All_Image_Files) {
      String(row.All_Image_Files)
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((f) => {
          if (!rawFiles.includes(f)) rawFiles.push(f);
        });
    }
    if (row.Image_File) {
      const primary = String(row.Image_File).trim();
      if (primary && !rawFiles.includes(primary)) rawFiles.unshift(primary);
    }

    const imageUrls = [];
    for (const relPath of rawFiles) {
      const srcPath = path.join(SOURCE_DIR, relPath);
      if (!fs.existsSync(srcPath)) {
        unmatchedImages.push({ rowNum, title, relPath });
        continue;
      }
      const buf = fs.readFileSync(srcPath);
      if (!isValidImage(buf)) {
        unmatchedImages.push({ rowNum, title, relPath, reason: 'Invalid image header' });
        continue;
      }
      const baseName = path.basename(relPath);
      const destPath = path.join(DEST_IMG_DIR, baseName);
      if (!fs.existsSync(destPath)) {
        fs.writeFileSync(destPath, buf);
        imagesCopied++;
      }
      imageUrls.push(`/uploads/products/plants/${baseName}`);
    }

    const primaryImg = imageUrls[0] || '';

    // Ensure subcategory under "plants" exists (skip creating for top-level "plants")
    if (catSlug !== 'plants') {
      const existingCat = getCat.get(catSlug);
      if (!existingCat) {
        insertCat.run(catSlug, rawCat, 'plants', 'tl', `${rawCat} — curated greenery collection.`, primaryImg, nextCatOrder++);
        categoriesCreated++;
      } else if (!existingCat.img && primaryImg) {
        updateCatImg.run(primaryImg, catSlug);
      }
    }

    const existing = sku ? findBySku.get(sku) : findByCatTitle.get(catSlug, title);
    if (existing) {
      updateProd.run(
        catSlug,
        title,
        sku,
        price,
        desc,
        existing.details || '',
        primaryImg,
        JSON.stringify(imageUrls),
        JSON.stringify(variants),
        existing.id
      );
      productsUpdated++;
    } else {
      const id = sku
        ? `plant-${slugify(sku)}`
        : `plant-${catSlug}-${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
      insertProd.run(
        id,
        catSlug,
        title,
        sku,
        price,
        desc,
        '',
        primaryImg,
        JSON.stringify(imageUrls),
        JSON.stringify(variants)
      );
      productsCreated++;
    }
  });
})();

console.log(
  JSON.stringify(
    {
      excelRows: rows.length,
      categoriesCreated,
      productsCreated,
      productsUpdated,
      imagesCopied,
      zeroPriceCount,
      unmatchedImages,
      failedRows,
    },
    null,
    2
  )
);
