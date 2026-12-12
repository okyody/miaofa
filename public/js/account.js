(function () {
  'use strict';
  var $ = MF.$;

  function showTab(up) {
    $('tab-in').setAttribute('aria-selected', up ? 'false' : 'true');
    $('tab-up').setAttribute('aria-selected', up ? 'true' : 'false');
    $('form-in').hidden = up;
    $('form-up').hidden = !up;
  }

  function orderHTML(o) {
    var body;
    if (o.status === 'paid') body = '<div class="order-codes">' + MF.codesList(o.codes) + '</div>';
    else if (o.status === 'pending') body = '<p class="codes-locked">订单待支付，<a href="result.html?order=' + encodeURIComponent(o.orderNo) + '">去完成支付</a>后卡密会显示在这里。</p>';
    else body = '<p class="codes-locked">订单未支付已关闭。</p>';
    return '<article class="order"><div class="order__top"><div><h3>' + MF.esc(o.productName) + '</h3>' +
      '<div class="order__meta">订单号 <span class="mono">' + MF.esc(o.orderNo) + '</span> · ' + MF.esc(MF.fmtTime(o.createdAt)) + ' · ' + o.qty + ' 张</div></div>' +
      '<div class="order__sum"><span class="price">' + MF.money(o.amount) + '</span><span class="badge ' + MF.STATUS_BADGE[o.status] + '">' + MF.STATUS[o.status] + '</span></div></div>' + body + '</article>';
  }

  function loadOrders() {
    var box = $('order-list');
    MF.api('GET', '/api/account/orders').then(function (d) {
      var paid = d.orders.filter(function (o) { return o.status === 'paid'; });
      $('s-orders').textContent = paid.length;
      $('s-codes').textContent = paid.reduce(function (n, o) { return n + o.codes.length; }, 0);
      $('s-spent').textContent = MF.money(paid.reduce(function (n, o) { return n + o.amount; }, 0));
      box.innerHTML = d.orders.length ? d.orders.map(orderHTML).join('')
        : '<div class="panel empty"><h3>还没有订单</h3><p>挑一件商品，付款后卡密会自动出现在这里。</p><a class="btn btn-primary" href="products.html">去选购</a></div>';
    }, function (err) {
      if (err.status === 401) return render(null);
      box.innerHTML = '<p class="empty">' + MF.esc(err.message) + '</p>';
    });
  }

  function render(user) {
    $('loading-view').hidden = true;
    $('auth-view').hidden = !!user;
    $('dash-view').hidden = !user;
    if (!user) return;
    var name = user.name || user.email.split('@')[0];
    $('u-name').textContent = '你好，' + name;
    $('u-email').textContent = user.email;
    $('u-avatar').textContent = name.charAt(0).toUpperCase();
    $('admin-link').hidden = user.role !== 'admin';
    loadOrders();
  }

  $('tab-in').addEventListener('click', function () { showTab(false); });
  $('tab-up').addEventListener('click', function () { showTab(true); });

  $('form-in').addEventListener('submit', function (e) {
    e.preventDefault();
    var m = $('in-msg'), btn = $('in-btn');
    m.textContent = '';
    MF.setBusy(btn, true, '正在登录…');
    MF.api('POST', '/api/auth/login', { email: $('in-email').value.trim(), password: $('in-pass').value }).then(function (d) {
      MF.setBusy(btn, false);
      $('in-pass').value = '';
      MF.me(true);
      MF.toast('登录成功', 'success');
      render(d.user);
    }, function (err) { MF.setBusy(btn, false); m.textContent = err.message; });
  });

  $('form-up').addEventListener('submit', function (e) {
    e.preventDefault();
    var m = $('up-msg'), btn = $('up-btn');
    var name = $('up-name').value.trim(), email = $('up-email').value.trim(), pw = $('up-pass').value;
    m.textContent = '';
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { m.textContent = '请填写昵称和正确的邮箱。'; return; }
    if (pw.length < 8) { m.textContent = '密码至少需要 8 位。'; return; }
    MF.setBusy(btn, true, '正在创建账户…');
    MF.api('POST', '/api/auth/register', { name: name, email: email, password: pw }).then(function (d) {
      MF.setBusy(btn, false);
      $('up-pass').value = '';
      MF.me(true);
      MF.toast('注册成功，欢迎你，' + d.user.name, 'success');
      render(d.user);
    }, function (err) { MF.setBusy(btn, false); m.textContent = err.message; });
  });

  $('sign-out').addEventListener('click', function () {
    MF.api('POST', '/api/auth/logout', {}).then(function () { MF.me(true); render(null); showTab(false); });
  });

  var dlg = $('pw-dialog');
  $('pw-open').addEventListener('click', function () { $('pw-form').reset(); $('pw-msg').textContent = ''; dlg.showModal(); });
  dlg.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { dlg.close(); }); });
  $('pw-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('pw-btn');
    MF.setBusy(btn, true, '正在保存…');
    MF.api('PUT', '/api/account/password', { currentPassword: $('pw-current').value, newPassword: $('pw-new').value }).then(function () {
      MF.setBusy(btn, false);
      dlg.close();
      MF.toast('密码已修改，其他设备上的登录已失效', 'success');
    }, function (err) { MF.setBusy(btn, false); $('pw-msg').textContent = err.message; });
  });

  MF.me().then(render);
})();
