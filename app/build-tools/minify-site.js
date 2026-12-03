// Minifies a built folder of pages in place (the Cloudflare site _site, or the APK's www),
// AFTER build-tailwind.js has run. "Light" obfuscation: strip comments and whitespace, mangle
// local variable names, collapse each script to one line. Global names stay readable — the pages
// call functions from inline onclick handlers and across files by name, so top-level names must
// NOT be mangled (toplevel:false). Source files in the repo are untouched; only the deployed copy
// is minified.
//
// Usage: node build-tools/minify-site.js --dir=../_site
const fs = require('fs');
const path = require('path');
const { minify } = require('terser');

const dirArg = process.argv.find(a => a.startsWith('--dir='));
if (!dirArg) { console.error('minify-site: --dir=... is required'); process.exit(1); }
const dir = path.resolve(process.cwd(), dirArg.slice(6));

// toplevel:false keeps every global function/var name (onclick="gmFoo()" must keep working);
// only locals inside functions are renamed. Semantics are preserved by terser.
const OPTS = {
  compress: { toplevel: false, drop_debugger: true },
  mangle: { toplevel: false },
  format: { comments: false, ascii_only: true },
};

async function minifyCode(code, label) {
  const out = await minify(code, OPTS);
  if (out.error) throw new Error(label + ': ' + out.error);
  if (typeof out.code !== 'string') throw new Error(label + ': no output');
  return out.code;
}

// An inline <script> we should minify: no src, and either no type or an explicit JS type.
// Skip JSON / ld+json / importmap / leftover tailwind-config blocks.
function isMinifiableScriptTag(openTag) {
  if (/\ssrc\s*=/.test(openTag)) return false;
  if (/id\s*=\s*["']tailwind-config["']/.test(openTag)) return false;
  const type = openTag.match(/\stype\s*=\s*["']([^"']*)["']/i);
  if (!type) return true;
  const t = type[1].toLowerCase();
  return t === 'text/javascript' || t === 'application/javascript' || t === 'module';
}

async function run() {
  const files = fs.readdirSync(dir);
  let jsCount = 0, htmlCount = 0, inlineCount = 0;

  // 1) external .js files
  for (const f of files) {
    if (!f.endsWith('.js')) continue;
    const p = path.join(dir, f);
    const code = fs.readFileSync(p, 'utf8');
    fs.writeFileSync(p, await minifyCode(code, f));
    jsCount++;
  }

  // 2) inline <script> blocks inside .html files
  const tagRe = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;
  for (const f of files) {
    if (!f.endsWith('.html')) continue;
    const p = path.join(dir, f);
    let html = fs.readFileSync(p, 'utf8');
    let changed = false;
    const parts = [];
    let last = 0, m;
    while ((m = tagRe.exec(html)) !== null) {
      parts.push(html.slice(last, m.index));
      last = m.index + m[0].length;
      const [, open, body, close] = m;
      if (body.trim() && isMinifiableScriptTag(open)) {
        let mini;
        try {
          mini = await minifyCode(body, f + ' (inline script)');
        } catch (e) {
          // an inline block terser can't parse (rare) is left as-is rather than failing the build
          console.warn('minify-site: left an inline script in ' + f + ' unminified — ' + e.message);
          parts.push(m[0]);
          continue;
        }
        parts.push(open + mini + close);
        changed = true; inlineCount++;
      } else {
        parts.push(m[0]);
      }
    }
    parts.push(html.slice(last));
    if (changed) { fs.writeFileSync(p, parts.join('')); htmlCount++; }
  }

  console.log('minify-site: ' + jsCount + ' js files, ' + inlineCount + ' inline scripts across ' + htmlCount + ' pages');
}

run().catch(e => { console.error('minify-site failed:', e.message); process.exit(1); });
