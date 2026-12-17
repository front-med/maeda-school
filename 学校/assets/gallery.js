/* ===========================================================
   前田学校 — 職員室「肖像の回廊」（cinematic-motion: 奥行きギャラリー）
   - school.js の後に読む。外部ライブラリなし。素の CSS 3D を JS で動かす
   - 先生1人 = 額1枚。カメラ（= pos）が横に歩き、中央の額が光の中で正面を向く
   - 操作: 横スワイプ／ドラッグ、横ホイール、← →、前後ボタン、額をタップ。
     中央の額をタップすると「寄る」（人物紹介が開く）。Esc で戻る
   - 追従は毎フレーム補間: x += (target - x) * (1 - exp(-6 dt))
   - 常時ループはしない。動くものがある間だけ rAF。画面外・裏タブでは止める
   - prefers-reduced-motion: reduce … 入場・パララックス無し。瞬時に切り替え
   - 3D 非対応なら html.gal-3d を付けず、CSS の横スクロール列（静止版）のまま
   =========================================================== */
(function () {
  'use strict';
  var S = window.School;
  var root = document.documentElement;
  var sec = document.getElementById('gallery');
  if (!S || !sec) return;

  var view = sec.querySelector('.gal__view');
  var stage = sec.querySelector('.gal__stage');
  var label = sec.querySelector('.gal__label');
  var prevB = sec.querySelector('[data-gal="prev"]');
  var nextB = sec.querySelector('[data-gal="next"]');
  var countEl = sec.querySelector('.gal__count');
  var el = S.el, doc = document;

  var teachers = S.teachers || [];
  var counts = S.countByTeacher();
  var N = teachers.length;
  if (!N) { sec.hidden = true; return; }

  function mq(q) { return window.matchMedia ? window.matchMedia(q) : { matches: false }; }
  var mqReduce = mq('(prefers-reduced-motion: reduce)');
  var mqFine = mq('(hover: hover) and (pointer: fine)');
  var reduce = mqReduce.matches;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function easeOut(t) { return t >= 1 ? 1 : 1 - Math.pow(1 - t, 4); }
  function homeOf(t) {
    return t.interactive === true
      ? '対話.html?teacher=' + encodeURIComponent(t.id)
      : 'index.html?teacher=' + encodeURIComponent(t.id);
  }

  /* ---------- 額を作る ---------- */
  var frames = [];
  for (var i = 0; i < N; i++) {
    (function (t, idx) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'gal__frame';
      b.setAttribute('aria-label', t.name + '（' + (t.subject || '') + '）の肖像。' + (idx + 1) + ' / ' + N);
      S.applyTint(b, t.color);
      var mat = el('span', 'gal__mat');
      var art = el('span', 'gal__art');
      art.appendChild(el('span', 'gal__glyph', (t.name || '先').charAt(0)));
      art.appendChild(el('span', 'gal__emoji', t.emoji || '📄'));
      if (t.founding === false) art.appendChild(el('span', 'gal__new', 'NEW'));
      mat.appendChild(art);
      b.appendChild(mat);
      b.appendChild(el('span', 'gal__plate', t.name));
      b.addEventListener('click', function (e) {
        if (!can3D) return;                 // 静止版は wireButtonsFlat 側で扱う
        if (moved) { e.preventDefault(); return; }
        if (idx === Math.round(target)) toggleZoom();
        else go(idx);
      });
      b.addEventListener('focus', function () {
        // キーボードで額に来たら、その額まで歩く（ドラッグ中の focus は無視）
        // マウス／タップの focus は click 側で扱う（ここで歩くと、同じ押下で「寄る」まで進んでしまう）
        var kb = false;
        try { kb = b.matches(':focus-visible'); } catch (err) {}
        if (kb && can3D && !dragging && idx !== Math.round(target)) go(idx);
      });
      stage.appendChild(b);
      frames.push({ el: b, t: t, op: -1, tf: '' });
    })(teachers[i], i);
  }

  /* ---------- 解説札 ---------- */
  var shown = -1, swapTimer = 0;
  function fillLabel(idx) {
    var t = teachers[idx];
    var n = counts[t.id] || 0;
    var live = t.interactive === true;
    label.textContent = '';
    S.applyTint(label, t.color);
    var box = el('div', 'gal__swap');
    box.appendChild(el('p', 'gal__no', 'No.' + String(idx + 1).padStart(2, '0') + ' — ' + (t.founding === false ? '新任' : '開校時から')));
    var h = el('h2', 'gal__name', t.name);
    if (t.kana) h.appendChild(el('small', null, t.kana));
    box.appendChild(h);
    var sub = el('p', 'gal__subject');
    sub.appendChild(el('b', null, t.subject || '—'));
    sub.appendChild(doc.createTextNode(' / ' + (t.room || '—')));
    box.appendChild(sub);
    if (t.catchphrase) box.appendChild(el('p', 'gal__phrase', '「' + t.catchphrase + '」'));
    if (t.profile) {
      var pf = el('div', 'gal__profile');
      pf.appendChild(el('span', null, t.profile));
      box.appendChild(pf);
    }
    var act = el('div', 'gal__actions');
    var go1 = doc.createElement('a');
    go1.className = 'btn btn--primary';
    go1.href = homeOf(t);
    go1.textContent = live ? t.name + 'と話す →' : (n ? '講義を見る（' + n + '件）→' : '講義はまだありません');
    if (!live && !n) { go1.className = 'btn'; go1.removeAttribute('href'); go1.setAttribute('aria-disabled', 'true'); }
    act.appendChild(go1);
    var go2 = doc.createElement('a');
    go2.className = 'btn';
    go2.href = '#t-' + encodeURIComponent(t.id);
    go2.textContent = '名簿で詳しく';
    act.appendChild(go2);
    box.appendChild(act);
    label.appendChild(box);
  }
  function setLabel(idx) {
    if (idx === shown) return;
    shown = idx;
    countEl.textContent = String(idx + 1).padStart(2, '0') + ' / ' + String(N).padStart(2, '0');
    prevB.disabled = idx <= 0;
    nextB.disabled = idx >= N - 1;
    if (reduce || !label.firstChild) { fillLabel(idx); return; }
    // 札の差し替えは短く（操作の反応は 150〜300ms）
    label.classList.add('is-swap');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(function () {
      fillLabel(idx);
      label.classList.add('is-swap');
      requestAnimationFrame(function () { label.classList.remove('is-swap'); });
    }, 140);
  }

  /* ---------- 3D が使えるか ---------- */
  var can3D = !!(window.CSS && CSS.supports && CSS.supports('transform-style', 'preserve-3d')) && !!window.requestAnimationFrame;
  if (!can3D) {
    // 静止版：横スクロールの列。札だけ先頭の先生で出す
    setLabel(0);
    wireButtonsFlat();
    return;
  }
  root.classList.add('gal-3d');

  /* ---------- 状態 ---------- */
  var pos = 0, target = 0;            // カメラの位置（額の番号。小数＝歩いている途中）
  var zoom = 0, zoomT = 0;            // 寄り具合
  var camX = 0, camY = 0, camXT = 0, camYT = 0; // マウスによる視点のずれ
  var FW = 220, SP1 = 200, SP2 = 120, Z1 = 260, Z2 = 170;
  var introStart = 0, INTRO_MS = 1400;
  var raf = 0, lastNow = 0, visible = true;
  var dragging = false, moved = false;

  function measure() {
    FW = frames[0].el.offsetWidth || 220;
    var W = view.clientWidth || window.innerWidth;
    var narrow = W < 640;
    SP1 = FW * (narrow ? .8 : 1.02);  // 隣の額までの間隔
    SP2 = FW * (narrow ? .42 : .56);   // 2枚目以降は詰めて奥へ
    Z1 = FW * (narrow ? 1.5 : 1.05);
    Z2 = FW * .62;
  }

  /* ---------- 描画 ---------- */
  function render(now) {
    var intro = (reduce || !introStart) ? 1 : clamp((now - introStart) / INTRO_MS, 0, 1);
    var zEase = zoom;
    // カメラ：寄るときは前へ。マウスでわずかに首を振る
    stage.style.transform =
      'translate3d(0,0,' + (zEase * FW * .7).toFixed(1) + 'px) ' +
      'rotateX(' + (camY * 2.2).toFixed(2) + 'deg) rotateY(' + (camX * -4.5).toFixed(2) + 'deg)';

    for (var i = 0; i < N; i++) {
      var f = frames[i];
      var d = i - pos, ad = Math.abs(d), sg = d < 0 ? -1 : 1;
      var near = Math.min(ad, 1), far = Math.max(ad - 1, 0);
      var x = sg * (near * SP1 + far * SP2);
      var z = -(near * Z1 + far * Z2);
      var ry = -sg * near * 42 - sg * Math.min(far, 1) * 6;
      var op = 1 - smooth(3.2, 4.6, ad);
      // 寄っている間は、隣の額を暗がりへ下げる
      op *= 1 - zoom * smooth(.25, .9, ad) * .85;
      // 入場：奥の暗がりから1枚ずつ時間差で浮かび上がる
      var e = easeOut(clamp((intro * INTRO_MS - Math.min(ad, 4) * 90) / (INTRO_MS * .8), 0, 1));
      z -= (1 - e) * FW * 3.2;
      var y = (1 - e) * FW * .12;
      op *= e;
      if (op < .004) {
        if (f.op !== 0) { f.el.style.visibility = 'hidden'; f.el.style.opacity = '0'; f.op = 0; }
        continue;
      }
      var tf = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,' + z.toFixed(1) + 'px) rotateY(' + ry.toFixed(2) + 'deg)';
      if (tf !== f.tf) { f.el.style.transform = tf; f.tf = tf; }
      if (f.op !== op) {
        f.el.style.opacity = op.toFixed(3);
        if (f.op === 0 || f.op === -1) f.el.style.visibility = '';
        f.op = op;
      }
      // 並び順：中央ほど手前（Safari は preserve-3d でも念のため）
      f.el.style.zIndex = String(100 - Math.round(ad * 10));
    }
    // 光は額が中央に収まっているときに強く
    var settle = 1 - Math.min(Math.abs(pos - Math.round(pos)) * 2, 1);
    sec.style.setProperty('--gal-lit', (.45 + .55 * settle * intro).toFixed(3));
  }

  function needsFrame(now) {
    if (!visible || document.hidden) return false;
    if (!reduce && introStart && now - introStart < INTRO_MS + 400) return true;
    if (dragging) return true;
    return Math.abs(target - pos) > .0005 || Math.abs(zoomT - zoom) > .001 ||
           Math.abs(camXT - camX) > .001 || Math.abs(camYT - camY) > .001;
  }
  function frame(now) {
    raf = 0;
    var dt = lastNow ? Math.min((now - lastNow) / 1000, .05) : 1 / 60;
    lastNow = now;
    if (reduce) {
      pos = target; zoom = zoomT; camX = camY = 0;
    } else {
      var k = 1 - Math.exp(-6 * dt);
      if (!dragging) pos += (target - pos) * k;
      zoom += (zoomT - zoom) * (1 - Math.exp(-5 * dt));
      camX += (camXT - camX) * (1 - Math.exp(-4 * dt));
      camY += (camYT - camY) * (1 - Math.exp(-4 * dt));
      if (Math.abs(target - pos) < .0005 && !dragging) pos = target;
    }
    render(now);
    setLabel(clamp(Math.round(dragging ? pos : target), 0, N - 1));
    if (needsFrame(now)) raf = requestAnimationFrame(frame);
    else lastNow = 0;
  }
  function kick() {
    if (raf) return;
    raf = requestAnimationFrame(frame);
  }

  /* ---------- 移動 ---------- */
  function go(idx) {
    target = clamp(Math.round(idx), 0, N - 1);
    if (zoomT) { zoomT = 0; sec.classList.remove('is-zoom'); }
    kick();
  }
  function toggleZoom(force) {
    zoomT = (force === undefined ? !zoomT : force) ? 1 : 0;
    sec.classList.toggle('is-zoom', !!zoomT);
    kick();
  }

  prevB.addEventListener('click', function () { go(Math.round(target) - 1); });
  nextB.addEventListener('click', function () { go(Math.round(target) + 1); });

  sec.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'A')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(Math.round(target) + 1); focusCurrent(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(Math.round(target) - 1); focusCurrent(); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); focusCurrent(); }
    else if (e.key === 'End') { e.preventDefault(); go(N - 1); focusCurrent(); }
    else if (e.key === 'Escape' && zoomT) { toggleZoom(false); }
  });
  function focusCurrent() {
    var f = frames[Math.round(target)];
    if (f && doc.activeElement && doc.activeElement.classList.contains('gal__frame')) {
      try { f.el.focus({ preventScroll: true }); } catch (err) { f.el.focus(); }
    }
  }

  /* ---------- ドラッグ／スワイプ ---------- */
  var startX = 0, startY = 0, startPos = 0, lastX = 0, lastT = 0, vel = 0, pid = null, decided = false;
  view.addEventListener('pointerdown', function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    pid = e.pointerId; startX = lastX = e.clientX; startY = e.clientY;
    startPos = pos; lastT = performance.now(); vel = 0;
    moved = false; decided = false;
  });
  view.addEventListener('pointermove', function (e) {
    if (pid !== e.pointerId) return;
    var dx = e.clientX - startX, dy = e.clientY - startY;
    if (!decided) {
      if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
      decided = true;
      if (Math.abs(dy) > Math.abs(dx)) { pid = null; return; }   // 縦はページのスクロール
      dragging = true; moved = true;
      view.classList.add('is-drag');
      try { view.setPointerCapture(e.pointerId); } catch (err) {}
      if (zoomT) toggleZoom(false);
    }
    if (!dragging) return;
    var now = performance.now();
    var step = SP1 || 200;
    pos = clamp(startPos - dx / step, -.35, N - 1 + .35);
    var ddt = Math.max(now - lastT, 1);
    vel = vel * .6 + ((lastX - e.clientX) / step / ddt * 1000) * .4;   // 額/秒
    lastX = e.clientX; lastT = now;
    kick();
  });
  function endDrag(e) {
    if (pid !== e.pointerId) return;
    pid = null;
    if (!dragging) return;
    dragging = false;
    view.classList.remove('is-drag');
    // 惰性で少し先まで歩いてから一番近い額に止まる
    target = clamp(Math.round(pos + clamp(vel * .22, -2.5, 2.5)), 0, N - 1);
    kick();
    // ドラッグ直後の click を無視するための印は次のフレームで外す
    setTimeout(function () { moved = false; }, 0);
  }
  view.addEventListener('pointerup', endDrag);
  view.addEventListener('pointercancel', endDrag);

  /* 横ホイール（トラックパッドの左右）。縦ホイールはページに任せる */
  var wheelAcc = 0, wheelTimer = 0;
  view.addEventListener('wheel', function (e) {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    wheelAcc += e.deltaX;
    var stepPx = 90;
    if (Math.abs(wheelAcc) >= stepPx) {
      go(Math.round(target) + (wheelAcc > 0 ? 1 : -1));
      wheelAcc = 0;
    }
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(function () { wheelAcc = 0; }, 180);
  }, { passive: false });

  /* マウスで視点がわずかに動く（PCのみ） */
  if (mqFine.matches) {
    view.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || reduce) return;
      var r = view.getBoundingClientRect();
      camXT = clamp((e.clientX - r.left) / r.width - .5, -.5, .5) * 2;
      camYT = clamp((e.clientY - r.top) / r.height - .5, -.5, .5) * 2;
      kick();
    });
    view.addEventListener('pointerleave', function () { camXT = camYT = 0; kick(); });
  }

  /* ---------- 画面外・裏タブ・サイズ変更・動きを減らす ---------- */
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (en) {
      visible = en[0].isIntersecting;
      if (visible) kick();
    }).observe(view);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) kick(); });
  window.addEventListener('resize', function () { measure(); for (var i = 0; i < N; i++) frames[i].tf = ''; kick(); }, { passive: true });
  function onReduce() {
    reduce = mqReduce.matches;
    if (reduce) { introStart = 0; camXT = camYT = 0; }
    kick();
  }
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', onReduce);
  else if (mqReduce.addListener) mqReduce.addListener(onReduce);

  /* 名簿のカードへ飛ぶリンクは、寄りを解いてから */
  label.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#t-"]');
    if (a && zoomT) toggleZoom(false);
  });

  /* ---------- 起動 ---------- */
  // ?teacher=xxx が付いていればその先生の額から
  var startIdx = 0;
  var want = S.qs ? S.qs('teacher') : '';
  for (var s = 0; s < N; s++) if (teachers[s].id === want) startIdx = s;
  measure();
  target = startIdx;
  if (reduce) {
    pos = startIdx;
  } else {
    // 入場：少し右から歩いてきて、最初の額の前で止まる
    pos = Math.min(startIdx + 2.4, N - 1 + .4);
    introStart = performance.now();
  }
  setLabel(startIdx);
  render(performance.now());
  kick();

  function wireButtonsFlat() {
    var cur = 0;
    function show(i) {
      cur = clamp(i, 0, N - 1);
      setLabel(cur);
      var f = frames[cur].el;
      view.scrollTo({ left: f.offsetLeft - (view.clientWidth - f.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });
    }
    prevB.addEventListener('click', function () { show(cur - 1); });
    nextB.addEventListener('click', function () { show(cur + 1); });
    frames.forEach(function (f, i) { f.el.addEventListener('click', function () { show(i); }); });
  }

  // 動作確認用
  window.SchoolGallery = {
    state: function () { return { pos: pos, target: target, zoom: zoom, looping: !!raf, n: N }; },
    go: go
  };
})();
