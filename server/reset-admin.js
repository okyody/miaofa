'use strict';
// Usage: npm run reset-admin -- [new-password]
// Resets the password of the admin account named by ADMIN_EMAIL and signs out its sessions.
const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { hashPassword, randomPassword } = require('./security');

async function main() {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const password = process.argv[2] || randomPassword();
  if (password.length < 8) throw new Error('新密码至少需要 8 位');
  const hash = await hashPassword(password);
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(config.adminEmail);
  if (user) {
    db.prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?").run(hash, user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  } else {
    db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, '店主', ?, 'admin', ?)").run(config.adminEmail, hash, Date.now());
  }
  db.close();
  console.log(`店主邮箱：${config.adminEmail}`);
  console.log(`新密码：${password}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
