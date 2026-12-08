// Count-up numbers (بشار 2026-12-08, like dubaicityofgold.com): a headline number (a stat card, a balance,
// a total) runs up from zero to its value when it first comes into view, and from its old value to the new
// one when a page updates it. Loaded on every page by theme.js; no page needs to change.
//
// What counts as a headline number: an element whose whole text is one number (1,630.00 / -325 / 12),
// shown at 18px or larger, and not inside a table. Table cells, inputs and small text never move.
// Off for people who ask for reduced motion, for automated browsers (tests read exact values), and
// inside anything marked data-no-countup. The final text is always exactly what the page wrote.
(function () {
  'use strict';
  if (window.__gmCountUp) return;
  window.__gmCountUp = true;
  if (navigator.webdriver) return;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var NUM = /^([+\-−]?\s?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/;
  var MIN_PX = 18, MS = 900;
  var last = new WeakMap();      // element -> last value we finished on
  var running = new WeakMap();   // element -> {final text}
  var waiting = new WeakSet();   // seen, not yet on screen
  var wrote = new WeakMap();     // element -> the text we last put there (observer ignores it)

  function parse(t) {
    var m = NUM.exec(t);
    if (!m) return null;
    var v = parseFloat(m[2].replace(/,/g, '') + (m[3] || ''));
    return { v: /[-−]/.test(m[1]) ? -v : v, dec: m[3] ? m[3].length - 1 : 0, sign: m[1], commas: m[2].indexOf(',') >= 0,
      // a day of the month or a year in big type is a label, not an amount
      label: !m[3] && m[2].indexOf(',') < 0 && (v <= 31 || (v >= 1990 && v <= 2100)) };
  }

  // the sign the page wrote ("+ ", "-", "−") stays put; only the digits run
  function fmt(x, p) {
    var parts = Math.abs(x).toFixed(p.dec).split('.');
    if (p.commas) parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return p.sign + parts.join('.');
  }
  console.assert(fmt(1234.5, { dec: 2, sign: '+ ', commas: true }) === '+ 1,234.50' && parse('1,630.00').v === 1630
    && parse('−325').v === -325 && parse('30').label && !parse('1,195.00').label && parse('12 AED') === null);

  function set(el, t) { wrote.set(el, t); el.textContent = t; }

  function eligible(el) {
    if (el.childElementCount || !el.isConnected) return false;
    var t = (el.textContent || '').trim();
    if (t.length > 24) return false;
    var p = parse(t);
    if (!p || p.label) return false;
    if (el.closest('table, input, textarea, select, [contenteditable], [data-no-countup], .no-countup')) return false;
    var fs = parseFloat(getComputedStyle(el).fontSize) || 0;
    return fs >= MIN_PX;
  }

  function run(el, finalText) {
    var p = parse(finalText);
    if (!p) return;
    var from = last.has(el) ? last.get(el) : 0;
    last.set(el, p.v);
    if (Math.abs(p.v - from) < Math.pow(10, -p.dec) / 2) { set(el, finalText); return; }
    var start = null, job = { finalText: finalText };
    running.set(el, job);
    function step(now) {
      if (running.get(el) !== job) return;            // the page wrote a newer value
      if (start === null) start = now;
      var k = Math.min(1, (now - start) / MS), e = 1 - Math.pow(1 - k, 3);
      if (k < 1) { set(el, fmt(from + (p.v - from) * e, p)); requestAnimationFrame(step); }
      else { set(el, finalText); running.delete(el); }
    }
    set(el, fmt(from, p));
    requestAnimationFrame(step);
  }

  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      io.unobserve(en.target); waiting.delete(en.target);
      run(en.target, (en.target.textContent || '').trim());
    });
  }) : null;

  function consider(el) {
    if (running.has(el) || waiting.has(el) || !eligible(el)) return;
    var t = el.textContent.trim();
    var r = el.getBoundingClientRect();
    var onScreen = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    // updated value, or already on screen: start now (before the browser paints the final number)
    if (last.has(el) || !io || onScreen) { run(el, t); return; }
    waiting.add(el); io.observe(el);                     // further down: wait until it scrolls into view
  }

  // Long lists (a trader's movements, a report) are not headline numbers: a batch looks at no more than
  // CAP number-only elements, so re-rendering a big list stays as fast as without this file (بشار 2026-12-08).
  var CAP = 40;
  function scan(root, budget) {
    if (!root || root.nodeType !== 1) return budget;
    if (!root.childElementCount) { if (budget > 0 && isNum(root)) { budget--; consider(root); } return budget; }
    if (root.closest('table')) return budget;
    var all = root.getElementsByTagName('*');
    for (var i = 0; i < all.length && budget > 0; i++) {
      var el = all[i];
      if (!el.childElementCount && isNum(el)) { budget--; consider(el); }
    }
    return budget;
  }
  function isNum(el) { var t = el.textContent; return t.length <= 30 && /\d/.test(t) && NUM.test(t.trim()); }

  // runs right after the page's own change, before the next paint, so the final number never flashes first
  new MutationObserver(function (muts) {
    var seen = new Set(), budget = CAP;
    for (var i = 0; i < muts.length && budget > 0; i++) {
      var m = muts[i];
      if (m.type === 'childList') {                       // only what was added, not the whole container
        for (var j = 0; j < m.addedNodes.length && budget > 0; j++) {
          var n = m.addedNodes[j];
          if (n.nodeType === 3) n = n.parentElement;
          if (!n || n.nodeType !== 1 || seen.has(n) || !n.isConnected) continue;
          seen.add(n);
          if (wrote.get(n) === n.textContent) continue;    // our own animation frame
          running.delete(n);
          budget = scan(n, budget);
        }
      } else {
        var el = m.target.parentElement;
        if (!el || seen.has(el) || !el.isConnected) continue;
        seen.add(el);
        if (wrote.get(el) === el.textContent) continue;
        running.delete(el);
        budget = scan(el, budget);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { scan(document.body, CAP); });
  else scan(document.body, CAP);
})();
