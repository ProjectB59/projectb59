#!/usr/bin/env node
'use strict';
// Recompute every accession hash, served-file hash, and size. Exit 1 on mismatch.
const lib = require('./integrity-lib');

const failures = [];
function fail(msg) { failures.push(msg); }

function sameChanges(a, b) {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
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

if (failures.length) {
  console.error('\n' + failures.length + ' mismatch' + (failures.length === 1 ? '' : 'es') + ':');
  failures.forEach(function (msg) { console.error(msg); });
  process.exit(1);
}
console.log('verify: ok');
