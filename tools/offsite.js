#!/usr/bin/env node
'use strict';
// Remove off-site loads from served HTML. Raw accession files and saved
// source grabs are not modified. Run: node tools/offsite.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const lib = require('./integrity-lib');

const CSP = "default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src 'self' https://stream.nodeb59.com; connect-src 'self' https://node.nodeb59.com wss://node.nodeb59.com; media-src 'self' https://nodeb59.com https://*.nodeb59.com https://projectb59.com https://*.projectb59.com; object-src 'none'";
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const TRACKER = /google-analytics|googletagmanager|googleadservices|googlesyndication|doubleclick\.net|facebook\.net|connect\.facebook|platform\.twitter|syndication\.twitter|analytics\.twitter|statcounter|quantserve|scorecardresearch|hotjar|segment\.(com|io)|mixpanel|matomo|piwik|cloudflareinsights|\/cdn-cgi\/|digits\.com|adsafeprotected|umami|newrelic|sentry\.io|chartbeat|parsely|crazyegg|optimizely|mc\.yandex|metrika|ads-static\.conde|martech\.condenastdigital|gladly\.com/i;
const SELF_HOST = /^(www\.)?projectb59\.com$/i;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function preservedReason(record, filePath, hash) {
  if (record && hash && record.accession_sha256 && hash === record.accession_sha256) return 'accession bytes';
  if (/-source\.[a-z0-9]+$/i.test(filePath)) return 'source filename';
  const page = record && record.original_page;
  if (page && page.original === filePath && (page.served || []).indexOf(filePath) < 0) return 'saved original grab';
  return null;
}

function isSelfHost(hostname) {
  return SELF_HOST.test(hostname || '');
}

function isTracker(url) {
  return TRACKER.test(url || '');
}

function readBase(html) {
  const m = html.match(/<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return (m && (m[1] || m[2] || m[3])) || '';
}

function resolveRef(raw, base) {
  const value = String(raw || '').trim();
  if (!value || value.charAt(0) === '#' || /^data:/i.test(value) || /^blob:/i.test(value) || /^mailto:/i.test(value) || /^tel:/i.test(value) || /^javascript:/i.test(value)) {
    return { kind: 'skip', raw: value };
  }
  if (/^original-files\//i.test(value) || /\/original-files\//i.test(value) && /projectb59\.com/i.test(value)) {
    return { kind: 'local', raw: value };
  }
  try {
    if (/^https?:/i.test(value)) return classify(new URL(value), value);
    if (value.slice(0, 2) === '//') return classify(new URL('https:' + value), value);
    if (base) return classify(new URL(value, base), value);
  } catch (e) {
    return { kind: 'bad', raw: value };
  }
  return { kind: 'relative', raw: value };
}

function classify(url, raw) {
  if (isSelfHost(url.hostname)) return { kind: 'self', raw: raw, url: url.href, path: url.pathname + url.search + url.hash };
  return { kind: 'external', raw: raw, url: url.href };
}

function readTag(html, at) {
  let j = at + 1;
  let quote = '';
  while (j < html.length) {
    const c = html.charAt(j);
    if (quote) {
      if (c === quote) quote = '';
      j++;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; j++; continue; }
    if (c === '>') { j++; break; }
    j++;
  }
  return { raw: html.slice(at, j), end: j };
}

function parseTag(raw) {
  const m = raw.match(/^<(\/?)([a-zA-Z][\w:-]*)\b([^]*?)(\/?)>$/);
  if (!m) return null;
  return { close: !!m[1], name: m[2].toLowerCase(), attrs: parseAttrs(m[3]), self: !!m[4], raw: raw };
}

function parseAttrs(source) {
  const attrs = [];
  const re = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(source))) {
    const quoted = m[2] != null ? '"' : m[3] != null ? "'" : '';
    const value = m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? m[4] : '';
    attrs.push({ name: m[1], value: value, quote: quoted || (m[4] != null ? '' : null) });
  }
  return attrs;
}

function attr(tag, name) {
  const found = tag.attrs.filter(function (a) { return a.name.toLowerCase() === name; })[0];
  return found ? found.value : '';
}

function closeAt(html, from, name) {
  const re = new RegExp('<\\/' + name + '\\s*>', 'ig');
  re.lastIndex = from;
  const m = re.exec(html);
  return m ? m.index + m[0].length : html.length;
}

function cssDeps(css, base) {
  const urls = [];
  const add = function (raw) {
    const resolved = resolveRef(raw, base);
    if (resolved.kind === 'external' && !isTracker(resolved.url)) urls.push(resolved.url);
  };
  const urlRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  let m;
  while ((m = urlRe.exec(css))) add(m[2].trim());
  const imp = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s]+)\1/gi;
  while ((m = imp.exec(css))) add(m[2].trim());
  return urls;
}

function problemsIn(html, opts) {
  const problems = [];
  const appScripts = opts && opts.appScripts;
  const base = readBase(html);
  if (base && /^https?:/i.test(base)) {
    try {
      if (!isSelfHost(new URL(base).hostname)) problems.push('base ' + base);
    } catch (e) { problems.push('base ' + base); }
  }
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.slice(lt, lt + 4) === '<!--') {
      const end = html.indexOf('-->', lt);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const tagRead = readTag(html, lt);
    const tag = parseTag(tagRead.raw);
    i = tagRead.end;
    if (!tag || tag.close) continue;
    const name = tag.name;
    tag.attrs.forEach(function (a) {
      if (/^on/i.test(a.name)) problems.push('handler ' + a.name);
    });
    if (name === 'script') {
      const src = attr(tag, 'src');
      if (!src) problems.push('inline script');
      else {
        const resolved = resolveRef(src, base);
        if (!(appScripts && (resolved.kind === 'relative' || resolved.kind === 'self' || resolved.kind === 'local'))) problems.push('script ' + src.slice(0, 180));
      }
      i = closeAt(html, i, 'script');
      continue;
    }
    if (name === 'link') {
      const rel = attr(tag, 'rel').toLowerCase();
      const href = attr(tag, 'href');
      if (/preconnect|dns-prefetch|prefetch|prerender/.test(rel)) problems.push('link ' + rel + ' ' + href.slice(0, 140));
      if (/stylesheet|icon|preload|modulepreload/.test(rel)) noteUrl(problems, href, base, 'link');
    }
    if (name === 'iframe' || name === 'embed' || name === 'object' || name === 'frame') {
      noteUrl(problems, attr(tag, 'src') || attr(tag, 'data') || attr(tag, 'srcdoc'), base, name);
    }
    ['src', 'data', 'poster', 'background', 'lowsrc'].forEach(function (key) {
      if (name === 'a' || name === 'link') return;
      const value = attr(tag, key);
      if (value) noteUrl(problems, value, base, name + ' ' + key);
    });
    ['srcset', 'data-srcset', 'data-src', 'data-lazy-src', 'data-original'].forEach(function (key) {
      const value = attr(tag, key);
      if (!value) return;
      if (/srcset/i.test(key)) value.split(',').forEach(function (part) {
        noteUrl(problems, part.trim().split(/\s+/)[0], base, key);
      });
      else noteUrl(problems, value, base, key);
    });
    if (name === 'style') {
      const end = closeAt(html, i, 'style');
      noteCss(problems, html.slice(i, end), base);
      i = end;
    }
    const style = attr(tag, 'style');
    if (style) noteCss(problems, style, base);
  }
  return problems;
}

function externalHost(raw, base) {
  try {
    if (/^https?:/i.test(raw)) return new URL(raw).hostname.toLowerCase();
    if (String(raw).slice(0, 2) === '//') return new URL('https:' + raw).hostname.toLowerCase();
    if (base) return new URL(raw, base).hostname.toLowerCase();
  } catch (e) { /* not a URL */ }
  return '';
}

// Hosts Kat approved. Anything else that the browser would load is a failure.
// Frames: the Channel 59 player. Connections: the node status poll and IRC.
// Media: this site and nodeb59.com, including subdomains. Apex hosts are
// listed separately because a CSP wildcard does not match the apex.
function allowedExternal(host, label) {
  if (!host || isSelfHost(host)) return true;
  const kind = String(label || '');
  if (/iframe|embed|object|^frame\b/.test(kind) && host === 'stream.nodeb59.com') return true;
  if (/audio|video|media|source\b/.test(kind)) {
    return host === 'nodeb59.com' || host.endsWith('.nodeb59.com') || host === 'projectb59.com' || host.endsWith('.projectb59.com');
  }
  return false;
}

function noteUrl(problems, raw, base, label) {
  if (!raw) return;
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(raw)) {
    problems.push('font cdn ' + label + ' ' + raw.slice(0, 160));
    return;
  }
  if (isTracker(raw)) { problems.push('tracker ' + label + ' ' + raw.slice(0, 160)); return; }
  const host = externalHost(raw, base);
  if (host && allowedExternal(host, label)) return;
  const resolved = resolveRef(raw, base);
  if (resolved.kind === 'external' || resolved.kind === 'bad') problems.push(label + ' ' + raw.slice(0, 160));
}

function noteCss(problems, css, base) {
  const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  let m;
  while ((m = re.exec(css))) noteUrl(problems, m[2].trim(), base, 'css');
  const imp = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s]+)\1/gi;
  while ((m = imp.exec(css))) noteUrl(problems, m[2].trim(), base, 'import');
}

function listTargets() {
  const records = lib.loadRecords();
  const targets = [];
  const preserved = [];
  records.forEach(function (record) {
    const base = (record.content_path || ('content/' + record.id)).replace(/\/$/, '');
    (record.files || []).forEach(function (file) {
      if (!/\.html?$/i.test(file.path)) return;
      const rel = base + '/' + file.path;
      if (!fs.existsSync(path.join(lib.ROOT, rel))) return;
      const buf = fs.readFileSync(path.join(lib.ROOT, rel));
      const why = preservedReason(record, file.path, sha256(buf));
      if (why) preserved.push({ rel: rel, why: why, hash: sha256(buf) });
      else targets.push({ rel: rel, record: record, appScripts: false, assetDir: base + '/original-files' });
    });
  });
  walkHtml(lib.ROOT, '').forEach(function (rel) {
    if (rel.indexOf('content/') === 0) return;
    targets.push({ rel: rel, record: null, appScripts: true, assetDir: 'assets/vendor' });
  });
  // Served redirect stubs and other content HTML that are not record files and not preserved.
  const known = new Set(targets.map(function (t) { return t.rel; }).concat(preserved.map(function (p) { return p.rel; })));
  walkHtml(path.join(lib.ROOT, 'content'), 'content').forEach(function (rel) {
    if (known.has(rel)) return;
    const buf = fs.readFileSync(path.join(lib.ROOT, rel));
    const head = buf.slice(0, 400).toString('utf8');
    if (/http-equiv="refresh"|This record was reclassif/i.test(head) || /<html/i.test(head)) {
      targets.push({ rel: rel, record: null, appScripts: false, assetDir: path.posix.dirname(rel) + '/original-files' });
    }
  });
  return { records: records, targets: targets, preserved: preserved };
}

function walkHtml(dir, prefix) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  fs.readdirSync(dir).forEach(function (name) {
    if (name === '.git' || name === 'node_modules') return;
    const abs = path.join(dir, name);
    const rel = prefix ? prefix + '/' + name : name;
    if (fs.statSync(abs).isDirectory()) {
      if (prefix === '' && (name === 'content' || name === 'vault_data')) return;
      out.push.apply(out, walkHtml(abs, rel));
      return;
    }
    if (/\.html?$/i.test(name) || (rel.indexOf('record/B59-') === 0 && name.indexOf('.') < 0)) out.push(rel);
  });
  return out;
}

function siteFontsHref(rel) {
  return path.posix.relative(path.posix.dirname(rel), 'vault-app/fonts/fonts.css') || 'vault-app/fonts/fonts.css';
}

function sameOriginPath(targetRel, assetDir, filename) {
  const dest = assetDir + '/' + filename;
  let rel = path.posix.relative(path.posix.dirname(targetRel), dest);
  if (!rel.startsWith('.')) rel = rel;
  return rel;
}

module.exports = {
  CSP: CSP,
  preservedReason: preservedReason,
  problemsIn: problemsIn,
  listTargets: listTargets,
  allowedExternal: allowedExternal
};

if (require.main !== module) return;

const done = new Map();
const inflight = new Map();
const blobs = new Map();
const names = new Map();
let active = 0;
const queue = [];

function schedule(fn) {
  return new Promise(function (resolve, reject) {
    const run = function () {
      active++;
      fn().then(resolve, reject).finally(function () {
        active--;
        const next = queue.shift();
        if (next) next();
      });
    };
    if (active < 8) run();
    else queue.push(run);
  });
}

function curl(url) {
  const out = path.join('/tmp/pb59-fetch', crypto.createHash('sha256').update(url).digest('hex'));
  fs.mkdirSync('/tmp/pb59-fetch', { recursive: true });
  return new Promise(function (resolve) {
    execFile('curl', ['-sS', '-L', '--max-time', '30', '--retry', '1', '-A', UA, '-o', out, '-w', '%{http_code}\t%{content_type}', url], { timeout: 40000 }, function (err, stdout) {
      const parts = String(stdout || '').split('\t');
      const code = parts[0];
      const type = parts[1] || '';
      let buf = null;
      try { if (fs.existsSync(out)) buf = fs.readFileSync(out); } catch (e) { buf = null; }
      resolve({ err: err, code: code, type: type, buf: buf });
    });
  });
}

function sniff(buf, type, url) {
  if (!buf || buf.length < 8 || buf.length > 12 * 1024 * 1024) return '';
  const sig = buf.slice(0, 4).toString('latin1');
  const start = buf.slice(0, 300).toString('utf8').trim();
  const htmlDoc = /^<!doctype html|^<html/i.test(start);
  if (sig === 'GIF8') return '.gif';
  if (buf[0] === 0x89 && sig.slice(1, 4) === 'PNG') return '.png';
  if (buf[0] === 0xFF && buf[1] === 0xD8) return '.jpg';
  if (sig === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return '.avif';
  if (sig === 'wOF2') return '.woff2';
  if (sig === 'wOFF') return '.woff';
  if (sig === 'OTTO') return '.otf';
  if (buf[0] === 0 && buf[1] === 1 && buf[2] === 0 && buf[3] === 0) return '.ttf';
  if (sig === 'true') return '.ttf';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg/i.test(start)) return '.svg';
  const urlExt = (String(url).split('?')[0].match(/\.(woff2|woff|ttf|otf|eot|svg|png|jpe?g|gif|webp|ico|css|mp4|webm|mp3|ogg|wav)$/i) || [])[1];
  if (urlExt && !htmlDoc && /^(woff2|woff|ttf|otf|eot)$/i.test(urlExt)) return '.' + urlExt.toLowerCase();
  if (!htmlDoc && (/(^|\/)(text\/css|css)/i.test(type) || /\.css(\?|$)/i.test(url) || /^(\@|\/\*|:root|html|body|\.|#|@font-face)/i.test(start))) return '.css';
  if (urlExt && !htmlDoc && /^(mp4|webm|mp3|ogg|wav|svg|png|jpe?g|gif|webp|ico)$/i.test(urlExt)) return '.' + urlExt.toLowerCase().replace('jpeg', 'jpg');
  if (htmlDoc) return '';
  return '';
}

function filenameFor(url, ext) {
  if (names.has(url)) return names.get(url);
  let base = 'file';
  try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file'); } catch (e) { base = 'file'; }
  base = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'file';
  if (ext && !base.toLowerCase().endsWith(ext)) base += ext;
  const used = new Set(Array.from(names.values()).map(function (n) { return n.toLowerCase(); }));
  if (used.has(base.toLowerCase())) base = sha256(Buffer.from(url)).slice(0, 8) + '-' + base;
  names.set(url, base);
  return base;
}

async function fetchUrl(url) {
  if (isTracker(url)) return { ok: false, reason: 'tracker' };
  const live = await schedule(function () { return curl(url); });
  let ext = live.code === '200' ? sniff(live.buf, live.type, url) : '';
  if (ext) return { ok: true, buf: live.buf, ext: ext };
  const wb = 'https://web.archive.org/web/2026id_/' + url;
  const archived = await schedule(function () { return curl(wb); });
  ext = archived.code === '200' ? sniff(archived.buf, archived.type, url) : '';
  if (ext) return { ok: true, buf: archived.buf, ext: ext };
  return { ok: false, reason: 'fetch ' + (live.code || (live.err && live.err.code) || 'fail') };
}

function ensure(url, stack) {
  if (done.has(url)) return Promise.resolve(done.get(url));
  if (stack && stack.has(url)) return Promise.resolve({ ok: false, reason: 'cycle' });
  if (inflight.has(url)) return inflight.get(url);
  const nextStack = new Set(stack || []);
  nextStack.add(url);
  const pending = (async function () {
    const got = await fetchUrl(url);
    if (!got.ok) {
      const result = { ok: false, reason: got.reason };
      done.set(url, result);
      return result;
    }
    if (got.ext === '.css') {
      const text = got.buf.toString('utf8');
      const deps = cssDeps(text, url);
      await Promise.all(deps.map(function (dep) { return ensure(dep, nextStack); }));
      const rewritten = rewriteCss(text, url);
      const filename = filenameFor(url, '.css');
      blobs.set(filename, Buffer.from(rewritten, 'utf8'));
      const depNames = [];
      cssDeps(text, url).forEach(function (dep) {
        const gotDep = done.get(dep);
        if (gotDep && gotDep.filename) depNames.push(gotDep.filename);
        if (gotDep && gotDep.deps) depNames.push.apply(depNames, gotDep.deps);
      });
      const result = { ok: true, filename: filename, deps: depNames };
      done.set(url, result);
      return result;
    }
    const filename = filenameFor(url, got.ext);
    blobs.set(filename, got.buf);
    const result = { ok: true, filename: filename };
    done.set(url, result);
    return result;
  })();
  inflight.set(url, pending);
  return pending;
}

function localName(url) {
  const got = done.get(url);
  return got && got.ok ? got.filename : '';
}

function cssLocal(raw, base) {
  const resolved = resolveRef(String(raw || '').trim(), base);
  if (resolved.kind === 'skip') return null;
  if (resolved.kind === 'relative') return raw.trim();
  if (resolved.kind === 'local' || resolved.kind === 'self') {
    const source = resolved.url || raw;
    const cut = source.indexOf('original-files/');
    if (cut >= 0) return source.slice(cut);
    if (resolved.kind === 'self') return resolved.path;
    return raw.trim();
  }
  if (resolved.kind !== 'external' || isTracker(resolved.url)) return '';
  return localName(resolved.url) || '';
}

function rewriteCss(css, base) {
  const mapped = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, function (full, q, raw) {
    const next = cssLocal(raw, base);
    if (next == null) return full;
    if (!next) return 'none';
    if (next === raw.trim()) return full;
    return 'url("' + next + '")';
  });
  return mapped.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s]+)\1\s*\)?[^;]*;/gi, function (full, q, raw) {
    const next = cssLocal(raw, base);
    if (next == null || next === raw.trim()) return full;
    if (!next) return '';
    return '@import url("' + next + '");';
  });
}

function remember(url, used) {
  const got = done.get(url);
  if (!got || !got.ok) return;
  used.add(got.filename);
  (got.deps || []).forEach(function (name) { used.add(name); });
}

function neededFrom(html, base) {
  const urls = [];
  const push = function (raw) {
    const resolved = resolveRef(raw, base);
    if (resolved.kind === 'external' && !isTracker(resolved.url)) urls.push(resolved.url);
  };
  const pushCss = function (css) { cssDeps(css, base).forEach(function (u) { urls.push(u); }); };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.slice(lt, lt + 4) === '<!--') {
      const end = html.indexOf('-->', lt);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const tagRead = readTag(html, lt);
    const tag = parseTag(tagRead.raw);
    i = tagRead.end;
    if (!tag || tag.close) continue;
    if (tag.name === 'script') { i = closeAt(html, i, 'script'); continue; }
    if (tag.name === 'style') {
      const end = closeAt(html, i, 'style');
      pushCss(html.slice(i, end));
      i = end;
      continue;
    }
    if (tag.name === 'link') {
      const rel = attr(tag, 'rel').toLowerCase();
      const href = attr(tag, 'href');
      if (/stylesheet/.test(rel) || (/preload/.test(rel) && /font|style|image/.test(attr(tag, 'as')))) push(href);
      if (/icon/.test(rel)) push(href);
    }
    if (tag.name !== 'a') {
      ['src', 'data', 'poster', 'background', 'lowsrc', 'data-src', 'data-lazy-src', 'data-original'].forEach(function (key) {
        const value = attr(tag, key);
        if (value) push(value);
      });
      ['srcset', 'data-srcset'].forEach(function (key) {
        const value = attr(tag, key);
        if (!value) return;
        value.split(',').forEach(function (part) { push(part.trim().split(/\s+/)[0]); });
      });
    }
    const style = attr(tag, 'style');
    if (style) pushCss(style);
  }
  return urls;
}

function insertCsp(html) {
  if (/Content-Security-Policy/i.test(html)) return html;
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, function (m) { return m + meta; });
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, function (m) { return m + '<head>' + meta + '</head>'; });
  return '<!DOCTYPE html><html><head>' + meta + '</head><body>' + html + '</body></html>';
}

function rewriteHtml(html, ctx, nested) {
  const base = readBase(html);
  const baseOffsite = base && /^https?:/i.test(base) && !isSelfHost((function () { try { return new URL(base).hostname; } catch (e) { return ''; } })());
  let i = 0;
  let out = '';
  const used = new Set();
  const dropped = [];
  let scripts = 0;
  let handlers = 0;
  const mapLoad = function (raw) {
    const resolved = resolveRef(raw, baseOffsite ? base : '');
    if (resolved.kind === 'tracker' || isTracker(raw) || (resolved.url && isTracker(resolved.url))) {
      dropped.push({ url: resolved.url || raw, reason: 'tracker' });
      return null;
    }
    if (ctx.appScripts && resolved.kind === 'external' && /fonts\.googleapis\.com/i.test(resolved.url || raw)) {
      return siteFontsHref(ctx.rel);
    }
    if (resolved.kind === 'external') {
      if (isTracker(resolved.url)) { dropped.push({ url: resolved.url, reason: 'tracker' }); return null; }
      const name = localName(resolved.url);
      if (!name) { dropped.push({ url: resolved.url, reason: (done.get(resolved.url) || {}).reason || 'missing' }); return null; }
      remember(resolved.url, used);
      return sameOriginPath(ctx.rel, ctx.assetDir, name);
    }
    if (resolved.kind === 'self') {
      const pathname = resolved.path.split('?')[0];
      const here = '/' + path.posix.dirname(ctx.rel) + '/';
      if (pathname.indexOf(here) === 0) return pathname.slice(here.length) + resolved.path.slice(pathname.length);
      return resolved.path;
    }
    if (resolved.kind === 'local') {
      const cut = raw.indexOf('original-files/');
      return cut >= 0 ? raw.slice(cut) : raw;
    }
    return raw;
  };
  const mapNav = function (raw) {
    const resolved = resolveRef(raw, baseOffsite ? base : '');
    if (resolved.kind === 'external') return resolved.url;
    return raw;
  };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out += html.slice(i); break; }
    out += html.slice(i, lt);
    if (html.slice(lt, lt + 4) === '<!--') {
      const end = html.indexOf('-->', lt);
      const to = end < 0 ? html.length : end + 3;
      out += html.slice(lt, to);
      i = to;
      continue;
    }
    if (html.slice(lt, lt + 2) === '<!' || html.slice(lt, lt + 2) === '<?') {
      const tagRead = readTag(html, lt);
      out += tagRead.raw;
      i = tagRead.end;
      continue;
    }
    const tagRead = readTag(html, lt);
    const tag = parseTag(tagRead.raw);
    i = tagRead.end;
    if (!tag) { out += tagRead.raw; continue; }
    if (tag.close) { out += tag.raw; continue; }
    if (tag.name === 'base' && baseOffsite) continue;
    if (tag.name === 'script') {
      const src = attr(tag, 'src');
      const resolved = src ? resolveRef(src, '') : null;
      const keep = ctx.appScripts && src && resolved && (resolved.kind === 'relative' || resolved.kind === 'self' || resolved.kind === 'local');
      const end = closeAt(html, i, 'script');
      if (keep) out += html.slice(lt, end);
      else scripts++;
      i = end;
      continue;
    }
    if (tag.name === 'style') {
      const end = closeAt(html, i, 'style');
      const closer = (html.slice(i, end).toLowerCase().match(/<\/style\s*>$/) || [''])[0];
      const body = html.slice(i, end - closer.length);
      const cssBase = baseOffsite ? base : '';
      out += tag.raw + rewriteCss(body, cssBase) + closer;
      cssDeps(body, cssBase).forEach(function (u) { remember(u, used); });
      i = end;
      continue;
    }
    if (tag.name === 'noscript') {
      const end = closeAt(html, i, 'noscript');
      const closer = (html.slice(i, end).toLowerCase().match(/<\/noscript\s*>$/) || [''])[0];
      const inner = rewriteHtml(html.slice(i, end - closer.length), ctx, true);
      inner.used.forEach(function (name) { used.add(name); });
      inner.dropped.forEach(function (d) { dropped.push(d); });
      scripts += inner.scripts;
      handlers += inner.handlers;
      const text = inner.html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (text && !problemsIn(inner.html, { appScripts: false }).length) out += tag.raw + inner.html + closer;
      i = end;
      continue;
    }
    if (tag.name === 'link') {
      const rel = attr(tag, 'rel').toLowerCase();
      if (/preconnect|dns-prefetch|prefetch|prerender/.test(rel)) continue;
      if (/modulepreload/.test(rel) || (/preload/.test(rel) && attr(tag, 'as').toLowerCase() === 'script')) continue;
    }
    if ((tag.name === 'iframe' || tag.name === 'embed' || tag.name === 'object' || tag.name === 'frame')) {
      const src = attr(tag, 'src') || attr(tag, 'data');
      const resolved = resolveRef(src, baseOffsite ? base : '');
      if (!src || resolved.kind === 'external' || resolved.kind === 'bad' || isTracker(src)) {
        const end = closeAt(html, i, tag.name);
        if (end > i && html.slice(end - tag.name.length - 3, end).toLowerCase() === '</' + tag.name + '>') i = end;
        if (src) dropped.push({ url: (resolved && resolved.url) || src, reason: 'frame' });
        continue;
      }
    }
    let dirty = false;
    const attrs = [];
    tag.attrs.forEach(function (a) {
      const key = a.name.toLowerCase();
      if (/^on/i.test(key)) { handlers++; dirty = true; return; }
      let value = a.value;
      const load = (tag.name !== 'a' && tag.name !== 'link' && /^(src|data|poster|background|lowsrc|data-src|data-lazy-src|data-original)$/.test(key))
        || (tag.name === 'link' && key === 'href' && /stylesheet|icon|preload/.test(attr(tag, 'rel').toLowerCase()));
      const set = /srcset/.test(key);
      if (key === 'style') {
        const next = rewriteCss(value, baseOffsite ? base : '');
        cssDeps(value, baseOffsite ? base : '').forEach(function (u) { remember(u, used); });
        if (next !== value) { value = next; dirty = true; }
      } else if (set) {
        const next = value.split(',').map(function (part) {
          const bits = part.trim().match(/^(\S+)(.*)$/);
          if (!bits) return '';
          const mapped = mapLoad(bits[1]);
          return mapped ? mapped + bits[2] : '';
        }).filter(Boolean).join(', ');
        if (next !== value) { value = next; dirty = true; }
        if (!value) return;
      } else if (load) {
        const mapped = mapLoad(value);
        if (mapped == null) { dirty = true; return; }
        if (mapped !== value) { value = mapped; dirty = true; }
      } else if (tag.name === 'a' && key === 'href') {
        const mapped = mapNav(value);
        if (mapped !== value) { value = mapped; dirty = true; }
      } else if (tag.name === 'link' && key === 'href') {
        const mapped = mapNav(value);
        if (mapped !== value) { value = mapped; dirty = true; }
      }
      attrs.push({ name: a.name, value: value, quote: a.quote || '"' });
    });
    if (!dirty) out += tag.raw;
    else {
      const body = attrs.map(function (a) {
        if (a.quote == null) return a.name;
        const q = a.quote || '"';
        return a.name + '=' + q + a.value + q;
      }).join(' ');
      out += '<' + tag.name + (body ? ' ' + body : '') + (tag.self ? ' />' : '>');
    }
  }
  return { html: nested ? out : insertCsp(out), used: used, dropped: dropped, scripts: scripts, handlers: handlers, base: baseOffsite };
}

async function main() {
  const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
  const listed = listTargets();
  const before = new Map(listed.preserved.map(function (p) { return [p.rel, p.hash]; }));
  const targets = listed.targets.filter(function (t) {
    if (!only) return true;
    return only.has(t.rel) || (t.record && only.has(t.record.id));
  });
  console.log('targets', targets.length, 'preserved', listed.preserved.length);
  const plans = [];
  let failed = 0;
  for (let n = 0; n < targets.length; n++) {
    const target = targets[n];
    const abs = path.join(lib.ROOT, target.rel);
    const html = fs.readFileSync(abs, 'latin1');
    const base = readBase(html);
    const urls = neededFrom(html, (/^https?:/i.test(base) ? base : '')).filter(function (u) {
      return !(target.appScripts && /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(u));
    });
    await Promise.all(urls.map(function (u) { return ensure(u); }));
    const rewritten = rewriteHtml(html, target);
    const problems = problemsIn(rewritten.html, { appScripts: target.appScripts });
    if (problems.length) {
      failed++;
      console.error('STILL', target.rel);
      problems.slice(0, 8).forEach(function (p) { console.error('  ' + p); });
      continue;
    }
    plans.push({ target: target, html: rewritten.html, used: rewritten.used, dropped: rewritten.dropped, scripts: rewritten.scripts, handlers: rewritten.handlers, base: rewritten.base, beforeHash: sha256(Buffer.from(html, 'latin1')) });
    if ((n + 1) % 20 === 0) console.log('prepared', n + 1, '/', targets.length);
  }
  if (failed) {
    console.error(failed, 'pages still reference an off-site load; nothing written');
    process.exit(1);
  }
  const dropped = [];
  const changedPages = [];
  plans.forEach(function (plan) {
    const abs = path.join(lib.ROOT, plan.target.rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const buf = Buffer.from(plan.html, 'latin1');
    fs.writeFileSync(abs, buf);
    const dir = path.join(lib.ROOT, plan.target.assetDir);
    plan.used.forEach(function (name) {
      const blob = blobs.get(name);
      if (!blob) return;
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, name);
      if (!fs.existsSync(dest)) fs.writeFileSync(dest, blob);
      if (plan.target.record) {
        const relPath = path.posix.relative(path.posix.dirname(plan.target.rel), plan.target.assetDir + '/' + name);
        const filePath = relPath.indexOf('original-files/') === 0 ? relPath : path.posix.basename(plan.target.assetDir) + '/' + name;
        // record files are relative to the record directory
        const recordRel = path.posix.relative((plan.target.record.content_path || ('content/' + plan.target.record.id)).replace(/\/$/, ''), plan.target.assetDir + '/' + name);
        if (!plan.target.record.files.some(function (f) { return f.path === recordRel; })) {
          plan.target.record.files.push({ path: recordRel });
        }
      }
    });
    plan.dropped.forEach(function (d) { dropped.push(Object.assign({ page: plan.target.rel }, d)); });
    const afterHash = sha256(buf);
    if (afterHash !== plan.beforeHash) changedPages.push({ rel: plan.target.rel, scripts: plan.scripts, handlers: plan.handlers, base: !!plan.base, localized: plan.used.size, dropped: plan.dropped.length });
    const page = plan.target.record && plan.target.record.original_page;
    if (page && (page.served || []).indexOf(path.posix.basename(plan.target.rel)) >= 0) {
      if (!page.grab_sha256) {
        page.grab_sha256 = page.served_sha256;
        page.grab_changes = (page.served_changes || []).slice();
      }
      page.served_sha256 = afterHash;
      page.cleanup = plan.scripts || plan.dropped.length || plan.base ? {
        what: 'removed off-site scripts and trackers',
        why: 'Scripts, tracking pixels, off-site frames, and analytics images were removed from the served page. Stylesheets, fonts, images, and media were copied under original-files/, or the reference was dropped when it could not be fetched. Links to other sites stay as links. A same-origin content security policy was added.'
      } : {
        what: 'added a content security policy',
        why: 'The served page allows only same-origin resources.'
      };
    }
  });
  lib.saveRecords(listed.records);
  listed.preserved.forEach(function (p) {
    const hash = sha256(fs.readFileSync(path.join(lib.ROOT, p.rel)));
    if (hash !== before.get(p.rel)) {
      console.error('ACCESSION CHANGED ' + p.rel);
      process.exit(1);
    }
  });
  const report = { changed: changedPages, dropped: dropped };
  fs.writeFileSync('/tmp/pb59-strip-report.json', JSON.stringify(report, null, 2));
  console.log('wrote', plans.length, 'pages;', changedPages.length, 'changed;', dropped.length, 'dropped refs;', blobs.size, 'localized blobs');
  console.log('preserved hashes unchanged:', listed.preserved.length);
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
