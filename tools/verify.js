#!/usr/bin/env node
'use strict';
// Recompute every accession hash, served-file hash, and size. Exit 1 on mismatch.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const lib = require('./integrity-lib');

// One-line switch. Set this to 'fail' after next week's takedown.
const FULL_COPY_WITHOUT_RIGHTS = 'warn';

const failures = [];
function fail(msg) { failures.push(msg); }

function sameChanges(a, b) {
  const left = a || [];
  const right = b || [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if ((left[i].what || '') !== (right[i].what || '')) return false;
    if ((left[i].why || '') !== (right[i].why || '')) return false;
    // A squash merge replaces branch SHAs. When both sides name the same
    // commit, the date has to match too. A null commit is the branch diff,
    // and it still matches the squash commit's description.
    if (left[i].commit && left[i].commit === right[i].commit && (left[i].date || '') !== (right[i].date || '')) return false;
  }
  return true;
}

const records = lib.loadRecords();
const baseline = lib.baselineRecords();
const baseById = new Map(baseline.map(function (r) { return [r.id, r]; }));
const hashCases = [];
const sizeCases = [];

records.forEach(function (record, index) {
  let stamped;
  try {
    stamped = lib.stampRecord(record);
  } catch (e) {
    fail(record.id + ' could not be recomputed: ' + e.message);
    return;
  }
  if (record.hash) fail(record.id + ' still has a hash field');
  if (record.accession_sha256 !== stamped.accession_sha256) fail(record.id + ' accession hash changed');
  if (record.accession_commit !== stamped.accession_commit) fail(record.id + ' accession commit mismatch');
  if (record.accession_path !== stamped.accession_path) fail(record.id + ' accession path mismatch');
  if ((record.source_sha256 || null) !== (stamped.source_sha256 || null)) fail(record.id + ' source hash mismatch');
  if ((record.source_commit || null) !== (stamped.source_commit || null)) fail(record.id + ' source commit mismatch');
  if ((record.source_path || null) !== (stamped.source_path || null)) fail(record.id + ' source path mismatch');
  if (!sameChanges(record.changes, stamped.changes)) fail(record.id + ' change log does not match the recomputed history');
  (record.files || []).forEach(function (file, i) {
    const expect = stamped.files[i];
    if (!expect || file.path !== expect.path || file.sha256 !== expect.sha256 || file.size !== expect.size) {
      fail(record.id + ' served file metadata mismatch for ' + file.path);
    }
  });

  const base = baseById.get(record.id);
  if (!base) {
    fail(record.id + ' is not on ' + lib.mainRecordsRev());
    return;
  }
  const recorded = base.accession_sha256 || base.hash;
  if (recorded !== record.accession_sha256) fail(record.id + ' accession hash is not the recorded hash');

  const served = new Set((record.files || []).map(function (f) { return f.sha256; }));
  if (!served.has(recorded)) {
    if (record.accession_path) {
      const blob = lib.blobBytes(record.accession_commit, record.accession_path);
      const ok = lib.sha256(blob) === record.accession_sha256;
      if (!ok) fail(record.id + ' accession blob check failed');
      hashCases.push({
        id: record.id,
        commit: record.accession_commit,
        path: record.accession_path,
        ok: ok
      });
    } else {
      const disk = lib.readFileBytes(record.source_path);
      const blob = lib.blobBytes(record.source_commit, record.source_path);
      const ok = disk && lib.sha256(disk) === record.source_sha256 && lib.sha256(blob) === record.source_sha256;
      if (!ok) fail(record.id + ' source PDF check failed');
      const logged = (record.changes || []).some(function (c) {
        return /uncommitted working copy/.test(c.what || '');
      });
      if (!logged) fail(record.id + ' October hash error is not in the change log');
      hashCases.push({
        id: record.id,
        commit: record.source_commit,
        path: record.source_path,
        ok: ok,
        source: true
      });
    }
  }

  (record.files || []).forEach(function (file) {
    const old = (base.files || []).find(function (f) { return f.path === file.path; });
    if (old && old.size !== file.size) {
      sizeCases.push({ id: record.id, path: file.path, was: old.size, now: file.size, delta: file.size - old.size });
    }
  });

  (record.changes || []).forEach(function (change) {
    if (change.what !== 'banner text Vault to Archive') return;
    (record.files || []).forEach(function (file) {
      const rel = lib.fileRel(record, file.path);
      let after;
      try { after = lib.blobBytes(change.commit, rel); } catch (e) { return; }
      let before;
      try { before = lib.blobBytes(change.commit + '^', rel); } catch (e) { return; }
      if (before.equals(after)) return;
      if (!lib.isBannerOnly(before, after)) fail(record.id + ' claims source text was unchanged in ' + change.commit);
    });
  });

  if ((index + 1) % 40 === 0) process.stderr.write('verified ' + (index + 1) + '/' + records.length + '\n');
});

console.log('records ' + records.length);
console.log('hash cases that do not match a served file: ' + hashCases.length);
hashCases.forEach(function (row) {
  const kind = row.source ? 'source PDF byte-checked' : 'accession byte-checked';
  console.log(row.id + '\t' + kind + '\t' + row.commit + '\t' + row.path + '\t' + (row.ok ? 'ok' : 'FAIL'));
});
console.log('catalog sizes that were stale and now match the served file: ' + sizeCases.length);
sizeCases.forEach(function (row) {
  console.log(row.id + '\t' + row.path + '\t' + row.was + ' -> ' + row.now + '\t' + (row.delta > 0 ? '+' : '') + row.delta);
});

const known = new Set();
records.forEach(function (record) {
  (record.files || []).forEach(function (file) { known.add(lib.fileRel(record, file.path)); });
});
const redirect = JSON.parse(fs.readFileSync(path.join(lib.ROOT, 'vault-app/id-redirect.json'), 'utf8'));
function shaFile(rel) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(lib.ROOT, rel))).digest('hex');
}
function walk(dir) {
  fs.readdirSync(dir).forEach(function (name) {
    const abs = path.join(dir, name);
    const rel = path.relative(lib.ROOT, abs).split(path.sep).join('/');
    if (fs.statSync(abs).isDirectory()) {
      if (rel === 'content/feed-media') return;
      walk(abs);
      return;
    }
    if (known.has(rel)) return;
    const head = fs.readFileSync(abs).slice(0, 2500).toString('utf8');
    if (/http-equiv="refresh"|This record was reclassif/i.test(head)) return;
    const oldId = rel.split('/')[1];
    const target = redirect[oldId];
    if (target) {
      const canon = 'content/' + target + '/' + name;
      if (fs.existsSync(path.join(lib.ROOT, canon)) && shaFile(rel) === shaFile(canon)) return;
    }
    fail('orphan file ' + rel);
  });
}
walk(path.join(lib.ROOT, 'content'));

records.forEach(function (record) {
  const share = path.join(lib.ROOT, 'record', record.id);
  if (!fs.existsSync(share)) fail('missing share page record/' + record.id);
  else {
    const page = fs.readFileSync(share, 'utf8');
    if (page.indexOf('https://projectb59.com/record/' + record.id) < 0) fail('share page record/' + record.id + ' has no canonical card url');
    if (page.indexOf('property="og:image"') < 0) fail('share page record/' + record.id + ' has no card image');
  }
});

const indexOut = path.join(lib.ROOT, 'vault-app/fulltext-index.json');
const indexTmp = path.join(lib.ROOT, '.fulltext-index-check.json');
const built = spawnSync(process.execPath, ['tools/build-fulltext-index.js'], {
  cwd: lib.ROOT,
  env: Object.assign({}, process.env, { INDEX_OUT: indexTmp }),
  encoding: 'utf8'
});
if (built.status !== 0) fail('could not rebuild the search index');
else if (!fs.readFileSync(indexOut).equals(fs.readFileSync(indexTmp))) fail('search index drift');
if (fs.existsSync(indexTmp)) fs.unlinkSync(indexTmp);

const rightsAllow = { 'public-domain': 1, 'licensed': 1, 'permission': 1 };
const rightsWarnings = [];
records.forEach(function (record) {
  if (record.page_kind !== 'full text' || record.own_work) return;
  if (rightsAllow[record.rights_status]) return;
  rightsWarnings.push(record.id + ' serves a full copy without a rights status that allows it');
});
if (FULL_COPY_WITHOUT_RIGHTS === 'fail') rightsWarnings.forEach(fail);
else if (rightsWarnings.length) console.log('rights warning (' + rightsWarnings.length + ', not blocking): ' + FULL_COPY_WITHOUT_RIGHTS);

const offsite = require('./offsite');
const servedPages = offsite.listTargets();
servedPages.targets.forEach(function (target) {
  const html = fs.readFileSync(path.join(lib.ROOT, target.rel), 'utf8');
  offsite.problemsIn(html, { appScripts: target.appScripts }).forEach(function (problem) {
    fail(target.rel + ' off-site load: ' + problem);
  });
});
console.log('served html checked for off-site scripts, frames, stylesheets, fonts, images, and trackers: ' + servedPages.targets.length);
servedPages.targets.forEach(function (target) {
  const html = fs.readFileSync(path.join(lib.ROOT, target.rel), 'utf8');
  const found = html.match(/Content-Security-Policy" content="([^"]+)"/);
  if (found && found[1] !== offsite.CSP) fail(target.rel + ' content security policy is not the site policy');
});
const radioSrc = fs.readFileSync(path.join(lib.ROOT, 'vault-app/radio.js'), 'utf8');
const radioHosts = [];
const radioRe = /https?:\/\/([^\/'")\s]+)/g;
let radioMatch;
while ((radioMatch = radioRe.exec(radioSrc))) {
  if (radioHosts.indexOf(radioMatch[1]) < 0) radioHosts.push(radioMatch[1]);
}
const firstPartyRadio = /^(.*\.)?(nodeb59\.com|projectb59\.com)$/i;
radioHosts.forEach(function (host) {
  if (firstPartyRadio.test(host)) return;
  if (offsite.CSP.indexOf(host) !== -1) fail('content security policy allows third-party radio host ' + host);
});
if (offsite.CSP.indexOf('https://stream.nodeb59.com') < 0) fail('content security policy does not allow the Channel 59 player');
if (offsite.CSP.indexOf('https://node.nodeb59.com') < 0 || offsite.CSP.indexOf('wss://node.nodeb59.com') < 0) fail('content security policy does not allow the node status poll and live IRC');
console.log('radio hosts: ' + radioHosts.join(', '));

if (failures.length) {
  console.error('\n' + failures.length + ' mismatch' + (failures.length === 1 ? '' : 'es') + ':');
  failures.forEach(function (msg) { console.error(msg); });
  process.exit(1);
}
console.log('verify: ok');
