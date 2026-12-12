'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, randomPassword, randomString } = require('./security');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer','admin')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '◇',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  was_cents INTEGER NOT NULL DEFAULT 0,
  badge TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'sunset',
  hot INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  max_per_order INTEGER NOT NULL DEFAULT 5,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  pay_method TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','paid','expired','cancelled')),
  access_token_hash TEXT NOT NULL,
  payment_ref TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_pending ON orders(status, expires_at);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','sold')),
  order_id INTEGER REFERENCES orders(id),
  created_at INTEGER NOT NULL,
  sold_at INTEGER,
  UNIQUE (product_id, code)
);
CREATE INDEX IF NOT EXISTS idx_cards_stock ON cards(product_id, status);
CREATE INDEX IF NOT EXISTS idx_cards_order ON cards(order_id);
`;

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

// Runs fn inside BEGIN IMMEDIATE ... COMMIT. fn must be synchronous so no other request can interleave.
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const DEMO = {
  categories: [
    { id: 'software', name: '软件激活码', icon: '▣', sort: 1 },
    { id: 'member', name: '会员兑换码', icon: '★', sort: 2 },
    { id: 'gift', name: '礼品卡与点卡', icon: '◇', sort: 3 }
  ],
  products: [
    { cat: 'software', name: '办公套件 · 个人版年卡', price: 8900, was: 12900, hot: 1, badge: '热销', color: 'sunset', desc: '1 年订阅，支持 1 台电脑与 1 台手机。', cards: 12 },
    { cat: 'software', name: '安全卫士 · 三设备年卡', price: 5900, was: 0, hot: 1, badge: '新品', color: 'mint', desc: '三台设备同时防护，有效期 365 天。', cards: 8 },
    { cat: 'software', name: '图片设计工具 · 永久授权', price: 19900, was: 0, hot: 0, badge: '', color: 'violet', desc: '一次购买，永久使用，含基础素材包。', cards: 0 },
    { cat: 'member', name: '视频会员 · 年卡兑换码', price: 16800, was: 19800, hot: 1, badge: '限时', color: 'coral', desc: '12 个月会员，兑换后立即生效。', cards: 6 },
    { cat: 'member', name: '音乐会员 · 月卡兑换码', price: 1200, was: 0, hot: 1, badge: '', color: 'blue', desc: '30 天无损音质与离线下载。', cards: 20 },
    { cat: 'member', name: '云盘 2TB · 年卡', price: 12800, was: 0, hot: 1, badge: '', color: 'indigo', desc: '2TB 空间，支持多端同步。', cards: 0 },
    { cat: 'gift', name: '游戏点卡 · 100 元面值', price: 9700, was: 10000, hot: 1, badge: '补货', color: 'lime', desc: '充值至游戏平台钱包，全区通用。', cards: 10 },
    { cat: 'gift', name: '电商礼品卡 · 200 元', price: 19600, was: 0, hot: 0, badge: '', color: 'rose', desc: '可用于平台内自营商品，有效期 3 年。', cards: 5 }
  ]
};

function seedDemo(db) {
  const hasData = db.prepare('SELECT COUNT(*) AS n FROM products').get().n > 0;
  if (hasData) return false;
  const now = Date.now();
  tx(db, () => {
    const addCat = db.prepare('INSERT OR IGNORE INTO categories (id, name, icon, sort) VALUES (?, ?, ?, ?)');
    for (const c of DEMO.categories) addCat.run(c.id, c.name, c.icon, c.sort);
    const addProduct = db.prepare(`INSERT INTO products (category_id, name, description, price_cents, was_cents, badge, color, hot, active, sort, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);
    const addCard = db.prepare("INSERT INTO cards (product_id, code, status, created_at) VALUES (?, ?, 'available', ?)");
    DEMO.products.forEach((p, i) => {
      const { lastInsertRowid } = addProduct.run(p.cat, p.name, p.desc, p.price, p.was, p.badge, p.color, p.hot, i + 1, now);
      for (let k = 0; k < p.cards; k++) {
        addCard.run(lastInsertRowid, `DEMO-${randomString(4)}-${randomString(4)}-${randomString(4)}`, now);
      }
    });
  });
  return true;
}

// Creates the first admin account. Returns the generated password when one had to be made up.
async function ensureAdmin(db, { adminEmail, adminPassword }) {
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (existing) return null;
  const password = adminPassword || randomPassword();
  const hash = await hashPassword(password);
  const taken = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (taken) db.prepare("UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?").run(hash, taken.id);
  else db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, '店主', ?, 'admin', ?)").run(adminEmail, hash, Date.now());
  return adminPassword ? null : password;
}

module.exports = { openDatabase, tx, seedDemo, ensureAdmin };
