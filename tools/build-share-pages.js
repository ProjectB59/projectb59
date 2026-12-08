#!/usr/bin/env node
'use strict';
// One X-safe URL per record: /record/<id> with no hash. The file is the
// object key, because this site's host does not map name.html to /name.
// The page carries the card tags and sends a person on to the one original.
const fs = require('fs');
const path = require('path');
const lib = require('./integrity-lib');
const off = require('./offsite');

const ORIGIN = 'https://projectb59.com';
const HERO = ORIGIN + '/assets/vault/hero.jpg';
const OUT = path.join(lib.ROOT, 'record');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function plain(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function blurb(record) {
  let text = plain(record.description || record.title || record.id);
  text = text.replace(/\s*It also contains the first print appearance of the observation later shortened to information wants to be free\.?/i, '');
  if (text.length > 200) text = text.slice(0, 197).replace(/\s+\S*$/, '') + '…';
  return text || record.id;
}

function entryFile(record) {
  return (record.files || []).filter(function (f) { return f.entry; })[0] || (record.files || [])[0];
}

function contentDir(record) {
  return (record.content_path || ('content/' + record.id)).replace(/\/$/, '');
}

function publicPath(record, filePath) {
  const rel = contentDir(record) + '/' + filePath;
  return '/' + rel.split('/').map(function (part) { return encodeURIComponent(part); }).join('/');
}

function toUrl(abs) {
  const rel = path.relative(lib.ROOT, abs).split(path.sep).join('/');
  return ORIGIN + '/' + rel.split('/').map(function (part) { return encodeURIComponent(part); }).join('/');
}

function readImageSize(abs) {
  let fd;
  try { fd = fs.openSync(abs, 'r'); } catch (e) { return null; }
  try {
    const head = Buffer.alloc(32);
    const n = fs.readSync(fd, head, 0, 32, 0);
    if (n >= 24 && head[0] === 0x89 && head.toString('ascii', 1, 4) === 'PNG') {
      return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
    }
    if (n >= 10 && head.toString('ascii', 0, 3) === 'GIF') {
      return { w: head.readUInt16LE(6), h: head.readUInt16LE(8) };
    }
    if (n >= 30 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') {
      const kind = head.toString('ascii', 12, 16);
      if (kind === 'VP8X') {
        return {
          w: 1 + (head[24] | (head[25] << 8) | (head[26] << 16)),
          h: 1 + (head[27] | (head[28] << 8) | (head[29] << 16))
        };
      }
      if (kind === 'VP8 ') return { w: head.readUInt16LE(26) & 0x3fff, h: head.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') {
        const b0 = head[21], b1 = head[22], b2 = head[23], b3 = head[24];
        return {
          w: 1 + (((b1 & 0x3f) << 8) | b0),
          h: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
        };
      }
      return null;
    }
    if (!(head[0] === 0xff && head[1] === 0xd8)) return null;
    const buf = Buffer.alloc(512 * 1024);
    const n2 = fs.readSync(fd, buf, 0, buf.length, 0);
    const b = buf.slice(0, n2);
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      if (i + 4 > b.length) break;
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      }
      if (len < 2) break;
      i += 2 + len;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function attr(tag, name) {
  const re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = tag.match(re);
  return m ? (m[1] || m[2] || m[3] || '') : '';
}

function urlsOf(value) {
  if (!value) return [];
  return value.split(',').map(function (part) { return part.trim().split(/\s+/)[0]; }).filter(Boolean);
}

// Spacers, bullets, theme chrome, and promo art are not the record's figure.
function isChrome(name, alt, cls) {
  const file = String(name || '');
  const blob = (file + ' ' + (alt || '') + ' ' + (cls || '')).toLowerCase();
  if (/(?:^|[^a-z])(pixel|spacer|blank|arrow|bullet)(?:[^a-z]|$)/i.test(file)) return true;
  if (/favicon|apple-icon|apple-touch|android-icon|touch-icon/.test(blob)) return true;
  if (/avatar\.jpg$/.test(file.toLowerCase())) return true;
  if (/emailgwu|emailaddr|charity-navigator|paypal|valid-html|spinner/.test(blob)) return true;
  if (/header-logo|efflogo|donate|year-end|monogram|custom-logo|site-logo|comic-logo|popup/.test(blob)) return true;
  if (/banner1\.jpg|sprite|emoji|smiley/.test(blob)) return true;
  if (/logo/.test(file.toLowerCase())) return true;
  if (/(^|[^a-z])(icon|badge|button)([^a-z]|$)/.test(blob)) return true;
  return false;
}

function classify(abs, alt, cls) {
  const dim = readImageSize(abs);
  if (!dim || !dim.w || !dim.h) return null;
  const name = path.basename(abs);
  const aspect = Math.max(dim.w / dim.h, dim.h / dim.w);
  const chrome = isChrome(name, alt, cls);
  const strip = dim.w < 8 || dim.h < 8 || dim.h < 90 || aspect > 3.2;
  // Square loading marks and tiny badges, not a diagram or a portrait.
  const icon = aspect <= 1.15 && Math.max(dim.w, dim.h) <= 220;
  const figure = !chrome && !strip && !icon && dim.w >= 100 && dim.h >= 100 && aspect <= 3.2;
  return {
    abs: abs,
    alt: alt || '',
    w: dim.w,
    h: dim.h,
    area: dim.w * dim.h,
    figure: figure,
    large: figure && dim.w >= 600 && dim.h >= 300
  };
}

function resolveAbs(record, src) {
  if (!src || src.startsWith('data:') || src.startsWith('//')) return '';
  let clean = src.split('#')[0];
  clean = clean.replace(/^https?:\/\/(www\.)?projectb59\.com/i, '');
  if (/^https?:/i.test(clean)) return matchRemote(record, src);
  clean = clean.split('?')[0];
  if (!clean) return '';
  let decoded;
  try { decoded = decodeURIComponent(clean); } catch (e) { decoded = clean; }
  const abs = decoded.startsWith('/')
    ? path.join(lib.ROOT, decoded.replace(/^\//, ''))
    : path.join(lib.ROOT, contentDir(record), decoded);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return '';
  if (!/\.(jpe?g|png|gif|webp)$/i.test(abs)) return '';
  return abs;
}

const imageListCache = new Map();
function listImages(record) {
  const dir = path.join(lib.ROOT, contentDir(record));
  if (imageListCache.has(dir)) return imageListCache.get(dir);
  const out = [];
  function walk(d) {
    if (!fs.existsSync(d)) return;
    fs.readdirSync(d).forEach(function (name) {
      const abs = path.join(d, name);
      let st;
      try { st = fs.statSync(abs); } catch (e) { return; }
      if (st.isDirectory()) walk(abs);
      else if (/\.(jpe?g|png|gif|webp)$/i.test(name)) out.push(abs);
    });
  }
  walk(dir);
  imageListCache.set(dir, out);
  return out;
}

// A saved local copy of an image the page still names with the original URL.
function matchRemote(record, src) {
  let base;
  try { base = path.basename(new URL(src).pathname); } catch (e) { return ''; }
  if (!/\.(jpe?g|png|gif|webp)$/i.test(base)) return '';
  let stem = base.replace(/\.(jpe?g|png|gif|webp)$/i, '');
  stem = stem.replace(/\.(jpe?g|png|gif|webp)$/i, '');
  if (stem.length < 8) return '';
  const hits = listImages(record).filter(function (abs) {
    const name = path.basename(abs);
    return name === base || name.endsWith('-' + base) || name.indexOf(stem) !== -1;
  });
  if (!hits.length) return '';
  hits.sort(function (a, b) {
    const da = readImageSize(a) || { w: 0, h: 0 };
    const db = readImageSize(b) || { w: 0, h: 0 };
    return (db.w * db.h) - (da.w * da.h);
  });
  return hits[0];
}

function explicitPreview(record) {
  const dir = path.join(lib.ROOT, contentDir(record));
  const names = ['preview.png', 'card.png'];
  for (let i = 0; i < names.length; i++) {
    const abs = path.join(dir, names[i]);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const dim = readImageSize(abs);
    if (dim && dim.w >= 600 && dim.h >= 300) return abs;
  }
  return '';
}

function entryHtml(record) {
  const entry = entryFile(record);
  if (!entry || !/\.html?$/i.test(entry.path)) return '';
  const abs = path.join(lib.ROOT, contentDir(record), entry.path);
  if (!fs.existsSync(abs)) return '';
  return fs.readFileSync(abs, 'utf8');
}

function classicImage(record) {
  const html = entryHtml(record);
  if (!html) return null;
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const abs = resolveAbs(record, attr(m[0], 'src'));
    if (!abs) continue;
    const name = path.basename(abs);
    if (/banner1\.jpg$/i.test(name) || /pixel\.gif$/i.test(name)) continue;
    if (/(?:^|[^a-z])(pixel|spacer|blank)(?:[^a-z]|$)/i.test(name)) continue;
    return { abs: abs, alt: attr(m[0], 'alt'), cls: attr(m[0], 'class') };
  }
  return null;
}

function bestFigure(record) {
  const html = entryHtml(record);
  const found = [];
  const seen = new Set();
  function push(info) {
    if (!info || seen.has(info.abs)) return;
    seen.add(info.abs);
    found.push(info);
  }
  if (html) {
    const re = /<(img|source|meta)\b[^>]*>/gi;
    let m;
    while ((m = re.exec(html))) {
      const tag = m[0];
      const alt = attr(tag, 'alt');
      const cls = attr(tag, 'class');
      const promo = /aria-label\s*=\s*"[^"]*(follow|subscribe|newsletter|donate|watch the nobel)/i.test(html.slice(Math.max(0, m.index - 500), m.index));
      let urls = [];
      if (/^<meta/i.test(tag)) {
        if (!/property\s*=\s*["']og:image["']/i.test(tag) && !/name\s*=\s*["']twitter:image["']/i.test(tag)) continue;
        urls = [attr(tag, 'content')];
      } else {
        urls = [attr(tag, 'data-src'), attr(tag, 'src')].concat(urlsOf(attr(tag, 'data-srcset'))).concat(urlsOf(attr(tag, 'srcset')));
      }
      let best = null;
      urls.forEach(function (src) {
        if (!src) return;
        const abs = resolveAbs(record, src);
        if (!abs) return;
        const info = classify(abs, alt, cls);
        if (!info || promo) return;
        if (!best || info.area > best.area) best = info;
      });
      push(best);
    }
  }
  const figures = found.filter(function (img) { return img.figure; });
  const substantial = figures.filter(function (img) { return img.area >= 50000; });
  if (substantial.length) return substantial[0].abs;
  const large = figures.filter(function (img) { return img.large; });
  if (large.length) return large[0].abs;
  if (!figures.length) return '';
  const ranked = figures.slice().sort(function (a, b) { return b.area - a.area; });
  return ranked[0].abs;
}

function cardImage(record) {
  const preview = explicitPreview(record);
  if (preview) return toUrl(preview);
  // The lead picture already on the page stays when it is a real figure.
  // A spacer, a banner, or a tiny decoration does not.
  const classic = classicImage(record);
  if (classic) {
    const info = classify(classic.abs, classic.alt, classic.cls);
    if (info && (info.large || (info.figure && info.area >= 50000))) return toUrl(classic.abs);
  }
  const picked = bestFigure(record);
  if (picked) return toUrl(picked);
  const prz = path.join(lib.ROOT, contentDir(record), 'original-files', 'prz.jpg');
  if (fs.existsSync(prz)) {
    const info = classify(prz, 'portrait', '');
    if (info && info.figure) return toUrl(prz);
  }
  return HERO;
}

function page(record) {
  const entry = entryFile(record);
  const target = entry ? publicPath(record, entry.path) : '/';
  const share = ORIGIN + '/record/' + encodeURIComponent(record.id);
  const title = plain(record.title) || record.id;
  const description = blurb(record);
  const image = cardImage(record);
  return '<!DOCTYPE html>\n<html lang="en">\n<head>' +
    '<meta http-equiv="Content-Security-Policy" content="' + off.CSP + '">' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + esc(title) + '</title>' +
    '<meta name="description" content="' + esc(description) + '">' +
    '<link rel="canonical" href="' + esc(share) + '">' +
    '<meta property="og:type" content="article">' +
    '<meta property="og:site_name" content="Project B59: The Archive">' +
    '<meta property="og:title" content="' + esc(title) + '">' +
    '<meta property="og:description" content="' + esc(description) + '">' +
    '<meta property="og:url" content="' + esc(share) + '">' +
    '<meta property="og:image" content="' + esc(image) + '">' +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<meta name="twitter:title" content="' + esc(title) + '">' +
    '<meta name="twitter:description" content="' + esc(description) + '">' +
    '<meta name="twitter:image" content="' + esc(image) + '">' +
    '<meta http-equiv="refresh" content="0; url=' + esc(target) + '">' +
    '</head>\n<body>' +
    '<p><a href="' + esc(target) + '">' + esc(title) + '</a></p>' +
    '</body>\n</html>\n';
}

function buildSharePages() {
  fs.mkdirSync(OUT, { recursive: true });
  const records = lib.loadRecords();
  const keep = new Set();
  records.forEach(function (record) {
    const name = record.id;
    if (!/^B59-/.test(name)) throw new Error('unexpected id ' + name);
    fs.writeFileSync(path.join(OUT, name), page(record));
    keep.add(name);
  });
  fs.readdirSync(OUT).forEach(function (name) {
    if (!keep.has(name)) fs.unlinkSync(path.join(OUT, name));
  });
  console.log('share pages', keep.size);
}

if (require.main === module) buildSharePages();

module.exports = { cardImage: cardImage, readImageSize: readImageSize, HERO: HERO };
