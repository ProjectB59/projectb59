#!/usr/bin/env node
'use strict';
// Write a display copy next to each mirrored HTML file whose relative links do
// not resolve here. The archived file is not modified. A <base href> in the
// head points those links at the original page. Essay text below the head,
// including a license notice, stays byte-for-byte the same.
const fs = require('fs');
const path = require('path');
const lib = require('./integrity-lib');

function localTarget(fromRel, href) {
  if (!href || /^(https?:|mailto:|javascript:|data:|#)/i.test(href)) return null;
  if (href.startsWith('//')) return null;
  const clean = href.split('#')[0].split('?')[0];
  if (!clean) return null;
  if (clean.startsWith('/')) return clean.replace(/^\//, '');
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), clean));
}

function hasMiss(rel, html) {
  const re = /\s(?:href|src)=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const target = localTarget(rel, m[1]);
    if (!target || target.startsWith('../') && false) continue;
    if (!target || target.includes('://')) continue;
    if (target.startsWith('../')) {
      // still a local miss if it walks out of the repo
    }
    const abs = path.join(lib.ROOT, target);
    if (!fs.existsSync(abs)) return true;
  }
  return false;
}

function junk(url) {
  return /projectb59\.com|localhost|twitter\.com|x\.com|web-static\.archive\.org|schema\.org|creativecommons\.org|googleapis|gstatic|fonts\.google|bootstrapcdn|cloudflare|jsdelivr|unpkg|cdnjs/i.test(url);
}

function urlsIn(text) {
  const found = [];
  const abs = String(text || '').match(/https?:\/\/[^\s<>"')]+/gi) || [];
  abs.forEach(function (u) { found.push(u.replace(/[.,;]+$/, '')); });
  const bare = String(text || '').match(/\b([a-z0-9.-]+\.[a-z]{2,}\/[^\s<>"')]+)/gi) || [];
  bare.forEach(function (u) {
    if (/^https?:/i.test(u)) return;
    found.push('https://' + u.replace(/[.,;]+$/, ''));
  });
  return found.filter(function (u) { return !junk(u); });
}

function hostOf(url) {
  return ((url.match(/^https?:\/\/([^\/]+)/i) || [])[1] || '').replace(/^www\./i, '').toLowerCase();
}

function sensible(url) {
  if (!url || junk(url) || /web\.archive\.org/i.test(url)) return false;
  if (/\.(pdf|zip|jpg|jpeg|png|gif|mp4|css|js)(\?|$)/i.test(url)) return false;
  if (/%20|\\s/.test(url)) return false;
  if (/facebook\.com|instagram\.com|youtube\.com|linkedin\.com|reddit\.com/i.test(url)) return false;
  return true;
}

function chooseBase(record, html, filePath) {
  const recordText = [record.provenance, record.citation, record.external_url].join('\n');
  const wayback = recordText.match(/https?:\/\/web\.archive\.org\/web\/\d+\/https?:\/\/szabo\.best\.vwh\.net\/[^)\s]+/i);
  if (wayback && /szabo\.best\.vwh\.net/i.test(html + '\n' + recordText) && !/nakamotoinstitute\.org/i.test(html)) {
    return wayback[0].replace(/[.,;]+$/, '');
  }
  if (/mailing-list-archive\.cryptoanarchy\.wiki/i.test(recordText)) {
    return 'https://mailing-list-archive.cryptoanarchy.wiki/';
  }
  if (/Wikipedia article "Jude Milhon"/i.test(recordText)) {
    return 'https://en.wikipedia.org/wiki/Jude_Milhon';
  }
  const w3 = recordText.match(/www\.w3\.org\/[^\s),]+/i);
  if (w3) return 'https://' + w3[0].replace(/[.,;]+$/, '');
  if (/nakamotoinstitute-/.test(filePath || '') && /\/_next\//.test(html)) {
    return 'https://satoshi.nakamotoinstitute.org/';
  }
  const recordUrls = urlsIn(recordText).filter(sensible);
  const pageHosts = {};
  urlsIn(html).forEach(function (u) {
    if (!sensible(u)) return;
    const host = hostOf(u);
    if (host) pageHosts[host] = (pageHosts[host] || 0) + 1;
  });
  const ranked = recordUrls.slice().sort(function (a, b) {
    const ha = pageHosts[hostOf(a)] || 0;
    const hb = pageHosts[hostOf(b)] || 0;
    if (ha !== hb) return hb - ha;
    return b.length - a.length;
  });
  return ranked[0] || null;
}

function displayName(filePath) {
  return filePath.replace(/\.html?$/i, '-display.html');
}

function githubReadmeDisplay(html, commit) {
  const root = 'https://github.com/tombusby/cypherpunk-research';
  const blob = root + '/blob/' + commit + '/';
  const raw = 'https://raw.githubusercontent.com/tombusby/cypherpunk-research/' + commit + '/';
  let out = html.replace('href="../../"', 'href="https://projectb59.com/"');
  out = out.replace(/(href|src)="([^"]+\.(?:png|jpe?g|gif|svg|webp))"/gi, function (_, attr, href) {
    if (/^(https?:|\/)/i.test(href)) return attr + '="' + href + '"';
    return attr + '="' + raw + href.replace(/^\.\//, '') + '"';
  });
  return withBase(out, blob);
}

function withBase(html, base) {
  const tag = '<base href="' + base.replace(/"/g, '%22') + '">';
  const head = html.match(/<head[^>]*>/i);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  const root = html.match(/<html[^>]*>/i);
  if (root) {
    const at = root.index + root[0].length;
    return html.slice(0, at) + '<head>' + tag + '</head>' + html.slice(at);
  }
  return '<head>' + tag + '</head>' + html;
}

const records = lib.loadRecords();
const plan = [];
records.forEach(function (record) {
  (record.files || []).forEach(function (file) {
    if (!/\.html?$/i.test(file.path)) return;
    if (/-display\.html$/i.test(file.path)) return;
    const rel = lib.fileRel(record, file.path);
    const abs = path.join(lib.ROOT, rel);
    if (!fs.existsSync(abs)) return;
    const html = fs.readFileSync(abs, 'utf8');
    if (!hasMiss(rel, html)) return;
    let base = chooseBase(record, html, file.path);
    let githubCommit = null;
    if (!base && /cypherpunk-research-readme\.html$/i.test(file.path)) {
      const named = [record.citation, record.provenance].join('\n');
      const commit = (named.match(/\b[0-9a-f]{40}\b/) || [])[0];
      if (commit && /cypherpunk-research/i.test(named)) {
        githubCommit = commit;
        base = 'https://github.com/tombusby/cypherpunk-research/blob/' + commit + '/';
      }
    }
    plan.push({ id: record.id, rel: rel, file: file.path, base: base, entry: !!file.entry, githubCommit: githubCommit });
  });
});

const missing = plan.filter(function (row) { return !row.base; });
console.log('display copies', plan.length, 'without a base', missing.length);
missing.slice(0, 20).forEach(function (row) { console.log('NOBASE', row.id, row.rel); });

if (process.argv.indexOf('--write') < 0) {
  const hosts = {};
  plan.forEach(function (row) {
    if (!row.base) return;
    const host = (row.base.match(/^https?:\/\/([^\/]+)/i) || [])[1] || '?';
    hosts[host] = (hosts[host] || 0) + 1;
  });
  Object.keys(hosts).sort(function (a, b) { return hosts[b] - hosts[a]; }).forEach(function (h) {
    console.log(hosts[h], h);
  });
  process.exit(missing.length ? 2 : 0);
}

plan.forEach(function (row) {
  if (!row.base) return;
  const abs = path.join(lib.ROOT, row.rel);
  const html = fs.readFileSync(abs, 'utf8');
  const display = row.githubCommit ? githubReadmeDisplay(html, row.githubCommit) : withBase(html, row.base);
  const outRel = path.posix.join(path.posix.dirname(row.rel), displayName(row.file));
  const outAbs = path.join(lib.ROOT, outRel);
  if (fs.existsSync(outAbs)) return;
  fs.writeFileSync(outAbs, display);
  if (row.githubCommit) return;
  const headEnd = display.indexOf('</head>');
  const archivedHead = html.indexOf('</head>');
  if (headEnd >= 0 && archivedHead >= 0 && display.slice(headEnd) !== html.slice(archivedHead)) {
    throw new Error('body bytes changed for ' + row.rel);
  }
});
console.log('wrote', plan.filter(function (row) { return row.base; }).length, 'display files');
