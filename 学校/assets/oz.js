/* ===========================================================
   前田学校 — 「白い仮想キャンパス」の空間を描く（正門専用 / 試作）
   - 素の Canvas 2D。外部ライブラリ・外部画像なし
   - 世界: 床に立つガラスの円環が奥へ並ぶ回廊／先生の色のガラス球／
     床を走る光の軌跡／漂う光の粒／カーソルに付いてくる光
   - スクロール = カメラが奥へ進む（層ごとに流れる速さが違う＝パララックス）
   - 軽さ: 球・粒は事前に描いたスプライトを貼るだけ。スマホは数を減らし、
     解像度は最大2倍。画面外の物は描かない。ページ下の方で何も操作して
     いないときと、タブが裏のときはループ自体を止める
   - prefers-reduced-motion: reduce … 入場もループも無し。静止画を1枚だけ描き、
     サイズ変更・テーマ変更のときだけ描き直す
   =========================================================== */
(function () {
  'use strict';
  var cv = document.getElementById('ozWorld');
  if (!cv || !cv.getContext || !window.requestAnimationFrame) return;
  var ctx = cv.getContext('2d');
  if (!ctx) return;

  var root = document.documentElement;
  function mq(q) { return window.matchMedia ? window.matchMedia(q) : { matches: false }; }
  var mqReduce = mq('(prefers-reduced-motion: reduce)');
  var mqDark = mq('(prefers-color-scheme: dark)');
  var mqFine = mq('(hover: hover) and (pointer: fine)');
  var LITE = !mqFine.matches || Math.min(screen.width || 9999, screen.height || 9999) < 700;

  /* ---------- 世界の定数 ---------- */
  var D = 72;            // 奥行きの周期（これを超えたら手前に戻る＝無限の空間）
  var NEAR = 0.7;        // これより近い物は描かない
  var CAM_H = 1.65;      // カメラの高さ
  var RING_N = 7, RING_R = 2.35;
  var SPHERE_N = LITE ? 12 : 22;
  var DUST_N = LITE ? 36 : 90;
  var TRAIL_N = LITE ? 4 : 7;
  var SPR = 128;         // 球スプライトの解像度
  var SCROLL_K = 0.018;  // 1px スクロールでカメラが進む距離

  var W = 0, H = 0, DPR = 1, FOCAL = 1, CX = 0, HORIZON = 0;
  var dark = false, pal = null;
  var spheres = [], dust = [], trails = [], rings = [];
  var sprites = {}, reflSprites = {}, dustSprite = null, shadowSprite = null;

  /* ---------- 小道具 ---------- */
  function rnd(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }
  var R = rnd(20261215);
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function easeOutQuart(t) { return t >= 1 ? 1 : 1 - Math.pow(1 - t, 4); } // 最後まで長く減速する
  function hexRgb(h) {
    h = String(h || '').replace('#', '');
    if (h.length === 3) h = h.replace(/./g, '$&$&');
    var n = parseInt(h, 16);
    return isNaN(n) ? [150, 170, 230] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function rgba(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')'; }
  function isDark() {
    var t = root.getAttribute('data-theme');
    return t === 'dark' || (t !== 'light' && mqDark.matches);
  }

  /* ---------- 色 ---------- */
  var PASTELS = ['#8fe6d0', '#9cc9ff', '#c7b8ff', '#ffc6b0', '#ffe9a3', '#b8f0ff'];
  function teacherColors() {
    var out = [];
    var t = window.SCHOOL_TEACHERS || [];
    for (var i = 0; i < t.length; i++) if (t[i] && t[i].color) out.push(t[i].color);
    return out.length ? out : PASTELS;
  }
  function palette() {
    return dark ? {
      floorTop: [40, 52, 120], floorBot: [24, 30, 70], floorA: .55,
      grid: [140, 160, 255], gridA: .16,
      horizon: [170, 160, 255], horizonA: .32,
      ringBody: [150, 165, 255], ringHi: [235, 240, 255], ringA: .9,
      chroma1: [110, 230, 255], chroma2: [255, 140, 220],
      shadow: [0, 0, 10], shadowA: .55,
      dust: [210, 220, 255], glow: [150, 130, 255], glowA: .22,
      fog: [8, 12, 27], reflA: .42
    } : {
      floorTop: [228, 234, 250], floorBot: [214, 223, 245], floorA: .75,
      grid: [120, 138, 205], gridA: .17,
      horizon: [255, 255, 255], horizonA: 1,
      ringBody: [168, 182, 236], ringHi: [255, 255, 255], ringA: 1,
      chroma1: [120, 210, 255], chroma2: [255, 150, 200],
      shadow: [52, 64, 120], shadowA: .22,
      dust: [255, 255, 255], glow: [176, 160, 255], glowA: .2,
      fog: [247, 249, 254], reflA: .34
    };
  }

  /* ---------- スプライト（球・反射・粒・影） ---------- */
  function makeSphere(hex) {
    var c = document.createElement('canvas'); c.width = c.height = SPR;
    var g = c.getContext('2d');
    var r = SPR / 2 - 2, cx = SPR / 2, cy = SPR / 2;
    var base = hexRgb(hex);
    var tint = mix(base, [255, 255, 255], dark ? .2 : .5);      // パステル化
    var deep = mix(base, dark ? [10, 14, 40] : [60, 70, 130], dark ? .35 : .22);
    // 本体：左上から光が入るガラス玉
    var gr = g.createRadialGradient(cx - r * .38, cy - r * .42, r * .04, cx, cy, r);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(.18, rgba(mix(tint, [255, 255, 255], .55), 1));
    gr.addColorStop(.55, rgba(tint, dark ? .95 : .92));
    gr.addColorStop(.9, rgba(deep, dark ? .95 : .9));
    gr.addColorStop(1, rgba(deep, 1));
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.save(); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip();
    // 床からの照り返し（下側が明るい＝ガラスの透け）
    var b = g.createRadialGradient(cx + r * .1, cy + r * .82, 0, cx + r * .1, cy + r * .82, r * .9);
    b.addColorStop(0, 'rgba(255,255,255,' + (dark ? .35 : .7) + ')');
    b.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = b; g.fillRect(0, 0, SPR, SPR);
    // 縁の光（フレネル）
    var f = g.createRadialGradient(cx, cy, r * .74, cx, cy, r);
    f.addColorStop(0, 'rgba(255,255,255,0)');
    f.addColorStop(1, 'rgba(255,255,255,' + (dark ? .45 : .75) + ')');
    g.fillStyle = f; g.fillRect(0, 0, SPR, SPR);
    // 屈折した差し色（右下に薄く別の色）
    var k = g.createRadialGradient(cx + r * .45, cy + r * .35, 0, cx + r * .45, cy + r * .35, r * .55);
    k.addColorStop(0, 'rgba(255,190,230,' + (dark ? .18 : .22) + ')');
    k.addColorStop(1, 'rgba(255,190,230,0)');
    g.fillStyle = k; g.fillRect(0, 0, SPR, SPR);
    g.restore();
    // 鋭いハイライト
    g.save(); g.translate(cx - r * .36, cy - r * .46); g.rotate(-.65); g.scale(1, .55);
    var s = g.createRadialGradient(0, 0, 0, 0, 0, r * .3);
    s.addColorStop(0, 'rgba(255,255,255,1)'); s.addColorStop(.5, 'rgba(255,255,255,.55)'); s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s; g.beginPath(); g.arc(0, 0, r * .3, 0, Math.PI * 2); g.fill(); g.restore();
    return c;
  }
  function makeReflection(sp) {
    var c = document.createElement('canvas'); c.width = c.height = SPR;
    var g = c.getContext('2d');
    g.save(); g.translate(0, SPR); g.scale(1, -1); g.drawImage(sp, 0, 0); g.restore();
    g.globalCompositeOperation = 'destination-in';
    var m = g.createLinearGradient(0, 0, 0, SPR);
    m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(.55, 'rgba(0,0,0,.25)'); m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m; g.fillRect(0, 0, SPR, SPR);
    return c;
  }
  function makeDot(color, size) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d'), h = size / 2;
    var gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, rgba(color, 1)); gr.addColorStop(.25, rgba(color, .7)); gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    return c;
  }
  function buildSprites() {
    sprites = {}; reflSprites = {};
    for (var i = 0; i < spheres.length; i++) {
      var col = spheres[i].c;
      if (!sprites[col]) { sprites[col] = makeSphere(col); reflSprites[col] = makeReflection(sprites[col]); }
    }
    dustSprite = makeDot(pal.dust, 32);
    shadowSprite = makeDot(pal.shadow, 64);
  }

  /* ---------- 世界を置く（毎回同じ配置になるよう固定シード） ---------- */
  function populate() {
    var cols = teacherColors();
    spheres = [];
    for (var i = 0; i < SPHERE_N; i++) {
      var side = i % 2 ? 1 : -1;
      spheres.push({
        x: side * lerp(2.1, i < 6 ? 6 : 11, R()),          // 中央の回廊は空けておく
        y: lerp(.45, 3.4, R()),
        z: (i / SPHERE_N) * D + R() * 4,
        r: lerp(.16, .48, R()),
        c: i < cols.length ? cols[i] : PASTELS[i % PASTELS.length],
        ph: R() * 6.283, sp: lerp(.6, 1.2, R())
      });
    }
    dust = [];
    for (var d = 0; d < DUST_N; d++) {
      dust.push({ x: lerp(-14, 14, R()), y: lerp(.08, 5.5, R()), z: R() * D, ph: R() * 6.283, s: lerp(.5, 1.2, R()) });
    }
    trails = [];
    for (var t = 0; t < TRAIL_N; t++) {
      trails.push({ x: (t % 2 ? 1 : -1) * lerp(.6, 9, R()), z: R() * D, v: lerp(5, 11, R()), c: hexRgb(PASTELS[t % PASTELS.length]), len: lerp(2.5, 5, R()) });
    }
    rings = [];
    for (var k = 0; k < RING_N; k++) rings.push({ z: (k + .5) * (D / RING_N), tilt: (k % 2 ? 1 : -1) * .0 });
  }

  /* ---------- 投影 ---------- */
  var cam = { z: 0, x: 0, y: CAM_H };
  function relZ(z, rate) {
    var r = (z - cam.z * rate) % D;
    if (r < 0) r += D;
    return r + NEAR;
  }
  function px(x, s) { return CX + (x - cam.x) * s; }
  function py(y, s) { return HORIZON + (cam.y - y) * s; }
  function depthFade(rz) { return smooth(D + NEAR, D * .62, rz) * smooth(NEAR, NEAR + 2.2, rz); }

  /* ---------- 状態 ---------- */
  var reduce = mqReduce.matches;
  var scrollY = window.pageYOffset || 0, scrollV = 0, lastScrollY = scrollY;
  var mouse = { x: -1, y: -1, tx: 0, ty: 0, sx: 0, sy: 0, glow: 0, tglow: 0 };
  var introStart = 0, INTRO_MS = 2800;
  var lastActive = 0, raf = 0, looping = false, frames = 0, t0 = 0, lastNow = 0;
  var camXs = 0, camYs = 0;

  function resize() {
    var w = cv.clientWidth || window.innerWidth, h = cv.clientHeight || window.innerHeight;
    // iOS のアドレスバー伸縮くらいの高さ変化では作り直さない（ガタつき防止）
    if (w === W && Math.abs(h - H) < 120 && W) return false;
    W = w; H = h;
    DPR = Math.min(window.devicePixelRatio || 1, LITE ? 2 : 2);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    FOCAL = Math.max(W, H * 1.1) * .62;
    return true;
  }

  /* ---------- 描画 ---------- */
  function draw(now, intro) {
    var e = easeOutQuart(intro);              // 0 → 1
    var tsec = now / 1000;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // カメラ：入場中は後ろ上から滑り込む。カーソルでわずかに視点がずれる
    camXs += (mouse.tx - camXs) * .06;
    camYs += (mouse.ty - camYs) * .06;
    var idleSway = reduce ? 0 : Math.sin(tsec * .23) * .25;
    cam.x = camXs * 1.1 + idleSway;
    cam.y = CAM_H + (1 - e) * 2.4 - camYs * .35;
    cam.z = scrollY * SCROLL_K - (1 - e) * 18 + (reduce ? 0 : tsec * .35);
    CX = W / 2;
    HORIZON = H * .54 - Math.min(scrollY, H * 1.2) * .16 + (1 - e) * H * .08;

    var s0 = FOCAL;

    /* 床（奥ほど明るく霞む） */
    if (HORIZON < H) {
      var fg = ctx.createLinearGradient(0, HORIZON, 0, H);
      fg.addColorStop(0, rgba(pal.floorTop, 0));
      fg.addColorStop(.25, rgba(pal.floorTop, pal.floorA * .6));
      fg.addColorStop(1, rgba(pal.floorBot, pal.floorA));
      ctx.fillStyle = fg; ctx.fillRect(0, HORIZON, W, H - HORIZON);

      /* 床の線：奥の一点に集まる線（静的）＋奥から流れてくる横線（スクロールで動く） */
      var lg = ctx.createLinearGradient(0, HORIZON, 0, H);
      lg.addColorStop(0, rgba(pal.grid, 0)); lg.addColorStop(1, rgba(pal.grid, pal.gridA));
      ctx.strokeStyle = lg; ctx.lineWidth = 1;
      ctx.beginPath();
      for (var gx = -27; gx <= 27; gx += 3) {
        var s1 = s0 / 1.2;
        ctx.moveTo(CX + (gx - cam.x) * s1, HORIZON + cam.y * s1);
        ctx.lineTo(CX, HORIZON);
      }
      var STEP = 4;
      for (var gz = 0; gz < D; gz += STEP) {
        var rz = relZ(gz, 1.15);
        if (rz > 46) continue;
        var yy = HORIZON + cam.y * s0 / rz;
        if (yy > H + 2) continue;
        ctx.moveTo(0, yy); ctx.lineTo(W, yy);
      }
      ctx.stroke();
    }

    /* 地平線の光 */
    var HB = dark ? 22 : 40;   // 夜は細い光の線に
    var hg = ctx.createLinearGradient(0, HORIZON - HB, 0, HORIZON + HB);
    hg.addColorStop(0, rgba(pal.horizon, 0));
    hg.addColorStop(.5, rgba(pal.horizon, pal.horizonA * (.55 + .45 * e)));
    hg.addColorStop(1, rgba(pal.horizon, 0));
    ctx.fillStyle = hg; ctx.fillRect(0, HORIZON - HB, W, HB * 2);

    /* 光の軌跡（床すれすれを手前へ走る） */
    if (HORIZON < H) {
      ctx.lineCap = 'round';
      for (var t = 0; t < trails.length; t++) {
        var tr = trails[t];
        var tz = relZ(tr.z - (reduce ? 0 : tsec * tr.v), 1.3);
        var tail = tz + tr.len + Math.min(Math.abs(scrollV) * .04, 6);
        if (tz < NEAR + .4 || tz > 52) continue;
        var sa = s0 / tz, sb = s0 / tail;
        var ax = px(tr.x, sa), ay = py(.02, sa), bx = px(tr.x, sb), by = py(.02, sb);
        var a = depthFade(tz) * e;
        var g2 = ctx.createLinearGradient(ax, ay, bx, by);
        g2.addColorStop(0, rgba(tr.c, .95 * a)); g2.addColorStop(1, rgba(tr.c, 0));
        ctx.strokeStyle = g2; ctx.lineWidth = clamp(sa * .045, .8, 4);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
    }

    /* 奥→手前の順に、円環と球をまとめて描く */
    var list = [];
    for (var i = 0; i < rings.length; i++) list.push({ k: 0, o: rings[i], rz: relZ(rings[i].z, 1) });
    for (var j = 0; j < spheres.length; j++) list.push({ k: 1, o: spheres[j], rz: relZ(spheres[j].z, .72) });
    list.sort(function (a, b) { return b.rz - a.rz; });

    for (var n = 0; n < list.length; n++) {
      var it = list[n], rzz = it.rz, s = s0 / rzz;
      var fade = depthFade(rzz) * (it.k ? 1 : smooth(NEAR + 1.5, NEAR + 7, rzz));
      if (fade <= .01) continue;
      if (it.k === 0) drawRing(it.o, rzz, s, fade * e);
      else drawSphere(it.o, rzz, s, fade * e, tsec);
    }

    /* 漂う光の粒（いちばん速く流れる層） */
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    for (var q = 0; q < dust.length; q++) {
      var p = dust[q];
      var dz = relZ(p.z, 1.45);
      if (dz > 40) continue;
      var ds = s0 / dz;
      var dy = p.y + (reduce ? 0 : Math.sin(tsec * .7 + p.ph) * .12);
      var dx = px(p.x, ds), dyy = py(dy, ds);
      if (dx < -20 || dx > W + 20 || dyy < -20 || dyy > H + 20) continue;   // 画面外は描かない
      var size = clamp(ds * .05 * p.s, 1.2, 9);
      var al = depthFade(dz) * e * (dark ? .9 : .95) * (.55 + .45 * Math.sin(tsec * 1.3 + p.ph * 3));
      if (al <= .02) continue;
      ctx.globalAlpha = al;
      ctx.drawImage(dustSprite, dx - size, dyy - size, size * 2, size * 2);
    }
    ctx.globalAlpha = 1;

    /* 本文エリアまで下りたら、空間を奥へ霞ませる（文字の背後をうるさくしない）。
       destination-out で描いた物だけを薄くし、CSS の背景グラデーションは残す */
    var haze = smooth(H * .2, H * .9, scrollY) * .86;
    if (haze > .005) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,' + haze.toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';

    /* カーソルに付いてくる光 */
    if (mouse.glow > .01) {
      var gr = ctx.createRadialGradient(mouse.sx, mouse.sy, 0, mouse.sx, mouse.sy, 280);
      gr.addColorStop(0, rgba(pal.glow, pal.glowA * mouse.glow));
      gr.addColorStop(1, rgba(pal.glow, 0));
      ctx.fillStyle = gr; ctx.fillRect(mouse.sx - 280, mouse.sy - 280, 560, 560);
    }
    ctx.globalCompositeOperation = 'source-over';

    /* 入場の霧（白い空間が晴れていく） */
    if (e < 1) {
      ctx.fillStyle = rgba(pal.fog, Math.pow(1 - e, 1.6));
      ctx.fillRect(0, 0, W, H);
    }
    frames++;
  }

  function drawRing(o, rz, s, a) {
    var cy = RING_R;                        // 床に立つ輪：中心の高さ = 半径
    var x = px(0, s), y = py(cy, s), r = RING_R * s;
    if (r < 2 || y - r > H || y + r < 0 || x + r < 0 || x - r > W) return;
    var lw = clamp(r * .055, 1, 26);
    // 本体：厚みのあるガラスの帯（上が明るく、下が色づく）
    var g = ctx.createLinearGradient(0, y - r, 0, y + r);
    g.addColorStop(0, rgba(pal.ringHi, .75 * a * pal.ringA));
    g.addColorStop(.5, rgba(pal.ringBody, .32 * a * pal.ringA));
    g.addColorStop(1, rgba(pal.ringBody, .55 * a * pal.ringA));
    ctx.strokeStyle = g; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    // 屈折の色ずれ（内側シアン・外側ピンク）
    ctx.lineWidth = Math.max(.7, lw * .18);
    ctx.strokeStyle = rgba(pal.chroma1, .42 * a);
    ctx.beginPath(); ctx.arc(x, y, r - lw * .42, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = rgba(pal.chroma2, .32 * a);
    ctx.beginPath(); ctx.arc(x, y, r + lw * .42, 0, Math.PI * 2); ctx.stroke();
    // 上側の鋭い反射
    ctx.strokeStyle = rgba(pal.ringHi, .95 * a);
    ctx.lineWidth = Math.max(.6, lw * .12);
    ctx.beginPath(); ctx.arc(x, y, r - lw * .1, Math.PI * 1.08, Math.PI * 1.62); ctx.stroke();
    // 床への映り込み（床より下だけ）
    var ry = py(-cy, s);
    if (HORIZON < H) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, py(0, s), W, H); ctx.clip();
      var rg = ctx.createLinearGradient(0, py(0, s), 0, ry + r);
      rg.addColorStop(0, rgba(pal.ringBody, .3 * a)); rg.addColorStop(.4, rgba(pal.ringBody, 0));
      ctx.strokeStyle = rg; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(x, ry, r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  function drawSphere(o, rz, s, a, tsec) {
    var y = o.y + (reduce ? 0 : Math.sin(tsec * .8 * o.sp + o.ph) * .14);
    var x = px(o.x, s), sy = py(y, s), r = o.r * s;
    if (r < .6 || x + r < 0 || x - r > W || sy - r > H) return;
    if (r > 260) a *= clamp(1 - (r - 260) / 140, 0, 1);     // 近すぎる物は消していく
    if (a <= .01) return;
    // 床の影（高く浮くほど薄く広く）
    var fy = py(0, s);
    if (fy < H + 40) {
      var sw = r * (2.4 + y * .5), sh = sw * .26;
      ctx.globalAlpha = a * pal.shadowA / (1 + y * .6);
      ctx.drawImage(shadowSprite, x - sw / 2, fy - sh / 2, sw, sh);
      // 映り込み
      var rcy = py(-y, s);
      ctx.globalAlpha = a * pal.reflA;
      ctx.drawImage(reflSprites[o.c], x - r, rcy - r, r * 2, r * 2);
    }
    ctx.globalAlpha = a;
    ctx.drawImage(sprites[o.c], x - r, sy - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }

  /* ---------- ループの出し入れ ---------- */
  function introProgress(now) {
    if (reduce || !introStart) return 1;
    return clamp((now - introStart) / INTRO_MS, 0, 1);
  }
  function wantsLoop(now) {
    if (reduce || document.hidden) return false;
    if (introProgress(now) < 1) return true;
    if (scrollY < H * 1.5) return true;                // 空間が見えている上の方
    if (now - lastActive < 900) return true;            // スクロール・マウス直後
    if (Math.abs(mouse.glow - mouse.tglow) > .01) return true;
    return false;
  }
  function frame(now) {
    raf = 0;
    if (!wantsLoop(now)) { looping = false; return; }
    var dt = lastNow ? Math.min(now - lastNow, 64) : 16; lastNow = now;
    scrollV += ((scrollY - lastScrollY) / Math.max(dt, 1) * 16 - scrollV) * .2;
    lastScrollY = scrollY;
    mouse.glow += (mouse.tglow - mouse.glow) * .08;
    mouse.sx += (mouse.x - mouse.sx) * .18; mouse.sy += (mouse.y - mouse.sy) * .18;
    draw(now, introProgress(now));
    raf = requestAnimationFrame(frame);
    looping = true;
  }
  function kick() {
    if (raf || reduce) return;
    lastNow = 0;
    raf = requestAnimationFrame(frame);
  }
  function drawStill() {
    // reduce 用：入場なし・時間停止・スクロール位置0の1枚絵
    var keep = scrollY; scrollY = 0;
    mouse.glow = 0; camXs = camYs = 0;
    draw(0, 1);
    scrollY = keep;
  }

  /* ---------- イベント ---------- */
  function onScroll() {
    scrollY = window.pageYOffset || 0;
    lastActive = performance.now();
    kick();
  }
  function onPointer(e) {
    if (e.pointerType !== 'mouse') return;
    mouse.x = e.clientX; mouse.y = e.clientY;
    if (mouse.sx === 0 && mouse.sy === 0) { mouse.sx = mouse.x; mouse.sy = mouse.y; }
    mouse.tx = (e.clientX / W - .5) * 2;
    mouse.ty = (e.clientY / H - .5) * 2;
    mouse.tglow = 1;
    lastActive = performance.now();
    kick();
  }
  function onLeave() { mouse.tglow = 0; mouse.tx = 0; mouse.ty = 0; kick(); }
  function onResize() {
    if (!resize()) return;
    if (reduce) drawStill(); else kick();
  }
  function onTheme() {
    var d = isDark();
    if (d === dark && pal) return;
    dark = d; pal = palette(); buildSprites();
    if (reduce) drawStill(); else kick();
  }
  function onVisibility() { if (!document.hidden) kick(); }
  function onReduce() {
    reduce = mqReduce.matches;
    if (reduce) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      looping = false;
      drawStill();
    } else {
      introStart = 0;   // 途中で戻したときは入場を繰り返さない
      kick();
    }
  }

  /* ---------- 起動 ---------- */
  resize();
  populate();
  dark = isDark(); pal = palette(); buildSprites();

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  if (mqFine.matches) {
    document.addEventListener('pointermove', onPointer, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
  }
  [mqDark].forEach(function (m) { if (m.addEventListener) m.addEventListener('change', onTheme); else if (m.addListener) m.addListener(onTheme); });
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', onReduce);
  else if (mqReduce.addListener) mqReduce.addListener(onReduce);
  if (window.MutationObserver) new MutationObserver(onTheme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  if (reduce) {
    drawStill();
  } else {
    introStart = performance.now();
    kick();
  }

  // 動作確認用
  window.SchoolOZ = {
    isLooping: function () { return looping || !!raf; },
    frames: function () { return frames; },
    counts: function () { return { spheres: spheres.length, dust: dust.length, trails: trails.length, rings: rings.length, lite: LITE, dpr: DPR }; }
  };
})();
