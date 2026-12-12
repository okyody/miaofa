'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// Minimal .env loader: KEY=VALUE per line, existing environment variables win.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

function loadConfig() {
  loadEnvFile(path.join(ROOT, '.env'));
  const e = process.env;
  return {
    port: Number(e.PORT || 3000),
    host: e.HOST || '127.0.0.1',
    dbPath: path.resolve(ROOT, e.DB_PATH || 'data/miaofa.db'),
    publicDir: path.join(ROOT, 'public'),
    orderTtlMs: Number(e.ORDER_TTL_MINUTES || 15) * 60 * 1000,
    paymentMode: e.PAYMENT_MODE || 'mock',
    webhookSecret: e.PAYMENT_WEBHOOK_SECRET || '',
    cookieSecure: e.COOKIE_SECURE === '1',
    trustProxy: e.TRUST_PROXY === '1',
    adminEmail: e.ADMIN_EMAIL || 'owner@miaofa.shop',
    adminPassword: e.ADMIN_PASSWORD || '',
    seedDemo: e.SEED_DEMO !== '0'
  };
}

module.exports = { loadConfig, ROOT };
