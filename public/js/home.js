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

  MF.api('GET', '/api/catalog').then(function (data) {
    catalog = data;
    MF.$('all-link').textContent = '浏览全部 ' + data.products.length + ' 款商品 →';
    draw();
  }, function (err) {
    grid.innerHTML = '<p class="empty">' + MF.esc(err.message) + '</p>';
  });
})();
