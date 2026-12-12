(function () {
  'use strict';
  var $ = MF.$;
  var orderNo = (new URLSearchParams(location.search).get('order') || '').trim();
  var token = MF.orderToken(orderNo);
  var timer = null, poll = null, paymentMode = 'mock';
  var METHOD = { alipay: '支付宝', wechat: '微信支付' };

  function headers() { return token ? { 'X-Order-Token': token } : {}; }

  function fail(title, lead) {
    $('r-title').textContent = title;
    $('r-lead').textContent = lead;
    $('pay-panel').hidden = true;
    $('result-box').innerHTML = '<div class="panel state"><h2>找不到这笔订单</h2><p class="lead" style="margin:0 auto 20px">如果你在其他设备下的单，请用订单号和下单邮箱查询。</p><a class="btn btn-primary" href="query.html?no=' + encodeURIComponent(orderNo) + '">去订单查询</a></div>';
  }

  function stopTimers() { clearInterval(timer); clearInterval(poll); }

  function showPending(o) {
    $('r-title').textContent = '订单已创建，请完成支付';
    $('r-lead').textContent = '库存已为你锁定，支付成功后卡密会立即显示在本页。';
    $('pay-panel').hidden = false;
    $('result-box').innerHTML = '';
    $('p-no').textContent = o.orderNo;
    $('p-prod').textContent = o.productName + ' × ' + o.qty;
    $('p-amount').textContent = MF.money(o.amount);
    $('p-method').textContent = METHOD[o.payMethod] || o.payMethod;
    var mock = paymentMode === 'mock';
    $('p-btn').hidden = !mock;
    $('p-btn').textContent = '确认支付 ' + MF.money(o.amount) + (mock ? '（模拟）' : '');
    $('p-hint').textContent = mock
      ? '当前为模拟支付环境，点击按钮即视为付款成功，不会产生真实扣款。'
      : '请在支付渠道完成付款，本页会自动刷新支付结果。';
    clearInterval(timer);
    function tick() {
      var left = Math.max(0, o.expiresAt - Date.now());
      $('p-left').textContent = String(Math.floor(left / 60000)).padStart(2, '0') + ':' + String(Math.floor(left / 1000) % 60).padStart(2, '0');
      if (left <= 0) { stopTimers(); load(); }
    }
    tick();
    timer = setInterval(tick, 1000);
    if (!mock && !poll) poll = setInterval(load, 5000);
  }

  function show(o) {
    if (o.status === 'pending') return showPending(o);
    stopTimers();
    $('pay-panel').hidden = true;
    $('r-actions').hidden = false;
    $('r-title').textContent = o.status === 'paid' ? '支付成功，卡密已发放' : '订单已关闭';
    $('r-lead').textContent = o.status === 'paid'
      ? '请妥善保存订单号 ' + o.orderNo + '，凭订单号与下单邮箱可随时找回卡密。'
      : '该订单未在规定时间内支付，已自动关闭。';
    $('result-box').innerHTML = MF.orderTicket(o);
  }

  function load() {
    return MF.api('GET', '/api/orders/' + encodeURIComponent(orderNo), undefined, headers()).then(function (d) { show(d.order); }, function (err) {
      if (err.status === 404) fail('无法查看该订单', '该订单不属于当前浏览器或当前登录账户。');
      else fail('读取订单失败', err.message);
    });
  }

  $('p-btn').addEventListener('click', function () {
    var btn = $('p-btn');
    $('p-msg').textContent = '';
    MF.setBusy(btn, true, '正在确认支付…');
    MF.api('POST', '/api/orders/' + encodeURIComponent(orderNo) + '/pay', { accessToken: token }).then(function (d) {
      MF.setBusy(btn, false);
      MF.toast('支付成功，卡密已发放', 'success');
      show(d.order);
    }, function (err) {
      MF.setBusy(btn, false);
      $('p-msg').textContent = err.message;
      if (err.code === 'order_expired' || err.code === 'order_cancelled') load();
    });
  });

  if (!/^[A-Za-z0-9-]{4,40}$/.test(orderNo)) { fail('订单号无效', '链接中缺少有效的订单号。'); return; }
  MF.api('GET', '/api/health').then(function (h) { paymentMode = h.paymentMode; }, function () {}).then(load);
})();
