(function () {
  'use strict';
  var grid = MF.$('hot-products');
  var filter = 'all';
  var catalog = null;

  function catName(id) {
    var c = catalog.categories.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : '';
  }

  function draw() {
    var list = catalog.products.filter(function (p) { return p.hot && (filter === 'all' || p.categoryId === filter); });
    grid.innerHTML = list.length
      ? list.map(function (p) { return MF.card(p, catName(p.categoryId)); }).join('')
      : '<p class="empty">该分类暂无热门商品</p>';
    document.querySelectorAll('[data-filter]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === filter ? 'true' : 'false');
    });
  }

  document.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () { filter = b.getAttribute('data-filter'); if (catalog) draw(); });
  });

  // Hero chips: cycle a fresh order number + count the delivery time, so the
  // demo reads as live instead of a frozen screenshot.
  (function heroChips() {
    var orderEl = MF.$('chip-order'), secsEl = MF.$('chip-secs');
    var payChip = MF.$('chip-pay'), timeChip = MF.$('chip-time');
    if (!orderEl || !secsEl) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    function rand(n) { var s = ''; for (var i = 0; i < n; i++) s += CH[Math.floor(Math.random() * CH.length)]; return s; }
    function orderNo() {
      var d = new Date(), p = function (x) { return String(x).padStart(2, '0'); };
      return 'MF' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + rand(8);
    }
    function pop(el) { el.classList.remove('chip-pop'); void el.offsetWidth; el.classList.add('chip-pop'); }
    function cycle() {
      orderEl.textContent = '订单 ' + orderNo();
      pop(payChip);
      var target = 1.8 + Math.random() * 2.2; // 1.8–4.0s, averages ~3
      var t0 = null;
      function tick(ts) {
        if (!t0) t0 = ts;
        var k = Math.min(1, (ts - t0) / 900);
        secsEl.textContent = (target * (1 - Math.pow(1 - k, 3))).toFixed(1);
        if (k < 1) requestAnimationFrame(tick);
        else { secsEl.textContent = target.toFixed(1); pop(timeChip); }
      }
      requestAnimationFrame(tick);
    }
    cycle();
    setInterval(cycle, 4200);
  })();

  MF.api('GET', '/api/catalog').then(function (data) {
    catalog = data;
    MF.$('all-link').textContent = '浏览全部 ' + data.products.length + ' 款商品 →';
    draw();
  }, function (err) {
    grid.innerHTML = '<p class="empty">' + MF.esc(err.message) + '</p>';
  });
})();
