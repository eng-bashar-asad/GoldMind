// GoldMind - Shared Supabase configuration
// Publishable/anon key only - safe to expose in client-side code by design.
const GOLDMIND_SUPABASE_URL = 'https://puzkfwbmipldzgwofhjg.supabase.co';
const GOLDMIND_SUPABASE_KEY = 'sb_publishable_QxjJeGblzseQTvTH87eyZw_19Zu206o';

// Digits are always entered in English (0-9) everywhere: Arabic-Indic / Persian digits and the
// Arabic decimal and thousands marks typed on an Arabic keyboard become Latin as they are typed
// (or pasted). gmLatinDigits(text) does the same for any string.
const GM_AR_DIGITS = /[٠-٩۰-۹٫٬]/;
function gmLatinDigits(text) {
    return String(text == null ? '' : text).replace(/[٠-٩۰-۹٫٬]/g, c => {
        const n = c.charCodeAt(0);
        if (n === 0x066B) return '.';
        if (n === 0x066C) return ',';
        return String(n >= 0x06F0 ? n - 0x06F0 : n - 0x0660);
    });
}
if (typeof document !== 'undefined') {
    const fieldOk = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|file|button|submit|reset|color|range|hidden|image)$/i.test(el.type)));
    const fire = el => el.dispatchEvent(new Event('input', { bubbles: true }));
    document.addEventListener('beforeinput', e => {
        const el = e.target;
        if (!fieldOk(el) || e.isComposing || !e.data || !GM_AR_DIGITS.test(e.data)) return;
        e.preventDefault();
        const text = gmLatinDigits(e.data);
        try { el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end'); }
        catch (_) { el.value = (el.value || '') + text; } // number/email fields have no caret API
        fire(el);
    }, true);
    // pasted or auto-filled text
    document.addEventListener('input', e => {
        const el = e.target;
        if (!fieldOk(el) || !GM_AR_DIGITS.test(el.value || '')) return;
        let pos = null; try { pos = el.selectionStart; } catch (_) {}
        el.value = gmLatinDigits(el.value);
        try { if (pos != null) el.setSelectionRange(pos, pos); } catch (_) {}
    }, true);
}

// International calling codes for the countries offered on
// company-settings-ar.html's "الدولة" field. Used wherever we build a
// wa.me WhatsApp link, so the prefix matches the store's own country
// instead of being hardcoded to one region.
const GOLDMIND_COUNTRY_PHONE_MAP = {
    'AE': '971', 'SA': '966', 'KW': '965', 'QA': '974', 'BH': '973',
    'OM': '968', 'EG': '20', 'JO': '962', 'LB': '961', 'IQ': '964',
    'SY': '963', 'TR': '90', 'US': '1', 'FR': '33', 'NL': '31'
};
const GOLDMIND_DEFAULT_PHONE_CODE = '971'; // fallback if store has no country set
const GOLDMIND_COUNTRY_NAME_AR = {
    'AE': 'الإمارات', 'SA': 'السعودية', 'KW': 'الكويت', 'QA': 'قطر', 'BH': 'البحرين', 'OM': 'عُمان', 'EG': 'مصر',
    'JO': 'الأردن', 'LB': 'لبنان', 'IQ': 'العراق', 'SY': 'سوريا', 'TR': 'تركيا', 'US': 'أمريكا', 'FR': 'فرنسا', 'NL': 'هولندا'
};
// option text for the phone-code pickers: "+90 تركيا"
function gmPhoneCodeLabel(cc) { return '+' + GOLDMIND_COUNTRY_PHONE_MAP[cc] + ' ' + (GOLDMIND_COUNTRY_NAME_AR[cc] || cc); }
// a country (ISO "TR") or a dial code ("90" / "+90") → dial code digits
function gmDialCode(country) {
    var s = String(country || '').trim().replace(/^\+/, '');
    if (/^[0-9]{1,4}$/.test(s)) return s;
    return GOLDMIND_COUNTRY_PHONE_MAP[s.toUpperCase()] || null;
}
// Full international number, digits only. A number typed with its own prefix (+90… / 0090…)
// is kept as typed — whatever code is picked next to it (بشار 2026-11-23: 00905454888969).
function gmIntlPhone(phone, country) {
    var raw = gmLatinDigits(String(phone || '')).trim();
    var digits = raw.replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (/^\+/.test(raw)) return digits;
    if (/^00/.test(digits)) return digits.slice(2);
    digits = digits.replace(/^0+/, '');
    var code = gmDialCode(country) || GOLDMIND_DEFAULT_PHONE_CODE;
    if (digits.indexOf(code) === 0 && digits.length > 10) return digits; // already has it
    return code + digits;
}

// Resolved per logged-in user. Multi-branch aware: one email can now belong
// to several stores (branches). If the account has more than one, the active
// one is remembered in localStorage and can be changed on switch-branch-ar.html.
let GOLDMIND_STORE_ID = null;

// The staff.id row for the ACTIVE branch. No longer always equal to the auth
// user id now that one email can have a staff row in multiple stores — use
// this (not session.user.id) whenever a query needs a staff.id (created_by,
// staff_id, invited_by, etc).
let GOLDMIND_STAFF_ID = null;

// ---- Offline reads ----
// Every successful data read is kept on the device. When the internet is gone,
// the same read is answered from that copy, and table lookups (barcode, customer
// search...) are answered from the last full snapshot (see gmRefreshSnapshots).
const GM_DATA_CACHE = 'gm-data-v1';
const GM_SNAPSHOT_URL = 'https://gm-snapshot.local/';
function gmIsNetworkError(e) {
    return !navigator.onLine || /Failed to fetch|NetworkError|Network request failed|Load failed|fetch failed/i.test(String(e && (e.message || e)));
}
// ---- Reason for deletes (accounting plan phase 1, بشار 2026-12-05) ----
// Deleting a money/stock record asks for a reason once; it travels as header x-gm-reason
// (base64 UTF-8) and the audit_log trigger stores it next to the deleted row's full data.
// The reason stays valid for 2 minutes so one action that deletes several rows asks once.
const GM_REASON_TTL = 120000;
const GM_REASON_DELETE = /\/rest\/v1\/(traders|trader_movements|customers|pieces|gold_stock_lots|cash_movements|expense_entries|customer_deposits|customer_debts|stock_vouchers|stock_voucher_lines|invoices|payroll_payments|gold_loss_log)(\?|$)/;
const GM_REASON_RPC = /\/rest\/v1\/rpc\/(cancel_invoice|delete_last_sale_invoice|delete_expense|cancel_gold_loss|revert_gift)(\?|$)/;
let gmReasonState = null;
function gmSetReason(text) { gmReasonState = text ? { text: String(text).slice(0, 500), at: Date.now() } : null; }
function gmFreshReason() { return gmReasonState && Date.now() - gmReasonState.at < GM_REASON_TTL ? gmReasonState.text : null; }
function gmAskReason(title) {
    return new Promise(function (resolve) {
        const wrap = document.createElement('div');
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('data-gm-reason', '');
        wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl';
        wrap.innerHTML = '<div style="background:var(--gm-surface-lowest,#fffaf0);color:var(--gm-on-surface,#1f1a10);border:1px solid var(--gm-outline-variant,#d8c9a3);border-radius:16px;width:100%;max-width:420px;padding:18px;font-family:Arial,sans-serif">'
            + '<p style="font-weight:700;font-size:16px;margin:0 0 6px"></p>'
            + '<p style="font-size:12px;opacity:.75;margin:0 0 10px">يُحفظ السبب مع نسخة كاملة من البيانات المحذوفة في سجل النشاط.</p>'
            + '<textarea rows="3" maxlength="500" style="width:100%;border:1px solid var(--gm-outline-variant,#d8c9a3);border-radius:10px;padding:10px;font-size:14px;background:transparent;color:inherit" placeholder="مثال: إدخال مكرر، خطأ في الوزن…"></textarea>'
            + '<p data-err style="color:#ba1a1a;font-size:12px;min-height:16px;margin:4px 0"></p>'
            + '<div style="display:flex;gap:8px;justify-content:flex-start">'
            + '<button type="button" data-ok style="min-height:44px;padding:0 18px;border-radius:10px;border:0;background:var(--gm-primary,#8a6a1f);color:var(--gm-on-primary,#fff);font-weight:700">متابعة</button>'
            + '<button type="button" data-no style="min-height:44px;padding:0 18px;border-radius:10px;border:1px solid var(--gm-outline-variant,#d8c9a3);background:transparent;color:inherit">إلغاء</button>'
            + '</div></div>';
        wrap.querySelector('p').textContent = title || 'سبب الحذف';
        const ta = wrap.querySelector('textarea');
        function done(v) { wrap.remove(); resolve(v); }
        wrap.querySelector('[data-ok]').onclick = function () {
            const v = ta.value.trim();
            if (v.length < 3) { wrap.querySelector('[data-err]').textContent = 'اكتب سبباً واضحاً (3 أحرف على الأقل).'; ta.focus(); return; }
            done(v);
        };
        wrap.querySelector('[data-no]').onclick = function () { done(null); };
        wrap.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') done(null); });
        document.body.appendChild(wrap);
        ta.focus();
    });
}
function gmB64Utf8(s) { return btoa(unescape(encodeURIComponent(s))); }

async function gmFetch(input, init) {
    let req = new Request(input, init);
    if (req.url.indexOf('/rest/v1/') !== -1 && req.method !== 'GET') {
        const needsReason = (req.method === 'DELETE' && GM_REASON_DELETE.test(req.url))
            || (req.method === 'POST' && GM_REASON_RPC.test(req.url));
        if (needsReason && !gmFreshReason() && typeof document !== 'undefined') {
            const r = await gmAskReason();
            if (!r) throw new Error('أُلغيت العملية — لم يُكتب سبب الحذف.');
            gmSetReason(r);
        }
        const reason = gmFreshReason();
        if (reason) req = new Request(req, { headers: (function (h) { h.set('x-gm-reason', gmB64Utf8(reason)); return h; })(new Headers(req.headers)) });
    }
    if (window.gmOpDate && req.method !== 'GET' && req.url.indexOf('/rest/v1/') !== -1) {
        req = new Request(req, { headers: (function (h) { h.set('x-gm-op-date', window.gmOpDate); return h; })(new Headers(req.headers)) });
    }
    // Sale screens: the staff member the sale counts for (owner / 'set_seller' only — checked by the
    // invoices trigger gm_seller_stamp, anything else is ignored there).
    if (window.gmSeller && req.method !== 'GET' && req.url.indexOf('/rest/v1/') !== -1) {
        req = new Request(req, { headers: (function (h) { h.set('x-gm-seller', window.gmSeller); return h; })(new Headers(req.headers)) });
    }
    // The branch the user is working in: server functions shared by the organization's branches
    // (e.g. trader vouchers, multi-branch 2.3) record the movement there. Checked server-side.
    if (GOLDMIND_STORE_ID && req.method !== 'GET' && req.url.indexOf('/rest/v1/') !== -1) {
        req = new Request(req, { headers: (function (h) { h.set('x-gm-store', GOLDMIND_STORE_ID); return h; })(new Headers(req.headers)) });
    }
    const isRead = req.method === 'GET' && req.url.indexOf('/rest/v1/') !== -1;
    try {
        const res = await fetch(req);
        if (isRead && res.ok && window.caches) {
            const copy = res.clone();
            caches.open(GM_DATA_CACHE).then(function (c) { return c.put(req.url, copy); }).catch(function () {});
        }
        return res;
    } catch (e) {
        if (!isRead || !window.caches) throw e;
        const answer = await gmOfflineAnswer(req).catch(function () { return null; });
        if (answer) return answer;
        throw e;
    }
}

// Minimal PostgREST filter emulation over a cached snapshot: eq, neq, gt, gte,
// lt, lte, in, is, or=(x.ilike.*q*,...), limit. select/order are ignored.
// ponytail: embedded relations (select=*,rel(...)) come back without the relation.
function gmMatchFilter(row, col, expr) {
    const m = /^(not\.)?(eq|neq|gt|gte|lt|lte|in|is|ilike|like)\.(.*)$/.exec(expr);
    if (!m) return true;
    const v = row[col], raw = m[3];
    let ok;
    switch (m[2]) {
        case 'eq': ok = String(v) === raw; break;
        case 'neq': ok = String(v) !== raw; break;
        case 'gt': ok = Number(v) > Number(raw); break;
        case 'gte': ok = Number(v) >= Number(raw); break;
        case 'lt': ok = Number(v) < Number(raw); break;
        case 'lte': ok = Number(v) <= Number(raw); break;
        case 'in': ok = raw.replace(/^\(|\)$/g, '').split(',').map(function (x) { return x.replace(/^"|"$/g, ''); }).indexOf(String(v)) !== -1; break;
        case 'is': ok = raw === 'null' ? v == null : String(v) === raw; break;
        default: {
            const needle = raw.replace(/^[*%]|[*%]$/g, '').toLowerCase();
            ok = v != null && String(v).toLowerCase().indexOf(needle) !== -1;
        }
    }
    return m[1] ? !ok : ok;
}
function gmSplitOr(body) { // "a.ilike.*x*,b.eq.1" -> [["a","ilike.*x*"],...]
    return body.split(',').map(function (part) { const i = part.indexOf('.'); return [part.slice(0, i), part.slice(i + 1)]; });
}
async function gmOfflineAnswer(req) {
    const cache = await caches.open(GM_DATA_CACHE);
    const exact = await cache.match(req.url);
    if (exact) return exact;
    const url = new URL(req.url);
    const table = url.pathname.split('/rest/v1/')[1];
    const snap = await cache.match(GM_SNAPSHOT_URL + table);
    if (!snap) return null;
    let rows = await snap.json();
    let limit = null;
    url.searchParams.forEach(function (expr, key) {
        if (key === 'select' || key === 'order' || key === 'offset') return;
        if (key === 'limit') { limit = parseInt(expr, 10); return; }
        if (key === 'or') {
            const conds = gmSplitOr(expr.replace(/^\(|\)$/g, ''));
            rows = rows.filter(function (r) { return conds.some(function (c) { return gmMatchFilter(r, c[0], c[1]); }); });
            return;
        }
        rows = rows.filter(function (r) { return gmMatchFilter(r, key, expr); });
    });
    if (limit != null) rows = rows.slice(0, limit);
    const single = (req.headers.get('Accept') || '').indexOf('vnd.pgrst.object') !== -1;
    if (single && rows.length !== 1) return new Response(JSON.stringify({ code: 'PGRST116', message: 'no rows (offline copy)' }), { status: 406, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify(single ? rows[0] : rows), { status: 200, headers: { 'Content-Type': 'application/json', 'X-GM-Offline': '1' } });
}

const goldmindClient = supabase.createClient(GOLDMIND_SUPABASE_URL, GOLDMIND_SUPABASE_KEY, { global: { fetch: gmFetch } });

// Long lists draw 60 rows at a time (بشار 2026-11-21): the next page is added when the «عرض المزيد» button scrolls
// into view (or is tapped), so a store with thousands of pieces/customers doesn't paint them all at once.
// gmMoreButton(rest, renderOne, into) → button HTML ('' when nothing is left); into = 'tbody' adds rows to the table
// just before the button, otherwise items go right before the button.
const GM_MORE = {}; let gmMoreSeq = 0;
function gmMoreButton(rest, renderOne, into, page) {
  if (!rest || !rest.length) return '';
  const k = 'm' + (++gmMoreSeq); GM_MORE[k] = { rest: rest.slice(), renderOne, into, page: page || 60 };
  return `<button type="button" class="gm-more col-span-full w-full h-11 my-2 rounded-xl border border-outline-variant text-[13px] font-semibold" data-k="${k}" onclick="gmShowMore(this)">عرض المزيد (${rest.length})</button>`;
}
function gmShowMore(btn) {
  const m = GM_MORE[btn.dataset.k]; if (!m) { btn.remove(); return; }
  const html = m.rest.splice(0, m.page).map(m.renderOne).join('');
  const body = m.into === 'tbody' && btn.previousElementSibling && btn.previousElementSibling.querySelector('tbody');
  if (body) body.insertAdjacentHTML('beforeend', html); else btn.insertAdjacentHTML('beforebegin', html);
  if (m.rest.length) btn.textContent = 'عرض المزيد (' + m.rest.length + ')'; else { delete GM_MORE[btn.dataset.k]; btn.remove(); }
}
(function gmAutoMore() {
  if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) return; // the button still works by tap
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) gmShowMore(e.target); }), { rootMargin: '400px 0px' });
  const watch = root => root.querySelectorAll && root.querySelectorAll('.gm-more').forEach(b => io.observe(b));
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.classList.contains('gm-more')) io.observe(n); else watch(n); } })))
    .observe(document.documentElement, { childList: true, subtree: true });
})();

// Piece photos are shrunk in the browser before upload (بشار 2026-11-20): phone photos were landing at 0.6–4.5 MB
// each and the 40px list thumbnails downloaded the full file. Longest side 1200px, JPEG 80% ≈ 120–250 KB.
// Never fails an upload: anything the browser can't decode (e.g. HEIC on Chrome) goes up unchanged.
async function gmShrinkPhoto(file, maxSide = 1200, quality = 0.8) {
  try {
    if (!(file instanceof Blob) || !/^image\/(jpeg|png|webp|bmp)$/i.test(file.type || '')) return file;
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 300 * 1024) { bmp.close && bmp.close(); return file; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // PNG transparency → white, not black
    ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (e) { return file; }
}
// One choke point for every page that uploads to piece-photos (add piece, edit, sale, repairs, transfers, diamonds, camera).
// ponytail: the object path keeps the page's own extension (.png/.heic…) while the body is JPEG; storage serves it
// as image/jpeg because contentType is set. Upgrade path: build the path from the returned file's name.
(function gmWrapPhotoUploads() {
  const st = goldmindClient.storage, from = st.from.bind(st);
  st.from = function (bucket) {
    const api = from(bucket);
    if (bucket !== 'piece-photos') return api;
    const upload = api.upload.bind(api);
    // a photo's path is never reused (upsert: false, a new name on every change), so devices may keep it a year:
    // the old one-hour default re-downloaded every photo each hour and used up Supabase's free cached-egress quota
    api.upload = async (path, body, opts) => {
      const small = await gmShrinkPhoto(body);
      return upload(path, small, Object.assign({ cacheControl: '31536000' }, opts, small !== body ? { contentType: 'image/jpeg' } : {}));
    };
    return api;
  };
})();

// Mobile app (Capacitor WebView) background/foreground fix: Supabase's
// built-in auto-refresh relies on a JS timer scheduled ahead of the access
// token's expiry, but mobile OSes throttle/suspend JS timers while the app
// is backgrounded to save battery. That scheduled refresh can be missed
// entirely, so the token is already expired by the time the person reopens
// the app — and with nothing re-checking it on resume, every page's
// requireGoldMindSession() then reads that as "no session" and bounces to
// the login screen, even though the person never actually signed out. This
// is the officially recommended fix for Supabase in WebView/React-Native-
// style apps: explicitly re-verify/refresh right when the page becomes
// visible again, instead of only relying on the background timer.
document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
        goldmindClient.auth.startAutoRefresh();
        goldmindClient.auth.refreshSession().catch(function () {});
    } else {
        goldmindClient.auth.stopAutoRefresh();
    }
});

// ---- Idle timeout: auto sign-out after 5 minutes with no activity (any account, any device) ----
const GOLDMIND_IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const GOLDMIND_IDLE_KEY = 'goldmind_last_activity';
const GOLDMIND_IDLE_TOUCH_MIN_INTERVAL_MS = 10 * 1000; // don't write on every single click

function goldmindTouchActivity() {
    localStorage.setItem(GOLDMIND_IDLE_KEY, Date.now().toString());
}

// The company's data kept on this device for offline use (gm-data-v1). Dropped on every way out, not only the
// menu's sign-out: idle sign-out, suspension and a fresh login too, so the next person at a shared device
// cannot read it (security scan 2026-12-12, F9). The queue of offline sales not yet sent is kept: it is
// money not yet posted, and it is sent as soon as the device is back online.
function gmDropDataCache() {
    try { localStorage.removeItem('gm_snapshot_at'); } catch (e) { /* ignore */ }
    if (window.caches) return caches.delete(GM_DATA_CACHE).catch(function () {});
    return Promise.resolve();
}

// Returns true if the session was idle too long and has now been signed out.
async function goldmindEnforceIdleTimeout() {
    const last = parseInt(localStorage.getItem(GOLDMIND_IDLE_KEY), 10);
    if (last && (Date.now() - last) > GOLDMIND_IDLE_TIMEOUT_MS) {
        GOLDMIND_STORE_ID = null;
        GOLDMIND_STAFF_ID = null;
        localStorage.removeItem(GOLDMIND_IDLE_KEY);
        await gmDropDataCache();
        try { await goldmindClient.auth.signOut({ scope: 'local' }); } catch (e) {} // this device only
        if (!window.location.pathname.endsWith('login-entry-ar.html')) {
            window.location.href = 'login-entry-ar.html?idle=1';
        }
        return true;
    }
    goldmindTouchActivity();
    return false;
}

// Keep the activity timestamp fresh while a page is actually being used,
// throttled so it's not writing to localStorage on every keystroke/click.
(function () {
    let lastTouch = 0;
    function throttledTouch() {
        const now = Date.now();
        // Only inside the app (a company is open). Typing on the login screen
        // used to refresh this and let a days-old session walk straight back in.
        if (GOLDMIND_STORE_ID && now - lastTouch > GOLDMIND_IDLE_TOUCH_MIN_INTERVAL_MS) {
            lastTouch = now;
            goldmindTouchActivity();
        }
    }
    ['click', 'keydown', 'touchstart', 'scroll', 'mousemove', 'wheel', 'input'].forEach(function (evt) {
        window.addEventListener(evt, throttledTouch, { passive: true });
    });
    // Also catch a tab left open and idle with no interaction at all —
    // checked periodically so it doesn't need a page navigation to trigger.
    setInterval(function () {
        if (GOLDMIND_STORE_ID) goldmindEnforceIdleTimeout();
    }, 20 * 1000);
    // coming back to a tab / the app after a while: check straight away
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && GOLDMIND_STORE_ID) goldmindEnforceIdleTimeout();
    });
})();

// Redirect to the login entry screen if there's no active session.
// Also resolves GOLDMIND_STORE_ID/GOLDMIND_STAFF_ID to the current user's
// active branch. If the account belongs to more than one branch and none is
// remembered yet, redirects to the branch picker instead (unless already there).
// Call this at the top of any page that requires a logged-in user.
// The saved login, read straight from the device (used when there's no internet,
// so an expired token can't be refreshed but the person is still signed in).
function gmStoredSession() {
    try {
        const raw = localStorage.getItem('sb-' + GOLDMIND_SUPABASE_URL.split('//')[1].split('.')[0] + '-auth-token');
        const s = raw && JSON.parse(raw);
        return s && s.user ? s : null;
    } catch (e) { return null; }
}

// Starting a new login: drop whatever login this browser still holds (this
// device only — other devices stay signed in) and forget the last company, so
// the code/password is really required and the company is picked again.
async function gmStartFreshLogin() {
    try { await goldmindClient.auth.signOut({ scope: 'local' }); } catch (e) {}
    ['goldmind_active_store', 'gm_membership', GOLDMIND_IDLE_KEY].forEach(function (k) { localStorage.removeItem(k); });
    await gmDropDataCache();
    GOLDMIND_STORE_ID = null; GOLDMIND_STAFF_ID = null;
}

// ---- Two-step login (password sign-ins only) ----
// The server refuses data to a password session until its emailed code is entered
// (gm_session_ok); this sends the person to the code page instead of showing empty screens.
function gmJwtClaims(session) {
    try { return JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return {}; }
}
async function gmTwoFactorNeeded(session) {
    if (!session || !session.access_token) return false;
    const c = gmJwtClaims(session);
    const methods = Array.isArray(c.amr) ? c.amr.map(a => a && a.method) : [];
    if (!methods.length || methods.some(m => m !== 'password')) return false; // fingerprint / email code
    if (String(c.email || '').toLowerCase().endsWith('@staff.goldmind.app')) return false; // username-only accounts
    const key = 'gm_2fa_ok_' + c.session_id;
    try { if (sessionStorage.getItem(key) === '1') return false; } catch (e) { /* ignore */ }
    const { data, error } = await goldmindClient.rpc('gm_session_ok');
    if (error) return false; // can't tell: the server still guards the data
    if (data) { try { sessionStorage.setItem(key, '1'); } catch (e) { /* ignore */ } }
    return !data;
}
function gmGoTwoFactor(next) {
    const here = next || ((location.pathname.split('/').pop() || 'index-ar.html') + location.search);
    location.replace('login-2fa-ar.html?next=' + encodeURIComponent(here));
}

// ---- Display preferences follow the account (Bashar 2026-11-17) ----
// Theme, side-menu size and favourites, and the home quick-access buttons are kept in
// user_profiles.home_prefs, so a phone, another computer, or the Windows app (which forgets
// local storage when it closes) all show the same. Local storage stays the fast copy.
function gmPrefKeys() {
    const sid = window.GOLDMIND_STAFF_ID || 'default'; // same key the home page uses
    return {
        theme: 'goldmind_theme', nav_mini: 'gm_nav_mini', nav_favs: 'gm_nav_favs',
        quick: 'goldmind_quick_actions_' + sid, mquick: 'goldmind_mobile_quick_actions_v4_' + sid,
    };
}
const GM_JSON_PREFS = ['nav_favs', 'quick', 'mquick'];
function gmLocalPref(name) {
    try {
        const raw = localStorage.getItem(gmPrefKeys()[name]);
        if (raw === null) return undefined;
        return GM_JSON_PREFS.includes(name) ? JSON.parse(raw) : raw;
    } catch (e) { return undefined; }
}
let gmPrefPending = {}, gmPrefTimer = null;
// Call after the user changes one of the preferences above.
function gmSaveAccountPref(name) {
    const v = gmLocalPref(name);
    if (v === undefined) return;
    gmPrefPending[name] = v;
    clearTimeout(gmPrefTimer);
    gmPrefTimer = setTimeout(function () {
        const p = gmPrefPending; gmPrefPending = {};
        goldmindClient.rpc('gm_merge_home_prefs', { p: p }).then(function (r) {
            if (r && r.error) console.warn('prefs not saved', r.error.message);
        });
    }, 500);
}
// The account's copy wins; preferences the account doesn't have yet are sent up from this device.
function gmPullAccountPrefs(hp) {
    hp = hp || {};
    const keys = gmPrefKeys(), seed = {};
    let changed = false;
    Object.keys(keys).forEach(function (name) {
        const local = gmLocalPref(name);
        if (!(name in hp)) { if (local !== undefined) seed[name] = local; return; }
        const v = hp[name];
        if (JSON.stringify(v) === JSON.stringify(local)) return;
        try { localStorage.setItem(keys[name], GM_JSON_PREFS.includes(name) ? JSON.stringify(v) : String(v)); } catch (e) { return; }
        changed = true;
        if (name === 'theme' && typeof goldmindApplyTheme === 'function') goldmindApplyTheme(String(v));
        if (name === 'nav_mini') document.documentElement.classList.toggle('gm-mini', v === '1');
    });
    if (Object.keys(seed).length) goldmindClient.rpc('gm_merge_home_prefs', { p: seed }).then(function () {});
    if (changed) window.dispatchEvent(new CustomEvent('gm-prefs-pulled'));
}

// «إيقاف مؤقت» (بشار 2026-11-18): the management suspended this account in this company
async function gmSuspendedOut() {
    try { ['gm_membership', 'goldmind_active_store'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
    await gmDropDataCache();
    try { await goldmindClient.auth.signOut(); } catch (e) { /* ignore */ }
    window.location.href = 'login-entry-ar.html?suspended=1';
}

async function requireGoldMindSession(redirectTo) {
    let session = null;
    if (navigator.onLine) {
        ({ data: { session } } = await goldmindClient.auth.getSession());
    }
    if (!session && (!navigator.onLine)) session = gmStoredSession();
    if (!session) {
        window.location.href = redirectTo || 'login-entry-ar.html';
        return null;
    }

    const timedOut = await goldmindEnforceIdleTimeout();
    if (timedOut) return null;

    if (navigator.onLine && await gmTwoFactorNeeded(session)) { gmGoTwoFactor(); return null; }
    gmScheduleSnapshot();

    // Mandatory privacy-policy acceptance gate — applies to every user (owner
    // or staff), regardless of how they signed up. Skipped only on the gate
    // page itself to avoid a redirect loop.
    if (navigator.onLine && !window.location.pathname.endsWith('privacy-accept-ar.html')) {
        const { data: profile } = await goldmindClient.from('user_profiles').select('privacy_accepted_at, home_prefs').eq('id', session.user.id).maybeSingle();
        gmPullAccountPrefs(profile && profile.home_prefs);
        if (!profile || !profile.privacy_accepted_at) {
            const here = window.location.pathname.split('/').pop() || 'index-ar.html';
            window.location.href = 'privacy-accept-ar.html?return=' + encodeURIComponent(here);
            return null;
        }
    }

    if (!GOLDMIND_STORE_ID && !navigator.onLine) {
        // offline: reuse the branch this device was last signed into
        try {
            const m = JSON.parse(localStorage.getItem('gm_membership') || 'null');
            if (m && m.user === session.user.id) { GOLDMIND_STORE_ID = m.store; GOLDMIND_STAFF_ID = m.staff; }
        } catch (e) { /* ignore */ }
    }
    if (!GOLDMIND_STORE_ID) {
        const { data: allRows } = await goldmindClient
            .from('staff')
            .select('id, store_id, suspended_at')
            .eq('user_id', session.user.id);
        // a suspended membership (إيقاف مؤقت) cannot be used; only suspended ones → tell them and sign out
        const memberships = (allRows || []).filter(m => !m.suspended_at);
        if (allRows && allRows.length && !memberships.length) { await gmSuspendedOut(); return null; }

        if (memberships && memberships.length === 1) {
            GOLDMIND_STORE_ID = memberships[0].store_id;
            GOLDMIND_STAFF_ID = memberships[0].id;
        } else if (memberships && memberships.length > 1) {
            const saved = localStorage.getItem('goldmind_active_store');
            const match = saved && memberships.find(m => m.store_id === saved);
            if (match) {
                GOLDMIND_STORE_ID = match.store_id;
                GOLDMIND_STAFF_ID = match.id;
            } else if (!window.location.pathname.endsWith('switch-branch-ar.html')) {
                window.location.href = 'switch-branch-ar.html';
                return null;
            }
        }
    }
    // suspended after the company was chosen (or remembered on this device)
    if (navigator.onLine && GOLDMIND_STAFF_ID) {
        const { data: mine } = await goldmindClient.from('staff').select('suspended_at').eq('id', GOLDMIND_STAFF_ID).maybeSingle();
        if (mine && mine.suspended_at) { await gmSuspendedOut(); return null; }
    }
    if (GOLDMIND_STORE_ID && GOLDMIND_STAFF_ID) {
        try { localStorage.setItem('gm_membership', JSON.stringify({ user: session.user.id, store: GOLDMIND_STORE_ID, staff: GOLDMIND_STAFF_ID })); } catch (e) { /* ignore */ }
        gmStartHeartbeat();
        gmLoadAssistant();
    }
    return session;
}

// In-app support assistant (gm-assistant.js): only for a signed-in company
// user, online, and not on print / receipt / label pages.
function gmLoadAssistant() {
    const page = (location.pathname.split('/').pop() || '');
    if (!navigator.onLine || window.__gmAssistant || /print|receipt|label|certificate|privacy|switch-branch|login|zebra/.test(page)) return;
    const s = document.createElement('script');
    s.src = 'gm-assistant.js?v=4';
    s.defer = true;
    document.head.appendChild(s);
}

// "Who is online" for the owner's home screen: while a page is open and
// visible, tell the server this staff member is here (about once a minute).
function gmStartHeartbeat() {
    if (window.__gmHeartbeat || !GOLDMIND_STORE_ID) return;
    const beat = function () {
        if (document.hidden || !navigator.onLine || !GOLDMIND_STORE_ID) return;
        const page = (window.location.pathname.split('/').pop() || 'index-ar.html');
        goldmindClient.rpc('staff_heartbeat', { p_store: GOLDMIND_STORE_ID, p_page: page }).then(function () {}, function () {});
    };
    window.__gmHeartbeat = setInterval(beat, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) beat(); });
    beat();
}

// Set the active branch for this account and reload into it.
function goldMindSetActiveStore(storeId) {
    localStorage.setItem('goldmind_active_store', storeId);
    // per-company display caches: don't flash the previous company's name,
    // logo or currency after switching
    ['goldmind_store_name', 'goldmind_store_logo', 'goldmind_currency_code'].forEach(function (k) {
        try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
    });
    GOLDMIND_STORE_ID = storeId;
    GOLDMIND_STAFF_ID = null;
    window.location.href = 'index-ar.html';
}

// The server returns at most 1000 rows per request: read every page. makeQuery() must build a fresh,
// stably ordered query each time.
// Branches of the current store's organization (multi-branch 2.1): [{id, name, can_open_invoices}].
// Customers, their debts and deposits are shared across these branches. Before the org_branches
// migration (or offline) it is just the current store, so every screen keeps its old behaviour.
var __gmOrgBranches = null;
async function gmOrgBranches() {
  if (__gmOrgBranches && __gmOrgBranches.sid === GOLDMIND_STORE_ID) return __gmOrgBranches.rows;
  var rows = null;
  try {
    var r = await goldmindClient.rpc('org_branches', { sid: GOLDMIND_STORE_ID });
    if (!r.error && Array.isArray(r.data) && r.data.length) rows = r.data;
  } catch (e) { /* offline: fall back below */ }
  rows = rows || [{ id: GOLDMIND_STORE_ID, name: '', can_open_invoices: true }];
  __gmOrgBranches = { sid: GOLDMIND_STORE_ID, rows: rows };
  return rows;
}
async function gmOrgStoreIds() { return (await gmOrgBranches()).map(function (b) { return b.id; }); }

// Multi-branch 3.1: the branches a report may cover for this user — this branch, plus every branch
// of the organization where the user's own staff row is owner or has `perm`, in the same currency
// (so totals add up). RLS still decides what each query returns.
async function gmReportBranches(perm) {
  var branches = await gmOrgBranches();
  var here = branches.filter(function (b) { return b.id === GOLDMIND_STORE_ID; });
  if (!here.length) here = [{ id: GOLDMIND_STORE_ID, name: '' }];
  if (branches.length < 2) return here;
  try {
    var sess = (await goldmindClient.auth.getSession()).data.session;
    var ids = branches.map(function (b) { return b.id; });
    var res = await Promise.all([
      goldmindClient.from('staff').select('store_id, role, permissions').eq('user_id', sess.user.id).in('store_id', ids),
      goldmindClient.from('stores').select('id, currency').in('id', ids)]);
    var cur = {}; (res[1].data || []).forEach(function (s) { cur[s.id] = String(s.currency || '').toUpperCase(); });
    var ok = {}; (res[0].data || []).forEach(function (r) { if (r.role === 'owner' || (r.permissions && r.permissions[perm] === true)) ok[r.store_id] = true; });
    return branches.filter(function (b) { return b.id === GOLDMIND_STORE_ID || (ok[b.id] && cur[b.id] === cur[GOLDMIND_STORE_ID]); });
  } catch (e) { return here; }
}

// Puts a «الفرع» select at the start of `host` when the user may see more than one branch.
// Returns { ids(), label(), multi() }; onChange() runs after the user picks another scope.
// The choice is kept in the URL (?branch=all|<id>) so print and refresh keep it.
async function gmBranchScope(host, perm, onChange) {
  var list = await gmReportBranches(perm);
  var pick = new URLSearchParams(location.search).get('branch') || GOLDMIND_STORE_ID;
  if (pick !== 'all' && !list.some(function (b) { return b.id === pick; })) pick = GOLDMIND_STORE_ID;
  var nameOf = function (id) { var b = list.find(function (x) { return x.id === id; }); return (b && b.name) || 'هذا الفرع'; };
  var api = {
    ids: function () { return pick === 'all' ? list.map(function (b) { return b.id; }) : [pick]; },
    multi: function () { return pick === 'all' && list.length > 1; },
    label: function () { return pick === 'all' ? 'كل الفروع' : nameOf(pick); },
    nameOf: nameOf
  };
  if (list.length < 2 || !host) return api;
  var wrap = document.createElement('label');
  wrap.className = 'gm-branch-scope block mb-3';
  wrap.innerHTML = '<span class="block text-[10.5px] font-semibold mb-1">الفرع</span>';
  var sel = document.createElement('select');
  sel.id = 'gm-branch-scope';
  sel.className = 'w-full h-10 border rounded-lg px-2 text-[12.5px]';
  sel.innerHTML = '<option value="all">كل الفروع</option>' + list.map(function (b) {
    return '<option value="' + b.id + '">' + gmEscapeHtml(b.name || 'فرع') + (b.id === GOLDMIND_STORE_ID ? ' (هذا الفرع)' : '') + '</option>';
  }).join('');
  sel.value = pick;
  sel.addEventListener('change', function () {
    pick = sel.value;
    var u = new URL(location.href);
    if (pick === GOLDMIND_STORE_ID) u.searchParams.delete('branch'); else u.searchParams.set('branch', pick);
    history.replaceState(null, '', u);
    if (onChange) onChange();
  });
  wrap.appendChild(sel);
  host.insertBefore(wrap, host.firstChild);
  return api;
}

// Customer money RPCs take p_store (the branch taking the money) since migration 20261019010000.
// Before it runs the old signature has no p_store: retry once without it.
async function gmCustomerRpc(name, args) {
  var r = await goldmindClient.rpc(name, Object.assign({}, args, { p_store: GOLDMIND_STORE_ID }));
  if (r.error && (r.error.code === 'PGRST202' || /p_store/.test(r.error.message || ''))) r = await goldmindClient.rpc(name, args);
  return r;
}

// Invoice attachments are in a private storage folder: a saved link (…/object/public/invoice-attachments/<path>)
// is turned into a signed link valid for one hour. Other links are returned unchanged.
async function gmPrivateFileUrls(urls) {
    const list = Array.isArray(urls) ? urls : [];
    const MARK = '/object/public/invoice-attachments/';
    const paths = list.map(u => { const i = String(u || '').indexOf(MARK); return i < 0 ? null : decodeURIComponent(String(u).slice(i + MARK.length).split('?')[0]); });
    const want = paths.filter(Boolean);
    if (!want.length) return list;
    try {
        const { data, error } = await goldmindClient.storage.from('invoice-attachments').createSignedUrls(want, 3600);
        if (error || !data) return list;
        const byPath = {}; data.forEach(d => { if (d && d.signedUrl) byPath[d.path] = d.signedUrl; });
        return list.map((u, i) => (paths[i] && byPath[paths[i]]) || u);
    } catch (e) { return list; }
}

async function gmFetchAllRows(makeQuery) {
  var all = [];
  for (var from = 0; ; from += 1000) {
    var r = await makeQuery().range(from, from + 999);
    if (r.error) return { data: all, error: r.error };
    all = all.concat(r.data || []);
    if (!r.data || r.data.length < 1000) return { data: all, error: null };
  }
}

// Legal identity (logo, TRN, legal name, registration, emirate, Peppol) belongs to the
// organization (multi-branch plan 1.3). Wrap a stores query; store_legal() is laid on top,
// branch name/address/phone stay the branch's. If the call fails the branch row is returned as-is.
const GM_LEGAL_FIELDS = ['legal_name', 'tax_number', 'country', 'logo_url', 'commercial_registration_number',
    'legal_registration_id_type', 'emirate_code', 'peppol_endpoint_id'];
async function gmStoreWithLegal(query) {
    const [res, legal] = await Promise.all([query,
        goldmindClient.rpc('store_legal', { p_store_id: GOLDMIND_STORE_ID }).then(r => r, () => ({}))]);
    const row = legal && Array.isArray(legal.data) ? legal.data[0] : null;
    if (res && res.data && row) GM_LEGAL_FIELDS.forEach(k => { if (row[k] != null) res.data[k] = row[k]; });
    return res;
}

// Name shown in the company list and at the top of the screen; invoices keep stores.name.
// "M B 459  W" and "MB459W" are the same sticker: spaces and letter case don't count.
function gmBarcodeKey(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
function gmTidyBarcode(s) { return String(s || '').trim().replace(/\s+/g, ' '); }
// Another piece already using this barcode (ignoring spaces/case), or null.
async function gmBarcodeTaken(barcode, exceptId) {
  const key = gmBarcodeKey(barcode);
  if (!key) return null;
  const pattern = '%' + key.split('').map(c => c.replace(/[%_\\]/g, '\\$&')).join('%') + '%';
  const { data } = await goldmindClient.from('pieces').select('id, barcode, status').ilike('barcode', pattern).limit(50);
  return (data || []).find(p => p.id !== exceptId && gmBarcodeKey(p.barcode) === key) || null;
}

// Reads a photographed trader invoice (edge function extract-invoice-ocr, Gemini). Shrinks the photo
// first (phone photos are several MB). Resolves with the extracted fields; throws an Arabic message.
async function gmReadInvoicePhoto(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      // 1200px is plenty to read invoice rows; bigger photos hit the edge function's resource limit (HTTP 546).
      const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذّر فتح الصورة.')); };
    img.src = url;
  });
  const { data, error } = await goldmindClient.functions.invoke('extract-invoice-ocr', {
    body: { image_base64: dataUrl.split(',')[1], mime_type: 'image/jpeg' }
  });
  let code = data && data.error;
  if (error && !code) { try { code = (await error.context.json()).error; } catch (e) { code = navigator.onLine === false ? 'NETWORK' : 'NO_RESPONSE'; } }
  if (code || !data || !data.extracted) {
    const why = { SERVER_NOT_CONFIGURED: 'خدمة قراءة الفواتير غير مفعّلة على الخادم.', NOT_SIGNED_IN: 'سجّل الدخول من جديد ثم أعد المحاولة.',
      NO_MODEL_AVAILABLE: 'خدمة القراءة غير متاحة حالياً.', NETWORK: 'لا يوجد اتصال بالإنترنت.',
      NO_RESPONSE: 'الخدمة ما ردّت على الطلب (غالباً الصورة كبيرة أو الخدمة مشغولة). جرّب صورة أقل حجماً أو أعد المحاولة.' }[code];
    throw new Error((why || 'تعذّرت قراءة الفاتورة.') + ' املأ الحقول يدوياً.');
  }
  return data.extracted;
}

function gmShownName(store) {
    return (store && String(store.display_name || '').trim()) || (store && store.name) || '';
}

// Checks the store's subscription status (computed live server-side, no
// background job needed -- safe even if the free-tier project was paused).
// Call after requireGoldMindSession() on pages that should be locked once a
// subscription has expired. Owners/platform admins are never redirected so
// they can always reach subscription-ar.html to renew; everyone else gets
// sent there with a message. Returns the status string either way.
async function goldMindSubscriptionGuard() {
    if (!GOLDMIND_STORE_ID) return null;
    const { data: status } = await goldmindClient.rpc('get_subscription_status', { p_store_id: GOLDMIND_STORE_ID });
    if (status === 'expired' || status === 'canceled') {
        const { data: me } = await goldmindClient
            .from('staff').select('role').eq('id', GOLDMIND_STAFF_ID).maybeSingle();
        const isOwner = me && me.role === 'owner';
        if (!isOwner && !window.location.pathname.endsWith('subscription-ar.html')) {
            window.location.href = 'subscription-ar.html?locked=1';
            return status;
        }
    }
    return status;
}

// Sign the user out and send them back to the login screen.
// Confirms first since it's a destructive/navigational action.
// Pass a redirectTo (e.g. 'admin-login-ar.html') for pages that live outside
// the normal company/staff flow, so sign-out lands back on the right entry point.
async function goldMindSignOut(redirectTo) {
    if (!confirm('هل تريد تسجيل الخروج؟')) return;
    GOLDMIND_STORE_ID = null;
    GOLDMIND_STAFF_ID = null;
    localStorage.removeItem(GOLDMIND_IDLE_KEY);
    localStorage.removeItem('gm_membership');
    await gmDropDataCache();
    await goldmindClient.auth.signOut();
    window.location.href = redirectTo || 'login-entry-ar.html';
}

// ---- Offline sales: queue on the device, post automatically when back online ----
// Each queued sale carries a client_ref; post_sale_invoice ignores a repeat of
// the same ref, so a retry after a dropped connection can never double-post.
// The queue lives in localStorage (read synchronously everywhere) and every change is copied to
// IndexedDB too: if the browser / Android WebView clears localStorage, the unsent sales come back
// from there on the next page load (gmRestoreQueue). Storage is asked to be "persistent" so the
// device does not evict it.
const GM_QUEUE_KEY = 'gm_offline_sales';
function gmIdb() {
    return new Promise(function (ok, no) {
        if (!window.indexedDB) return no(new Error('no indexedDB'));
        const r = indexedDB.open('goldmind-offline', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { no(r.error); };
    });
}
function gmIdbPut(key, val) {
    return gmIdb().then(function (db) { return new Promise(function (ok) { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(val, key); tx.oncomplete = function () { db.close(); ok(); }; tx.onerror = function () { db.close(); ok(); }; }); }).catch(function () {});
}
function gmIdbGet(key) {
    return gmIdb().then(function (db) { return new Promise(function (ok) { const g = db.transaction('kv').objectStore('kv').get(key); g.onsuccess = function () { db.close(); ok(g.result); }; g.onerror = function () { db.close(); ok(undefined); }; }); }).catch(function () { return undefined; });
}
async function gmRestoreQueue() {
    if (gmQueue().length) return;
    const saved = await gmIdbGet(GM_QUEUE_KEY);
    if (Array.isArray(saved) && saved.length && !gmQueue().length) {
        localStorage.setItem(GM_QUEUE_KEY, JSON.stringify(saved));
        gmRenderOfflineBadge();
    }
}
const GM_SNAPSHOT_TABLES = {
    pieces: 'status=eq.available',
    customers: '',
    diamond_pieces: 'status=eq.available',
    gold_stock_lots: 'weight_grams_remaining=gt.0',
    gold_prices: ''
};

function gmQueue() { try { return JSON.parse(localStorage.getItem(GM_QUEUE_KEY)) || []; } catch (e) { return []; } }
function gmSaveQueue(q) {
    try { localStorage.setItem(GM_QUEUE_KEY, JSON.stringify(q)); } catch (e) { /* full: IndexedDB below still keeps it */ }
    gmIdbPut(GM_QUEUE_KEY, q);
    gmRenderOfflineBadge();
}
// Change one queued sale (found by its client_ref) on a fresh read of the queue,
// so a sale saved while a sync is running is never overwritten.
function gmUpdateQueued(ref, fn) {
    const q = gmQueue();
    const i = q.findIndex(function (x) { return x.payload.client_ref === ref; });
    if (i === -1) return;
    const out = fn(q[i]);
    if (out === null) q.splice(i, 1); else q[i] = out || q[i];
    gmSaveQueue(q);
}

function gmFriendlyError(msg) {
    msg = String(msg || '');
    if (msg.indexOf('LOW_PRICE:') === 0) return 'يوجد سطر سعره أقل من نصف قيمة الذهب:' + msg.slice(10);
    const map = { INSUFFICIENT_STOCK: 'رصيد الجملة لا يكفي لهذا الوزن', LOT_NOT_FOUND: 'رصيد الجملة غير موجود', NOT_A_POOLED_LOT: 'رصيد الجملة ليس من نوع المصنعية المجمّعة', NOT_AUTHORIZED: 'ليست لديك صلاحية على هذا المحل', INVALID_AMOUNT: 'كمية غير صحيحة' };
    for (const k in map) if (msg.indexOf(k) !== -1) return map[k];
    return msg;
}
// Server busy / paused / login expired: try again later instead of giving up.
function gmIsRetryable(error) {
    return gmIsNetworkError(error) || /JWT|expired|5\d\d|timeout|Service Unavailable|Bad Gateway/i.test(String(error && (error.message || error.code || '')));
}

// Keep the device's offline copy fresh from whatever page is open (once per 30 minutes, when idle).
let gmSnapScheduled = false;
function gmScheduleSnapshot() {
    if (gmSnapScheduled || !navigator.onLine) return;
    gmSnapScheduled = true;
    setTimeout(function () {
        if (!GOLDMIND_STORE_ID || Date.now() - Number(localStorage.getItem('gm_snapshot_at') || 0) < 30 * 60 * 1000) return;
        (window.requestIdleCallback || setTimeout)(function () { gmRefreshSnapshots().catch(function () {}); });
    }, 4000);
}
// Downloads the tables the sale screen searches, so it keeps working offline.
async function gmRefreshSnapshots() {
    if (!navigator.onLine || !GOLDMIND_STORE_ID || !window.caches) return;
    const cache = await caches.open(GM_DATA_CACHE);
    for (const table of Object.keys(GM_SNAPSHOT_TABLES)) {
        let rows = [], from = 0;
        for (;;) {
            let q = goldmindClient.from(table).select('*').eq('store_id', GOLDMIND_STORE_ID).range(from, from + 999);
            const f = GM_SNAPSHOT_TABLES[table];
            if (f) { const [col, expr] = f.split('='); const [op, val] = [expr.slice(0, expr.indexOf('.')), expr.slice(expr.indexOf('.') + 1)]; q = q.filter(col, op, val); }
            const { data, error } = await q;
            if (error) return;
            rows = rows.concat(data || []);
            if (!data || data.length < 1000) break;
            from += 1000;
        }
        await cache.put(GM_SNAPSHOT_URL + table, new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } }));
    }
    localStorage.setItem('gm_snapshot_at', String(Date.now()));
}

async function gmEditSnapshot(table, fn) {
    if (!window.caches) return;
    const cache = await caches.open(GM_DATA_CACHE);
    const res = await cache.match(GM_SNAPSHOT_URL + table);
    if (!res) return;
    const rows = fn(await res.json());
    await cache.put(GM_SNAPSHOT_URL + table, new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } }));
    // exact-URL copies of old searches could still show a sold piece: drop them
    const keys = await cache.keys();
    await Promise.all(keys.filter(function (k) { return k.url.indexOf('/rest/v1/' + table + '?') !== -1; }).map(function (k) { return cache.delete(k); }));
}

// Same checks the server does, done on the device before queueing offline.
async function gmLocalLowPriceLines(payload) {
    if (!window.caches) return [];
    const res = await (await caches.open(GM_DATA_CACHE)).match(GM_SNAPSHOT_URL + 'gold_prices');
    if (!res) return [];
    const gp = {}; (await res.json()).forEach(function (r) { gp[r.karat] = Number(r.price_per_gram); });
    const snap = await (await caches.open(GM_DATA_CACHE)).match(GM_SNAPSHOT_URL + 'pieces');
    const pieces = {}; (snap ? await snap.json() : []).forEach(function (r) { pieces[r.id] = r; });
    return payload.items.filter(function (it) {
        const pc = it.piece_id && pieces[it.piece_id];
        const karat = pc ? pc.karat : it.karat;
        const w = Number(pc ? (pc.accounting_weight_grams != null ? pc.accounting_weight_grams : pc.weight_grams) : (it.accounting_weight || it.weight || 0));
        return karat && gp[karat] && w > 0 && Number(it.price) < gp[karat] * w * 0.5;
    }).map(function (it) { return '\n• ' + (it.barcode || it.description || it.karat + 'K') + ': ' + it.price; });
}

// What the signed-in staff member may see (owner: everything). Used to keep employees to today's
// operations (unless 'view_past_days'), away from wholesale traders (unless 'view_traders') and away
// from profit figures (unless 'view_profit_report'). The daily cash box always shows every row.
let gmScopeCache = null;
async function gmStaffScope() {
    if (gmScopeCache) return gmScopeCache;
    if (!GOLDMIND_STAFF_ID) await requireGoldMindSession();
    if (!GOLDMIND_STAFF_ID) return { owner: false, pastDays: false, pastCash: false, backdate: false, traders: false, profit: false }; // not cached: no session yet
    const { data: me } = await goldmindClient.from('staff').select('role, permissions').eq('id', GOLDMIND_STAFF_ID).maybeSingle();
    const owner = !!(me && me.role === 'owner'), has = function (k) { return owner || !!(me && me.permissions && me.permissions[k] === true); };
    gmScopeCache = { owner: owner, pastDays: has('view_past_days'), pastCash: has('view_past_cashbox'), backdate: has('backdate_entries'), traders: has('view_traders'), profit: has('view_profit_report'), audit: has('audit_invoices') };
    return gmScopeCache;
}
// start of today in the shop's display time zone, as an ISO instant
function gmTodayStartISO() {
    const tz = typeof gmGetDisplayTimeZone === 'function' ? gmGetDisplayTimeZone() : undefined;
    const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const p = ymd.split('-').map(Number), guess = Date.UTC(p[0], p[1] - 1, p[2]);
    const off = function (t) { const d = new Date(t), parts = {}; new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).forEach(function (x) { parts[x.type] = x.value; }); return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second) - Math.floor(t / 1000) * 1000; };
    return new Date(guess - off(guess - off(guess))).toISOString();
}

// «البائع» on sale screens: the owner and staff with 'set_seller' pick who the sale counts for
// (default: themselves). The choice goes to the server as x-gm-seller (gmFetch); the invoices trigger
// re-checks it. Others see nothing and the sale counts for them. host: an empty element on the page.
window.gmSeller = null;
async function gmSellerPicker(host, opts) {
    opts = opts || {};
    window.gmSeller = null;
    if (!host || !GOLDMIND_STAFF_ID) return null;
    const { data: me } = await goldmindClient.from('staff').select('role, permissions').eq('id', GOLDMIND_STAFF_ID).maybeSingle();
    const can = me && (me.role === 'owner' || (me.permissions && me.permissions.set_seller === true));
    if (!can) { host.classList.add('hidden'); return null; }
    const { data: list } = await goldmindClient.from('staff').select('id, full_name, user_id').eq('store_id', GOLDMIND_STORE_ID).order('full_name');
    const rows = (list || []).filter(function (s) { return s.full_name; });
    if (rows.length < 2) { host.classList.add('hidden'); return null; }
    const current = opts.value || GOLDMIND_STAFF_ID;
    host.innerHTML = '<label class="gm-seller"><span class="material-symbols-outlined" aria-hidden="true">badge</span><span>البائع</span>'
        + '<select aria-label="البائع">' + rows.map(function (s) {
            return '<option value="' + s.id + '"' + (s.id === current ? ' selected' : '') + '>' + gmEscapeHtml(s.full_name) + (s.id === GOLDMIND_STAFF_ID ? ' (أنا)' : (s.user_id ? '' : ' — بدون حساب')) + '</option>';
        }).join('') + '</select></label>';
    const sel = host.querySelector('select');
    const paint = function () {
        const other = sel.value !== GOLDMIND_STAFF_ID;
        if (!opts.onChange) window.gmSeller = other ? sel.value : null;
        host.querySelector('.gm-seller').classList.toggle('gm-seller-other', other);
    };
    sel.addEventListener('change', function () { paint(); if (opts.onChange) opts.onChange(sel.value); });
    paint();
    host.classList.remove('hidden');
    return sel;
}

// Posts a sale (see post_sale_invoice). Online: saved now. Offline: queued.
// Returns {id, invoice_number} | {queued: true} | {error}.
async function gmPostSale(payload, meta) {
    if (navigator.onLine) {
        let { data, error } = await goldmindClient.rpc('post_sale_invoice', { p: payload });
        if (error && String(error.message).indexOf('LOW_PRICE:') === 0) {
            if (!confirm('انتبه: ' + gmFriendlyError(error.message) + '\n\nقد يكون هناك خطأ في العملة أو السعر. هل أنت متأكد أنك تريد المتابعة؟')) {
                return { error: 'لم تُحفظ الفاتورة — راجع الأسعار.' };
            }
            payload.confirm_low_price = true;
            ({ data, error } = await goldmindClient.rpc('post_sale_invoice', { p: payload }));
        }
        if (!error) return data;
        if (!gmIsNetworkError(error)) return { error: gmFriendlyError(error.message) };
    }
    const low = payload.confirm_low_price ? [] : await gmLocalLowPriceLines(payload);
    if (low.length) {
        if (!confirm('انتبه: يوجد سطر سعره أقل من نصف قيمة الذهب:' + low.join('') + '\n\nهل أنت متأكد أنك تريد المتابعة؟')) return { error: 'لم تُحفظ الفاتورة — راجع الأسعار.' };
        payload.confirm_low_price = true;
    }
    payload.sold_at = new Date().toISOString(); // the real time of an offline sale (online sales use server time)
    const q = gmQueue();
    q.push({ payload: payload, meta: meta || {}, queued_at: payload.sold_at, status: 'pending' });
    gmSaveQueue(q);
    // this device must not sell the same piece twice while offline
    const sold = payload.items.map(function (i) { return i.piece_id; }).filter(Boolean);
    const soldD = payload.items.map(function (i) { return i.diamond_piece_id; }).filter(Boolean);
    await gmEditSnapshot('pieces', function (rows) { return rows.filter(function (r) { return sold.indexOf(r.id) === -1; }); });
    await gmEditSnapshot('diamond_pieces', function (rows) { return rows.filter(function (r) { return soldD.indexOf(r.id) === -1; }); });
    await gmEditSnapshot('gold_stock_lots', function (rows) {
        payload.items.forEach(function (i) { if (i.lot_id) rows.forEach(function (r) { if (r.id === i.lot_id) r.weight_grams_remaining = Number(r.weight_grams_remaining) - Number(i.weight || 0); }); });
        return rows;
    });
    return { queued: true };
}

let gmSyncing = false;
async function gmSyncQueue() {
    if (gmSyncing || !navigator.onLine) return;
    if (!gmQueue().some(function (x) { return x.status === 'pending'; })) return;
    // one sync at a time, also across open tabs
    if (navigator.locks) return navigator.locks.request('gm-sale-sync', { ifAvailable: true }, function (lock) { return lock ? gmRunSync() : null; });
    return gmRunSync();
}
async function gmRunSync() {
    gmSyncing = true;
    let posted = 0;
    try {
        const { data: { session } } = await goldmindClient.auth.getSession();
        if (!session) return;
        const refs = gmQueue().filter(function (x) { return x.status === 'pending'; }).map(function (x) { return x.payload.client_ref; });
        for (const ref of refs) {
            const item = gmQueue().find(function (x) { return x.payload.client_ref === ref; });
            if (!item || item.status !== 'pending') continue;
            // the seller chosen when the sale was made offline travels with it (x-gm-seller, see gmFetch)
            const prevSeller = window.gmSeller; window.gmSeller = item.payload.salesperson_id || null;
            let data, error;
            try { ({ data, error } = await goldmindClient.rpc('post_sale_invoice', { p: item.payload })); } finally { window.gmSeller = prevSeller; }
            if (!error) { gmUpdateQueued(ref, function () { return null; }); posted++; continue; }
            if (gmIsRetryable(error)) break;
            gmUpdateQueued(ref, function (x) { x.status = 'failed'; x.error = gmFriendlyError(error.message); return x; });
        }
    } finally {
        gmSyncing = false;
        gmRenderOfflineBadge();
    }
    if (posted) {
        gmToast('تم ترحيل ' + posted + ' فاتورة كانت محفوظة على الجهاز');
        gmRefreshSnapshots().catch(function () {});
    }
}

function gmToast(text) {
    if (window.gmNotify) { window.gmNotify(text); return; } // the shared notifications (gm-nav.js)
    const t = document.createElement('div');
    t.setAttribute('role', 'status');
    t.style.cssText = 'position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:9999;background:#1f2937;color:#fff;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:90vw;text-align:center;';
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 4000);
}

// Small pill: "no internet" / "N sales waiting" / "N sales failed" (tap for details).
function gmRenderOfflineBadge() {
    if (!document.body) return;
    let b = document.getElementById('gm-offline-badge');
    const q = gmQueue();
    const pending = q.filter(function (x) { return x.status === 'pending'; }).length;
    const failed = q.filter(function (x) { return x.status === 'failed'; }).length;
    const offline = !navigator.onLine;
    if (!offline && !pending && !failed) { if (b) b.remove(); return; }
    if (!b) {
        b = document.createElement('button');
        b.id = 'gm-offline-badge';
        b.type = 'button';
        b.className = 'no-print';
        b.onclick = gmShowQueue;
        b.style.cssText = 'position:fixed;left:12px;bottom:84px;z-index:9998;display:flex;align-items:center;gap:6px;padding:8px 12px;border-radius:999px;font-size:12px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.18);border:0;cursor:pointer;';
        document.body.appendChild(b);
    }
    const parts = [];
    if (offline) {
        // how old the device's copy of the stock / customers / prices is
        const at = Number(localStorage.getItem('gm_snapshot_at') || 0);
        parts.push(at ? 'بدون إنترنت — البيانات محدّثة حتى ' + new Date(at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'بدون إنترنت — لا توجد نسخة محفوظة من البيانات');
    }
    if (pending) parts.push(pending + ' فاتورة بانتظار الترحيل');
    if (failed) parts.push(failed + ' لم تُرحَّل');
    b.style.background = failed ? '#FDECEA' : offline ? '#FFF4E0' : '#E6F0FF';
    b.style.color = failed ? '#8A1C12' : offline ? '#7A4B00' : '#1D3F7A';
    b.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true" style="font-size:16px">' + (failed ? 'error' : offline ? 'cloud_off' : 'cloud_upload') + '</span><span></span>';
    b.lastChild.textContent = parts.join(' · ');
    b.setAttribute('aria-label', parts.join('، '));
}

function gmShowQueue() {
    const q = gmQueue();
    if (!q.length) { alert(navigator.onLine ? 'لا توجد فواتير معلّقة.' : 'لا يوجد اتصال بالإنترنت. يمكنك متابعة البيع، وستُرحَّل الفواتير تلقائياً عند عودة الاتصال.'); return; }
    let d = document.getElementById('gm-queue-dialog');
    if (d) d.remove();
    d = document.createElement('dialog');
    d.id = 'gm-queue-dialog';
    d.setAttribute('dir', 'rtl');
    d.style.cssText = 'border:0;border-radius:16px;padding:0;max-width:440px;width:92vw;';
    const esc = function (v) { return typeof gmEscapeHtml === 'function' ? gmEscapeHtml(String(v == null ? '' : v)) : String(v == null ? '' : v); };
    d.innerHTML = '<div style="padding:16px 16px 8px;font-weight:800;font-size:15px">فواتير محفوظة على الجهاز</div>' +
        '<div style="padding:0 16px 8px;font-size:12px;color:#555">ستُرحَّل تلقائياً عند توفر الاتصال بالإنترنت.</div>' +
        q.map(function (x) {
            const total = x.payload.items.reduce(function (s, it) { return s + Number(it.price || 0); }, 0);
            return '<div style="border-top:1px solid #eee;padding:10px 16px;font-size:12.5px">' +
                '<div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(x.meta.customerName || 'زبون') + '</b><span>' + total.toFixed(2) + '</span></div>' +
                '<div style="color:#666">' + new Date(x.queued_at).toLocaleString('ar') + ' · ' + x.payload.items.length + ' قطعة</div>' +
                (x.status === 'failed' ? '<div style="color:#B3261E;margin-top:4px">' + esc(x.error) + '</div>' +
                  '<div style="display:flex;gap:8px;margin-top:6px"><button data-retry="' + esc(x.payload.client_ref) + '" style="padding:6px 10px;border-radius:8px;border:1px solid #ccc;background:#fff">إعادة المحاولة</button>' +
                  '<button data-drop="' + esc(x.payload.client_ref) + '" style="padding:6px 10px;border-radius:8px;border:1px solid #F5C2BC;background:#FDECEA;color:#8A1C12">حذف من الجهاز</button></div>' : '') +
                '</div>';
        }).join('') +
        '<div style="display:flex;gap:8px;padding:12px 16px;border-top:1px solid #eee"><button data-sync style="flex:1;padding:10px;border-radius:10px;border:0;background:#111;color:#fff;font-weight:700">رحّل الآن</button><button data-close style="padding:10px 14px;border-radius:10px;border:1px solid #ccc;background:#fff">إغلاق</button></div>';
    document.body.appendChild(d);
    d.addEventListener('click', async function (e) {
        const t = e.target;
        if (t.dataset.close !== undefined) d.close();
        if (t.dataset.sync !== undefined) { d.close(); await gmSyncQueue(); }
        if (t.dataset.retry !== undefined) {
            const item = gmQueue().find(function (x) { return x.payload.client_ref === t.dataset.retry; });
            if (!item) { d.close(); return; }
            const low = item.error && /أقل من نصف? قيمة الذهب/.test(item.error);
            if (low && !confirm(item.error + '\n\nهل أنت متأكد أنك تريد ترحيلها كما هي؟')) return;
            gmUpdateQueued(t.dataset.retry, function (x) { if (low) x.payload.confirm_low_price = true; x.status = 'pending'; delete x.error; return x; });
            d.close(); await gmSyncQueue();
        }
        if (t.dataset.drop !== undefined && confirm('هل أنت متأكد أنك تريد حذف هذه الفاتورة من الجهاز؟ لن تُحفظ.')) {
            gmUpdateQueued(t.dataset.drop, function () { return null; }); d.close();
        }
    });
    d.showModal();
}

window.addEventListener('online', function () { gmRenderOfflineBadge(); gmSyncQueue(); });
window.addEventListener('offline', gmRenderOfflineBadge);
document.addEventListener('DOMContentLoaded', function () {
    gmRestoreQueue().then(function () { gmRenderOfflineBadge(); setTimeout(gmSyncQueue, 1500); });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) { /* ignore */ }
});
setInterval(gmSyncQueue, 30000);

// Save a finished html2pdf job. In the browser this downloads the file as
// before; inside the Android app (a WebView that ignores browser downloads)
// the PDF is written to the app cache and the system share sheet opens, so
// the user can save it to Files, send it on WhatsApp, print it, etc.
// shareText (optional): share the file itself (e.g. to WhatsApp) with this
// text as its caption. Returns 'shared' when the phone's share sheet opened,
// or 'downloaded' when the browser can't share files (desktop) and the file
// was downloaded instead.
async function gmSavePdf(worker, filename, title, shareText) {
    var P = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.Plugins;
    var safe = String(filename || 'GoldMind.pdf').replace(/[\\/:*?"<>|]+/g, '-');
    if (!/\.pdf$/i.test(safe)) safe += '.pdf';
    if (P && P.Filesystem && P.Share) {
        var dataUri = await worker.outputPdf('datauristring');
        var base64 = dataUri.slice(dataUri.indexOf(',') + 1);
        await P.Filesystem.writeFile({ path: safe, data: base64, directory: 'CACHE' });
        var res = await P.Filesystem.getUri({ path: safe, directory: 'CACHE' });
        var opts = { title: title || safe, url: res.uri, dialogTitle: shareText != null ? 'إرسال الملف' : 'حفظ الملف أو مشاركته' };
        if (shareText != null) opts.text = shareText;
        try { await P.Share.share(opts); } catch (e) {
            // closing the share sheet without picking an app is not a failure
            if (/cancel/i.test(String(e && (e.message || e.code || e)))) return 'cancelled';
            throw e;
        }
        return 'shared';
    }
    if (shareText != null && navigator.canShare) {
        var file = new File([await worker.outputPdf('blob')], safe, { type: 'application/pdf' });
        if (navigator.canShare({ files: [file] })) {
            var data = { files: [file], text: shareText, title: title || safe };
            try { await navigator.share(data); return 'shared'; } catch (e) {
                if (e && e.name === 'AbortError') return 'cancelled';
                if (!(e && e.name === 'NotAllowedError')) throw e;
            }
            // building the PDF took too long for the browser to still count the
            // tap — ask for one more tap to open the share sheet
            return await new Promise(function (resolve) {
                var b = document.createElement('button');
                b.type = 'button';
                b.textContent = 'الملف جاهز — اضغط هنا لإرساله';
                b.style.cssText = 'position:fixed;left:16px;right:16px;bottom:24px;z-index:9999;height:56px;border:0;border-radius:14px;background:#128C7E;color:#fff;font:700 16px system-ui;box-shadow:0 6px 20px rgba(0,0,0,.3)';
                b.onclick = function () { b.remove(); navigator.share(data).then(function () { resolve('shared'); }, function () { resolve('cancelled'); }); };
                document.body.appendChild(b);
            });
        }
    }
    await worker.save(safe);
    return 'downloaded';
}

// wa.me link to a customer's phone (store country code added), or to any chat
function gmWhatsAppUrl(phone, country, text) {
    return 'https://wa.me/' + gmIntlPhone(phone, country) + '?text=' + encodeURIComponent(text || '');
}

// Send a PDF to a customer on WhatsApp: on phones the file itself goes out with
// the welcome/thanks text as its caption; on a computer the PDF is downloaded
// and WhatsApp opens with the text, so the file can be attached.
async function gmWhatsAppPdf(nodes, filename, title, text, phone, country) {
    var r = await gmPdfFromNodes(nodes, filename, title, text);
    if (r === 'downloaded') {
        window.open(gmWhatsAppUrl(phone, country, text), '_blank');
        alert('تم حفظ ملف PDF على الجهاز. أرفقه في محادثة واتساب التي فُتحت.');
    }
    return r;
}

// Printing inside the Android app: the WebView ignores window.print(), so hand
// the page to Android's print service (GMPrintPlugin.java). Browsers keep the
// normal print dialog.
(function () {
    var browserPrint = window.print ? window.print.bind(window) : null;
    window.print = function () {
        var C = window.Capacitor;
        var plugin = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.GMPrint;
        if (!plugin) return browserPrint && browserPrint();
        plugin.print({ name: (document.title || 'GoldMind').trim() }).catch(function () {
            alert('تعذّرت الطباعة. حدّث التطبيق إلى آخر نسخة ثم حاول مرة أخرى.');
        });
    };
})();

// Load a CDN script once (returns when window[globalName] exists).
function gmLoadScript(src, globalName) {
    if (window[globalName]) return Promise.resolve();
    return new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = src;
        s.onload = function () { resolve(); };
        s.onerror = function () { reject(new Error('تعذّر التحميل — تأكد من الاتصال بالإنترنت')); };
        document.head.appendChild(s);
    });
}

// Append a tall canvas to a jsPDF doc, one A4 page per slice (10mm margins).
// Cut a tall canvas into A4 page slices (10mm margins). Cuts go at a "safe"
// line — the bottom of a section, card or table row (breaksPx, canvas pixels) —
// so a table or a number is never sliced in half across two pages.
function gmSliceCanvas(canvas, breaksPx) {
    var pxPerMm = canvas.width / 190;
    var pageH = Math.floor(277 * pxPerMm);
    var breaks = (breaksPx || []).slice().sort(function (a, b) { return a - b; });
    var out = [];
    for (var y = 0; y < canvas.height - 4;) {
        var end = Math.min(y + pageH, canvas.height);
        if (end < canvas.height) {
            var best = 0;
            for (var k = 0; k < breaks.length; k++) {
                if (breaks[k] > y + pageH * 0.3 && breaks[k] <= end) best = breaks[k];
            }
            if (best) end = best;
        }
        var slice = document.createElement('canvas');
        slice.width = canvas.width; slice.height = end - y;
        var ctx = slice.getContext('2d');
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
        out.push(slice);
        y = end;
    }
    return out;
}
// kept for older callers: append a whole canvas as pages
function gmAddCanvasPages(pdf, canvas, firstOnCurrentPage, breaksPx) {
    var pxPerMm = canvas.width / 190;
    gmSliceCanvas(canvas, breaksPx).forEach(function (sl, i) {
        if (!(i === 0 && firstOnCurrentPage)) pdf.addPage();
        pdf.addImage(sl.toDataURL('image/jpeg', 0.95), 'JPEG', 10, 10, 190, sl.height / pxPerMm);
    });
}

// Build an A4 PDF from DOM nodes: each node starts on a new page and long
// nodes continue onto more pages. The nodes are laid out inside a hidden
// iframe that is always 738px wide (A4 width minus margins, plus a little
// room), with the page's own styles copied in. The phone's screen width,
// zoom or scroll position therefore can't shift or cut the page.
// html2canvas (PDF export) draws each word from its own measured box, but in Arabic it loses spaces
// ("دانا ملص" → "داناملص") and puts brackets / colons / Latin codes on the wrong side or on top of
// each other. Giving every word, and the punctuation at its edges, its own <span> makes each box exact.
// Only call it on a copy that is about to be rendered (an onclone document or the PDF iframe).
// Does this browser's canvas mirror "(" when drawing right-to-left? Draw it both
// ways and compare the pixels (checked once).
var gmBracketMirror = null;
function gmCanvasMirrorsBrackets() {
    if (gmBracketMirror !== null) return gmBracketMirror;
    try {
        var c = document.createElement('canvas'); c.width = 40; c.height = 40;
        var x = c.getContext('2d'), draw = function (dir) {
            x.clearRect(0, 0, 40, 40); x.direction = dir; x.textAlign = 'center'; x.font = '32px sans-serif'; x.fillStyle = '#000';
            x.fillText('(', 20, 30); return x.getImageData(0, 0, 40, 40).data;
        };
        var a = draw('ltr'), b = draw('rtl'), diff = 0;
        for (var i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 64) diff++;
        gmBracketMirror = diff > 20;
    } catch (e) { gmBracketMirror = true; }
    return gmBracketMirror;
}

function gmPdfArabicFix(root) {
    if (!root || !root.ownerDocument) return root;
    var doc = root.ownerDocument, AR = /[\u0600-\u06FF]/, list = [];
    var w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    while (w.nextNode()) {
        var n = w.currentNode, p = n.parentNode;
        if (p && /^(SCRIPT|STYLE|TEXTAREA|OPTION)$/.test(p.nodeName)) continue;
        if (AR.test(n.nodeValue) && /\S/.test(n.nodeValue) && (/\S\s+\S/.test(n.nodeValue) || /^[^\p{L}\p{N}\s]|[^\p{L}\p{N}\s]$/u.test(n.nodeValue.trim()))) list.push(n);
    }
    // inline-block: each word is measured as its own box, so a Latin code (DEP-000003) inside Arabic can't overlap
    var span = function (t) {
        var e = doc.createElement('span'); e.textContent = t; e.style.display = 'inline-block';
        if (!AR.test(t) && /[A-Za-z0-9]/.test(t)) e.dir = 'ltr';
        return e;
    };
    // A bracket drawn on its own in right-to-left text: newer canvases mirror it
    // themselves, older ones don't. Flip it by hand only where this canvas doesn't,
    // or it ends up reversed — e.g. «عليه )مدين(» in a customer statement.
    var flip = !gmCanvasMirrorsBrackets();
    var PAIRS = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' };
    var mirror = function (t) { return t.replace(/[()[\]{}<>«»]/g, function (c) { return PAIRS[c]; }); };
    list.forEach(function (n) {
        var f = doc.createDocumentFragment();
        var view = doc.defaultView, rtl = !!(view && n.parentNode && view.getComputedStyle(n.parentNode).direction === 'rtl');
        n.nodeValue.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { f.appendChild(doc.createTextNode(part)); return; }
            var m = part.match(/^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u);
            if (!m || !m[2]) { f.appendChild(span(part)); return; }
            if (m[1]) f.appendChild(span(rtl && flip ? mirror(m[1]) : m[1]));
            f.appendChild(span(m[2]));
            if (m[3]) f.appendChild(span(rtl && flip ? mirror(m[3]) : m[3]));
        });
        n.parentNode.replaceChild(f, n);
    });
    return root;
}

async function gmPdfFromNodes(nodes, filename, title, shareText) {
    await gmLoadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', 'html2canvas');
    await gmLoadScript('https://cdn.jsdelivr.net/npm/html2pdf.js@0.14.0/dist/html2pdf.bundle.min.js', 'html2pdf');
    var W = 718, FRAME_W = W + 20;
    var frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + FRAME_W + 'px;height:1400px;border:0;pointer-events:none;';
    document.body.appendChild(frame);
    try {
        var doc = frame.contentDocument;
        var styles = Array.prototype.map.call(document.querySelectorAll('head style, head link[rel="stylesheet"]'), function (e) { return e.outerHTML; }).join('');
        doc.open();
        doc.write('<!doctype html><html dir="' + (document.documentElement.dir || 'rtl') + '" lang="' + (document.documentElement.lang || 'ar') + '"><head><meta charset="utf-8">' +
            styles + '<style>html,body{margin:0;padding:0;background:#fff;width:' + FRAME_W + 'px;min-width:' + FRAME_W + 'px;}</style></head>' +
            '<body class="' + (document.body.className || '').replace(/"/g, '') + '"></body></html>');
        doc.close();
        var body = doc.body;
        body.style.background = '#fff';
        var placed = nodes.map(function (n) {
            var el = doc.importNode(n, true);
            el.style.width = W + 'px'; el.style.maxWidth = W + 'px'; el.style.margin = '0';
            body.appendChild(el);
            return el;
        });
        // wait for stylesheets, images and fonts inside the frame (never longer than ~4s)
        var waits = [];
        Array.prototype.forEach.call(doc.querySelectorAll('link[rel="stylesheet"]'), function (l) {
            waits.push(new Promise(function (r) { if (l.sheet) r(); else { l.onload = l.onerror = r; } }));
        });
        Array.prototype.forEach.call(doc.images, function (img) {
            waits.push(new Promise(function (r) { if (img.complete) r(); else { img.onload = img.onerror = r; } }));
        });
        await Promise.race([Promise.all(waits), new Promise(function (r) { setTimeout(r, 4000); })]);
        if (doc.fonts && doc.fonts.ready) await Promise.race([doc.fonts.ready, new Promise(function (r) { setTimeout(r, 2000); })]);
        await new Promise(function (r) { setTimeout(r, 80); });
        frame.style.height = Math.max(1400, doc.documentElement.scrollHeight) + 'px';

        var slices = [];
        for (var i = 0; i < placed.length; i++) {
            var node = gmPdfArabicFix(placed[i]);
            // safe cut lines: bottoms of blocks up to 3 levels deep and of table rows
            var top = node.getBoundingClientRect().top;
            var cssBreaks = Array.prototype.map.call(
                node.querySelectorAll(':scope > *, :scope > * > *, :scope > * > * > *, tr, .gm-keep'),
                function (e) { return e.getBoundingClientRect().bottom - top; });
            var canvas = await window.html2canvas(node, {
                scale: 2, useCORS: true, backgroundColor: '#ffffff', letterRendering: true,
                scrollX: 0, scrollY: 0, windowWidth: FRAME_W, windowHeight: Math.max(1400, doc.documentElement.scrollHeight)
            });
            var ratio = canvas.height / Math.max(1, node.getBoundingClientRect().height);
            // every node starts on a new page
            slices = slices.concat(gmSliceCanvas(canvas, cssBreaks.map(function (b) { return Math.round(b * ratio); })));
        }
        var pdfOpts = { margin: 10, filename: filename, image: { type: 'jpeg', quality: 0.95 }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } };
        var worker = html2pdf().set(pdfOpts).from(slices[0], 'canvas').toPdf();
        var pdf = await worker.get('pdf');
        for (var j = 1; j < slices.length; j++) {
            pdf.addPage();
            pdf.addImage(slices[j].toDataURL('image/jpeg', 0.95), 'JPEG', 10, 10, 190, slices[j].height / (slices[j].width / 190));
        }
        return await gmSavePdf(worker, filename, title, shareText);
    } finally {
        frame.remove();
    }
}


// Back-dating: every element marked data-gm-opdate gets a "تاريخ العملية" date field.
// Clicking/submitting inside it sets window.gmOpDate, which gmFetch sends as x-gm-op-date;
// the DB trigger trg_op_date then stamps created_at on that day (today or future = ignored).
// Clicking inside another (undated) form clears it so nothing else gets back-dated.
window.gmOpDate = null;
function gmTodayStr() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function gmOpDatePaint(inp) {
    const past = inp.value && inp.value < gmTodayStr();
    inp.style.borderColor = past ? '#d97706' : '';
    inp.style.background = past ? 'rgba(217,119,6,.12)' : '';
    const note = inp.closest('.gm-opdate').querySelector('.gm-opdate-note');
    if (note) note.textContent = past ? 'ستُسجَّل العملية بتاريخ سابق' : '';
}
function gmOpDateInit() {
    const boxes = document.querySelectorAll('[data-gm-opdate]');
    if (!boxes.length) return;
    // only the owner and staff with 'backdate_entries' get the field (the server checks the same)
    gmStaffScope().then(function (sc) {
        if (sc.owner || sc.backdate) document.querySelectorAll('.gm-opdate').forEach(function (w) { w.hidden = false; });
    });
    boxes.forEach(function (box) {
        if (box.querySelector('.gm-opdate')) return;
        const wrap = document.createElement('div');
        wrap.className = 'gm-opdate';
        wrap.hidden = true;
        wrap.style.cssText = 'margin-bottom:10px';
        wrap.innerHTML = '<label style="display:block;font-size:11px;font-weight:600;opacity:.75;margin-bottom:4px">تاريخ العملية</label>'
            + '<input type="date" dir="ltr" style="width:100%;height:44px;border:1px solid rgba(128,128,128,.45);border-radius:8px;padding:0 12px;background:transparent;color:inherit">'
            + '<span class="gm-opdate-note" style="display:block;font-size:11px;color:#d97706;margin-top:2px"></span>';
        const inp = wrap.querySelector('input');
        inp.value = gmTodayStr(); inp.max = gmTodayStr();
        inp.addEventListener('change', function () { if (!inp.value || inp.value > gmTodayStr()) inp.value = gmTodayStr(); gmOpDatePaint(inp); });
        const first = box.firstElementChild;
        if (first && /^H[1-6]$/.test(first.tagName)) first.after(wrap); else box.prepend(wrap);
    });
}
function gmOpDateCapture(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const box = t.closest('[data-gm-opdate]');
    if (box) {
        const inp = box.querySelector('.gm-opdate:not([hidden]) input');
        const v = inp && inp.value;
        window.gmOpDate = v && v < gmTodayStr() ? v : null;
        // a back-dated save asks once (the press on a save button / the form submit)
        const saving = e.type === 'submit' || (!t.closest('form') && t.closest('button[type="submit"],button:not([type]),[data-gm-save]'));
        if (window.gmOpDate && saving && !t.closest('.gm-opdate')) {
            const d = window.gmOpDate;
            if (!confirm('أنت تضيف حركة بتاريخ سابق (' + d.slice(8) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) + '). هل تريد إتمام العملية؟')) {
                e.preventDefault(); e.stopImmediatePropagation(); window.gmOpDate = null;
            }
        }
    } else if (t.closest('[id$="-form"],[id$="Form"],form')) {
        window.gmOpDate = null;
    }
}
document.addEventListener('click', gmOpDateCapture, true);
document.addEventListener('submit', gmOpDateCapture, true);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', gmOpDateInit); else gmOpDateInit();

// ---- Error reports ----
// Code errors on any page are sent to client_errors so the platform owner sees
// them in the admin panel (with the page and store) before anyone complains.
// At most 5 different reports per page load; offline, extension and browser noise is skipped.
const GM_ERR_SENT = new Set();
function gmReportError(message, source, line, stack) {
    try {
        message = String(message || '').slice(0, 1000);
        if (!message || GM_ERR_SENT.size >= 5 || GM_ERR_SENT.has(message)) return;
        if (!navigator.onLine || gmIsNetworkError(message)) return;
        if (/^Script error\.?$|ResizeObserver loop|chrome-extension:|moz-extension:|safari-extension:/i.test(message + ' ' + (source || ''))) return;
        GM_ERR_SENT.add(message);
        goldmindClient.auth.getSession().then(function (r) {
            const s = r && r.data && r.data.session;
            if (!s) return; // only signed-in users can report
            return goldmindClient.from('client_errors').insert({
                store_id: GOLDMIND_STORE_ID || null,
                page: (location.pathname.split('/').pop() || 'index') + location.search.slice(0, 80),
                message: message,
                source: String(source || '').slice(0, 300) || null,
                line: Number.isFinite(line) ? line : null,
                stack: String(stack || '').slice(0, 4000) || null,
                user_agent: navigator.userAgent.slice(0, 300),
                app_version: (document.querySelector('script[src*="supabase-config.js"]') || {}).src ? String(document.querySelector('script[src*="supabase-config.js"]').src.split('v=')[1] || '') : null
            });
        }).catch(function () {});
    } catch (e) { /* reporting must never break the page */ }
}
window.addEventListener('error', function (e) {
    if (e && e.message) gmReportError(e.message, e.filename, e.lineno, e.error && e.error.stack);
});
window.addEventListener('unhandledrejection', function (e) {
    const r = e && e.reason;
    gmReportError(r && r.message ? r.message : String(r), null, null, r && r.stack);
});

// Sale invoice edit: was it paid partly from the customer's earlier deposit (عربون), or in full in cash?
// Fills `box` with the current state and a button that switches it on the server (invoice_set_deposit).
async function gmDepositChoice(box, inv) {
  if (!box || !inv || inv.type !== 'sale' || !inv.customer_id || inv.status === 'cancelled' || inv.pay_breakdown || inv.pay_currency) return;
  const money = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const g = 'dep_' + String(inv.id).replace(/-/g, '').slice(0, 12);
  const { data: rows } = await goldmindClient.from('daily_cash_log').select('amount').eq('link_group', g).eq('operation_type', 'عربون سابق');
  const used = (rows || []).reduce((t, r) => t + Number(r.amount || 0), 0);
  let text, label;
  if (used > 0.009) {
    text = 'خُصم من هذه الفاتورة ' + money(used) + ' من عربون سابق للزبون.';
    label = 'الزبون دفع كامل المبلغ نقداً — أبقِ العربون له';
  } else {
    const { data: credit } = await goldmindClient.rpc('customer_credit', { sid: inv.store_id, cust: inv.customer_id });
    if (!(Number(credit) > 0.009)) return;
    text = 'للزبون عربون / رصيد ' + money(credit) + ' لم يُخصم من هذه الفاتورة.';
    label = 'اخصم من العربون بدل النقد';
  }
  box.innerHTML = '<p class="dep-text text-[12px] font-semibold mb-2"></p><button type="button" class="dep-btn w-full h-10 border border-primary text-primary rounded-lg text-[12px] font-semibold"></button>';
  box.querySelector('.dep-text').textContent = text;
  const btn = box.querySelector('.dep-btn');
  btn.textContent = label;
  btn.onclick = async () => {
    const use = !(used > 0.009);
    if (!confirm(use ? 'خصم عربون الزبون من المبلغ النقدي لهذه الفاتورة؟' : 'اعتبار الفاتورة مدفوعة نقداً بالكامل وإرجاع ' + money(used) + ' إلى عربون الزبون؟')) return;
    btn.disabled = true;
    const { error } = await goldmindClient.rpc('invoice_set_deposit', { p_invoice: inv.id, p_use: use });
    btn.disabled = false;
    if (error) { alert(/invoice_set_deposit/.test(error.message) ? 'هذا الخيار يحتاج تحديث قاعدة البيانات أولاً.' : 'تعذّر: ' + error.message); return; }
    location.reload();
  };
  box.classList.remove('hidden');
}
