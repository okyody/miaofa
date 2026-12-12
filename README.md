# 秒发 MIAOFA 自动发卡网（前后端版）

数字商品自动发卡网站：买家选商品、填邮箱、支付后，服务器从卡密库存中分配专属卡密；买家可凭订单号 + 邮箱或登录个人中心找回卡密；店主在后台管理商品、分类、卡密库存和订单。

- 后端：Node.js（内置 `http` 模块）+ SQLite（Node 内置 `node:sqlite`）
- 前端：原生 HTML / CSS / JavaScript，通过 REST API 与后端通信
- **零第三方依赖**：不需要 `npm install`，只要装好 Node.js 就能运行

## 1. 快速启动

### 环境要求

Node.js **22.13 或更高版本**（推荐 24 LTS）。下载：https://nodejs.org/

### Windows

双击 `start.bat`。首次运行会自动生成 `.env` 配置文件。

### 命令行（Windows / macOS / Linux）

```bash
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
npm start
```

启动后浏览器打开 http://localhost:3000/

### 店主账户

首次启动时会自动创建店主账户：

- 邮箱：`owner@miaofa.shop`（可在 `.env` 的 `ADMIN_EMAIL` 修改）
- 密码：如果 `.env` 里的 `ADMIN_PASSWORD` 为空，会**自动生成随机密码**，打印在控制台，并写入 `data/INITIAL_ADMIN_PASSWORD.txt`

登录后台后请到「个人中心 → 修改密码」改成自己的密码，然后删除 `INITIAL_ADMIN_PASSWORD.txt`。

忘记店主密码时执行：

```bash
npm run reset-admin -- 你的新密码      # 不写新密码则随机生成
```

## 2. 功能

| 页面 | 功能 |
| --- | --- |
| 首页 `index.html` | 分类入口、热门商品（实时库存）、购买流程、公告、FAQ |
| 全部商品 `products.html` | 搜索、分类筛选、只看有货、价格/库存排序 |
| 商品详情 `product.html` | 实时库存、限购数量、邮箱、支付方式，提交订单 |
| 支付与结果 `result.html` | 支付倒计时、确认支付、支付成功后显示卡密并可复制 |
| 订单查询 `query.html` | 订单号 + 下单邮箱找回卡密 |
| 个人中心 `account.html` | 注册、登录、历史订单与卡密、消费统计、修改密码 |
| 店主后台 `admin.html` | 经营概览；商品增删改、上下架；卡密批量导入/筛选/删除；分类管理；订单筛选与取消 |

### 下单与发卡流程

1. 买家提交订单 → 服务器在**数据库事务**里检查库存，并把对应数量的卡密从「可用」改为「锁定」，创建待支付订单。
2. 订单锁定库存 15 分钟（`ORDER_TTL_MINUTES`）。超时未付款，订单自动关闭，卡密退回库存。
3. 支付成功 → 服务器把锁定的卡密标记为「已售」，结果页显示卡密。
4. 同一张卡密只会分配给一个订单；并发抢购最后一件时不会超卖（有自动化测试覆盖）。

## 3. 支付说明（上线前必读）

默认 `PAYMENT_MODE=mock`：**模拟支付**，结果页点「确认支付」即视为付款成功，不会真实扣款，仅用于演示和验收。

**真实收款前**必须：

1. `.env` 设置 `PAYMENT_MODE=gateway`，此时模拟支付接口被关闭。
2. 设置 `PAYMENT_WEBHOOK_SECRET` 为一个足够长的随机字符串。
3. 对接支付宝/微信支付等渠道（需要商户资质）。渠道确认到账后，由你的支付对接服务向本站发送回调：

```
POST /api/payments/webhook
Content-Type: application/json
X-MF-Signature: <对请求体原文做 HMAC-SHA256(PAYMENT_WEBHOOK_SECRET) 的十六进制结果>

{"orderNo": "MF20261212-7KQ2A9XD", "amountCents": 8900, "paymentRef": "渠道流水号"}
```

服务器会校验签名和金额，一致才发卡；重复回调是安全的（幂等）。各支付渠道的原生回调格式不同，需要一个小的适配层把渠道回调验签后转成上面的格式，这部分需要按你选择的渠道开发。

## 4. 配置项（`.env`）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址。对外提供服务或在反向代理后面时改为 `0.0.0.0` |
| `PORT` | `3000` | 端口 |
| `DB_PATH` | `data/miaofa.db` | SQLite 数据库文件 |
| `ADMIN_EMAIL` | `owner@miaofa.shop` | 首次启动创建的店主邮箱 |
| `ADMIN_PASSWORD` | 空 | 店主初始密码，留空自动生成 |
| `ORDER_TTL_MINUTES` | `15` | 未付款订单锁定库存的时长 |
| `PAYMENT_MODE` | `mock` | `mock` 模拟支付；`gateway` 只接受签名回调 |
| `PAYMENT_WEBHOOK_SECRET` | 空 | 支付回调签名密钥 |
| `SEED_DEMO` | `1` | 数据库为空时导入示例商品和演示卡密。正式上线前改为 `0` |
| `COOKIE_SECURE` | `0` | 使用 HTTPS 时设为 `1` |
| `TRUST_PROXY` | `0` | 在 Nginx 等反向代理后面时设为 `1` |

## 5. 正式部署建议

1. 删除演示数据：停服务，删掉 `data/` 目录，`.env` 设 `SEED_DEMO=0`，再启动，在后台录入真实商品和卡密。
2. 用 Nginx/Caddy 做反向代理并开启 HTTPS，然后设 `COOKIE_SECURE=1`、`TRUST_PROXY=1`、`HOST=127.0.0.1`。
3. 用 pm2、NSSM（Windows 服务）或 systemd 保持进程常驻。
4. 定期备份 `data/miaofa.db`（含 `-wal`、`-shm` 文件；或停服务后复制）。

Nginx 示例：

```nginx
server {
  listen 443 ssl;
  server_name shop.example.com;
  # ssl_certificate ...; ssl_certificate_key ...;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
  }
}
```

## 6. 安全设计

- 密码使用 scrypt 加盐哈希存储；登录失败不区分「账户不存在」和「密码错误」。
- 登录会话使用 HttpOnly + SameSite Cookie，服务器只保存令牌的 SHA-256。
- 写操作要求自定义请求头 `X-MF-Request` 并校验 `Origin`，防 CSRF。
- 登录、注册、下单、订单查询有频率限制。
- 订单卡密只对三种人可见：持有下单时发放的订单令牌的浏览器、下单时登录的账户、能同时提供订单号和下单邮箱的人。
- 订单号含 8 位随机字符，不可枚举。
- 所有 SQL 使用参数化查询；静态文件服务防目录穿越；页面启用 CSP 等安全响应头。
- 店主后台所有接口在服务器端校验店主身份，不依赖前端隐藏。

## 7. 目录结构

```
server/
  index.js        启动入口：读取配置、初始化数据库、创建店主、启动 HTTP 服务
  app.js          全部 API 路由与业务逻辑（下单、库存锁定、支付、账户、后台）
  db.js           数据库表结构、事务、示例数据
  http.js         路由、JSON、Cookie、静态文件、安全响应头
  security.js     密码哈希、令牌、随机串、限流
  config.js       读取 .env 配置
  reset-admin.js  重置店主密码
public/           前端页面、样式与脚本（js/ 下每个页面一个脚本）
test/api.test.js  后端接口自动化测试
data/             运行时生成：数据库与初始密码文件（不要提交到代码仓库）
```

## 8. API 一览

公开接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/catalog` | 分类与上架商品（含实时库存） |
| GET | `/api/products/:id` | 商品详情 |
| POST | `/api/orders` | 创建订单并锁定库存，返回订单与订单令牌 |
| GET | `/api/orders/:orderNo` | 查看订单（需请求头 `X-Order-Token` 或已登录本人） |
| POST | `/api/orders/:orderNo/pay` | 模拟支付（仅 `mock` 模式） |
| POST | `/api/orders/lookup` | 订单号 + 邮箱查询 |
| POST | `/api/payments/webhook` | 支付回调（签名校验） |
| POST | `/api/auth/register` / `login` / `logout` | 注册 / 登录 / 退出 |
| GET | `/api/auth/me` | 当前登录用户 |
| GET | `/api/account/orders` | 我的订单 |
| PUT | `/api/account/password` | 修改密码 |

店主接口（需店主登录）：`/api/admin/summary`、`/api/admin/products`、`/api/admin/categories`、`/api/admin/cards`、`/api/admin/orders`、`/api/admin/orders/:orderNo/cancel`。

金额字段单位均为「分」（整数），避免浮点误差。

## 9. 测试

```bash
npm test
```

覆盖：目录不泄露卡密、下单→支付→发卡、订单查询邮箱校验、并发下单不超卖、超时释放库存、账户隔离与改密、后台权限、后台增删改与卡密导入去重、支付回调验签与金额校验、CSRF 拦截、静态文件目录穿越。

## 10. 已知限制

- 单进程部署设计：限流计数在内存中，SQLite 适合中小流量。高并发或多机部署需改用 Redis 限流和 MySQL/PostgreSQL。
- 未内置邮件发送：卡密不会自动发到买家邮箱，「忘记密码」需客服处理或店主用 `reset-admin`。如需邮件，接入 SMTP 服务后在支付成功处调用即可。
- 未内置真实支付渠道，见第 3 节。

原站源码分析与问题清单见 `docs/ANALYSIS.md`。
