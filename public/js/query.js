(function () {
  'use strict';
  var $ = MF.$;
  var form = $('query-form'), msg = $('q-msg'), out = $('query-result');
  var no = new URLSearchParams(location.search).get('no');
  if (no) $('q-no').value = no;

  function say(text, ok) { msg.textContent = text; msg.className = 'form-msg' + (ok ? ' ok' : ''); }

  MF.me().then(function (u) {
    if (u) {
      $('q-status').innerHTML = '已登录：<b>' + MF.esc(u.email) + '</b>，全部订单可在 <a href="account.html">个人中心</a> 查看。';
      if (!$('q-email').value) $('q-email').value = u.email;
    }
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var orderNo = $('q-no').value.trim(), email = $('q-email').value.trim();
    if (!orderNo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say('请填写订单号和正确的邮箱。'); return; }
    var btn = $('q-btn');
    MF.setBusy(btn, true, '正在查询…');
    say('');
    MF.api('POST', '/api/orders/lookup', { orderNo: orderNo, email: email }).then(function (d) {
      MF.setBusy(btn, false);
      say(d.order.status === 'paid' ? '已找到订单，卡密如下。' : '已找到订单。', true);
      out.innerHTML = MF.orderTicket(d.order) + (d.order.status === 'pending'
        ? '<div class="btn-row"><a class="btn btn-primary" href="result.html?order=' + encodeURIComponent(d.order.orderNo) + '">去完成支付</a></div>' : '');
    }, function (err) {
      MF.setBusy(btn, false);
      say(err.message);
    });
  });
})();
