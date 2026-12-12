(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('lk-in'); io.unobserve(e.target); }
    });
  }, { threshold: 0.12 });
  function init() {
    document.documentElement.classList.add('lk-ready');
    document.querySelectorAll('.lk-fade,.lk-stagger').forEach(function (el) { io.observe(el); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
