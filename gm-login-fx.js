// gm-login-fx.js — motion for the sign-in pages (بشار 2026-12-09). Only looks: it never changes how signing in works.
//
//  - the card ([data-gm-fx-card]) is built from gold dust and a laser line that scans it in, top to bottom
//  - between steps the card turns into drifting gold atoms, then builds again with the next step
//  - a wrong password / code: a short digital glitch and a red sweep down the screen
//  - loading (fingerprint accepted, or signing in): the card pours as gold atoms into gold candlesticks like the logo's,
//    which fill and glow from the bottom up and rise and fall like a live chart while the account opens (بشار 2026-12-11)
//  - signed in: the candles break into atoms that are drawn into the logo, the screen fills with gold light, then the app opens
//  - fingerprint buttons get a gold fingerprint that breathes, is scanned while the phone reads it,
//    fills with gold when it is accepted and flashes red when not
//  - faint gold sparkles drift over the page; the GoldMind logo at the top is left exactly as it is
//
// Replaces gm-particle-transition.js on these pages: it defines gmDissolveStepSwap() and gmDissolveNavigate(),
// which the pages already call, without html2canvas (lighter on weak phones).
// Everything is skipped for people who turned on "reduce motion", and any failure falls back to a plain swap / navigation.
(function () {
  'use strict';
  var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var GOLD = '255,225,150', RED = '255,90,70';

  var css = [
    '@property --gmfx-rev{syntax:"<percentage>";inherits:false;initial-value:130%}',
    '@property --gmfx-ang{syntax:"<angle>";inherits:false;initial-value:0deg}',
    '[data-gm-fx-card]{position:relative;isolation:isolate}',
    // a light running round the card's edge
    '[data-gm-fx-card]::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;z-index:2;' +
      'background:conic-gradient(from var(--gmfx-ang),rgba(226,184,74,.12),#FFE9A8 8%,#E2B84A 14%,rgba(226,184,74,.12) 24%,rgba(226,184,74,.12) 70%,#FFE9A8 78%,rgba(226,184,74,.12) 88%);' +
      '-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;animation:gmfxSpin 4s linear infinite}',
    '@keyframes gmfxSpin{to{--gmfx-ang:360deg}}',
    '[data-gm-fx-card].gmfx-scan{-webkit-mask-image:linear-gradient(to bottom,#000 calc(var(--gmfx-rev) - 2%),transparent var(--gmfx-rev));mask-image:linear-gradient(to bottom,#000 calc(var(--gmfx-rev) - 2%),transparent var(--gmfx-rev))}',
    // wrong password: the card is cut into slices that jump sideways, with a red/blue split
    '[data-gm-fx-card].gmfx-glitch{animation:gmfxGlitch .42s steps(1) 1}',
    '@keyframes gmfxGlitch{0%{clip-path:inset(0);box-shadow:3px 0 0 rgba(255,60,60,.8),-3px 0 0 rgba(60,200,255,.7)}' +
      '15%{clip-path:inset(12% 0 64% 0);transform:translateX(-14px)}30%{clip-path:inset(58% 0 18% 0);transform:translateX(12px)}' +
      '45%{clip-path:inset(30% 0 40% 0);transform:translateX(-8px);box-shadow:-4px 0 0 rgba(255,60,60,.8),4px 0 0 rgba(60,200,255,.7)}' +
      '60%{clip-path:inset(0);transform:translateX(6px)}80%{transform:translateX(-3px)}100%{clip-path:inset(0);transform:none}}',
    '.gmfx-sweep{position:fixed;left:0;right:0;height:120px;top:-120px;z-index:70;pointer-events:none;background:linear-gradient(180deg,transparent,rgba(255,70,50,.16),rgba(255,120,90,.5) 52%,rgba(255,70,50,.16),transparent)}',
    // fingerprint button
    'html[data-gm-theme] [data-bio-accounts] .gmfx-bio.gmfx-bio,.gmfx-bio.gmfx-bio{background:rgba(3,8,20,.35)!important;background-image:none!important;border:1px solid rgba(226,184,74,.45)!important;color:#F2D27A!important;flex-direction:row!important;gap:12px!important;padding-top:8px!important;padding-bottom:8px!important;box-shadow:none!important}',
    '.gmfx-fp{position:relative;width:42px;height:42px;flex:none;overflow:hidden;border-radius:50%}',
    '.gmfx-fp svg{width:100%;height:100%;display:block;overflow:visible}',
    '.gmfx-fp path{fill:none;stroke:#E2B84A;stroke-width:1.6;stroke-linecap:round;opacity:.55;transition:stroke .3s,opacity .3s}',
    '.gmfx-bio:not(.gmfx-busy):not(.gmfx-ok):not(.gmfx-no) .gmfx-fp svg{animation:gmfxBreath 2.2s ease-in-out infinite}',
    '@keyframes gmfxBreath{0%,100%{opacity:.75;filter:none}50%{opacity:1;filter:drop-shadow(0 0 6px rgba(226,184,74,.7))}}',
    '.gmfx-fp i{position:absolute;left:0;right:0;height:3px;top:-4px;background:linear-gradient(90deg,transparent,#FFF3C4,transparent);box-shadow:0 0 12px 2px rgba(255,216,119,.8);opacity:0}',
    '.gmfx-busy .gmfx-fp i{opacity:1;animation:gmfxScanY 1.1s ease-in-out infinite alternate}',
    '@keyframes gmfxScanY{from{top:-4px}to{top:100%}}',
    '.gmfx-busy .gmfx-fp path{animation:gmfxRidge 1.1s ease-in-out infinite alternate}',
    '.gmfx-busy .gmfx-fp path:nth-child(2n){animation-delay:.15s}.gmfx-busy .gmfx-fp path:nth-child(3n){animation-delay:.3s}',
    '@keyframes gmfxRidge{from{opacity:.4}to{opacity:1;stroke:#FFE9A8}}',
    '.gmfx-ok .gmfx-fp path{opacity:1;stroke:#FFE9A8;filter:drop-shadow(0 0 4px rgba(255,216,119,.9))}',
    '.gmfx-no .gmfx-fp path{opacity:1;stroke:#FF6B5E}',
    '.gmfx-no .gmfx-fp{animation:gmfxShake .45s ease-out 1}',
    '@keyframes gmfxShake{0%,100%{transform:none}20%{transform:translateX(-7px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(2px)}}'
  ].join('\n');

  function onReady(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function tween(ms, fn, ease) {
    ease = ease || function (x) { return x; };
    return new Promise(function (res) {
      var t0 = performance.now();
      (function step(n) { var k = Math.min(1, (n - t0) / ms); fn(ease(k)); if (k < 1) requestAnimationFrame(step); else res(); })(t0);
    });
  }
  var easeOut = function (x) { return 1 - Math.pow(1 - x, 3); };
  var easeInOut = function (x) { return x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };

  /* ---------- one full-screen canvas for all the particles ---------- */
  var cv, cx, W = 0, H = 0, DPR = Math.min(window.devicePixelRatio || 1, 2), P = [], amb = [], laser = null, running = false;
  var LIGHT = false; // light marble behind the page (gm-hero.js marks it): normal blending and a deeper gold, or the atoms wash out to white
  function sprite(c) {
    var o = document.createElement('canvas'); o.width = o.height = 64;
    var x = o.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    if (LIGHT && c === GOLD) { g.addColorStop(0, 'rgba(255,250,225,1)'); g.addColorStop(.2, 'rgba(236,190,80,1)'); g.addColorStop(.5, 'rgba(190,140,40,.45)'); g.addColorStop(1, 'rgba(160,110,20,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return o; }
    g.addColorStop(0, 'rgba(255,253,240,1)'); g.addColorStop(.18, 'rgba(' + c + ',1)'); g.addColorStop(.45, 'rgba(' + c + ',.4)'); g.addColorStop(1, 'rgba(' + c + ',0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); return o;
  }
  var DOT, DOTR;
  function size() { W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; cx.setTransform(DPR, 0, 0, DPR, 0, 0); }
  function setup() {
    cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60';
    document.body.appendChild(cv); cx = cv.getContext('2d'); size(); addEventListener('resize', size);
    LIGHT = document.body.classList.contains('gm-hero-medal');
    DOT = sprite(GOLD); DOTR = sprite(RED);
    // faint gold sparkles drifting over the page
    for (var i = 0; i < 34; i++) amb.push({ x: Math.random(), y: Math.random(), s: Math.random() * 1.4 + .4, p: Math.random() * 7, v: Math.random() * .00012 + .00004 });
    if (!running) { running = true; requestAnimationFrame(loop); }
  }
  function spark(x, y, o) {
    var p = { x: x, y: y, vx: (Math.random() - .5) * 2, vy: (Math.random() - .5) * 2, g: 0, life: 1, d: .02, s: 1.5, red: false };
    for (var k in o) p[k] = o[k];
    P.push(p);
  }
  function loop(ms) {
    if (document.hidden) { requestAnimationFrame(loop); return; }
    var t = ms / 1000;
    cx.clearRect(0, 0, W, H);
    cx.globalCompositeOperation = LIGHT ? 'source-over' : 'lighter';
    for (var i = 0; i < amb.length; i++) {
      var a = amb[i]; a.y -= a.v * 16; if (a.y < -.02) { a.y = 1.02; a.x = Math.random(); }
      cx.globalAlpha = .18 + .22 * Math.sin(t * 1.3 + a.p);
      var z = a.s * 6; cx.drawImage(DOT, a.x * W - z / 2, a.y * H - z / 2, z, z);
    }
    for (var j = 0; j < P.length; j++) {
      var p = P[j];
      if (p.tx !== undefined) { p.x += (p.tx - p.x) * p.k; p.y += (p.ty - p.y) * p.k; }
      else { p.vy += p.g; p.x += p.vx; p.y += p.vy; p.vx *= .99; }
      p.life -= p.d;
      p.tw = (p.tw || Math.random() * 6) + .35; // twinkle
      cx.globalAlpha = Math.max(0, Math.min(1, p.life)) * (.7 + .3 * Math.sin(p.tw));
      var s = p.s * 11; cx.drawImage(p.red ? DOTR : DOT, p.x - s / 2, p.y - s / 2, s, s);
    }
    P = P.filter(function (p) { return p.life > 0; });
    if (laser) {
      cx.globalAlpha = laser.a;
      var lg = cx.createLinearGradient(laser.x, 0, laser.x + laser.w, 0);
      lg.addColorStop(0, 'rgba(255,233,168,0)'); lg.addColorStop(.5, 'rgba(255,245,210,1)'); lg.addColorStop(1, 'rgba(255,233,168,0)');
      cx.fillStyle = lg; cx.fillRect(laser.x - 20, laser.y - 1.5, laser.w + 40, 3);
      cx.globalAlpha = laser.a * .45; cx.fillRect(laser.x - 20, laser.y - 7, laser.w + 40, 14);
    }
    cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
    if (cand) drawCandles(t);
    requestAnimationFrame(loop);
  }

  function cardOf(el) { return (el && el.closest && el.closest('[data-gm-fx-card]')) || document.querySelector('[data-gm-fx-card]'); }
  function visible(el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }

  /* ---------- 1) build: gold dust gathers on the card's outline, then a laser line scans it in ---------- */
  function build(card) {
    if (reduce || !card || !cv) { if (card) { card.style.visibility = 'visible'; card.style.opacity = ''; } return Promise.resolve(); }
    card.classList.add('gmfx-scan'); card.style.setProperty('--gmfx-rev', '-5%'); card.style.opacity = ''; card.style.visibility = 'visible';
    var r = card.getBoundingClientRect();
    for (var i = 0; i < 130; i++) {
      var side = Math.random() * 4 | 0;
      var sx = side === 0 ? -20 : side === 1 ? W + 20 : Math.random() * W, sy = side < 2 ? Math.random() * H : side === 2 ? -20 : H + 20;
      var edge = Math.random() < .6;
      var ex = edge ? (Math.random() < .5 ? r.left : r.right) : r.left + Math.random() * r.width;
      var ey = edge ? r.top + Math.random() * r.height : (Math.random() < .5 ? r.top : r.bottom);
      spark(sx, sy, { tx: ex, ty: ey, k: .06 + Math.random() * .05, d: .016, s: Math.random() * 1.4 + .5 });
    }
    return wait(480).then(function () {
      r = card.getBoundingClientRect();
      laser = { x: r.left, y: r.top, w: r.width, a: 1 };
      return tween(600, function (k) {
        card.style.setProperty('--gmfx-rev', (k * 104 - 2) + '%');
        laser.y = r.top + k * r.height;
        if (Math.random() < .9) spark(r.left + Math.random() * r.width, laser.y, { vy: -Math.random() * 1.4, vx: (Math.random() - .5) * 1.6, d: .03, s: 1.1 });
      }, easeInOut);
    }).then(function () { return tween(200, function (k) { laser.a = 1 - k; }); })
      .then(function () { laser = null; card.classList.remove('gmfx-scan'); card.style.removeProperty('--gmfx-rev'); });
  }

  /* ---------- 2) atoms: the card glows, fades, and hundreds of gold atoms drift softly out of it ---------- */
  function atomize(card) {
    if (reduce || !card || !cv || !visible(card) || card.style.visibility === 'hidden') return Promise.resolve();
    var r = card.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2;
    var n = Math.min(760, Math.round(r.width * r.height / 75));
    for (var i = 0; i < n; i++) {
      var x = r.left + Math.random() * r.width, y = r.top + Math.random() * r.height;
      var dx = x - mx, dy = y - my, d = Math.hypot(dx, dy) || 1, sp = .35 + Math.random() * 1.25;
      spark(x, y, { vx: dx / d * sp + (Math.random() - .5) * .5, vy: dy / d * sp + (Math.random() - .5) * .5 - .25, g: -.004,
        d: .006 + Math.random() * .008, s: Math.random() * 1.3 + .5, life: 1.1 + Math.random() * .4 });
    }
    // opacity and scale only — no CSS filter: on Android's WebView a filter on a card with backdrop-filter drops the
    // glass for a moment, so the card seemed to vanish, come back and only then turn to atoms (بشار 2026-12-10)
    return tween(420, function (k) {
      card.style.opacity = String(1 - k);
      card.style.transform = 'scale(' + (1 + k * .04) + ')';
    }, easeOut).then(function () {
      // stays at opacity 0 while hidden: the page's buttons fade their own visibility over 200 ms, so putting the
      // opacity back here showed them for a moment before they went (بشار 2026-12-10); build() restores it
      card.style.visibility = 'hidden';
      card.style.transform = '';
      return wait(200);
    });
  }

  /* ---------- 3) wrong: glitch, red sweep, a few red sparks ---------- */
  var lastBad = 0;
  function bad(card) {
    if (reduce || !card || !cv || Date.now() - lastBad < 700) return;
    lastBad = Date.now();
    card.classList.remove('gmfx-glitch'); void card.offsetWidth; card.classList.add('gmfx-glitch');
    setTimeout(function () { card.classList.remove('gmfx-glitch'); }, 450);
    var s = document.createElement('div'); s.className = 'gmfx-sweep'; document.body.appendChild(s);
    tween(700, function (k) { s.style.top = (-120 + k * (H + 240)) + 'px'; }).then(function () { s.remove(); });
    var r = card.getBoundingClientRect();
    for (var i = 0; i < 24; i++) spark(r.left + Math.random() * r.width, r.top + Math.random() * r.height, { red: true, s: 1.2, vx: (Math.random() - .5) * 5, vy: (Math.random() - .5) * 3, d: .04 });
  }

  /* ---------- 4) signed in: atoms, then gold light over the whole screen ---------- */
  function flood() {
    var fl = document.createElement('div');
    fl.style.cssText = 'position:fixed;inset:0;z-index:80;pointer-events:none;opacity:0;background:radial-gradient(ellipse at 50% 45%,#FFF5CF,#F0CB69 35%,#D9A63A 70%,#A87A20 100%)';
    document.body.appendChild(fl);
    return tween(650, function (k) { fl.style.opacity = String(k); }, easeOut);
  }

  /* ---------- 5) loading: gold candlesticks (بشار 2026-12-11) ----------
     The card pours as atoms into nine gold candles where it stood. Each fills from the bottom up with a bright edge,
     then they rise and fall like a live chart, a glow keeps running up them, and a gold line joins them.
     finishLoading() breaks them into atoms that are drawn into the logo. */
  var CN = 9, cand = null;
  var sm = function (a, b, v) { var k = Math.max(0, Math.min(1, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
  function candleAt(c, el) {
    var r = cand.r, mx = r.left + r.width / 2, my = r.top + r.height / 2, k = sm(.9, 1.3, el);
    var y0 = my + 44 - c * 11 + (c % 3 === 1 ? 24 : c % 4 === 2 ? -18 : 0), h0 = 34 + ((c * 37) % 5) * 10;
    return { x: mx + (c - (CN - 1) / 2) * 29, y: y0 + k * 22 * Math.sin(el * 3.1 - c * .62), h: h0 * (1 + k * .3 * Math.sin(el * 4.3 + c * 1.7)),
      wt: 10 + ((c * 13) % 4) * 6, wb: 8 + ((c * 7) % 3) * 6 };
  }
  function fillOf(c, el) { return sm(.25 + c * .06, .75 + c * .06, el); }
  function drawCandles(t) {
    var el = t - cand.t0, a = cand.out ? 1 - sm(0, .3, t - cand.out) : 1;
    if (a <= 0) return;
    cx.save(); cx.globalAlpha = a; cx.globalCompositeOperation = 'source-over';
    for (var c = 0; c < CN; c++) {
      var f = fillOf(c, el); if (f <= 0) continue;
      var C = candleAt(c, el), top = C.y - C.h / 2 - C.wt, bot = C.y + C.h / 2 + C.wb, span = bot - top, edge = bot - span * f;
      var run = f < 1 ? edge : top + span * (1 - ((el * .75 + c * .09) % 1)), k = (bot - run) / span;
      cx.save(); cx.beginPath(); cx.rect(C.x - 20, edge, 40, bot - edge + 2); cx.clip();
      var g = cx.createLinearGradient(0, bot, 0, top);
      g.addColorStop(0, '#9C6F1B'); g.addColorStop(Math.max(0, k - .25), '#D9A93A'); g.addColorStop(Math.max(0, k - .06), '#F6D77A');
      g.addColorStop(Math.min(1, k), '#FFF8DC'); g.addColorStop(Math.min(1, k + .08), '#E8C25A'); g.addColorStop(1, '#C8962C');
      cx.shadowColor = 'rgba(255,196,70,.85)'; cx.shadowBlur = 10 + 8 * Math.sin(t * 4 + c); cx.fillStyle = g;
      cx.fillRect(C.x - 1.3, top, 2.6, span);                                  // wick
      var bw = 16, rr = 3, b0 = C.y - C.h / 2;                                  // body
      cx.beginPath(); cx.moveTo(C.x - bw / 2 + rr, b0); cx.arcTo(C.x + bw / 2, b0, C.x + bw / 2, b0 + C.h, rr); cx.arcTo(C.x + bw / 2, b0 + C.h, C.x - bw / 2, b0 + C.h, rr);
      cx.arcTo(C.x - bw / 2, b0 + C.h, C.x - bw / 2, b0, rr); cx.arcTo(C.x - bw / 2, b0, C.x + bw / 2, b0, rr); cx.closePath(); cx.fill();
      cx.shadowBlur = 0; cx.fillStyle = 'rgba(255,255,255,.35)'; cx.fillRect(C.x - bw / 2 + 2, b0 + 2, 3, Math.max(0, C.h - 4));
      cx.restore();
      if (f < 1) { var gr = cx.createRadialGradient(C.x, edge, 0, C.x, edge, 16); gr.addColorStop(0, 'rgba(255,250,225,.95)'); gr.addColorStop(1, 'rgba(255,210,110,0)'); cx.fillStyle = gr; cx.beginPath(); cx.arc(C.x, edge, 16, 0, 7); cx.fill(); }
    }
    var lp = sm(.75, 1.4, el);                                                  // the gold line through them
    if (lp > 0) {
      cx.beginPath(); var M = Math.floor((CN - 1) * 12 * lp);
      for (var j = 0; j <= M; j++) {
        var fj = j / 12, c0 = Math.floor(fj), c1 = Math.min(CN - 1, c0 + 1), w = fj - c0, A = candleAt(c0, el), B = candleAt(c1, el);
        var xx = A.x + (B.x - A.x) * w, yy = A.y + (B.y - A.y) * w - 12 * Math.sin(w * Math.PI) - 4;
        if (j) cx.lineTo(xx, yy); else cx.moveTo(xx, yy);
      }
      cx.strokeStyle = '#E8C25A'; cx.lineWidth = 2.2; cx.lineCap = 'round'; cx.shadowColor = 'rgba(255,196,70,.9)'; cx.shadowBlur = 10; cx.stroke();
    }
    cx.restore();
    if (cand.out && t - cand.out > .35) cand = null;
  }
  // the card pours into the candles; resolves once it is gone (the candles keep going until finish/stop)
  function startLoading(card) {
    if (reduce || !cv || !card || cand) return Promise.resolve();
    var r = card.getBoundingClientRect(); if (!r.width) return Promise.resolve();
    cand = { r: r, t0: performance.now() / 1000, out: 0 };
    for (var i = 0; i < 260; i++) {
      var c = i % CN, C = candleAt(c, .8);
      spark(r.left + Math.random() * r.width, r.top + Math.random() * r.height,
        { tx: C.x + (Math.random() - .5) * 14, ty: C.y + (Math.random() - .5) * C.h, k: .05 + Math.random() * .05, d: .022 + Math.random() * .01, s: Math.random() * 1.2 + .5 });
    }
    return tween(420, function (k) { card.style.opacity = String(1 - k); card.style.transform = 'scale(' + (1 + k * .04) + ')'; }, easeOut)
      .then(function () { card.style.visibility = 'hidden'; card.style.transform = ''; });
  }
  // the candles break into atoms that are drawn into the logo
  function finishLoading() {
    if (!cand || cand.out) return Promise.resolve();
    var now = performance.now() / 1000, el = now - cand.t0, hero = document.querySelector('.gm-hero');
    var hr = hero ? hero.getBoundingClientRect() : { left: W / 2 - 60, top: 60, width: 120, height: 120 };
    var lx = hr.left + hr.width / 2, ly = hr.top + hr.height * .45;
    for (var c = 0; c < CN; c++) {
      var C = candleAt(c, el);
      for (var i = 0; i < 34; i++) spark(C.x + (Math.random() - .5) * 16, C.y + (Math.random() - .5) * (C.h + C.wt + C.wb),
        { tx: lx + (Math.random() - .5) * hr.width * .5, ty: ly + (Math.random() - .5) * hr.height * .4, k: .045 + Math.random() * .04, d: .02, s: Math.random() * 1.2 + .6 });
    }
    cand.out = now;
    return wait(480);
  }
  // an error while loading: the candles fade away (the page then rebuilds the card with its message)
  function stopLoading() { if (cand && !cand.out) cand.out = performance.now() / 1000; }

  /* ---------- what the pages call ---------- */
  // step panels inside the same card (login-entry-ar.html)
  window.gmDissolveStepSwap = function (outgoing, incoming, swapFn) {
    var card = cardOf(outgoing);
    if (reduce || !card) { swapFn(); return Promise.resolve(); }
    return atomize(card).then(function () { swapFn(); return build(card); })
      .catch(function () { try { swapFn(); } catch (e) { /* already swapped */ } if (card) { card.style.visibility = 'visible'; card.style.opacity = ''; } });
  };
  // leaving the page: into the app gets the gold light, other sign-in pages just the atoms
  window.gmDissolveNavigate = function (url) {
    var go = function () { location.href = url; };
    if (reduce) { go(); return Promise.resolve(); }
    var intoApp = !/^login|^auth/.test(String(url));
    var card = document.querySelector('[data-gm-fx-card]');
    document.querySelectorAll('.gmfx-busy').forEach(function (b) { b.classList.remove('gmfx-busy'); b.classList.add('gmfx-ok'); });
    if (!intoApp) return atomize(card).then(go, go);
    // into the app: the candles (already running if the fingerprint started them), then into the logo, then gold light
    var shown = cand ? Promise.resolve(cand.t0) : startLoading(card).then(function () { return cand ? cand.t0 : 0; });
    return shown.then(function (t0) {
      var left = 1.05 - (performance.now() / 1000 - (t0 || 0)); // let the candles stand before they go
      return t0 && left > 0 ? wait(left * 1000) : null;
    }).then(finishLoading).then(flood).then(go, go);
  };

  /* ---------- the fingerprint was accepted: the card pours into the gold candles at once, and they keep going while
     the account opens over the network (then gmDissolveNavigate draws them into the logo and brings the gold light) ---------- */
  addEventListener('gm-bio-verified', function () {
    if (reduce || !cv) return;
    document.querySelectorAll('.gmfx-busy').forEach(function (b) { b.classList.remove('gmfx-busy'); b.classList.add('gmfx-ok'); });
    var card = document.querySelector('[data-gm-fx-card]');
    if (!card || card.style.visibility === 'hidden') return;
    startLoading(card);
  });

  /* ---------- fingerprint buttons: replace the small icon with a gold fingerprint ---------- */
  var FP = '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<path d="M14 12.5c6-4.6 14-4.6 20 0"/><path d="M10.5 18c7.5-7.2 19.5-7.2 27 0"/>' +
    '<path d="M13 24c0-6.2 4.9-10.5 11-10.5S35 17.8 35 24v2.5"/><path d="M17 37c-1.4-3-2-6.3-2-10.5C15 21.3 19 18 24 18s9 3.3 9 8.5c0 3-.3 5.6-1.2 8"/>' +
    '<path d="M21 40c-1.7-3.6-2.5-7.4-2.5-12.5 0-3.2 2.4-5.5 5.5-5.5s5.5 2.3 5.5 5.5c0 4.3-.6 7.8-2 11"/>' +
    '<path d="M24 26.5c0 5.2.7 9.4 2.4 13"/><path d="M38.5 31c.4-1.6.5-3 .5-4.5"/><path d="M9 29c-.3-1.5-.5-3-.5-4.5"/></svg><i></i>';
  function dressBio(b) {
    if (b.classList.contains('gmfx-bio')) return;
    var icon = b.querySelector('.material-symbols-outlined');
    if (!icon || icon.textContent.trim() !== 'fingerprint') return;
    b.classList.add('gmfx-bio');
    var fp = document.createElement('span'); fp.className = 'gmfx-fp'; fp.innerHTML = FP;
    icon.replaceWith(fp);
    b.addEventListener('click', function () { b.classList.remove('gmfx-ok', 'gmfx-no'); b.classList.add('gmfx-busy'); });
  }

  /* ---------- watch the pages' own error lines to know when something was wrong ---------- */
  var ERR = '[data-gm-fx-err],[data-bio-error],[id$="FormError"]';
  function watchErrors() {
    var mo = new MutationObserver(function (list) {
      list.forEach(function (m) {
        var el = m.target;
        if (m.type === 'childList') {
          m.addedNodes.forEach(function (n) {
            if (n.nodeType !== 1) return;
            if (n.matches && n.matches('button')) dressBio(n);
            if (n.querySelectorAll) n.querySelectorAll('button').forEach(dressBio);
          });
          if (el.nodeType === 1 && el.matches(ERR) && !el.classList.contains('hidden') && el.textContent.trim()) onErr(el);
          return;
        }
        if (el.matches && el.matches(ERR) && !el.classList.contains('hidden') && el.textContent.trim()) onErr(el);
      });
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  }
  function onErr(el) {
    var bio = el.matches('[data-bio-error]') && el.closest('[data-bio-login]');
    document.querySelectorAll('.gmfx-busy').forEach(function (b) {
      b.classList.remove('gmfx-busy'); b.classList.add('gmfx-no');
      setTimeout(function () { b.classList.remove('gmfx-no'); }, 1400);
    });
    stopLoading();
    var card = cardOf(el);
    if (card && card.style.visibility === 'hidden') { build(card).then(function () { if (!bio) bad(card); }); return; } // the account did not open after all: bring the card back with the message
    if (!bio) bad(card); // a fingerprint that was not read: only the fingerprint shakes, not the whole card
  }

  onReady(function () {
    var st = document.createElement('style'); st.id = 'gm-login-fx'; st.textContent = css; document.head.appendChild(st);
    document.querySelectorAll('[data-bio-accounts] button').forEach(dressBio);
    watchErrors();
    if (reduce) return;
    setup();
    var card = document.querySelector('[data-gm-fx-card]');
    if (card) {
      card.style.visibility = 'hidden';
      var go = function () { requestAnimationFrame(function () { build(card); }); };
      if (window.gmSplashPending) addEventListener('gm-splash-done', go, { once: true }); else go();
    }
  });
  window.GMLoginFx = { build: build, atomize: atomize, bad: bad, startLoading: startLoading, finishLoading: finishLoading, stopLoading: stopLoading, loading: function () { return !!cand && !cand.out; } };
})();
