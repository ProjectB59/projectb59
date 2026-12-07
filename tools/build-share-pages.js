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

function resolveLocal(record, src) {
  if (!src || /^https?:/i.test(src) || src.startsWith('data:') || src.startsWith('//')) return '';
  const clean = src.split('?')[0].split('#')[0];
  const abs = clean.startsWith('/')
    ? path.join(lib.ROOT, decodeURIComponent(clean.replace(/^\//, '')))
    : path.join(lib.ROOT, contentDir(record), decodeURIComponent(clean));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return '';
  if (!/\.(jpe?g|png|gif|webp)$/i.test(abs)) return '';
  const rel = path.relative(lib.ROOT, abs).split(path.sep).join('/');
  return ORIGIN + '/' + rel.split('/').map(function (part) { return encodeURIComponent(part); }).join('/');
}

function cardImage(record) {
  const entry = entryFile(record);
  const found = [];
  if (entry && /\.html?$/i.test(entry.path)) {
    const abs = path.join(lib.ROOT, contentDir(record), entry.path);
    if (fs.existsSync(abs)) {
      const html = fs.readFileSync(abs, 'utf8');
      const re = /<img\b[^>]*>/gi;
      let m;
      while ((m = re.exec(html))) {
        const src = (m[0].match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i) || []).slice(1).filter(Boolean)[0];
        const url = resolveLocal(record, src);
        const alt = (m[0].match(/\balt\s*=\s*"([^"]*)"/i) || [])[1] || '';
        if (url) found.push({ url: url, alt: alt });
      }
    }
  }
  const portrait = found.filter(function (img) { return /portrait/i.test(img.alt); })[0];
  if (portrait) return portrait.url;
  const photo = found.filter(function (img) { return !/banner1\.jpg$/i.test(img.url) && !/pixel\.gif$/i.test(img.url); })[0];
  if (photo) return photo.url;
  const dir = path.join(lib.ROOT, contentDir(record), 'original-files', 'prz.jpg');
  if (fs.existsSync(dir)) return ORIGIN + '/' + contentDir(record) + '/original-files/prz.jpg';
  return (found[0] && found[0].url) || HERO;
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
