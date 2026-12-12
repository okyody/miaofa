(function () {
  'use strict';
  var $ = MF.$, esc = MF.esc;
  var PAGE = 50;
  var state = { products: [], categories: [], tab: 'products', cardOffset: 0, orderOffset: 0 };
  var CARD_STATUS = { available: '可用', reserved: '已锁定', sold: '已售出' };
  var CARD_BADGE = { available: 'badge-ok', reserved: 'badge-hot', sold: 'badge-out' };

  function fail(err) {
    if (err.status === 401 || err.status === 403) { MF.me(true).then(show); return; }
    MF.toast(err.message, 'error');
  }

  function debounce(fn, ms) {
    var t;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  function pager(host, total, offset, onMove) {
    if (total <= PAGE) { host.innerHTML = total ? '<span class="muted">共 ' + total + ' 条</span>' : ''; return; }
    host.innerHTML = '<span class="muted">共 ' + total + ' 条，第 ' + (offset + 1) + '–' + Math.min(total, offset + PAGE) + ' 条</span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-move="-1"' + (offset === 0 ? ' disabled' : '') + '>上一页</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-move="1"' + (offset + PAGE >= total ? ' disabled' : '') + '>下一页</button>';
    host.querySelectorAll('[data-move]').forEach(function (b) {
      b.addEventListener('click', function () { onMove(offset + Number(b.getAttribute('data-move')) * PAGE); });
    });
  }

  // ---------- login ----------
  function show(user) {
    var admin = user && user.role === 'admin';
    $('loading-view').hidden = true;
    $('login-view').hidden = admin;
    $('dash-view').hidden = !admin;
    $('denied').hidden = !(user && !admin);
    $('login-form').hidden = !!(user && !admin);
    if (user && !admin) $('denied-email').textContent = user.email;
    if (admin) { $('who').textContent = '已登录：' + user.email; loadAll(); }
  }

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('login-btn'), m = $('login-msg');
    m.textContent = '';
    MF.setBusy(btn, true, '正在登录…');
    MF.api('POST', '/api/auth/login', { email: $('lg-email').value.trim(), password: $('lg-pass').value }).then(function (d) {
      MF.setBusy(btn, false);
      $('lg-pass').value = '';
      MF.me(true);
      show(d.user);
    }, function (err) { MF.setBusy(btn, false); m.textContent = err.message; });
  });

  document.querySelectorAll('[data-signout]').forEach(function (b) {
    b.addEventListener('click', function () {
      MF.api('POST', '/api/auth/logout', {}).then(function () { MF.me(true); show(null); });
    });
  });

  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.tab = b.getAttribute('data-tab');
      document.querySelectorAll('[data-tab]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      ['products', 'cards', 'categories', 'orders'].forEach(function (t) { $('pane-' + t).hidden = t !== state.tab; });
      if (state.tab === 'cards') loadCards();
      if (state.tab === 'orders') loadOrders();
    });
  });

  // ---------- data ----------
  function loadSummary() {
    return MF.api('GET', '/api/admin/summary').then(function (s) {
      $('k-products').textContent = s.products;
      $('k-on').textContent = s.onSale;
      $('k-out').textContent = s.outOfStock;
      $('k-cards').textContent = s.availableCards;
      $('k-paid').textContent = s.paidOrders;
      $('k-revenue').textContent = MF.money(s.revenue);
    }, fail);
  }

  function loadAll() {
    return Promise.all([MF.api('GET', '/api/admin/categories'), MF.api('GET', '/api/admin/products')]).then(function (r) {
      state.categories = r[0].categories;
      state.products = r[1].products;
      renderCategories();
      renderProducts();
      renderProductSelects();
      loadSummary();
      if (state.tab === 'cards') loadCards();
      if (state.tab === 'orders') loadOrders();
    }, fail);
  }

  function catName(id) {
    var c = state.categories.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : '未分类';
  }

  // ---------- products ----------
  function renderProducts() {
    var q = $('p-search').value.trim().toLowerCase(), f = $('p-filter').value;
    var list = state.products.filter(function (p) { return (f === 'all' || p.categoryId === f) && (!q || p.name.toLowerCase().indexOf(q) > -1); });
    $('p-rows').innerHTML = list.length ? list.map(function (p) {
      var status = !p.active ? '<span class="badge badge-out">已下架</span>' : (p.stock > 0 ? '<span class="badge badge-ok">在售</span>' : '<span class="badge badge-out">缺货</span>');
      return '<tr><td><div class="admin-product"><span class="swatch ' + esc(p.color) + '"></span><div><b>' + esc(p.name) + '</b><small>' +
        esc([p.badge && '角标：' + p.badge, p.hot && '首页热门', '限购 ' + p.maxPerOrder].filter(Boolean).join(' · ')) + '</small></div></div></td>' +
        '<td>' + esc(catName(p.categoryId)) + '</td><td><b>' + MF.money(p.price) + '</b>' + (p.was ? '<br><small class="muted strike">' + MF.money(p.was) + '</small>' : '') + '</td>' +
        '<td>' + p.stock + ' / ' + p.reserved + ' / ' + p.sold + '</td><td>' + status + '</td>' +
        '<td><div class="admin-ops"><button class="icon-btn" type="button" data-cards="' + p.id + '">补卡</button><button class="icon-btn" type="button" data-edit="' + p.id + '">编辑</button>' +
        '<button class="icon-btn" type="button" data-toggle="' + p.id + '">' + (p.active ? '下架' : '上架') + '</button>' +
        '<button class="icon-btn danger" type="button" data-del="' + p.id + '">删除</button></div></td></tr>';
    }).join('') : '<tr><td colspan="6" class="empty">' + (state.products.length ? '没有符合条件的商品' : '还没有商品，点击「新增商品」开始上架') + '</td></tr>';
  }

  function renderProductSelects() {
    var opts = state.products.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '（可售 ' + p.stock + '）</option>'; }).join('');
    var cp = $('c-product').value, cf = $('cf-product').value, pf = $('p-filter').value;
    $('c-product').innerHTML = opts || '<option value="">请先新增商品</option>';
    if (cp) $('c-product').value = cp;
    $('cf-product').innerHTML = '<option value="">全部商品</option>' + state.products.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
    $('cf-product').value = cf;
    var catOpts = state.categories.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('');
    $('p-filter').innerHTML = '<option value="all">全部分类</option>' + catOpts;
    $('p-filter').value = pf || 'all';
    $('pf-cat').innerHTML = catOpts || '<option value="">请先添加分类</option>';
  }

  function productBody(p, overrides) {
    return Object.assign({
      name: p.name, categoryId: p.categoryId, description: p.description, price: p.price / 100, was: p.was / 100,
      badge: p.badge, color: p.color, hot: p.hot, active: p.active, maxPerOrder: p.maxPerOrder, sort: p.sort
    }, overrides);
  }

  function openProduct(p) {
    $('p-form').reset();
    $('pf-msg').textContent = '';
    $('pd-title').textContent = p ? '编辑商品' : '新增商品';
    $('pf-id').value = p ? p.id : '';
    if (p) {
      $('pf-name').value = p.name; $('pf-cat').value = p.categoryId; $('pf-badge').value = p.badge;
      $('pf-price').value = MF.yuan(p.price); $('pf-was').value = p.was ? MF.yuan(p.was) : '';
      $('pf-max').value = p.maxPerOrder; $('pf-sort').value = p.sort; $('pf-desc').value = p.description;
      $('pf-color').value = p.color; $('pf-hot').checked = p.hot; $('pf-active').checked = p.active;
    }
    $('p-dialog').showModal();
  }

  $('p-search').addEventListener('input', renderProducts);
  $('p-filter').addEventListener('change', renderProducts);
  $('p-new').addEventListener('click', function () {
    if (!state.categories.length) { MF.toast('请先在「分类管理」添加一个分类', 'error'); return; }
    openProduct(null);
  });
  document.querySelectorAll('dialog [data-close]').forEach(function (b) { b.addEventListener('click', function () { b.closest('dialog').close(); }); });

  $('p-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('pf-id').value, btn = $('pf-btn');
    var body = {
      name: $('pf-name').value, categoryId: $('pf-cat').value, badge: $('pf-badge').value, price: $('pf-price').value,
      was: $('pf-was').value, maxPerOrder: $('pf-max').value, sort: $('pf-sort').value, description: $('pf-desc').value,
      color: $('pf-color').value, hot: $('pf-hot').checked, active: $('pf-active').checked
    };
    MF.setBusy(btn, true, '正在保存…');
    MF.api(id ? 'PUT' : 'POST', '/api/admin/products' + (id ? '/' + id : ''), body).then(function (d) {
      MF.setBusy(btn, false);
      $('p-dialog').close();
      MF.toast('已保存：' + d.product.name, 'success');
      loadAll();
    }, function (err) { MF.setBusy(btn, false); $('pf-msg').textContent = err.message; });
  });

  $('p-rows').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var find = function (attr) { var id = Number(b.getAttribute(attr)); return state.products.filter(function (p) { return p.id === id; })[0]; };
    if (b.hasAttribute('data-edit')) openProduct(find('data-edit'));
    if (b.hasAttribute('data-cards')) {
      var p = find('data-cards');
      document.querySelector('[data-tab="cards"]').click();
      $('c-product').value = p.id;
      $('cf-product').value = p.id;
      state.cardOffset = 0;
      loadCards();
      $('c-codes').focus();
    }
    if (b.hasAttribute('data-toggle')) {
      var t = find('data-toggle');
      MF.api('PUT', '/api/admin/products/' + t.id, productBody(t, { active: !t.active })).then(function () {
        MF.toast((t.active ? '已下架：' : '已上架：') + t.name, 'success');
        loadAll();
      }, fail);
    }
    if (b.hasAttribute('data-del')) {
      var d = find('data-del');
      if (!confirm('确定删除「' + d.name + '」？前台将不再显示，已售订单和卡密记录会保留。')) return;
      MF.api('DELETE', '/api/admin/products/' + d.id).then(function () { MF.toast('已删除：' + d.name, 'success'); loadAll(); }, fail);
    }
  });

  // ---------- cards ----------
  function loadCards() {
    var q = new URLSearchParams({ limit: PAGE, offset: state.cardOffset });
    if ($('cf-product').value) q.set('productId', $('cf-product').value);
    if ($('cf-status').value) q.set('status', $('cf-status').value);
    if ($('cf-q').value.trim()) q.set('q', $('cf-q').value.trim());
    MF.api('GET', '/api/admin/cards?' + q).then(function (d) {
      $('c-rows').innerHTML = d.items.length ? d.items.map(function (c) {
        return '<tr><td class="mono">' + esc(c.code) + '</td><td>' + esc(c.productName) + '</td>' +
          '<td><span class="badge ' + CARD_BADGE[c.status] + '">' + CARD_STATUS[c.status] + '</span></td>' +
          '<td class="mono">' + esc(c.orderNo || '—') + '</td><td>' + esc(MF.fmtTime(c.createdAt)) + '</td>' +
          '<td>' + (c.status === 'available' ? '<button class="icon-btn danger" type="button" data-del-card="' + c.id + '">删除</button>' : '—') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">没有符合条件的卡密</td></tr>';
      pager($('c-pager'), d.total, state.cardOffset, function (o) { state.cardOffset = o; loadCards(); });
    }, fail);
  }

  $('card-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var m = $('c-msg'), btn = $('c-btn');
    m.className = 'form-msg';
    m.textContent = '';
    if (!$('c-product').value) { m.textContent = '请先新增商品'; return; }
    if (!$('c-codes').value.trim()) { m.textContent = '请粘贴卡密'; return; }
    MF.setBusy(btn, true, '正在导入…');
    MF.api('POST', '/api/admin/cards', { productId: Number($('c-product').value), codes: $('c-codes').value }).then(function (d) {
      MF.setBusy(btn, false);
      $('c-codes').value = '';
      m.className = 'form-msg ok';
      m.textContent = '已导入 ' + d.added + ' 张' + (d.duplicates ? '，跳过重复 ' + d.duplicates + ' 张' : '') + '。「' + d.product.name + '」当前可售 ' + d.product.stock + ' 张。';
      state.cardOffset = 0;
      loadAll();
    }, function (err) { MF.setBusy(btn, false); m.textContent = err.message; });
  });

  $('c-rows').addEventListener('click', function (e) {
    var b = e.target.closest('[data-del-card]');
    if (!b || !confirm('确定删除这张卡密？')) return;
    MF.api('DELETE', '/api/admin/cards/' + b.getAttribute('data-del-card')).then(function () { MF.toast('卡密已删除', 'success'); loadAll(); }, fail);
  });

  var reloadCards = function () { state.cardOffset = 0; loadCards(); };
  $('cf-product').addEventListener('change', reloadCards);
  $('cf-status').addEventListener('change', reloadCards);
  $('cf-q').addEventListener('input', debounce(reloadCards, 300));

  // ---------- categories ----------
  function resetCatForm() {
    $('cat-form').reset();
    $('cat-edit').value = '';
    $('cat-id').disabled = false;
    $('cat-icon').value = '◇';
    $('cat-title').textContent = '新增分类';
    $('cat-btn').textContent = '添加分类';
  }

  function renderCategories() {
    $('cat-list').innerHTML = state.categories.length ? state.categories.map(function (c) {
      return '<li><span class="cat-icon">' + esc(c.icon) + '</span><div><b>' + esc(c.name) + '</b><br><small>' + esc(c.id) + ' · ' + c.products + ' 件商品 · 排序 ' + c.sort + '</small></div>' +
        '<button class="icon-btn" type="button" data-cat-edit="' + esc(c.id) + '">编辑</button><button class="icon-btn danger" type="button" data-cat-del="' + esc(c.id) + '">删除</button></li>';
    }).join('') : '<li class="empty">还没有分类</li>';
  }

  $('cat-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var m = $('cat-msg'), editing = $('cat-edit').value, btn = $('cat-btn');
    m.textContent = '';
    var body = { id: $('cat-id').value.trim(), name: $('cat-name').value, icon: $('cat-icon').value, sort: $('cat-sort').value };
    MF.setBusy(btn, true, '正在保存…');
    MF.api(editing ? 'PUT' : 'POST', '/api/admin/categories' + (editing ? '/' + encodeURIComponent(editing) : ''), body).then(function () {
      MF.setBusy(btn, false);
      MF.toast('分类已保存', 'success');
      resetCatForm();
      loadAll();
    }, function (err) { MF.setBusy(btn, false); m.textContent = err.message; });
  });

  $('cat-list').addEventListener('click', function (e) {
    var ed = e.target.closest('[data-cat-edit]'), del = e.target.closest('[data-cat-del]');
    if (ed) {
      var c = state.categories.filter(function (x) { return x.id === ed.getAttribute('data-cat-edit'); })[0];
      $('cat-edit').value = c.id; $('cat-id').value = c.id; $('cat-id').disabled = true;
      $('cat-name').value = c.name; $('cat-icon').value = c.icon; $('cat-sort').value = c.sort;
      $('cat-title').textContent = '编辑分类';
      $('cat-btn').textContent = '保存修改';
      $('cat-name').focus();
    }
    if (del) {
      var id = del.getAttribute('data-cat-del');
      if (!confirm('确定删除分类「' + catName(id) + '」？')) return;
      MF.api('DELETE', '/api/admin/categories/' + encodeURIComponent(id)).then(function () {
        MF.toast('分类已删除', 'success');
        resetCatForm();
        loadAll();
      }, function (err) { $('cat-msg').textContent = err.message; });
    }
  });

  // ---------- orders ----------
  function loadOrders() {
    var q = new URLSearchParams({ limit: PAGE, offset: state.orderOffset });
    if ($('o-status').value) q.set('status', $('o-status').value);
    if ($('o-q').value.trim()) q.set('q', $('o-q').value.trim());
    MF.api('GET', '/api/admin/orders?' + q).then(function (d) {
      $('o-rows').innerHTML = d.orders.length ? d.orders.map(function (o) {
        return '<tr><td class="mono">' + esc(o.orderNo) + '</td><td>' + esc(o.productName) + '</td><td>' + esc(o.email) + '</td><td>' + o.qty + '</td>' +
          '<td>' + MF.money(o.amount) + '</td><td><span class="badge ' + MF.STATUS_BADGE[o.status] + '">' + MF.STATUS[o.status] + '</span></td>' +
          '<td>' + esc(MF.fmtTime(o.createdAt)) + '</td><td>' + (o.status === 'pending' ? '<button class="icon-btn danger" type="button" data-cancel="' + esc(o.orderNo) + '">取消</button>' : '—') + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="empty">暂无订单</td></tr>';
      pager($('o-pager'), d.total, state.orderOffset, function (o) { state.orderOffset = o; loadOrders(); });
    }, fail);
  }

  $('o-rows').addEventListener('click', function (e) {
    var b = e.target.closest('[data-cancel]');
    if (!b || !confirm('确定取消订单 ' + b.getAttribute('data-cancel') + '？锁定的卡密会退回库存。')) return;
    MF.api('POST', '/api/admin/orders/' + encodeURIComponent(b.getAttribute('data-cancel')) + '/cancel', {}).then(function () {
      MF.toast('订单已取消，卡密已退回库存', 'success');
      loadAll();
    }, fail);
  });

  var reloadOrders = function () { state.orderOffset = 0; loadOrders(); };
  $('o-status').addEventListener('change', reloadOrders);
  $('o-q').addEventListener('input', debounce(reloadOrders, 300));

  MF.me().then(show);
})();
