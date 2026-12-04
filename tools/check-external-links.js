#!/usr/bin/env node
'use strict';
// Weekly check. A failure here opens an issue. It does not block a merge.
const fs = require('fs');
const lib = require('./integrity-lib');

function urlsIn(text) {
  return (String(text || '').match(/https?:\/\/[^\s<>"']+/g) || []).map(function (url) {
    return url.replace(/[),.;]+$/, '');
  });
}

const seen = new Set();
const urls = [];
lib.loadRecords().forEach(function (record) {
  urlsIn(record.citation).concat(urlsIn(record.external_url)).forEach(function (url) {
    if (seen.has(url)) return;
    seen.add(url);
    urls.push({ id: record.id, url: url });
  });
});

function fetchStatus(url) {
  return new Promise(function (resolve) {
    const libhttp = url.startsWith('https:') ? require('https') : require('http');
    const req = libhttp.get(url, { timeout: 15000, headers: { 'User-Agent': 'ProjectB59-linkcheck/1.0' } }, function (res) {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('timeout', function () { req.destroy(); resolve(0); });
    req.on('error', function () { resolve(0); });
  });
}

(async function () {
  const bad = [];
  for (let i = 0; i < urls.length; i++) {
    const status = await fetchStatus(urls[i].url);
    if (status < 200 || status >= 400) bad.push(urls[i].id + '\t' + status + '\t' + urls[i].url);
  }
  const report = bad.length
    ? bad.length + ' external link(s) did not answer:\n' + bad.join('\n') + '\n'
    : 'external links: ok\n';
  fs.writeFileSync('external-link-report.txt', report);
  process.stdout.write(report);
  process.exit(bad.length ? 1 : 0);
})();
