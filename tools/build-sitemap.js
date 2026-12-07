#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./integrity-lib');

const ORIGIN = 'https://projectb59.com';

function lastmod(rel) {
  const out = spawnSync('git', ['log', '-1', '--pretty=%cs', '--', rel], { cwd: lib.ROOT, encoding: 'utf8' });
  const day = (out.stdout || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '2026-12-04';
}

function urlEntry(loc, day, freq, priority) {
  return '  <url>\n    <loc>' + loc + '</loc>\n    <lastmod>' + day + '</lastmod>\n    <changefreq>' + freq + '</changefreq>\n    <priority>' + priority + '</priority>\n  </url>';
}

const rows = [];
const seen = new Set();
function add(loc, rel, freq, priority) {
  if (seen.has(loc)) return;
  seen.add(loc);
  rows.push(urlEntry(loc, rel ? lastmod(rel) : '2026-12-04', freq, priority));
}

add(ORIGIN + '/', 'index.html', 'weekly', '1.0');
['node.html', 'privacy.html', 'rights.html', 'vault.html'].forEach(function (name) {
  add(ORIGIN + '/' + name, name, 'yearly', '0.3');
});

const records = lib.loadRecords();
records.forEach(function (record) {
  add(ORIGIN + '/record/' + encodeURIComponent(record.id), 'record/' + record.id, 'monthly', '0.5');
});
records.forEach(function (record) {
  const base = (record.content_path || ('content/' + record.id)).replace(/\/$/, '');
  (record.files || []).forEach(function (file) {
    const rel = base + '/' + file.path;
    add(ORIGIN + '/' + rel.split('/').map(encodeURIComponent).join('/'), rel, 'monthly', file.entry ? '0.6' : '0.4');
  });
});

const redirect = JSON.parse(fs.readFileSync(path.join(lib.ROOT, 'vault-app/id-redirect.json'), 'utf8'));
Object.keys(redirect).forEach(function (oldId) {
  const dir = path.join(lib.ROOT, 'content', oldId);
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir).forEach(function (name) {
    const rel = 'content/' + oldId + '/' + name;
    const abs = path.join(lib.ROOT, rel);
    if (!fs.statSync(abs).isFile()) return;
    const head = fs.readFileSync(abs).slice(0, 2500).toString('utf8');
    if (!/http-equiv="refresh"|This record was reclassif/i.test(head)) return;
    add(ORIGIN + '/' + rel.split('/').map(encodeURIComponent).join('/'), rel, 'yearly', '0.1');
  });
});

const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + '\n</urlset>\n';
fs.writeFileSync(path.join(lib.ROOT, 'sitemap.xml'), xml);
console.log('sitemap urls', rows.length);
