'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { tx } = require('./db');
const sec = require('./security');
const { HttpError, sendJson, readBody, parseJson, parseCookies, Router, serveStatic } = require('./http');

const SESSION_COOKIE = 'mf_sid';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const BODY_LIMIT = 1024 * 1024;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{1,63}$/;
const PAY_METHODS = ['alipay', 'wechat'];
const COLORS = ['sunset', 'mint', 'violet', 'coral', 'blue', 'indigo', 'lime', 'rose'];
const ORDER_STATUSES = ['pending', 'paid', 'expired', 'cancelled'];
const CARD_STATUSES = ['available', 'reserved', 'sold'];

// ---------- input validation ----------
function bad(field, message) { return new HttpError(400, 'invalid_' + field, message); }

function text(value, field, label, { min = 0, max = 200 } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string' && typeof value !== 'number') throw bad(field, `${label}格式不正确`);
  const s = String(value).trim();
  if (s.length < min) throw bad(field, min > 1 ? `${label}至少 ${min} 个字符` : `请填写${label}`);
  if (s.length > max) throw bad(field, `${label}不能超过 ${max} 个字符`);
  return s;
}

function integer(value, field, label, min, max) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(field, `${label}必须是 ${min}–${max} 之间的整数`);
  return n;
}

function emailOf(value) {
  const s = text(value, 'email', '邮箱', { min: 3, max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(s)) throw bad('email', '请输入正确的邮箱地址');
  return s;
}

function passwordOf(value, field = 'password') {
  if (typeof value !== 'string' || value.length < 8) throw bad(field, '密码至少需要 8 位');
  if (value.length > 128) throw bad(field, '密码不能超过 128 位');
  return value;
}

function oneOf(value, list, field, label) {
  if (!list.includes(value)) throw bad(field, `${label}不正确`);
  return value;
}

// Accepts yuan with at most two decimals and returns integer cents.
function cents(value, field, label, { min = 0 } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > 1000000) throw bad(field, `${label}不正确`);
  const c = Math.round(n * 100);
  if (Math.abs(c - n * 100) > 1e-6) throw bad(field, `${label}最多保留两位小数`);
  return c;
}

const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';

// Substring match for LIKE ... ESCAPE '\': escapes the wildcard characters in user input.
const likePattern = (q) => '%' + text(q, 'q', '搜索词', { max: 100 }).replace(/[%_\\]/g, '\\$&') + '%';

function maskEmail(email) {
  const at = email.indexOf('@');
  if (at <= 0) return email;
  const name = email.slice(0, at);
  const keep = name.length <= 2 ? 1 : Math.min(3, name.length - 2);
  return name.slice(0, keep) + '****' + email.slice(at);
}

function datePart(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function createApp({ config, db, log = console }) {
  const limiter = new sec.RateLimiter();
  const router = new Router();
  const cache = new Map();
  const st = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };

  // ---------- sessions ----------
  function cookieHeader(value, maxAgeSec) {
    return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}` + (config.cookieSecure ? '; Secure' : '');
  }

  function currentUser(ctx) {
    if (ctx._user !== undefined) return ctx._user;
    const token = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    let user = null;
    if (token && token.length < 200) {
      const row = st(`SELECT u.id, u.email, u.name, u.role, s.expires_at FROM sessions s
        JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sec.sha256(token));
      if (row && row.expires_at > Date.now()) user = { id: row.id, email: row.email, name: row.name, role: row.role };
    }
    ctx._user = user;
    return user;
  }

  function startSession(ctx, userId) {
    const token = sec.newToken();
    const now = Date.now();
    st('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    st('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(sec.sha256(token), userId, now + SESSION_TTL_MS, now);
    ctx.headers['Set-Cookie'] = cookieHeader(token, SESSION_TTL_MS / 1000);
  }

  function requireUser(ctx) {
    const u = currentUser(ctx);
    if (!u) throw new HttpError(401, 'not_signed_in', '请先登录');
    return u;
  }

  function requireAdmin(ctx) {
    const u = requireUser(ctx);
    if (u.role !== 'admin') throw new HttpError(403, 'forbidden', '当前账户没有店主权限');
    return u;
  }

  function limit(ctx, key, count, windowMs) {
    if (!limiter.check(key, count, windowMs)) throw new HttpError(429, 'too_many_requests', '操作太频繁，请稍后再试');
  }

  const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

  // ---------- inventory & orders ----------
  // Must run inside a transaction: returns reserved cards of overdue orders to stock.
  function releaseExpired(now) {
    const stale = st("SELECT id FROM orders WHERE status = 'pending' AND expires_at <= ?").all(now);
    for (const o of stale) {
      st("UPDATE cards SET status = 'available', order_id = NULL WHERE order_id = ? AND status = 'reserved'").run(o.id);
      st("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'pending'").run(o.id);
    }
    return stale.length;
  }

  function expireStale(now = Date.now()) {
    if (!st("SELECT 1 FROM orders WHERE status = 'pending' AND expires_at <= ? LIMIT 1").get(now)) return 0;
    return tx(db, () => releaseExpired(now));
  }

  function newOrderNo(now) {
    for (let i = 0; i < 10; i++) {
      const no = `MF${datePart(now)}-${sec.randomString(8)}`;
      if (!st('SELECT 1 FROM orders WHERE order_no = ?').get(no)) return no;
    }
    throw new Error('could not allocate a unique order number');
  }

  // Must run inside a transaction.
  function markPaid(orderId, paymentRef, now) {
    const o = st('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (o.status === 'paid') return o;
    if (o.status === 'expired') throw new HttpError(409, 'order_expired', '订单已超时关闭，卡密已退回库存，请重新下单');
    if (o.status !== 'pending') throw new HttpError(409, 'order_cancelled', '订单已取消');
    const sold = st("UPDATE cards SET status = 'sold', sold_at = ? WHERE order_id = ? AND status = 'reserved'").run(now, o.id).changes;
    if (sold !== o.qty) throw new Error(`order ${o.order_no}: expected ${o.qty} reserved cards, found ${sold}`);
    st("UPDATE orders SET status = 'paid', paid_at = ?, payment_ref = ? WHERE id = ?").run(now, paymentRef, o.id);
    return st('SELECT * FROM orders WHERE id = ?').get(o.id);
  }

  function orderView(o, { withCodes = false, fullEmail = false } = {}) {
    const codes = withCodes && o.status === 'paid'
      ? st("SELECT code FROM cards WHERE order_id = ? AND status = 'sold' ORDER BY id").all(o.id).map((c) => c.code)
      : [];
    return {
      orderNo: o.order_no,
      productId: o.product_id,
      productName: o.product_name,
      qty: o.qty,
      unitPrice: o.unit_price_cents,
      amount: o.amount_cents,
      payMethod: o.pay_method,
      status: o.status,
      email: fullEmail ? o.email : maskEmail(o.email),
      createdAt: o.created_at,
      expiresAt: o.expires_at,
      paidAt: o.paid_at,
      codes
    };
  }

  function orderByNo(orderNo) {
    const no = text(orderNo, 'orderNo', '订单号', { min: 1, max: 40 }).toUpperCase();
    return st('SELECT * FROM orders WHERE order_no = ?').get(no);
  }

  // The buyer proves ownership with the order's access token, or by being the signed-in owner.
  function authorizedOrder(ctx, orderNo, token) {
    const o = orderByNo(orderNo);
    const user = currentUser(ctx);
    const byToken = o && typeof token === 'string' && token.length > 0 && token.length < 200 && sec.safeEqualHex(sec.sha256(token), o.access_token_hash);
    const byOwner = o && user && o.user_id === user.id;
    if (!o || (!byToken && !byOwner)) throw new HttpError(404, 'order_not_found', '订单不存在或无权查看');
    return o;
  }

  const productView = (p) => ({
    id: p.id,
    categoryId: p.category_id,
    name: p.name,
    description: p.description,
    price: p.price_cents,
    was: p.was_cents,
    badge: p.badge,
    color: p.color,
    hot: !!p.hot,
    active: !!p.active,
    maxPerOrder: p.max_per_order,
    sort: p.sort,
    stock: p.stock
  });

  const STOCK_SQL = "(SELECT COUNT(*) FROM cards c WHERE c.product_id = p.id AND c.status = 'available') AS stock";

  // ---------- public catalog ----------
  router.add('GET', '/api/health', () => ({ ok: true, paymentMode: config.paymentMode }));

  router.add('GET', '/api/catalog', () => {
    expireStale();
    const categories = st('SELECT id, name, icon FROM categories ORDER BY sort, name').all();
    const products = st(`SELECT p.*, ${STOCK_SQL} FROM products p WHERE p.active = 1 AND p.deleted_at IS NULL ORDER BY p.sort, p.id`).all();
    return { categories, products: products.map(productView), paymentMode: config.paymentMode };
  });

  router.add('GET', '/api/products/:id', (ctx) => {
    expireStale();
    const id = integer(ctx.params.id, 'id', '商品编号', 1, 2 ** 31);
    const p = st(`SELECT p.*, ${STOCK_SQL} FROM products p WHERE p.id = ? AND p.active = 1 AND p.deleted_at IS NULL`).get(id);
    if (!p) throw new HttpError(404, 'product_not_found', '商品不存在或已下架');
    const category = st('SELECT id, name, icon FROM categories WHERE id = ?').get(p.category_id) || null;
    return { product: productView(p), category, paymentMode: config.paymentMode };
  });

  // ---------- orders ----------
  router.add('POST', '/api/orders', (ctx) => {
    limit(ctx, 'order:' + ctx.ip, 30, 10 * 60 * 1000);
    const b = ctx.body;
    const productId = integer(b.productId, 'productId', '商品编号', 1, 2 ** 31);
    const qty = integer(b.qty, 'qty', '购买数量', 1, 100);
    const email = emailOf(b.email);
    const payMethod = oneOf(b.payMethod, PAY_METHODS, 'payMethod', '支付方式');
    const user = currentUser(ctx);
    const token = sec.newToken();
    const now = Date.now();
    const order = tx(db, () => {
      releaseExpired(now);
      const p = st('SELECT * FROM products WHERE id = ? AND active = 1 AND deleted_at IS NULL').get(productId);
      if (!p) throw new HttpError(404, 'product_not_found', '商品不存在或已下架');
      if (qty > p.max_per_order) throw new HttpError(400, 'qty_limit', `每单最多购买 ${p.max_per_order} 张`);
      const cards = st("SELECT id FROM cards WHERE product_id = ? AND status = 'available' ORDER BY id LIMIT ?").all(productId, qty);
      if (cards.length < qty) {
        throw new HttpError(409, 'out_of_stock', cards.length ? `库存不足，当前仅剩 ${cards.length} 张` : '该商品已售罄', { stock: cards.length });
      }
      const r = st(`INSERT INTO orders (order_no, user_id, email, product_id, product_name, qty, unit_price_cents, amount_cents,
        pay_method, status, access_token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
        .run(newOrderNo(now), user ? user.id : null, email, p.id, p.name, qty, p.price_cents, p.price_cents * qty,
          payMethod, sec.sha256(token), now, now + config.orderTtlMs);
      const reserve = st("UPDATE cards SET status = 'reserved', order_id = ? WHERE id = ? AND status = 'available'");
      for (const c of cards) {
        if (reserve.run(r.lastInsertRowid, c.id).changes !== 1) throw new Error('card reservation conflict');
      }
      return st('SELECT * FROM orders WHERE id = ?').get(r.lastInsertRowid);
    });
    return { status: 201, data: { order: orderView(order), accessToken: token } };
  });

  router.add('GET', '/api/orders/:orderNo', (ctx) => {
    expireStale();
    const o = authorizedOrder(ctx, ctx.params.orderNo, ctx.req.headers['x-order-token']);
    return { order: orderView(o, { withCodes: true }) };
  });

  router.add('POST', '/api/orders/:orderNo/pay', (ctx) => {
    if (config.paymentMode !== 'mock') {
      throw new HttpError(403, 'mock_payment_disabled', '当前环境未开启模拟支付，请通过真实支付渠道付款');
    }
    const o = authorizedOrder(ctx, ctx.params.orderNo, ctx.body.accessToken);
    expireStale();
    const paid = tx(db, () => markPaid(o.id, 'MOCK-' + sec.randomString(12), Date.now()));
    return { order: orderView(paid, { withCodes: true }) };
  });

  // Server-to-server callback for a real payment provider: body is signed with HMAC-SHA256.
  router.add('POST', '/api/payments/webhook', (ctx) => {
    if (!config.webhookSecret) throw new HttpError(404, 'not_found', '接口不存在');
    const expected = crypto.createHmac('sha256', config.webhookSecret).update(ctx.rawBody).digest('hex');
    if (!sec.safeEqualHex(String(ctx.req.headers['x-mf-signature'] || ''), expected)) {
      throw new HttpError(401, 'bad_signature', '签名校验失败');
    }
    const o = orderByNo(ctx.body.orderNo);
    if (!o) throw new HttpError(404, 'order_not_found', '订单不存在');
    const amount = integer(ctx.body.amountCents, 'amountCents', '支付金额', 1, 2 ** 31);
    if (amount !== o.amount_cents) throw new HttpError(400, 'amount_mismatch', '支付金额与订单金额不一致');
    const ref = text(ctx.body.paymentRef, 'paymentRef', '支付流水号', { min: 1, max: 100 });
    // A late callback is still honoured while the reserved cards have not been released.
    const paid = tx(db, () => markPaid(o.id, ref, Date.now()));
    return { ok: true, orderNo: paid.order_no, status: paid.status };
  });

  router.add('POST', '/api/orders/lookup', (ctx) => {
    limit(ctx, 'lookup:' + ctx.ip, 20, 10 * 60 * 1000);
    expireStale();
    const email = emailOf(ctx.body.email);
    const o = orderByNo(ctx.body.orderNo);
    if (!o || o.email !== email) throw new HttpError(404, 'order_not_found', '未找到匹配的订单，请核对订单号与下单邮箱');
    return { order: orderView(o, { withCodes: true }) };
  });

  // ---------- accounts ----------
  router.add('GET', '/api/auth/me', (ctx) => {
    const u = currentUser(ctx);
    return { user: u ? publicUser(u) : null };
  });

  router.add('POST', '/api/auth/register', async (ctx) => {
    limit(ctx, 'register:' + ctx.ip, 10, 60 * 60 * 1000);
    const name = text(ctx.body.name, 'name', '昵称', { min: 1, max: 30 });
    const email = emailOf(ctx.body.email);
    const password = passwordOf(ctx.body.password);
    if (st('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'email_taken', '该邮箱已注册，请直接登录');
    const hash = await sec.hashPassword(password);
    let r;
    try {
      r = st("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'buyer', ?)").run(email, name, hash, Date.now());
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'email_taken', '该邮箱已注册，请直接登录');
      throw err;
    }
    startSession(ctx, r.lastInsertRowid);
    return { status: 201, data: { user: publicUser(st('SELECT * FROM users WHERE id = ?').get(r.lastInsertRowid)) } };
  });

  router.add('POST', '/api/auth/login', async (ctx) => {
    const email = emailOf(ctx.body.email);
    limit(ctx, 'login-ip:' + ctx.ip, 30, 10 * 60 * 1000);
    limit(ctx, 'login-email:' + email, 10, 10 * 60 * 1000);
    const password = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, 128) : '';
    const u = st('SELECT * FROM users WHERE email = ?').get(email);
    const ok = await sec.verifyPassword(password, u ? u.password_hash : sec.DUMMY_HASH);
    if (!u || !ok) throw new HttpError(401, 'invalid_credentials', '邮箱或密码不正确');
    startSession(ctx, u.id);
    return { user: publicUser(u) };
  });

  router.add('POST', '/api/auth/logout', (ctx) => {
    const token = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    if (token) st('DELETE FROM sessions WHERE token_hash = ?').run(sec.sha256(token));
    ctx.headers['Set-Cookie'] = cookieHeader('', 0);
    return { ok: true };
  });

  router.add('PUT', '/api/account/password', async (ctx) => {
    const user = requireUser(ctx);
    limit(ctx, 'password:' + user.id, 10, 10 * 60 * 1000);
    const row = st('SELECT * FROM users WHERE id = ?').get(user.id);
    const current = typeof ctx.body.currentPassword === 'string' ? ctx.body.currentPassword : '';
    if (!(await sec.verifyPassword(current, row.password_hash))) throw new HttpError(401, 'invalid_credentials', '当前密码不正确');
    const next = passwordOf(ctx.body.newPassword, 'newPassword');
    st('UPDATE users SET password_hash = ? WHERE id = ?').run(await sec.hashPassword(next), user.id);
    st('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    startSession(ctx, user.id);
    return { ok: true };
  });

  router.add('GET', '/api/account/orders', (ctx) => {
    const user = requireUser(ctx);
    expireStale();
    const rows = st('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 200').all(user.id);
    return { orders: rows.map((o) => orderView(o, { withCodes: true })) };
  });

  // ---------- admin ----------
  function productInput(b) {
    const categoryId = text(b.categoryId, 'categoryId', '分类', { min: 1, max: 40 });
    if (!st('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw bad('categoryId', '分类不存在');
    return {
      categoryId,
      name: text(b.name, 'name', '商品名称', { min: 1, max: 60 }),
      description: text(b.description, 'description', '商品说明', { max: 500 }),
      price: cents(b.price, 'price', '售价', { min: 0.01 }),
      was: cents(b.was === '' || b.was === undefined || b.was === null ? 0 : b.was, 'was', '划线价'),
      badge: text(b.badge, 'badge', '角标', { max: 6 }),
      color: oneOf(b.color || 'sunset', COLORS, 'color', '视觉主题'),
      hot: bool(b.hot) ? 1 : 0,
      active: b.active === undefined ? 1 : (bool(b.active) ? 1 : 0),
      maxPerOrder: integer(b.maxPerOrder === undefined || b.maxPerOrder === '' ? 5 : b.maxPerOrder, 'maxPerOrder', '每单限购', 1, 100),
      sort: integer(b.sort === undefined || b.sort === '' ? 0 : b.sort, 'sort', '排序', -100000, 100000)
    };
  }

  function adminProduct(id) {
    const p = st(`SELECT p.*, ${STOCK_SQL},
      (SELECT COUNT(*) FROM cards c WHERE c.product_id = p.id AND c.status = 'reserved') AS reserved,
      (SELECT COUNT(*) FROM cards c WHERE c.product_id = p.id AND c.status = 'sold') AS sold
      FROM products p WHERE p.id = ? AND p.deleted_at IS NULL`).get(id);
    if (!p) throw new HttpError(404, 'product_not_found', '商品不存在');
    return { ...productView(p), reserved: p.reserved, sold: p.sold };
  }

  router.add('GET', '/api/admin/summary', (ctx) => {
    requireAdmin(ctx);
    expireStale();
    const products = st(`SELECT p.active, ${STOCK_SQL} FROM products p WHERE p.deleted_at IS NULL`).all();
    const orders = st("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS revenue FROM orders WHERE status = 'paid'").get();
    return {
      products: products.length,
      onSale: products.filter((p) => p.active && p.stock > 0).length,
      outOfStock: products.filter((p) => p.stock === 0).length,
      availableCards: st("SELECT COUNT(*) AS n FROM cards c JOIN products p ON p.id = c.product_id WHERE c.status = 'available' AND p.deleted_at IS NULL").get().n,
      paidOrders: orders.n,
      revenue: orders.revenue,
      pendingOrders: st("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'").get().n
    };
  });

  router.add('GET', '/api/admin/products', (ctx) => {
    requireAdmin(ctx);
    expireStale();
    const ids = st('SELECT id FROM products WHERE deleted_at IS NULL ORDER BY sort, id').all();
    return { products: ids.map((r) => adminProduct(r.id)) };
  });

  router.add('POST', '/api/admin/products', (ctx) => {
    requireAdmin(ctx);
    const p = productInput(ctx.body);
    const r = st(`INSERT INTO products (category_id, name, description, price_cents, was_cents, badge, color, hot, active, max_per_order, sort, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.categoryId, p.name, p.description, p.price, p.was, p.badge, p.color, p.hot, p.active, p.maxPerOrder, p.sort, Date.now());
    return { status: 201, data: { product: adminProduct(r.lastInsertRowid) } };
  });

  router.add('PUT', '/api/admin/products/:id', (ctx) => {
    requireAdmin(ctx);
    const id = integer(ctx.params.id, 'id', '商品编号', 1, 2 ** 31);
    adminProduct(id);
    const p = productInput(ctx.body);
    st(`UPDATE products SET category_id = ?, name = ?, description = ?, price_cents = ?, was_cents = ?, badge = ?, color = ?,
      hot = ?, active = ?, max_per_order = ?, sort = ? WHERE id = ?`).run(p.categoryId, p.name, p.description, p.price, p.was, p.badge, p.color, p.hot, p.active, p.maxPerOrder, p.sort, id);
    return { product: adminProduct(id) };
  });

  // Soft delete: past orders keep pointing at the product row.
  router.add('DELETE', '/api/admin/products/:id', (ctx) => {
    requireAdmin(ctx);
    const id = integer(ctx.params.id, 'id', '商品编号', 1, 2 ** 31);
    adminProduct(id);
    st('UPDATE products SET deleted_at = ?, active = 0 WHERE id = ?').run(Date.now(), id);
    return { ok: true };
  });

  router.add('GET', '/api/admin/categories', (ctx) => {
    requireAdmin(ctx);
    return {
      categories: st(`SELECT c.id, c.name, c.icon, c.sort,
        (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS products
        FROM categories c ORDER BY c.sort, c.name`).all()
    };
  });

  router.add('POST', '/api/admin/categories', (ctx) => {
    requireAdmin(ctx);
    const id = text(ctx.body.id, 'id', '英文标识', { min: 1, max: 40 }).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(id)) throw bad('id', '英文标识只能使用小写字母、数字和 -');
    const name = text(ctx.body.name, 'name', '分类名称', { min: 1, max: 30 });
    const icon = text(ctx.body.icon || '◇', 'icon', '图标', { min: 1, max: 4 });
    const sort = integer(ctx.body.sort === undefined || ctx.body.sort === '' ? 0 : ctx.body.sort, 'sort', '排序', -100000, 100000);
    if (st('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new HttpError(409, 'category_exists', '这个英文标识已被使用');
    st('INSERT INTO categories (id, name, icon, sort) VALUES (?, ?, ?, ?)').run(id, name, icon, sort);
    return { status: 201, data: { category: { id, name, icon, sort } } };
  });

  router.add('PUT', '/api/admin/categories/:id', (ctx) => {
    requireAdmin(ctx);
    const id = ctx.params.id;
    if (!st('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new HttpError(404, 'category_not_found', '分类不存在');
    const name = text(ctx.body.name, 'name', '分类名称', { min: 1, max: 30 });
    const icon = text(ctx.body.icon || '◇', 'icon', '图标', { min: 1, max: 4 });
    const sort = integer(ctx.body.sort === undefined || ctx.body.sort === '' ? 0 : ctx.body.sort, 'sort', '排序', -100000, 100000);
    st('UPDATE categories SET name = ?, icon = ?, sort = ? WHERE id = ?').run(name, icon, sort, id);
    return { category: { id, name, icon, sort } };
  });

  router.add('DELETE', '/api/admin/categories/:id', (ctx) => {
    requireAdmin(ctx);
    const id = ctx.params.id;
    if (!st('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new HttpError(404, 'category_not_found', '分类不存在');
    if (st('SELECT 1 FROM products WHERE category_id = ? AND deleted_at IS NULL').get(id)) {
      throw new HttpError(409, 'category_in_use', '该分类下还有商品，请先移走或删除商品');
    }
    st('DELETE FROM categories WHERE id = ?').run(id);
    return { ok: true };
  });

  router.add('GET', '/api/admin/cards', (ctx) => {
    requireAdmin(ctx);
    expireStale();
    const where = ['p.deleted_at IS NULL'];
    const args = [];
    if (ctx.query.get('productId')) { where.push('c.product_id = ?'); args.push(integer(ctx.query.get('productId'), 'productId', '商品编号', 1, 2 ** 31)); }
    if (ctx.query.get('status')) { where.push('c.status = ?'); args.push(oneOf(ctx.query.get('status'), CARD_STATUSES, 'status', '卡密状态')); }
    if (ctx.query.get('q')) {
      where.push("c.code LIKE ? ESCAPE '\\'");
      args.push(likePattern(ctx.query.get('q')));
    }
    const limitN = integer(ctx.query.get('limit') || 100, 'limit', '每页数量', 1, 500);
    const offset = integer(ctx.query.get('offset') || 0, 'offset', '偏移量', 0, 10 ** 9);
    const base = `FROM cards c JOIN products p ON p.id = c.product_id LEFT JOIN orders o ON o.id = c.order_id WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...args).n;
    const items = db.prepare(`SELECT c.id, c.product_id, p.name AS product_name, c.code, c.status, o.order_no, c.created_at, c.sold_at
      ${base} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...args, limitN, offset);
    return {
      total,
      items: items.map((c) => ({ id: c.id, productId: c.product_id, productName: c.product_name, code: c.code, status: c.status, orderNo: c.order_no, createdAt: c.created_at, soldAt: c.sold_at }))
    };
  });

  router.add('POST', '/api/admin/cards', (ctx) => {
    requireAdmin(ctx);
    const productId = integer(ctx.body.productId, 'productId', '商品编号', 1, 2 ** 31);
    adminProduct(productId);
    if (typeof ctx.body.codes !== 'string') throw bad('codes', '请粘贴卡密');
    const lines = ctx.body.codes.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) throw bad('codes', '请粘贴卡密');
    if (lines.length > 5000) throw bad('codes', '单次最多导入 5000 张卡密');
    const tooLong = lines.find((s) => s.length > 200);
    if (tooLong) throw bad('codes', '单张卡密不能超过 200 个字符');
    const unique = [...new Set(lines)];
    const now = Date.now();
    const added = tx(db, () => {
      const ins = st("INSERT OR IGNORE INTO cards (product_id, code, status, created_at) VALUES (?, ?, 'available', ?)");
      let n = 0;
      for (const code of unique) n += ins.run(productId, code, now).changes;
      return n;
    });
    return { status: 201, data: { added, duplicates: lines.length - added, product: adminProduct(productId) } };
  });

  router.add('DELETE', '/api/admin/cards/:id', (ctx) => {
    requireAdmin(ctx);
    const id = integer(ctx.params.id, 'id', '卡密编号', 1, 2 ** 31);
    const c = st('SELECT status FROM cards WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'card_not_found', '卡密不存在');
    if (c.status !== 'available') throw new HttpError(409, 'card_locked', '已锁定或已售出的卡密不能删除');
    st("DELETE FROM cards WHERE id = ? AND status = 'available'").run(id);
    return { ok: true };
  });

  router.add('GET', '/api/admin/orders', (ctx) => {
    requireAdmin(ctx);
    expireStale();
    const where = [];
    const args = [];
    if (ctx.query.get('status')) { where.push('status = ?'); args.push(oneOf(ctx.query.get('status'), ORDER_STATUSES, 'status', '订单状态')); }
    if (ctx.query.get('q')) {
      const q = likePattern(ctx.query.get('q'));
      where.push("(order_no LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')");
      args.push(q, q);
    }
    const limitN = integer(ctx.query.get('limit') || 100, 'limit', '每页数量', 1, 500);
    const offset = integer(ctx.query.get('offset') || 0, 'offset', '偏移量', 0, 10 ** 9);
    const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM orders ${sqlWhere}`).get(...args).n;
    const rows = db.prepare(`SELECT * FROM orders ${sqlWhere} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limitN, offset);
    return { total, orders: rows.map((o) => orderView(o, { fullEmail: true })) };
  });

  router.add('POST', '/api/admin/orders/:orderNo/cancel', (ctx) => {
    requireAdmin(ctx);
    const o = orderByNo(ctx.params.orderNo);
    if (!o) throw new HttpError(404, 'order_not_found', '订单不存在');
    if (o.status !== 'pending') throw new HttpError(409, 'order_not_pending', '只有待支付订单可以取消');
    tx(db, () => {
      st("UPDATE cards SET status = 'available', order_id = NULL WHERE order_id = ? AND status = 'reserved'").run(o.id);
      st("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(o.id);
    });
    return { order: orderView(st('SELECT * FROM orders WHERE id = ?').get(o.id), { fullEmail: true }) };
  });

  // ---------- dispatch ----------
  function clientIp(req) {
    if (config.trustProxy) {
      const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (fwd) return fwd;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  // Mutating API calls must carry a custom header (forces a CORS preflight that we never approve)
  // and, when the browser sends one, an Origin that matches this host.
  function checkCsrf(req, pathname) {
    if (req.method === 'GET' || req.method === 'HEAD' || pathname === '/api/payments/webhook') return;
    if (req.headers['x-mf-request'] !== '1') throw new HttpError(403, 'csrf_rejected', '请求来源校验失败');
    const origin = req.headers.origin;
    if (origin) {
      let host;
      try { host = new URL(origin).host; } catch { host = null; }
      if (host !== req.headers.host) throw new HttpError(403, 'csrf_rejected', '请求来源校验失败');
    }
  }

  async function handleApi(req, res, url) {
    const ctx = { req, res, headers: {}, params: {}, query: url.searchParams, body: {}, rawBody: Buffer.alloc(0), ip: clientIp(req) };
    try {
      const match = router.match(req.method, url.pathname);
      if (!match) throw new HttpError(404, 'not_found', '接口不存在');
      if (match.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', '请求方法不被支持');
      checkCsrf(req, url.pathname);
      ctx.params = match.params;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        ctx.rawBody = await readBody(req, BODY_LIMIT);
        ctx.body = parseJson(ctx.rawBody);
      }
      const result = await match.handler(ctx);
      const isWrapped = result && typeof result.status === 'number' && 'data' in result;
      sendJson(res, isWrapped ? result.status : 200, isWrapped ? result.data : result, ctx.headers);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: { code: err.code, message: err.message, ...(err.extra || {}) } }, ctx.headers);
      } else {
        log.error('[api]', req.method, url.pathname, err);
        sendJson(res, 500, { error: { code: 'internal_error', message: '服务器内部错误，请稍后再试' } });
      }
    }
  }

  function handler(req, res) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch {
      res.writeHead(400); return res.end('Bad Request');
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handleApi(req, res, url);
    return serveStatic(req, res, config.publicDir);
  }

  const server = http.createServer(handler);
  server.requestTimeout = 30000;
  server.headersTimeout = 20000;
  const timer = setInterval(() => {
    try { expireStale(); } catch (err) { log.error('[expire]', err); }
  }, 60 * 1000);
  timer.unref();

  return {
    server,
    handler,
    expireStale,
    close() {
      clearInterval(timer);
      return new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

module.exports = { createApp, maskEmail };
