'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { openDatabase, seedDemo, ensureAdmin } = require('../server/db');
const { createApp } = require('../server/app');

const ADMIN = { email: 'owner@test.local', password: 'admin-pass-123' };
const WEBHOOK_SECRET = 'test-webhook-secret';

async function startServer(overrides = {}) {
  const config = {
    port: 0, host: '127.0.0.1', dbPath: ':memory:', publicDir: path.resolve(__dirname, '../public'),
    orderTtlMs: 15 * 60 * 1000, paymentMode: 'mock', webhookSecret: WEBHOOK_SECRET,
    cookieSecure: false, trustProxy: false, adminEmail: ADMIN.email, adminPassword: ADMIN.password, seedDemo: true,
    ...overrides
  };
  const db = openDatabase(':memory:');
  seedDemo(db);
  await ensureAdmin(db, config);
  const app = createApp({ config, db, log: { error() {} } });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { app, db, base, config, close: async () => { await app.close(); db.close(); } };
}

// Minimal browser-like client: keeps the session cookie and sends the CSRF header.
function client(base) {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-MF-Request': '1' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
}

async function adminClient(base) {
  const call = client(base);
  const r = await call('POST', '/api/auth/login', ADMIN);
  assert.equal(r.status, 200);
  return call;
}

const firstInStock = async (call) => (await call('GET', '/api/catalog')).data.products.find((p) => p.stock > 0);

test('catalog lists products with live stock and never exposes card codes', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const call = client(s.base);
  const r = await call('GET', '/api/catalog');
  assert.equal(r.status, 200);
  assert.equal(r.data.categories.length, 3);
  assert.equal(r.data.products.length, 8);
  assert.ok(r.data.products.some((p) => p.stock === 0));
  assert.ok(!JSON.stringify(r.data).includes('DEMO-'));
});

test('order reserves cards, mock payment delivers them, and lookup needs the right email', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const call = client(s.base);
  const p = await firstInStock(call);

  const created = await call('POST', '/api/orders', { productId: p.id, qty: 2, email: 'Buyer@Example.com', payMethod: 'alipay' });
  assert.equal(created.status, 201);
  const { order, accessToken } = created.data;
  assert.equal(order.status, 'pending');
  assert.equal(order.amount, p.price * 2);
  assert.deepEqual(order.codes, []);
  assert.match(order.orderNo, /^MF\d{8}-[A-Z0-9]{8}$/);

  const after = (await call('GET', `/api/products/${p.id}`)).data.product;
  assert.equal(after.stock, p.stock - 2, 'reserved cards leave available stock');

  const other = client(s.base);
  assert.equal((await other('POST', `/api/orders/${order.orderNo}/pay`, { accessToken: 'wrong' })).status, 404);

  const paid = await call('POST', `/api/orders/${order.orderNo}/pay`, { accessToken });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.order.status, 'paid');
  assert.equal(paid.data.order.codes.length, 2);

  const again = await call('POST', `/api/orders/${order.orderNo}/pay`, { accessToken });
  assert.deepEqual(again.data.order.codes, paid.data.order.codes, 'paying twice is idempotent');

  const viewed = await call('GET', `/api/orders/${order.orderNo}`, undefined, { 'X-Order-Token': accessToken });
  assert.deepEqual(viewed.data.order.codes, paid.data.order.codes);

  const found = await other('POST', '/api/orders/lookup', { orderNo: order.orderNo.toLowerCase(), email: 'buyer@example.com' });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.order.codes, paid.data.order.codes);

  const wrong = await other('POST', '/api/orders/lookup', { orderNo: order.orderNo, email: 'someone@example.com' });
  assert.equal(wrong.status, 404);
  assert.equal(wrong.data.error.code, 'order_not_found');
});

test('stock cannot be oversold, even with concurrent orders', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const admin = await adminClient(s.base);
  const created = await admin('POST', '/api/admin/products', { name: '限量测试卡', categoryId: 'gift', price: 10, maxPerOrder: 5 });
  const productId = created.data.product.id;
  await admin('POST', '/api/admin/cards', { productId, codes: 'A1\nA2\nA3' });

  const buyer = client(s.base);
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    buyer('POST', '/api/orders', { productId, qty: 1, email: 'a@b.co', payMethod: 'wechat' })));
  assert.equal(results.filter((r) => r.status === 201).length, 3);
  assert.equal(results.filter((r) => r.status === 409).length, 2);
  assert.equal(results.find((r) => r.status === 409).data.error.code, 'out_of_stock');

  const tooMany = await buyer('POST', '/api/orders', { productId, qty: 6, email: 'a@b.co', payMethod: 'wechat' });
  assert.equal(tooMany.status, 400);
});

test('unpaid orders expire and return their cards to stock', async (t) => {
  const s = await startServer({ orderTtlMs: 50 });
  t.after(s.close);
  const call = client(s.base);
  const p = await firstInStock(call);
  const { order, accessToken } = (await call('POST', '/api/orders', { productId: p.id, qty: 1, email: 'x@y.zz', payMethod: 'alipay' })).data;
  await new Promise((r) => setTimeout(r, 80));

  const restored = (await call('GET', `/api/products/${p.id}`)).data.product;
  assert.equal(restored.stock, p.stock);
  const late = await call('POST', `/api/orders/${order.orderNo}/pay`, { accessToken });
  assert.equal(late.status, 409);
  assert.equal(late.data.error.code, 'order_expired');
});

test('accounts: register, see own orders only, change password', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const alice = client(s.base);
  const reg = await alice('POST', '/api/auth/register', { name: '小林', email: 'alice@example.com', password: 'alice-pass-1' });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, 'buyer');
  assert.equal((await alice('POST', '/api/auth/register', { name: 'x', email: 'ALICE@example.com', password: 'another-pass' })).status, 409);
  assert.equal((await client(s.base)('POST', '/api/auth/register', { name: 'x', email: 'short@example.com', password: '123' })).status, 400);

  const p = await firstInStock(alice);
  const { order, accessToken } = (await alice('POST', '/api/orders', { productId: p.id, qty: 1, email: 'alice@example.com', payMethod: 'alipay' })).data;
  await alice('POST', `/api/orders/${order.orderNo}/pay`, { accessToken });

  const mine = await alice('GET', '/api/account/orders');
  assert.equal(mine.data.orders.length, 1);
  assert.equal(mine.data.orders[0].codes.length, 1);

  const bob = client(s.base);
  await bob('POST', '/api/auth/register', { name: 'Bob', email: 'alice.copy@example.com', password: 'bob-pass-12' });
  assert.equal((await bob('GET', '/api/account/orders')).data.orders.length, 0);
  assert.equal((await bob('GET', `/api/orders/${order.orderNo}`)).status, 404, 'another account cannot read the order');

  assert.equal((await alice('PUT', '/api/account/password', { currentPassword: 'wrong-pass', newPassword: 'new-pass-123' })).status, 401);
  assert.equal((await alice('PUT', '/api/account/password', { currentPassword: 'alice-pass-1', newPassword: 'new-pass-123' })).status, 200);
  await alice('POST', '/api/auth/logout', {});
  assert.equal((await alice('GET', '/api/account/orders')).status, 401);
  assert.equal((await alice('POST', '/api/auth/login', { email: 'alice@example.com', password: 'alice-pass-1' })).status, 401);
  assert.equal((await alice('POST', '/api/auth/login', { email: 'alice@example.com', password: 'new-pass-123' })).status, 200);
});

test('admin endpoints reject guests and buyers', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const guest = client(s.base);
  assert.equal((await guest('GET', '/api/admin/products')).status, 401);
  await guest('POST', '/api/auth/register', { name: 'Eve', email: 'eve@example.com', password: 'eve-pass-12' });
  assert.equal((await guest('GET', '/api/admin/products')).status, 403);
  assert.equal((await guest('POST', '/api/admin/cards', { productId: 1, codes: 'X' })).status, 403);
});

test('admin manages products, categories, cards and orders', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const admin = await adminClient(s.base);

  assert.equal((await admin('POST', '/api/admin/categories', { id: 'Bad Slug', name: '坏标识' })).status, 400);
  assert.equal((await admin('POST', '/api/admin/categories', { id: 'vpn-tools', name: '网络工具', icon: '◎' })).status, 201);
  assert.equal((await admin('POST', '/api/admin/categories', { id: 'vpn-tools', name: '重复' })).status, 409);

  assert.equal((await admin('POST', '/api/admin/products', { name: '价格不对', categoryId: 'gift', price: 1.234 })).status, 400);
  const created = await admin('POST', '/api/admin/products', { name: '测试商品', categoryId: 'vpn-tools', price: '19.90', was: 29.9, hot: true, maxPerOrder: 3 });
  assert.equal(created.status, 201);
  const product = created.data.product;
  assert.equal(product.price, 1990);
  assert.equal(product.was, 2990);
  assert.equal(product.stock, 0);

  const imported = await admin('POST', '/api/admin/cards', { productId: product.id, codes: 'K-1\nK-2\nK-2\n\nK-3, K-4' });
  assert.equal(imported.data.added, 4);
  assert.equal(imported.data.duplicates, 1);
  const reimport = await admin('POST', '/api/admin/cards', { productId: product.id, codes: 'K-1\nK-5' });
  assert.equal(reimport.data.added, 1);
  assert.equal(reimport.data.product.stock, 5);

  const cards = await admin('GET', `/api/admin/cards?productId=${product.id}&q=K-5`);
  assert.equal(cards.data.total, 1);
  assert.equal((await admin('DELETE', `/api/admin/cards/${cards.data.items[0].id}`)).status, 200);

  assert.equal((await admin('DELETE', '/api/admin/categories/vpn-tools')).status, 409);

  const buyer = client(s.base);
  const { order } = (await buyer('POST', '/api/orders', { productId: product.id, qty: 2, email: 'c@d.ee', payMethod: 'alipay' })).data;
  const orders = await admin('GET', '/api/admin/orders?status=pending');
  assert.equal(orders.data.orders[0].email, 'c@d.ee');
  const sold = (await admin('GET', `/api/admin/cards?productId=${product.id}&status=reserved`)).data;
  assert.equal(sold.total, 2);
  assert.equal((await admin('POST', `/api/admin/orders/${order.orderNo}/cancel`, {})).status, 200);
  assert.equal((await admin('GET', '/api/admin/summary')).data.pendingOrders, 0);
  const locked = (await admin('GET', `/api/admin/cards?productId=${product.id}&status=available`)).data;
  assert.equal(locked.total, 4, 'cancelled order returns its cards');

  const updated = await admin('PUT', `/api/admin/products/${product.id}`, { name: '测试商品 · 改名', categoryId: 'vpn-tools', price: 9.9, active: false });
  assert.equal(updated.data.product.active, false);
  assert.ok(!(await buyer('GET', '/api/catalog')).data.products.some((p) => p.id === product.id), 'inactive products are hidden');
  assert.equal((await buyer('POST', '/api/orders', { productId: product.id, qty: 1, email: 'c@d.ee', payMethod: 'alipay' })).status, 404);

  assert.equal((await admin('DELETE', `/api/admin/products/${product.id}`)).status, 200);
  assert.equal((await admin('DELETE', '/api/admin/categories/vpn-tools')).status, 200);
});

test('signed payment webhook marks the order paid and rejects bad signatures or amounts', async (t) => {
  const s = await startServer({ paymentMode: 'gateway' });
  t.after(s.close);
  const call = client(s.base);
  const p = await firstInStock(call);
  const { order, accessToken } = (await call('POST', '/api/orders', { productId: p.id, qty: 1, email: 'w@h.io', payMethod: 'alipay' })).data;
  assert.equal((await call('POST', `/api/orders/${order.orderNo}/pay`, { accessToken })).status, 403, 'mock payment is off in gateway mode');

  const send = (payload, secret = WEBHOOK_SECRET) => {
    const raw = JSON.stringify(payload);
    const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    return fetch(s.base + '/api/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MF-Signature': sig }, body: raw });
  };
  assert.equal((await send({ orderNo: order.orderNo, amountCents: order.amount, paymentRef: 'P1' }, 'wrong')).status, 401);
  assert.equal((await send({ orderNo: order.orderNo, amountCents: order.amount + 1, paymentRef: 'P1' })).status, 400);
  assert.equal((await send({ orderNo: order.orderNo, amountCents: order.amount, paymentRef: 'P1' })).status, 200);
  const viewed = await call('GET', `/api/orders/${order.orderNo}`, undefined, { 'X-Order-Token': accessToken });
  assert.equal(viewed.data.order.status, 'paid');
  assert.equal(viewed.data.order.codes.length, 1);
});

test('mutating requests without the CSRF header or from another origin are rejected', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const noHeader = await fetch(s.base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
  assert.equal(noHeader.status, 403);
  const foreign = await fetch(s.base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-MF-Request': '1', Origin: 'https://evil.example' },
    body: JSON.stringify(ADMIN)
  });
  assert.equal(foreign.status, 403);
});

test('first start without ADMIN_PASSWORD generates a working random admin password once', async () => {
  const db = openDatabase(':memory:');
  const generated = await ensureAdmin(db, { adminEmail: 'boss@test.local', adminPassword: '' });
  assert.equal(typeof generated, 'string');
  assert.equal(generated.length, 16);
  assert.equal(await ensureAdmin(db, { adminEmail: 'boss@test.local', adminPassword: '' }), null, 'an existing admin is left alone');
  const row = db.prepare("SELECT password_hash, role FROM users WHERE email = 'boss@test.local'").get();
  assert.equal(row.role, 'admin');
  assert.ok(await require('../server/security').verifyPassword(generated, row.password_hash));
  db.close();
});

test('static files are served and path traversal is blocked', async (t) => {
  const s = await startServer();
  t.after(s.close);
  const home = await fetch(s.base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.ok(home.headers.get('content-security-policy'));
  assert.equal((await fetch(s.base + '/..%2fserver%2fapp.js')).status, 404);
  assert.equal((await fetch(s.base + '/api/nope')).status, 404);
});
