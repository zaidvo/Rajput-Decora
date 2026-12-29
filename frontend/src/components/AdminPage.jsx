import { useCallback, useEffect, useState } from 'react';
import { api, getToken, productImg, productPos, rs, setToken } from '../api.js';

export default function AdminPage({ onStorefrontChange }) {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginErr, setLoginErr] = useState('');

  const [tab, setTab] = useState('products');
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [slides, setSlides] = useState([]);
  const [orders, setOrders] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [settings, setSettings] = useState({});
  const [msg, setMsg] = useState({ text: '', err: false });

  // Payment method form
  const [editPmId, setEditPmId] = useState(null);
  const [pmForm, setPmForm] = useState({ name: '', type: 'wallet', instructions: '', enabled: true });

  // Product form
  const [editProdId, setEditProdId] = useState(null);
  const [prodForm, setProdForm] = useState({
    cat: '',
    name: '',
    sku: '',
    price: '',
    desc: '',
    details: '',
    images: [],
    variants: [],
    visible: true,
  });
  const [uploading, setUploading] = useState(false);

  // Category form
  const [editCatSlug, setEditCatSlug] = useState(null);
  const [catForm, setCatForm] = useState({
    name: '',
    slug: '',
    parent_slug: '',
    desc: '',
    img: '',
    visible: true,
  });

  // Slide form
  const [editSlideId, setEditSlideId] = useState(null);
  const [slideForm, setSlideForm] = useState({
    title: '',
    subtitle: '',
    cta_label: '',
    pos: 'tl',
    img: '',
    category_slug: '',
    visible: true,
  });

  // Bulk import state
  const [excelFile, setExcelFile] = useState(null);
  const [zipFile, setZipFile] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importing, setImporting] = useState(false);

  const notify = (text, err = false) => setMsg({ text, err });

  const loadAllAdmin = useCallback(async () => {
    const [cats, prods, sl, ords, pms, sett] = await Promise.all([
      api.getCategories(true),
      api.getProducts(true),
      api.getSlides(true),
      api.getOrders(),
      api.getPaymentMethods(true),
      api.getSettings(),
    ]);
    setCategories(cats);
    setProducts(prods);
    setSlides(sl);
    setOrders(ords);
    setPaymentMethods(pms);
    setSettings(sett);
    setProdForm((prev) => (prev.cat ? prev : { ...prev, cat: cats[0]?.slug || '' }));
    if (onStorefrontChange) await onStorefrontChange();
  }, [onStorefrontChange]);

  useEffect(() => {
    if (!getToken()) {
      setChecking(false);
      return;
    }
    api
      .me()
      .then(() => {
        setAuthed(true);
        return loadAllAdmin();
      })
      .catch(() => setToken(''))
      .finally(() => setChecking(false));
  }, [loadAllAdmin]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginErr('');
    try {
      const data = await api.login(loginForm.username, loginForm.password);
      setToken(data.token);
      setAuthed(true);
      await loadAllAdmin();
    } catch (err) {
      setLoginErr(err.message);
    }
  };

  const handleLogout = () => {
    setToken('');
    setAuthed(false);
    setLoginForm({ username: '', password: '' });
  };

  // --- Products handlers ---
  const resetProdForm = () => {
    setEditProdId(null);
    setProdForm({
      cat: categories[0]?.slug || '',
      name: '',
      sku: '',
      price: '',
      desc: '',
      details: '',
      images: [],
      variants: [],
      visible: true,
    });
  };

  const startEditProd = (p) => {
    setEditProdId(p.id);
    setProdForm({
      cat: p.cat,
      name: p.name,
      sku: p.sku || '',
      price: String(p.price),
      desc: p.desc || '',
      details: p.details || '',
      images: p.images?.length ? p.images : p.img ? [p.img] : [],
      variants: p.variants || [],
      visible: p.visible !== false,
    });
    notify('');
    document.querySelector('.page')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleProdFiles = async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    setUploading(true);
    try {
      const { urls } = await api.uploadMultiple(files);
      setProdForm((prev) => ({ ...prev, images: [...prev.images, ...urls] }));
    } catch (err) {
      notify(err.message, true);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const saveProduct = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...prodForm,
        price: Number(prodForm.price),
        img: prodForm.images[0] || '',
      };
      if (editProdId) await api.updateProduct(editProdId, payload);
      else await api.createProduct(payload);
      await loadAllAdmin();
      notify(editProdId ? 'Product updated.' : 'Product created.');
      resetProdForm();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const deleteProduct = async (id) => {
    if (!window.confirm('Delete this product?')) return;
    try {
      await api.deleteProduct(id);
      if (editProdId === id) resetProdForm();
      await loadAllAdmin();
      notify('Product deleted.');
    } catch (err) {
      notify(err.message, true);
    }
  };

  // --- Categories handlers ---
  const resetCatForm = () => {
    setEditCatSlug(null);
    setCatForm({ name: '', slug: '', parent_slug: '', desc: '', img: '', visible: true });
  };

  const startEditCat = (c) => {
    setEditCatSlug(c.slug);
    setCatForm({
      name: c.name,
      slug: c.slug,
      parent_slug: c.parent_slug || '',
      desc: c.desc || '',
      img: c.img || '',
      visible: c.visible !== false,
    });
    notify('');
    document.querySelector('.page')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSingleUpload = async (e, onUrl) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const { url } = await api.uploadImage(file);
      onUrl(url);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const saveCategory = async (e) => {
    e.preventDefault();
    try {
      const payload = { ...catForm, parent_slug: catForm.parent_slug || null };
      if (editCatSlug) await api.updateCategory(editCatSlug, payload);
      else await api.createCategory(payload);
      await loadAllAdmin();
      notify(editCatSlug ? 'Category updated.' : 'Category created.');
      resetCatForm();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const moveCategory = async (idx, dir) => {
    const next = [...categories];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    await api.reorderCategories(next.map((c) => c.slug));
    await loadAllAdmin();
  };

  const toggleCatVisible = async (c) => {
    await api.updateCategory(c.slug, { visible: !c.visible });
    await loadAllAdmin();
  };

  const deleteCategory = async (slug) => {
    if (!window.confirm(`Delete category "${slug}"?`)) return;
    try {
      await api.deleteCategory(slug);
      if (editCatSlug === slug) resetCatForm();
      await loadAllAdmin();
      notify('Category deleted.');
    } catch (err) {
      notify(err.message, true);
    }
  };

  // --- Slides handlers ---
  const resetSlideForm = () => {
    setEditSlideId(null);
    setSlideForm({ title: '', subtitle: '', cta_label: '', pos: 'tl', img: '', category_slug: '', visible: true });
  };

  const startEditSlide = (s) => {
    setEditSlideId(s.id);
    setSlideForm({
      title: s.title,
      subtitle: s.subtitle || '',
      cta_label: s.cta_label || '',
      pos: s.pos || 'tl',
      img: s.img || '',
      category_slug: s.category_slug || '',
      visible: s.visible !== false,
    });
    notify('');
    document.querySelector('.page')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveSlide = async (e) => {
    e.preventDefault();
    try {
      const payload = { ...slideForm, category_slug: slideForm.category_slug || null };
      if (editSlideId) await api.updateSlide(editSlideId, payload);
      else await api.createSlide(payload);
      await loadAllAdmin();
      notify(editSlideId ? 'Slide updated.' : 'Slide added.');
      resetSlideForm();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const moveSlide = async (idx, dir) => {
    const next = [...slides];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    await api.reorderSlides(next.map((s) => s.id));
    await loadAllAdmin();
  };

  const toggleSlideVisible = async (s) => {
    await api.updateSlide(s.id, { visible: !s.visible });
    await loadAllAdmin();
  };

  const deleteSlide = async (id) => {
    if (!window.confirm('Delete this slide?')) return;
    await api.deleteSlide(id);
    if (editSlideId === id) resetSlideForm();
    await loadAllAdmin();
    notify('Slide deleted.');
  };

  // --- Bulk Import handlers ---
  const runImport = async (mode) => {
    if (!excelFile) return notify('Please select an Excel file (.xlsx, .xls, or .csv).', true);
    setImporting(true);
    notify('');
    try {
      const res = await api.importBulk(excelFile, zipFile, mode);
      setImportPreview(res);
      if (mode === 'commit') {
        await loadAllAdmin();
        notify(`Import finished: ${res.created} created, ${res.updated} updated, ${res.skipped} skipped.`);
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setImporting(false);
    }
  };

  // --- Payment Methods handlers ---
  const resetPmForm = () => {
    setEditPmId(null);
    setPmForm({ name: '', type: 'wallet', instructions: '', enabled: true });
  };

  const startEditPm = (m) => {
    setEditPmId(m.id);
    setPmForm({ name: m.name, type: m.type || 'manual', instructions: m.instructions || '', enabled: m.enabled !== false });
    notify('');
  };

  const savePaymentMethod = async (e) => {
    e.preventDefault();
    try {
      if (editPmId) await api.updatePaymentMethod(editPmId, pmForm);
      else await api.createPaymentMethod(pmForm);
      await loadAllAdmin();
      notify(editPmId ? 'Payment method updated.' : 'Payment method added.');
      resetPmForm();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const togglePmEnabled = async (m) => {
    await api.updatePaymentMethod(m.id, { enabled: !m.enabled });
    await loadAllAdmin();
  };

  const deletePaymentMethod = async (id) => {
    if (!window.confirm('Delete this payment method?')) return;
    await api.deletePaymentMethod(id);
    if (editPmId === id) resetPmForm();
    await loadAllAdmin();
    notify('Payment method deleted.');
  };

  // --- Settings handler ---
  const saveSettings = async (e) => {
    e.preventDefault();
    try {
      await api.updateSettings(settings);
      await loadAllAdmin();
      notify('Settings saved.');
    } catch (err) {
      notify(err.message, true);
    }
  };

  const catLabel = (c) => {
    if (!c.parent_slug) return c.name;
    const p = categories.find((x) => x.slug === c.parent_slug);
    return p ? `${p.name} › ${c.name}` : c.name;
  };

  return (
    <article className="page" data-lenis-prevent="">
      <div className="admin">
        <div className="admin-bar">
          <a href="#top">← View website</a>
          {authed && (
            <button className="btn-sm" onClick={handleLogout}>
              Log out
            </button>
          )}
        </div>
        <h2>Admin panel</h2>

        {checking ? (
          <p>Checking session...</p>
        ) : !authed ? (
          <form onSubmit={handleLogin}>
            <h3>Sign in</h3>
            <label>
              Username
              <input
                required
                autoComplete="username"
                value={loginForm.username}
                onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                required
                autoComplete="current-password"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              />
            </label>
            {loginErr && <p className="msg err">{loginErr}</p>}
            <button className="cta solid" type="submit">
              Sign in
            </button>
          </form>
        ) : (
          <>
            <div className="admin-tabs">
              {[
                ['products', `Products (${products.length})`],
                ['import', 'Bulk Import'],
                ['categories', `Categories (${categories.length})`],
                ['slides', `Slides (${slides.length})`],
                ['orders', `Orders (${orders.length})`],
                ['payments', `Payments (${paymentMethods.length})`],
                ['settings', 'Settings'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  className={tab === id ? 'active' : ''}
                  onClick={() => {
                    setTab(id);
                    notify('');
                    if (id === 'orders') api.getOrders().then(setOrders).catch(() => {});
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {msg.text && <p className={`msg ${msg.err ? 'err' : ''}`}>{msg.text}</p>}

            {/* PRODUCTS TAB */}
            {tab === 'products' && (
              <>
                <form onSubmit={saveProduct}>
                  <h3>{editProdId ? 'Edit product' : 'Add product'}</h3>
                  <div className="grid2">
                    <label>
                      Category
                      <select
                        required
                        value={prodForm.cat}
                        onChange={(e) => setProdForm({ ...prodForm, cat: e.target.value })}
                      >
                        {categories.map((c) => (
                          <option key={c.slug} value={c.slug}>
                            {catLabel(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      SKU (optional, unique)
                      <input
                        value={prodForm.sku}
                        placeholder="e.g. RD-PLT-001"
                        onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="grid2">
                    <label>
                      Name
                      <input
                        required
                        value={prodForm.name}
                        onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                      />
                    </label>
                    <label>
                      Base Price (PKR)
                      <input
                        type="number"
                        min="0"
                        required
                        value={prodForm.price}
                        onChange={(e) => setProdForm({ ...prodForm, price: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    Description
                    <textarea
                      rows={2}
                      required
                      value={prodForm.desc}
                      onChange={(e) => setProdForm({ ...prodForm, desc: e.target.value })}
                    />
                  </label>
                  <label>
                    Details (material, size, care)
                    <textarea
                      rows={2}
                      value={prodForm.details}
                      onChange={(e) => setProdForm({ ...prodForm, details: e.target.value })}
                    />
                  </label>

                  <label>
                    Images (select multiple; first is primary, second slides over first) {uploading ? '— uploading...' : ''}
                    <input type="file" accept="image/*" multiple onChange={handleProdFiles} />
                  </label>
                  {prodForm.images.length > 0 && (
                    <div className="img-strip">
                      {prodForm.images.map((src, i) => (
                        <div key={src + i} className="img-chip">
                          <img src={src} alt="" />
                          <button
                            type="button"
                            aria-label="Remove image"
                            onClick={() =>
                              setProdForm((prev) => ({
                                ...prev,
                                images: prev.images.filter((_, idx) => idx !== i),
                              }))
                            }
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.4rem' }}>
                      <span>Size / Variant options (with PKR price difference)</span>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() =>
                          setProdForm((prev) => ({
                            ...prev,
                            variants: [...prev.variants, { label: '', price_delta: 0 }],
                          }))
                        }
                      >
                        + Add variant
                      </button>
                    </div>
                    {prodForm.variants.map((v, i) => (
                      <div key={i} className="variant-row" style={{ marginBottom: '.45rem' }}>
                        <input
                          placeholder="Option label (e.g. Large)"
                          value={v.label}
                          onChange={(e) => {
                            const next = [...prodForm.variants];
                            next[i] = { ...next[i], label: e.target.value };
                            setProdForm({ ...prodForm, variants: next });
                          }}
                        />
                        <input
                          type="number"
                          placeholder="+/- PKR"
                          value={v.price_delta}
                          onChange={(e) => {
                            const next = [...prodForm.variants];
                            next[i] = { ...next[i], price_delta: Number(e.target.value) || 0 };
                            setProdForm({ ...prodForm, variants: next });
                          }}
                        />
                        <button
                          type="button"
                          className="btn-sm danger"
                          onClick={() =>
                            setProdForm((prev) => ({
                              ...prev,
                              variants: prev.variants.filter((_, idx) => idx !== i),
                            }))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>

                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={prodForm.visible}
                      onChange={(e) => setProdForm({ ...prodForm, visible: e.target.checked })}
                    />
                    Visible on storefront
                  </label>

                  <div>
                    <button className="cta solid" type="submit" disabled={uploading}>
                      {editProdId ? 'Save changes' : 'Add product'}
                    </button>{' '}
                    {editProdId && (
                      <button type="button" className="cta" onClick={resetProdForm}>
                        Cancel
                      </button>
                    )}
                  </div>
                </form>

                <h3>Products ({products.length})</h3>
                {products.map((p) => {
                  const cat = categories.find((c) => c.slug === p.cat);
                  return (
                    <div key={p.id} className="row">
                      <img src={productImg(p, categories)} style={{ objectPosition: productPos(p) }} alt={p.name} />
                      <div className="info">
                        <b>{p.name}</b>
                        {p.sku && <span className="badge">{p.sku}</span>}
                        {!p.visible && <span className="badge hidden-b">Hidden</span>}
                        <br />
                        {cat ? catLabel(cat) : p.cat} · {rs(p.price)}
                        {p.variants?.length ? ` · ${p.variants.length} option(s)` : ''}
                        {p.images?.length > 1 ? ` · ${p.images.length} images` : ''}
                      </div>
                      <div className="actions">
                        <button className="btn-sm" onClick={() => startEditProd(p)}>
                          Edit
                        </button>
                        <button className="btn-sm danger" onClick={() => deleteProduct(p.id)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}

            {/* BULK IMPORT TAB */}
            {tab === 'import' && (
              <div>
                <h3>Bulk Import (Excel + ZIP of Images)</h3>
                <p>
                  Expected columns: <code>Category</code>, <code>Title</code>, <code>SKU</code>,{' '}
                  <code>Price_Rs</code>, <code>Description</code>, <code>Variants</code> (e.g.{' '}
                  <code>Small:0, Large:+1200</code>), <code>Image_File</code>, <code>All_Image_Files</code>.
                  Re-importing updates matching SKUs (or matching Category + Title when SKU is blank) without duplicates.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runImport('preview');
                  }}
                >
                  <label>
                    Excel file (.xlsx, .xls, .csv)
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => {
                        setExcelFile(e.target.files?.[0] || null);
                        setImportPreview(null);
                      }}
                    />
                  </label>
                  <label>
                    Images ZIP archive (optional)
                    <input
                      type="file"
                      accept=".zip"
                      onChange={(e) => {
                        setZipFile(e.target.files?.[0] || null);
                        setImportPreview(null);
                      }}
                    />
                  </label>
                  <div>
                    <button className="cta" type="submit" disabled={importing}>
                      {importing ? 'Processing...' : 'Preview import'}
                    </button>{' '}
                    {importPreview?.mode === 'preview' && (
                      <button
                        type="button"
                        className="cta solid"
                        disabled={importing}
                        onClick={() => runImport('commit')}
                      >
                        Confirm &amp; Import ({importPreview.toCreate} new, {importPreview.toUpdate} updates)
                      </button>
                    )}
                  </div>
                </form>

                {importPreview && (
                  <div className="preview-box">
                    <h3>{importPreview.mode === 'preview' ? 'Import Preview' : 'Import Complete'}</h3>
                    {importPreview.mode === 'preview' ? (
                      <p>
                        Total rows: <strong>{importPreview.total}</strong> · Create:{' '}
                        <strong>{importPreview.toCreate}</strong> · Update:{' '}
                        <strong>{importPreview.toUpdate}</strong> · Errors:{' '}
                        <strong>{importPreview.errors.length}</strong> · Warnings:{' '}
                        <strong>{importPreview.warnings.length}</strong>
                      </p>
                    ) : (
                      <p>
                        Created: <strong>{importPreview.created}</strong> · Updated:{' '}
                        <strong>{importPreview.updated}</strong> · Skipped:{' '}
                        <strong>{importPreview.skipped}</strong>
                      </p>
                    )}

                    {importPreview.newCategories?.length > 0 && (
                      <p className="msg">
                        New categories to be created:{' '}
                        {importPreview.newCategories.map((c) => c.name).join(', ')}
                      </p>
                    )}

                    {importPreview.errors?.length > 0 && (
                      <div className="msg err">
                        <strong>Errors:</strong>
                        <ul>
                          {importPreview.errors.map((e, i) => (
                            <li key={i}>
                              Row {e.row}: {e.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {importPreview.warnings?.length > 0 && (
                      <div className="msg">
                        <strong>Warnings:</strong>
                        <ul>
                          {importPreview.warnings.map((w, i) => (
                            <li key={i}>
                              Row {w.row}: {w.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {importPreview.items?.length > 0 && (
                      <table className="preview-table">
                        <thead>
                          <tr>
                            <th>Row</th>
                            <th>Action</th>
                            <th>Category</th>
                            <th>Title</th>
                            <th>SKU</th>
                            <th>Price</th>
                            <th>Images</th>
                          </tr>
                        </thead>
                        <tbody>
                          {importPreview.items.map((it) => (
                            <tr key={it.row}>
                              <td>{it.row}</td>
                              <td>{it.action}</td>
                              <td>{it.catName}</td>
                              <td>{it.title}</td>
                              <td>{it.sku || '—'}</td>
                              <td>{rs(it.price)}</td>
                              <td>{it.requestedFiles.length}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* CATEGORIES TAB */}
            {tab === 'categories' && (
              <>
                <form onSubmit={saveCategory}>
                  <h3>{editCatSlug ? `Edit category: ${editCatSlug}` : 'Add category / subcategory'}</h3>
                  <div className="grid2">
                    <label>
                      Name
                      <input
                        required
                        value={catForm.name}
                        onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                      />
                    </label>
                    <label>
                      Slug (auto-generated if blank)
                      <input
                        value={catForm.slug}
                        placeholder="e.g. indoor-trees"
                        onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    Parent category (leave blank for top-level)
                    <select
                      value={catForm.parent_slug}
                      onChange={(e) => setCatForm({ ...catForm, parent_slug: e.target.value })}
                    >
                      <option value="">None (top-level category)</option>
                      {categories
                        .filter((c) => c.slug !== editCatSlug)
                        .map((c) => (
                          <option key={c.slug} value={c.slug}>
                            {catLabel(c)}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Description
                    <textarea
                      rows={2}
                      value={catForm.desc}
                      onChange={(e) => setCatForm({ ...catForm, desc: e.target.value })}
                    />
                  </label>
                  <label>
                    Cover image {uploading ? '— uploading...' : ''}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        handleSingleUpload(e, (url) => setCatForm((prev) => ({ ...prev, img: url })))
                      }
                    />
                  </label>
                  {catForm.img && <img id="prev" src={catForm.img} alt="Cover preview" style={{ width: 160, borderRadius: 6 }} />}
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={catForm.visible}
                      onChange={(e) => setCatForm({ ...catForm, visible: e.target.checked })}
                    />
                    Visible on storefront
                  </label>
                  <div>
                    <button className="cta solid" type="submit">
                      {editCatSlug ? 'Save category' : 'Add category'}
                    </button>{' '}
                    {editCatSlug && (
                      <button type="button" className="cta" onClick={resetCatForm}>
                        Cancel
                      </button>
                    )}
                  </div>
                </form>

                <h3>Categories &amp; Subcategories</h3>
                {categories.map((c, idx) => (
                  <div key={c.slug} className="row">
                    {c.img ? <img src={c.img} alt={c.name} /> : <div style={{ width: 64, height: 64, background: '#E8DFD2', borderRadius: 6 }} />}
                    <div className="info">
                      <b>{catLabel(c)}</b> <span className="badge">/{c.slug}</span>
                      {!c.visible && <span className="badge hidden-b">Hidden</span>}
                      <br />
                      {c.product_count ?? 0} product(s) · {c.subcategory_count ?? 0} subcategory(ies)
                    </div>
                    <div className="actions">
                      <button className="btn-sm" onClick={() => moveCategory(idx, -1)} disabled={idx === 0}>
                        ↑
                      </button>
                      <button
                        className="btn-sm"
                        onClick={() => moveCategory(idx, 1)}
                        disabled={idx === categories.length - 1}
                      >
                        ↓
                      </button>
                      <button className="btn-sm" onClick={() => toggleCatVisible(c)}>
                        {c.visible ? 'Hide' : 'Show'}
                      </button>
                      <button className="btn-sm" onClick={() => startEditCat(c)}>
                        Edit
                      </button>
                      <button className="btn-sm danger" onClick={() => deleteCategory(c.slug)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* SLIDES TAB */}
            {tab === 'slides' && (
              <>
                <form onSubmit={saveSlide}>
                  <h3>{editSlideId ? 'Edit landing slide' : 'Add landing slide'}</h3>
                  <div className="grid2">
                    <label>
                      Title (use Enter for line-by-line titles)
                      <textarea
                        rows={2}
                        required
                        value={slideForm.title}
                        onChange={(e) => setSlideForm({ ...slideForm, title: e.target.value })}
                      />
                    </label>
                    <label>
                      Subtitle
                      <textarea
                        rows={2}
                        value={slideForm.subtitle}
                        onChange={(e) => setSlideForm({ ...slideForm, subtitle: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="grid2">
                    <label>
                      Button label
                      <input
                        value={slideForm.cta_label}
                        placeholder="e.g. View plants"
                        onChange={(e) => setSlideForm({ ...slideForm, cta_label: e.target.value })}
                      />
                    </label>
                    <label>
                      Linked category
                      <select
                        value={slideForm.category_slug}
                        onChange={(e) => setSlideForm({ ...slideForm, category_slug: e.target.value })}
                      >
                        <option value="">None</option>
                        {categories.map((c) => (
                          <option key={c.slug} value={c.slug}>
                            {catLabel(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Text alignment
                    <select
                      value={slideForm.pos}
                      onChange={(e) => setSlideForm({ ...slideForm, pos: e.target.value })}
                    >
                      <option value="tl">Top Left</option>
                      <option value="rt">Top Right</option>
                      <option value="mid">Center Right</option>
                    </select>
                  </label>
                  <label>
                    Full-screen slide image {uploading ? '— uploading...' : ''}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        handleSingleUpload(e, (url) => setSlideForm((prev) => ({ ...prev, img: url })))
                      }
                    />
                  </label>
                  {slideForm.img && <img src={slideForm.img} alt="Slide preview" style={{ width: 200, borderRadius: 6 }} />}
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={slideForm.visible}
                      onChange={(e) => setSlideForm({ ...slideForm, visible: e.target.checked })}
                    />
                    Visible on landing page
                  </label>
                  <div>
                    <button className="cta solid" type="submit">
                      {editSlideId ? 'Save slide' : 'Add slide'}
                    </button>{' '}
                    {editSlideId && (
                      <button type="button" className="cta" onClick={resetSlideForm}>
                        Cancel
                      </button>
                    )}
                  </div>
                </form>

                <h3>Landing Slides ({slides.length})</h3>
                {slides.map((s, idx) => (
                  <div key={s.id} className="row">
                    <img src={s.img} alt={s.title} />
                    <div className="info">
                      <b>{s.title}</b>
                      {!s.visible && <span className="badge hidden-b">Hidden</span>}
                      <br />
                      Links to: {s.category_slug || 'None'} · {s.subtitle}
                    </div>
                    <div className="actions">
                      <button className="btn-sm" onClick={() => moveSlide(idx, -1)} disabled={idx === 0}>
                        ↑
                      </button>
                      <button
                        className="btn-sm"
                        onClick={() => moveSlide(idx, 1)}
                        disabled={idx === slides.length - 1}
                      >
                        ↓
                      </button>
                      <button className="btn-sm" onClick={() => toggleSlideVisible(s)}>
                        {s.visible ? 'Hide' : 'Show'}
                      </button>
                      <button className="btn-sm" onClick={() => startEditSlide(s)}>
                        Edit
                      </button>
                      <button className="btn-sm danger" onClick={() => deleteSlide(s.id)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* ORDERS TAB */}
            {tab === 'orders' && (
              <div>
                <div className="admin-bar">
                  <h3>Orders ({orders.length})</h3>
                  <button className="btn-sm" onClick={() => api.getOrders().then(setOrders)}>
                    Refresh orders
                  </button>
                </div>
                {orders.length === 0 ? (
                  <p>No orders yet.</p>
                ) : (
                  orders.map((o) => (
                    <div key={o.id} className="order-card">
                      <div className="order-card-head">
                        <strong>
                          Order #{o.id} — {o.customer_name} ({o.phone})
                          <span className="badge">{o.payment_method || 'Cash on Delivery'}</span>
                        </strong>
                        <select
                          value={o.status}
                          onChange={async (e) => {
                            await api.updateOrderStatus(o.id, e.target.value);
                            setOrders((prev) =>
                              prev.map((x) => (x.id === o.id ? { ...x, status: e.target.value } : x))
                            );
                          }}
                        >
                          <option value="pending">Pending</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="shipped">Shipped</option>
                          <option value="delivered">Delivered</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </div>
                      <p>
                        {o.address}
                        {o.city ? `, ${o.city}` : ''}
                        {o.email ? ` · ${o.email}` : ''}
                      </p>
                      {o.notes && <p>Notes: {o.notes}</p>}
                      <ul>
                        {o.items.map((it, idx) => (
                          <li key={idx}>
                            {it.q} × {it.name}
                            {it.variant ? ` (${it.variant})` : ''}
                            {it.sku ? ` [${it.sku}]` : ''} — {rs(it.price * it.q)}
                          </li>
                        ))}
                      </ul>
                      <p>
                        <strong>Total: {rs(o.total)}</strong> · <small>{o.created_at}</small>
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* PAYMENTS TAB */}
            {tab === 'payments' && (
              <>
                <form onSubmit={savePaymentMethod}>
                  <h3>{editPmId ? 'Edit payment method' : 'Add payment method'}</h3>
                  <div className="grid2">
                    <label>
                      Payment method name
                      <input
                        required
                        placeholder="e.g. EasyPaisa, JazzCash, SadaPay"
                        value={pmForm.name}
                        onChange={(e) => setPmForm({ ...pmForm, name: e.target.value })}
                      />
                    </label>
                    <label>
                      Payment method type
                      <select
                        value={pmForm.type}
                        onChange={(e) => setPmForm({ ...pmForm, type: e.target.value })}
                      >
                        <option value="cod">Cash on Delivery</option>
                        <option value="wallet">Mobile Wallet (EasyPaisa / JazzCash / etc.)</option>
                        <option value="bank">Bank Transfer</option>
                        <option value="card">Card / Online</option>
                        <option value="other">Other</option>
                      </select>
                    </label>
                  </div>
                  <label>
                    Instructions / Account details shown to customer at checkout
                    <textarea
                      rows={2}
                      placeholder="e.g. Send to EasyPaisa 0300-1234567 (Title: Rajput Decora) and paste transaction ID in notes."
                      value={pmForm.instructions}
                      onChange={(e) => setPmForm({ ...pmForm, instructions: e.target.value })}
                    />
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={pmForm.enabled}
                      onChange={(e) => setPmForm({ ...pmForm, enabled: e.target.checked })}
                    />
                    Enabled on website checkout
                  </label>
                  <div>
                    <button className="cta solid" type="submit">
                      {editPmId ? 'Save payment method' : 'Add payment method'}
                    </button>{' '}
                    {editPmId && (
                      <button type="button" className="cta" onClick={resetPmForm}>
                        Cancel
                      </button>
                    )}
                  </div>
                </form>

                <h3>Payment Methods ({paymentMethods.length})</h3>
                {paymentMethods.map((m) => (
                  <div key={m.id} className="row">
                    <div className="info">
                      <b>{m.name}</b> <span className="badge">{m.type}</span>
                      {!m.enabled && <span className="badge hidden-b">Disabled</span>}
                      {m.instructions && (
                        <>
                          <br />
                          <small>{m.instructions}</small>
                        </>
                      )}
                    </div>
                    <div className="actions">
                      <button className="btn-sm" onClick={() => togglePmEnabled(m)}>
                        {m.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button className="btn-sm" onClick={() => startEditPm(m)}>
                        Edit
                      </button>
                      <button className="btn-sm danger" onClick={() => deletePaymentMethod(m.id)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* SETTINGS TAB */}
            {tab === 'settings' && (
              <form onSubmit={saveSettings}>
                <h3>Storefront Settings</h3>
                <div className="grid2">
                  <label>
                    Brand top line
                    <input
                      value={settings.site_title_top || ''}
                      onChange={(e) => setSettings({ ...settings, site_title_top: e.target.value })}
                    />
                  </label>
                  <label>
                    Brand bottom line
                    <input
                      value={settings.site_title_bottom || ''}
                      onChange={(e) => setSettings({ ...settings, site_title_bottom: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  Announcement bar text
                  <input
                    value={settings.announcement || ''}
                    onChange={(e) => setSettings({ ...settings, announcement: e.target.value })}
                  />
                </label>
                <div className="grid2">
                  <label>
                    Contact email
                    <input
                      type="email"
                      value={settings.contact_email || ''}
                      onChange={(e) => setSettings({ ...settings, contact_email: e.target.value })}
                    />
                  </label>
                  <label>
                    Contact phone / WhatsApp
                    <input
                      value={settings.contact_phone || ''}
                      onChange={(e) => setSettings({ ...settings, contact_phone: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  Footer tagline
                  <input
                    value={settings.footer_text || ''}
                    onChange={(e) => setSettings({ ...settings, footer_text: e.target.value })}
                  />
                </label>
                <button className="cta solid" type="submit">
                  Save settings
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </article>
  );
}
