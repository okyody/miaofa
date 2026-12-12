'use strict';
const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  const key = await scrypt(String(password), Buffer.from(parts[1], 'hex'));
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

// Used when the account does not exist, so a failed login takes the same time either way.
const DUMMY_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(KEY_LEN);

const newToken = () => crypto.randomBytes(32).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomString(length, alphabet = ALPHABET) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

const randomPassword = () => randomString(16, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789');

// Fixed-window limiter kept in memory; good enough for a single-process deployment.
class RateLimiter {
  constructor() { this.hits = new Map(); }
  check(key, limit, windowMs) {
    const t = Date.now();
    if (this.hits.size > 10000) {
      for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
    }
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= limit;
  }
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH, newToken, sha256, safeEqualHex, randomString, randomPassword, RateLimiter };
