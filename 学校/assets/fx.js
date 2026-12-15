/* ===========================================================
   前田学校 — 演出レイヤー（試作 / レベル2「中くらい」）
   - 外部ライブラリなし。school.js の後に読み込む
   - 常時回るループは持たない。スクロール／マウスのイベントが来たときだけ
     requestAnimationFrame を1回予約して描く
   - prefers-reduced-motion: reduce なら何も付けない。途中で切り替わったら
     付けたものを全部外し、リスナーも外す
   - 保存データ（localStorage のキー等）には一切触らない
   =========================================================== */
(function () {
  'use strict';
  var root = document.documentElement;
  if (!window.matchMedia || !window.requestAnimationFrame) return;

  var mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var mqFine = window.matchMedia('(hover: hover) and (pointer: fine)');

  var TILT_MAX = { lec: 4, marquee: 2, tcard: 2.5 }; // 度。傾きは小さめ
  var CARD_SEL = '.lec, .marquee, .tcard';
  var REVEAL_SEL = '.ledger, .sec-head, .rail, .feed__list > .lec, .staff__grid > .tcard, .more';

  var running = false;
  var cleanups = [];

  function on(target, type, fn, opt) {
    target.addEventListener(type, fn, opt);
    cleanups.push(function () { target.removeEventListener(type, fn, opt); });
  }

  /* ---------- パララックス ---------- */
  function setupParallax() {
    var sky = document.querySelector('.fx-sky');
    if (!sky) return;
    var layers = Array.prototype.map.call(sky.querySelectorAll('[data-speed]'), function (el) {
      return { el: el, speed: parseFloat(el.getAttribute('data-speed')) || 0 };
    });
    var queued = false, h = sky.offsetHeight;

    function draw() {
      queued = false;
      var y = window.pageYOffset || 0;
      if (y > h + 200) return; // 見えていないあいだは何もしない
      for (var i = 0; i < layers.length; i++) {
        // 本文より遅く上がる＝奥にあるように見える
        layers[i].el.style.transform = 'translate3d(0,' + (y * layers[i].speed).toFixed(1) + 'px,0)';
      }
    }
    function request() { if (!queued) { queued = true; requestAnimationFrame(draw); } }

    on(window, 'scroll', request, { passive: true });
    on(window, 'resize', function () { h = sky.offsetHeight; request(); }, { passive: true });
    request();
    cleanups.push(function () {
      for (var i = 0; i < layers.length; i++) layers[i].el.style.transform = '';
    });
  }

  /* ---------- 傾くカード（マウスのみ） ---------- */
  function setupTilt() {
    if (!mqFine.matches) return;
    root.classList.add('fx-tilt');
    cleanups.push(function () { root.classList.remove('fx-tilt'); });

    var cur = null, px = 0, py = 0, queued = false;

    function kind(el) {
      return el.classList.contains('lec') ? 'lec' : el.classList.contains('marquee') ? 'marquee' : 'tcard';
    }
    function reset(el) {
      el.style.removeProperty('--rx'); el.style.removeProperty('--ry');
      el.style.removeProperty('--gx'); el.style.removeProperty('--gy');
    }
    function draw() {
      queued = false;
      if (!cur) return;
      var r = cur.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var nx = (px - r.left) / r.width, ny = (py - r.top) / r.height;
      nx = nx < 0 ? 0 : nx > 1 ? 1 : nx; ny = ny < 0 ? 0 : ny > 1 ? 1 : ny;
      var m = TILT_MAX[kind(cur)];
      cur.style.setProperty('--ry', ((nx - .5) * 2 * m).toFixed(2) + 'deg');
      cur.style.setProperty('--rx', (-(ny - .5) * 2 * m).toFixed(2) + 'deg');
      cur.style.setProperty('--gx', (nx * 100).toFixed(1) + '%');
      cur.style.setProperty('--gy', (ny * 100).toFixed(1) + '%');
    }
    on(document, 'pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var t = e.target && e.target.closest ? e.target.closest(CARD_SEL) : null;
      if (t !== cur) { if (cur) reset(cur); cur = t; }
      if (!cur) return;
      px = e.clientX; py = e.clientY;
      if (!queued) { queued = true; requestAnimationFrame(draw); }
    }, { passive: true });
    on(document, 'pointerleave', function () { if (cur) { reset(cur); cur = null; } });
    cleanups.push(function () {
      if (cur) reset(cur); cur = null;
      Array.prototype.forEach.call(document.querySelectorAll(CARD_SEL), reset);
    });
  }

  /* ---------- タッチの押し込み反応（iOSで :active を効かせるため） ---------- */
  function setupTouch() {
    on(document, 'touchstart', function () {}, { passive: true });
  }

  /* ---------- 初回 rise アニメの後始末 ----------
     .is-enter .lec の rise は fill: both のため、終わった後も transform を
     握り続け、hover の動きを打ち消してしまう。終わったものだけ外す
     （終了後なので見た目は変わらない） */
  function setupAnimEnd() {
    on(document, 'animationend', function (e) {
      if (e.animationName === 'rise' && e.target.classList && e.target.classList.contains('lec')) {
        e.target.style.animation = 'none';
      }
    });
  }

  /* ---------- スクロールでフェードイン ---------- */
  function setupReveal() {
    if (!('IntersectionObserver' in window)) return;
    var vh = window.innerHeight;
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          entries[i].target.classList.add('fx-in');
          io.unobserve(entries[i].target);
        }
      }
    }, { rootMargin: '0px 0px -8% 0px' });

    var batch = 0;
    function consider(el) {
      if (el.classList.contains('fx-reveal')) return;
      // いま画面内（＝最初から見えている）ものは隠さない。チラつき防止
      var r = el.getBoundingClientRect();
      if (r.top < vh * 0.95) return;
      el.classList.add('fx-reveal');
      // 同時に入ってくるカードは少しずつずらす（最大3段）
      el.style.setProperty('--fx-d', ((batch++ % 3) * 60) + 'ms');
      io.observe(el);
    }
    function scan() {
      batch = 0;
      Array.prototype.forEach.call(document.querySelectorAll(REVEAL_SEL), consider);
    }
    scan();

    // 「もっと見る」・絞り込み・追い読みで増えたカードも対象にする
    var mo = new MutationObserver(function () { scan(); });
    ['list', 'grid'].forEach(function (id) {
      var box = document.getElementById(id);
      if (box) mo.observe(box, { childList: true });
    });

    cleanups.push(function () {
      io.disconnect(); mo.disconnect();
      Array.prototype.forEach.call(document.querySelectorAll('.fx-reveal'), function (el) {
        el.classList.remove('fx-reveal', 'fx-in');
        el.style.removeProperty('--fx-d');
      });
    });
  }

  function start() {
    if (running) return;
    running = true;
    root.classList.add('fx-on');
    cleanups.push(function () { root.classList.remove('fx-on'); });
    setupAnimEnd();
    setupParallax();
    setupTilt();
    setupTouch();
    setupReveal();
  }
  function stop() {
    if (!running) return;
    running = false;
    while (cleanups.length) { try { cleanups.pop()(); } catch (e) {} }
  }

  function sync() { if (mqReduce.matches) stop(); else start(); }
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', sync);
  else if (mqReduce.addListener) mqReduce.addListener(sync);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync);
  else sync();

  // 動作確認用（演出が動いているかを外から見る）
  window.SchoolFX = { isRunning: function () { return running; } };
})();
