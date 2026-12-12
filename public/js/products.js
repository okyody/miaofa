(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var state = { cat: params.get('cat') || 'all', q: params.get('q') || '', sort: 'default', inStock: false };
  var grid = MF.$('all-products'), search = MF.$('search'), sort = MF.$('sort'), stockOnly = MF.$('stock-only');
  var catalog = null;
  search.value = state.q;

  function catName(id) {
    var c = catalog.categories.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : '';
  }

  function drawChips() {
    var host = MF.$('cat-chips');
    host.innerHTML = '<button class="chip" data-cat="all">全部</button>' + catalog.categories.map(function (c) {
      return '<button class="chip" data-cat="' + MF.esc(c.id) + '">' + MF.esc(c.name) + '</button>';
    }).join('');
    host.querySelectorAll('[data-cat]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-cat') === state.cat ? 'true' : 'false');
      b.addEventListener('click', function () { state.cat = b.getAttribute('data-cat'); drawChips(); draw(); });
    });
  }

  function draw() {
    var q = state.q.trim().toLowerCase();
    var list = catalog.products.filter(function (p) {
      if (state.cat !== 'all' && p.categoryId !== state.cat) return false;
      if (state.inStock && p.stock < 1) return false;
      return !q || (p.name + ' ' + catName(p.categoryId) + ' ' + p.description).toLowerCase().indexOf(q) > -1;
    });
    var by = {
      'price-asc': function (a, b) { return a.price - b.price; },
      'price-desc': function (a, b) { return b.price - a.price; },
      stock: function (a, b) { return b.stock - a.stock; },
      default: function (a, b) { return (b.stock > 0) - (a.stock > 0) || a.sort - b.sort || a.id - b.id; }
    };
    list.sort(by[state.sort]);
    MF.$('result-count').textContent = list.length;
    grid.innerHTML = list.length
      ? list.map(function (p) { return MF.card(p, catName(p.categoryId)); }).join('')
      : '<p class="empty">没有找到匹配的商品，换个关键词或分类试试。</p>';
  }

  search.addEventListener('input', function () { state.q = search.value; if (catalog) draw(); });
  sort.addEventListener('change', function () { state.sort = sort.value; if (catalog) draw(); });
  stockOnly.addEventListener('change', function () { state.inStock = stockOnly.checked; if (catalog) draw(); });
  MF.$('search-form').addEventListener('submit', function (e) { e.preventDefault(); });

  MF.api('GET', '/api/catalog').then(function (data) {
    catalog = data;
    drawChips();
    draw();
  }, function (err) {
    grid.innerHTML = '<p class="empty">' + MF.esc(err.message) + '</p>';
  });
})();
