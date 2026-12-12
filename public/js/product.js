(function () {
  'use strict';
  var $ = MF.$;
  var id = new URLSearchParams(location.search).get('id');
  var product = null;

  function bindTabs() {
    document.querySelectorAll('.tab-list [role=tab]').forEach(function (t) {
      t.addEventListener('click', function () {
        document.querySelectorAll('.tab-list [role=tab]').forEach(function (x) {
          x.setAttribute('aria-selected', 'false');
          $(x.getAttribute('aria-controls')).hidden = true;
        });
        t.setAttribute('aria-selected', 'true');
        $(t.getAttribute('aria-controls')).hidden = false;
      });
    });
  }

  function missing() {
    $('pd-main').hidden = true;
    $('pd-missing').hidden = false;
    $('crumb-name').textContent = '商品不存在';
  }

  function render(data) {
    var p = data.product, cat = data.category, out = p.stock < 1;
    product = p;
    document.title = p.name + ' · 秒发 MIAOFA';
    $('pd-name').textContent = p.name;
    $('crumb-name').textContent = p.name;
    $('pd-cat').textContent = cat ? cat.name : '';
    $('crumb-cat').textContent = cat ? cat.name : '分类';
    $('crumb-cat').href = 'products.html?cat=' + encodeURIComponent(p.categoryId);
    $('pd-desc').textContent = p.description;
    $('pd-price').innerHTML = MF.money(p.price) + (p.was ? '<small>' + MF.money(p.was) + '</small>' : '');
    $('pd-stock').textContent = out ? '已售罄' : '库存 ' + p.stock;
    $('pd-stock').className = 'stock' + (out ? ' out' : '');
    $('pd-gallery').className = 'gallery-main ' + p.color;
    $('pd-badge').outerHTML = out ? '<span class="badge badge-out" id="pd-badge">缺货</span>'
      : (p.badge ? '<span class="badge badge-hot" id="pd-badge">' + MF.esc(p.badge) + '</span>' : '<span id="pd-badge" hidden></span>');
    $('out-box').hidden = !out;
    $('buy-form').hidden = out;
    $('pay-legend').textContent = data.paymentMode === 'mock' ? '支付方式（当前为模拟支付，不会真实扣款）' : '支付方式';

    var max = Math.max(1, Math.min(p.maxPerOrder, p.stock));
    var qty = $('qty');
    qty.max = max;
    $('qty-label').textContent = '购买数量（每单最多 ' + p.maxPerOrder + ' 张）';
    function update() {
      var n = Math.min(max, Math.max(1, parseInt(qty.value, 10) || 1));
      qty.value = n;
      $('total').textContent = MF.money(p.price * n);
    }
    $('qty-minus').onclick = function () { qty.value = (+qty.value || 1) - 1; update(); };
    $('qty-plus').onclick = function () { qty.value = (+qty.value || 1) + 1; update(); };
    qty.addEventListener('change', update);
    update();

    MF.api('GET', '/api/catalog').then(function (c) {
      var name = function (cid) { var x = c.categories.filter(function (k) { return k.id === cid; })[0]; return x ? x.name : ''; };
      var list = c.products.filter(function (x) { return x.id !== p.id; })
        .sort(function (a, b) { return (b.categoryId === p.categoryId) - (a.categoryId === p.categoryId) || (b.stock > 0) - (a.stock > 0); })
        .slice(0, 4);
      $('related').innerHTML = list.map(function (x) { return MF.card(x, name(x.categoryId)); }).join('');
    });
  }

  $('buy-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('form-msg'), btn = $('pay-btn');
    var email = $('email').value.trim();
    msg.textContent = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = '请输入正确的接收邮箱。'; $('email').focus(); return; }
    MF.setBusy(btn, true, '正在创建订单…');
    MF.api('POST', '/api/orders', {
      productId: product.id,
      qty: parseInt($('qty').value, 10) || 1,
      email: email,
      payMethod: (document.querySelector('[name=pay]:checked') || {}).value || 'alipay'
    }).then(function (d) {
      MF.saveOrderToken(d.order.orderNo, d.accessToken);
      location.href = 'result.html?order=' + encodeURIComponent(d.order.orderNo);
    }, function (err) {
      MF.setBusy(btn, false);
      msg.textContent = err.message;
      if (err.code === 'out_of_stock') {
        MF.api('GET', '/api/products/' + encodeURIComponent(id)).then(render, function () {});
      }
    });
  });

  bindTabs();
  if (!/^\d+$/.test(id || '')) { missing(); return; }
  MF.api('GET', '/api/products/' + encodeURIComponent(id)).then(render, missing);
  MF.me().then(function (u) {
    if (!u) return;
    $('signed').hidden = false;
    $('signed-email').textContent = u.email;
    if (!$('email').value) $('email').value = u.email;
  });
})();
