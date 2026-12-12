'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('./config');
const { openDatabase, seedDemo, ensureAdmin } = require('./db');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  if (config.seedDemo && seedDemo(db)) console.log('[init] 已导入示例分类、商品和演示卡密');

  const generated = await ensureAdmin(db, config);
  if (generated) {
    const file = path.join(path.dirname(config.dbPath), 'INITIAL_ADMIN_PASSWORD.txt');
    fs.writeFileSync(file, `店主邮箱：${config.adminEmail}\n初始密码：${generated}\n\n请登录后台修改密码，然后删除本文件。\n`, { mode: 0o600 });
    console.log('');
    console.log('[init] 已创建店主账户');
    console.log(`       邮箱：${config.adminEmail}`);
    console.log(`       密码：${generated}`);
    console.log(`       （同时保存在 ${file}，修改密码后请删除）`);
    console.log('');
  }

  const app = createApp({ config, db });
  app.server.listen(config.port, config.host, () => {
    console.log(`[http] 秒发 MIAOFA 已启动：http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}/`);
    console.log(`[http] 支付模式：${config.paymentMode === 'mock' ? '模拟支付（不会真实扣款）' : config.paymentMode}`);
  });
  app.server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `[http] 端口 ${config.port} 已被占用，请在 .env 中修改 PORT` : err);
    process.exit(1);
  });

  const shutdown = async () => {
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
