import 'dotenv/config';
import * as XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_DIR = '/home/zaid/Desktop/rattan_catalog./rattan_export';
const EXCEL_PATH = path.join(SOURCE_DIR, 'rattan_catalog.xlsx');
const DEST_IMG_DIR = path.join(__dirname, '..', 'uploads', 'products', 'rattan');

fs.mkdirSync(DEST_IMG_DIR, { recursive: true });

function slugify(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Normalize category display names (fixes folder typo "Rattan Lantren" -> "Rattan Lantern")
const CATEGORY_NAME_MAP = {
  'Rattan Lantren': 'Rattan Lantern',
};

function normalizeCategoryName(raw) {
  const clean = String(raw || '').trim();
  return CATEGORY_NAME_MAP[clean] || clean;
}

// Parse "Size: S: 40*40*16, M: 50*50*17 + Rs. 4,400, L: 60*60*17 + Rs. 12,000"
function parseRattanVariants(raw) {
  const str = String(raw || '').trim();
  if (!str) return [];
  const body = str.replace(/^size\s*:\s*/i, '').trim();
  if (!body) return [];

  // Split on commas that are NOT inside numbers like "4,400"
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

// Validate WEBP magic bytes (RIFF....WEBP)
function isValidWebp(buf) {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

// Read Excel
const wb = XLSX.read(fs.readFileSync(EXCEL_PATH));
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });

// Deduplicate by SKU (preferring Rattan Basket Collection for the 10 cross-listed RB-* items)
const deduped = [];
const bySkuIndex = new Map();
const duplicatesSkipped = [];

rows.forEach((row, idx) => {
  const rowNum = idx + 2;
  const sku = String(row.SKU || '').trim();
  if (sku) {
    const key = sku.toLowerCase();
    if (bySkuIndex.has(key)) {
      const prevIdx = bySkuIndex.get(key);
      const prev = deduped[prevIdx];
      // Prefer Rattan Basket Collection when cross-listed with Rattan Planters
      if (String(row.Category).trim() === 'Rattan Basket Collection') {
        duplicatesSkipped.push({
          sku,
          title: prev.row.Title,
          skippedRow: prev.rowNum,
          skippedCategory: prev.row.Category,
          keptRow: rowNum,
          keptCategory: row.Category,
        });
        deduped[prevIdx] = { rowNum, row };
      } else {
        duplicatesSkipped.push({
          sku,
          title: row.Title,
          skippedRow: rowNum,
          skippedCategory: row.Category,
          keptRow: prev.rowNum,
          keptCategory: prev.row.Category,
        });
      }
      return;
    }
    bySkuIndex.set(key, deduped.length);
  }
  deduped.push({ rowNum, row });
});

// Ensure parent "rattan" category exists
const parentRattan = db.prepare("SELECT slug FROM categories WHERE slug = 'rattan'").get();
if (!parentRattan) {
  throw new Error('Parent category "rattan" not found in SQLite database.');
}

// Prepared statements
const getCat = db.prepare('SELECT slug, img FROM categories WHERE slug = ?');
const insertCat = db.prepare(
  'INSERT INTO categories (slug, name, parent_slug, pos, description, img, sort_order, visible) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
);
const updateCatImg = db.prepare('UPDATE categories SET img = ? WHERE slug = ? AND (img IS NULL OR img = \'\')');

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
const unmatchedImages = [];
const failedRows = [];

const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
let nextCatOrder = maxOrder + 1;

db.transaction(() => {
  for (const { rowNum, row } of deduped) {
    const catName = normalizeCategoryName(row.Category);
    const catSlug = slugify(catName);
    const title = String(row.Title || '').trim();
    const sku = String(row.SKU || '').trim();
    const price = Math.round(Number(String(row.Price_Rs || '').replace(/[^0-9.-]/g, '')));
    const desc = String(row.Description || '').trim();
    const variants = parseRattanVariants(row.Variants);

    if (!catSlug || !title || Number.isNaN(price) || price <= 0) {
      failedRows.push({ rowNum, title, reason: 'Missing category, title, or valid price' });
      continue;
    }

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

    // Copy each image into backend/uploads/products/rattan/
    const imageUrls = [];
    for (const relPath of rawFiles) {
      const srcPath = path.join(SOURCE_DIR, relPath);
      if (!fs.existsSync(srcPath)) {
        unmatchedImages.push({ rowNum, title, relPath });
        continue;
      }
      const buf = fs.readFileSync(srcPath);
      if (!isValidWebp(buf)) {
        unmatchedImages.push({ rowNum, title, relPath, reason: 'Invalid WEBP header' });
        continue;
      }
      const baseName = path.basename(relPath);
      const destPath = path.join(DEST_IMG_DIR, baseName);
      if (!fs.existsSync(destPath)) {
        fs.writeFileSync(destPath, buf);
        imagesCopied++;
      }
      imageUrls.push(`/uploads/products/rattan/${baseName}`);
    }

    const primaryImg = imageUrls[0] || '';

    // Create subcategory under "rattan" if not already present
    const existingCat = getCat.get(catSlug);
    if (!existingCat) {
      insertCat.run(catSlug, catName, 'rattan', 'tl', `${catName} — handcrafted rattan collection.`, primaryImg, nextCatOrder++);
      categoriesCreated++;
    } else if (!existingCat.img && primaryImg) {
      updateCatImg.run(primaryImg, catSlug);
    }

    // Match existing product by SKU (or cat + title if SKU is blank)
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
      const id = sku ? `rattan-${slugify(sku)}` : `rattan-${catSlug}-${slugify(title)}`;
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
  }
})();

console.log(
  JSON.stringify(
    {
      excelRows: rows.length,
      uniqueProductsProcessed: deduped.length,
      categoriesCreated,
      productsCreated,
      productsUpdated,
      imagesCopied,
      duplicatesSkippedCount: duplicatesSkipped.length,
      duplicatesSkipped,
      unmatchedImages,
      failedRows,
    },
    null,
    2
  )
);
