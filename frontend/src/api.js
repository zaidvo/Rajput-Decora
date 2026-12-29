const TOKEN_KEY = 'rajput-admin-token';

export const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export const rs = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-PK');

export const productImages = (product, categories) => {
  const list = Array.isArray(product.images) ? product.images.filter(Boolean) : [];
  if (list.length > 0) return list;
  if (product.img) return [product.img];
  const cat = categories.find((c) => c.slug === product.cat);
  if (cat?.img) return [cat.img];
  if (cat?.parent_slug) {
    const parent = categories.find((c) => c.slug === cat.parent_slug);
    if (parent?.img) return [parent.img];
  }
  return [];
};

export const productImg = (product, categories) => productImages(product, categories)[0] || '';

export const productPos = (product) => (product.img || product.images?.length ? '50% 50%' : product.pos || '50% 50%');

async function req(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  // Storefront
  getSettings: () => req('/api/settings'),
  getSlides: (all = false) => req(`/api/slides${all ? '?all=1' : ''}`),
  getCategories: (all = false) => req(`/api/categories${all ? '?all=1' : ''}`),
  getProducts: (all = false) => req(`/api/products${all ? '?all=1' : ''}`),
  createOrder: (payload) => req('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),

  // Auth
  login: (username, password) =>
    req('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  me: () => req('/api/auth/me'),

  // Uploads
  uploadImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return req('/api/upload', { method: 'POST', body: fd });
  },
  uploadMultiple: (files) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    return req('/api/upload-multiple', { method: 'POST', body: fd });
  },

  // Admin Products
  createProduct: (payload) => req('/api/products', { method: 'POST', body: JSON.stringify(payload) }),
  updateProduct: (id, payload) => req(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteProduct: (id) => req(`/api/products/${id}`, { method: 'DELETE' }),

  // Admin Bulk Import
  importBulk: (excelFile, zipFile, mode = 'preview') => {
    const fd = new FormData();
    fd.append('excel', excelFile);
    if (zipFile) fd.append('zip', zipFile);
    fd.append('mode', mode);
    return req('/api/import', { method: 'POST', body: fd });
  },

  // Admin Categories
  createCategory: (payload) => req('/api/categories', { method: 'POST', body: JSON.stringify(payload) }),
  updateCategory: (slug, payload) => req(`/api/categories/${slug}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteCategory: (slug) => req(`/api/categories/${slug}`, { method: 'DELETE' }),
  reorderCategories: (slugs) => req('/api/categories/reorder', { method: 'PATCH', body: JSON.stringify({ slugs }) }),

  // Admin Slides
  createSlide: (payload) => req('/api/slides', { method: 'POST', body: JSON.stringify(payload) }),
  updateSlide: (id, payload) => req(`/api/slides/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteSlide: (id) => req(`/api/slides/${id}`, { method: 'DELETE' }),
  reorderSlides: (ids) => req('/api/slides/reorder', { method: 'PATCH', body: JSON.stringify({ ids }) }),

  // Admin Orders, Payment Methods & Settings
  getOrders: () => req('/api/orders'),
  updateOrderStatus: (id, status) =>
    req(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  getPaymentMethods: (all = false) => req(`/api/payment-methods${all ? '?all=1' : ''}`),
  createPaymentMethod: (payload) =>
    req('/api/payment-methods', { method: 'POST', body: JSON.stringify(payload) }),
  updatePaymentMethod: (id, payload) =>
    req(`/api/payment-methods/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deletePaymentMethod: (id) => req(`/api/payment-methods/${id}`, { method: 'DELETE' }),
  updateSettings: (payload) => req('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
};
