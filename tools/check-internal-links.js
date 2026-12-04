#!/usr/bin/env node
'use strict';
// Broken links that point at this site. Archived third-party snapshots are
// reported separately; phase 3 is what makes their relative links resolve.
const fs = require('fs');
const path = require('path');
const lib = require('./integrity-lib');

const ROOT = lib.ROOT;
const failures = [];

function existsRel(rel) {
  const clean = rel.split('#')[0].split('?')[0];
  if (!clean || clean === '/') return true;
  return fs.existsSync(path.join(ROOT, decodeURIComponent(clean.replace(/^\//, ''))));
}

function localTarget(fromRel, href) {
  if (!href || /^(https?:|ftp:|mailto:|javascript:|data:|#)/i.test(href)) return null;
  if (href.startsWith('//')) return null;
  const clean = href.split('#')[0].split('?')[0];
  if (!clean) return null;
  if (clean.startsWith('/')) return clean.replace(/^\//, '');
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), clean));
}

function scan(rel, html, internal, snapshots, recordFiles, mirror) {
  if (/<base href="https?:/i.test(html)) return;
  if (!/-display\.html$/i.test(rel)) {
    const sibling = rel.replace(/\.html?$/i, '-display.html');
    if (fs.existsSync(path.join(ROOT, sibling))) return;
  }
  const re = /\s(?:href|src)=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = m[1];
    const target = localTarget(rel, href);
    if (!target) continue;
    if (target.startsWith('../') || target.includes('://')) continue;
    if (existsRel(target)) continue;
    if (mirror) { snapshots.push(rel + ' -> ' + href); continue; }
    const ourRoot = /^(content\/|vault-app\/|assets\/|gaming\/|sierra\/|videos\/|index\.html|privacy\.html|rights\.html|node\.html|vault\.html|favicon|sitemap\.xml|robots\.txt)/.test(target);
    const siteNav = href.indexOf('../') >= 0 || !rel.startsWith('content/');
    if (recordFiles.has(target) || (siteNav && (ourRoot || !href.startsWith('/'))) || (href.startsWith('/') && ourRoot)) internal.push(rel + ' -> ' + href);
    else snapshots.push(rel + ' -> ' + href);
  }
}

const records = lib.loadRecords();
records.forEach(function (record) {
  (record.files || []).forEach(function (file) {
    const rel = lib.fileRel(record, file.path);
    if (!fs.existsSync(path.join(ROOT, rel))) failures.push('missing record file ' + rel);
  });
});

const redirect = JSON.parse(fs.readFileSync(path.join(ROOT, 'vault-app/id-redirect.json'), 'utf8'));
Object.keys(redirect).forEach(function (oldId) {
  if (!records.some(function (r) { return r.id === redirect[oldId]; })) failures.push('redirect target missing ' + oldId + ' -> ' + redirect[oldId]);
});

const recordFiles = new Set();
records.forEach(function (record) {
  (record.files || []).forEach(function (file) { recordFiles.add(lib.fileRel(record, file.path)); });
});
const ours = [];
const snapshots = [];
function walk(dir, base) {
  fs.readdirSync(dir).forEach(function (name) {
    const abs = path.join(dir, name);
    const rel = base ? base + '/' + name : name;
    if (fs.statSync(abs).isDirectory()) {
      if (name === 'node_modules' || name === '.git') return;
      walk(abs, rel);
      return;
    }
    if (!/\.html?$/i.test(name)) return;
    const html = fs.readFileSync(abs, 'utf8');
    const mirror = !/back to the archive|back to the vault/i.test(html);
    scan(rel, html, ours, snapshots, recordFiles, mirror);
  });
}
['index.html', 'privacy.html', 'rights.html', 'node.html', 'vault.html'].forEach(function (name) {
  if (fs.existsSync(path.join(ROOT, name))) scan(name, fs.readFileSync(path.join(ROOT, name), 'utf8'), ours, snapshots, recordFiles, false);
});
walk(path.join(ROOT, 'content'), 'content');

const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const locs = sitemap.match(/<loc>([^<]+)<\/loc>/g) || [];
locs.forEach(function (loc) {
  const url = loc.replace(/<\/?loc>/g, '').replace('https://projectb59.com/', '');
  if (url && !existsRel(url)) failures.push('sitemap gap ' + url);
});

console.log('broken links in site pages and our reader chrome:', ours.length);
ours.slice(0, 30).forEach(function (line) { console.log(line); });
console.log('relative links inside mirrored snapshots that miss a file here:', snapshots.length);
if (ours.length || failures.length) {
  failures.forEach(function (line) { console.log(line); });
  process.exit(1);
}
console.log('internal links: ok');
