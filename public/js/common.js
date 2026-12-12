/* Shared helpers: API client, formatting, layout (header/footer), toasts, clipboard. */
(function () {
  'use strict';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(cents) { return '¥' + (Number(cents || 0) / 100).toFixed(2); }
  function yuan(cents) { return (Number(cents || 0) / 100).toFixed(2); }
  function fmtTime(ms) { return ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—'; }
  function $(id) { return document.getElementById(id); }

  function api(method, url, body, headers) {
    var opts = { method: method, credentials: 'same-origin', headers: Object.assign({ Accept: 'application/json' }, headers || {}) };
    if (method !== 'GET') opts.headers['X-MF-Request'] = '1';
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var e = (data && data.error) || {};
          var err = new Error(e.message || '请求失败（' + res.status + '）');
          err.code = e.code || 'http_' + res.status;
          err.status = res.status;
          err.data = e;
          throw err;
        }
        return data;
      });
    }, function () {
      var err = new Error('无法连接服务器，请确认后端已启动');
      err.code = 'network_error';
      throw err;
    });
  }

  var mePromise = null;
  function me(force) {
    if (!mePromise || force) {
      mePromise = api('GET', '/api/auth/me').then(function (d) { return d.user; }, function () { return null; });
    }
    return mePromise;
  }

  function toast(text, type) {
    var box = document.querySelector('.toast-stack');
    if (!box) {
      box = document.createElement('div');
      box.className = 'toast-stack';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      document.body.appendChild(box);
    }
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = text;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 3200);
  }

  function copy(text) {
    function done() { toast('已复制到剪贴板', 'success'); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动复制', 'error'); }
      ta.remove();
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  // Any element with data-copy copies its value; data-copy-group copies every code inside the closest [data-codes].
  document.addEventListener('click', function (e) {
    var one = e.target.closest('[data-copy]');
    if (one) { copy(one.getAttribute('data-copy')); return; }
    var all = e.target.closest('[data-copy-all]');
    if (all) {
      var box = all.closest('[data-codes]');
      if (box) copy([].map.call(box.querySelectorAll('code'), function (c) { return c.textContent; }).join('\n'));
    }
  });

  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.textContent = label || '处理中…'; }
    else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }

  var NAV = [
    ['index', 'index.html', '首页'],
    ['products', 'products.html', '全部商品'],
    ['query', 'query.html', '订单查询'],
    ['account', 'account.html', '个人中心']
  ];

  function renderHeader() {
    var page = document.body.getAttribute('data-page');
    var host = document.getElementById('site-header');
    if (!host) return;
    host.className = 'site-header';
    host.innerHTML = '<nav aria-label="主导航"><a class="logo" href="index.html"><span class="logo-mark">✦</span><span>秒发 <small>MIAOFA</small></span></a>' +
      '<button class="nav-toggle" type="button" aria-expanded="false" aria-label="打开菜单">☰</button><ul class="nav-links">' +
      NAV.map(function (n) { return '<li><a href="' + n[1] + '"' + (page === n[0] ? ' aria-current="page"' : '') + '>' + n[2] + '</a></li>'; }).join('') +
      '<li class="nav-cta"><a href="admin.html"' + (page === 'admin' ? ' aria-current="page"' : '') + '>店主后台</a></li></ul></nav>';
    var toggle = host.querySelector('.nav-toggle'), links = host.querySelector('.nav-links');
    toggle.addEventListener('click', function () {
      var open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    me().then(function (u) {
      if (!u) return;
      var a = host.querySelector('a[href="account.html"]');
      if (a) a.textContent = u.role === 'admin' ? '个人中心' : (u.name || '个人中心');
    });
  }

  function renderFooter() {
    var host = document.getElementById('site-footer');
    if (!host) return;
    host.className = 'site-footer';
    host.innerHTML = '<div class="wrap"><div class="foot-grid">' +
      '<div><a class="logo" href="index.html"><span class="logo-mark">✦</span><span>秒发 MIAOFA</span></a><p style="margin-top:15px;max-width:32ch">专注合法数字商品的自动发卡平台：付款即发货，一卡一码，订单可查。</p></div>' +
      '<div><h4>购物</h4><ul><li><a href="products.html">全部商品</a></li><li><a href="products.html?cat=software">软件激活码</a></li><li><a href="products.html?cat=member">会员兑换码</a></li><li><a href="products.html?cat=gift">礼品卡与点卡</a></li></ul></div>' +
      '<div><h4>服务</h4><ul><li><a href="query.html">订单查询</a></li><li><a href="account.html">个人中心</a></li><li><a href="index.html#notice">购买须知</a></li><li><a href="index.html#faq">常见问题</a></li></ul></div>' +
      '<div><h4>售后联系</h4><ul><li><a href="mailto:support@miaofa.shop">support@miaofa.shop</a></li><li><a href="index.html#faq">每天 09:00–21:00</a></li></ul></div>' +
      '</div><div class="foot-bottom"><span>© 2026 秒发 MIAOFA 自动发卡网</span><span><a href="index.html#notice">服务条款</a><a href="admin.html">店主登录</a></span></div></div>';
  }

  // Product card used by the home page, catalog and related products.
  function card(p, catName) {
    var out = p.stock < 1;
    var badge = out ? '<span class="badge badge-out">缺货</span>' : (p.badge ? '<span class="badge badge-hot">' + esc(p.badge) + '</span>' : '');
    return '<a class="p-card' + (out ? ' is-out' : '') + '" href="product.html?id=' + encodeURIComponent(p.id) + '">' +
      '<div class="p-card__img ' + esc(p.color) + '">' + badge + '</div>' +
      '<div class="p-card__body"><span class="p-card__cat">' + esc(catName || '') + '</span><h3>' + esc(p.name) + '</h3>' +
      '<div class="p-card__foot"><span class="price">' + money(p.price) + (p.was ? '<small>' + money(p.was) + '</small>' : '') + '</span>' +
      '<span class="stock' + (out ? ' out' : '') + '">' + (out ? '已售罄' : '库存 ' + p.stock) + '</span></div></div></a>';
  }

  var STATUS = { pending: '待支付', paid: '已付款 · 已发卡', expired: '已超时关闭', cancelled: '已取消' };
  var STATUS_BADGE = { pending: 'badge-hot', paid: 'badge-ok', expired: 'badge-out', cancelled: 'badge-out' };

  function codesList(codes) {
    return '<div data-codes><div class="codes-head"><h3>🔑 您的卡密</h3>' +
      (codes.length > 1 ? '<button class="btn btn-ghost btn-sm" type="button" data-copy-all>全部复制</button>' : '') + '</div>' +
      '<ul class="codes">' + codes.map(function (c, i) {
        return '<li class="code-item"><span class="idx">' + String(i + 1).padStart(2, '0') + '</span><code>' + esc(c) + '</code>' +
          '<button class="copy-btn" type="button" data-copy="' + esc(c) + '">复制</button></li>';
      }).join('') + '</ul></div>';
  }

  // Full order ticket shown on the result page and in order lookup.
  function orderTicket(o) {
    var paid = o.status === 'paid';
    var body = paid
      ? codesList(o.codes)
      : '<p class="tip">' + (o.status === 'pending' ? '订单待支付，付款完成后卡密会显示在这里。' : '订单未支付已关闭，占用的卡密已退回库存。') + '</p>';
    return '<article class="ticket"><div class="ticket__head"><span class="ticket__icon">' + (paid ? '✓' : '…') + '</span>' +
      '<div><h2>' + (paid ? '支付成功' : STATUS[o.status]) + '</h2><p>' + esc(fmtTime(paid ? o.paidAt : o.createdAt)) + '</p></div>' +
      '<span class="badge ' + STATUS_BADGE[o.status] + '">' + STATUS[o.status] + '</span></div><div class="ticket__body">' +
      '<dl class="meta"><div><dt>订单号</dt><dd class="mono">' + esc(o.orderNo) + '</dd></div><div><dt>商品</dt><dd>' + esc(o.productName) + '</dd></div>' +
      '<div><dt>数量 / 金额</dt><dd>' + o.qty + ' 张 · ' + money(o.amount) + '</dd></div><div><dt>接收邮箱</dt><dd>' + esc(o.email) + '</dd></div></dl>' +
      body + '<div class="tip">卡密仅对本订单买家可见，请勿公开分享。无法使用时请在 24 小时内携带订单号联系售后。</div></div></article>';
  }

  // Remembers access tokens of guest orders on this device so the result page can reopen them.
  var TOKENS = 'mf_order_tokens';
  function saveOrderToken(orderNo, token) {
    try {
      var all = JSON.parse(localStorage.getItem(TOKENS) || '{}');
      all[orderNo] = token;
      var keys = Object.keys(all);
      if (keys.length > 30) delete all[keys[0]];
      localStorage.setItem(TOKENS, JSON.stringify(all));
    } catch (e) { /* storage unavailable: the order can still be found by order number + email */ }
  }
  function orderToken(orderNo) {
    try { return JSON.parse(localStorage.getItem(TOKENS) || '{}')[orderNo] || ''; } catch (e) { return ''; }
  }

  window.MF = {
    esc: esc, money: money, yuan: yuan, fmtTime: fmtTime, $: $, api: api, me: me, toast: toast, copy: copy, setBusy: setBusy,
    card: card, orderTicket: orderTicket, codesList: codesList, STATUS: STATUS, STATUS_BADGE: STATUS_BADGE,
    saveOrderToken: saveOrderToken, orderToken: orderToken
  };

  function init() { renderHeader(); renderFooter(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
