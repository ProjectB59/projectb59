'use strict';
// Shared catalog integrity helpers. Hash and size values are always computed
// from file bytes or from git blobs. Nothing in here invents a checksum.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const RECORDS_PATH = path.join(ROOT, 'vault-app/records.js');
const ERROR_RECORD_ID = 'B59-401.001';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function git(args, encoding) {
  const r = spawnSync('git', args, {
    cwd: ROOT,
    maxBuffer: 80 * 1024 * 1024,
    encoding: encoding
  });
  if (r.status !== 0) {
    const err = Buffer.isBuffer(r.stderr) ? r.stderr.toString('utf8') : String(r.stderr || '');
    const error = new Error('git ' + args.join(' ') + ' failed: ' + err.slice(0, 400));
    error.code = 'GIT';
    throw error;
  }
  return r.stdout;
}

function gitText(args) {
  return git(args, 'utf8');
}

function gitBuf(args) {
  return git(args, 'buffer');
}

function parseRecordsSource(src) {
  let s = String(src);
  const start = s.indexOf('window.B59_RECORDS');
  if (start < 0) throw new Error('records assignment not found');
  s = s.slice(start).replace(/^window\.B59_RECORDS\s*=\s*/, '');
  // End at the statement semicolon. A later tool wrapper can contain brackets,
  // so the last bracket in the file is not a safe end marker.
  const semi = s.lastIndexOf(';');
  if (semi >= 0) s = s.slice(0, semi);
  return JSON.parse(s.trim());
}

function loadRecords() {
  return parseRecordsSource(fs.readFileSync(RECORDS_PATH, 'utf8'));
}

function loadRecordsAt(rev) {
  const buf = gitBuf(['cat-file', 'blob', rev + ':vault-app/records.js']);
  return parseRecordsSource(buf.toString('utf8'));
}

function saveRecords(records) {
  const text = 'window.B59_RECORDS = ' + JSON.stringify(records) + ';\n';
  fs.writeFileSync(RECORDS_PATH, text);
}

function recordBase(record) {
  return (record.content_path || ('content/' + record.id)).replace(/\/$/, '');
}

function fileRel(record, filePath) {
  return recordBase(record) + '/' + filePath;
}

function readFileBytes(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs);
}

const versionCache = new Map();
function versions(rel) {
  if (versionCache.has(rel)) return versionCache.get(rel);
  let out = '';
  try {
    out = gitText(['log', '--reverse', '--pretty=%H%x09%aI', '--', rel]);
  } catch (e) {
    versionCache.set(rel, []);
    return [];
  }
  const rows = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const commit = tab < 0 ? line : line.slice(0, tab);
    const iso = tab < 0 ? '' : line.slice(tab + 1);
    let buf;
    try {
      buf = gitBuf(['cat-file', 'blob', commit + ':' + rel]);
    } catch (e) {
      continue;
    }
    rows.push({
      commit: commit,
      date: iso.slice(0, 10),
      sha256: sha256(buf),
      size: buf.length
    });
  }
  versionCache.set(rel, rows);
  return rows;
}

function blobBytes(commit, rel) {
  return gitBuf(['cat-file', 'blob', commit + ':' + rel]);
}

function accessionValue(record) {
  if (record.accession_sha256) return record.accession_sha256;
  if (record.hash) return record.hash;
  return null;
}

function findAccession(record, hash) {
  const hits = [];
  for (const file of record.files || []) {
    const rel = fileRel(record, file.path);
    for (const v of versions(rel)) {
      if (v.sha256 === hash) hits.push({ rel: rel, path: file.path, commit: v.commit, date: v.date });
    }
  }
  hits.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.commit < b.commit ? -1 : a.commit > b.commit ? 1 : 0;
  });
  return hits[0] || null;
}

function isBannerOnly(before, after) {
  if (!before || !after || before.equals(after)) return false;
  // The site rename swapped the words vault and archive. Fold both to one
  // token so a file whose only difference is that swap compares equal.
  const norm = function (buf) {
    return buf.toString('utf8').replace(/vault|archive/gi, 'SITE');
  };
  return norm(before) === norm(after);
}

function commitTouchedAfter(rel, accessionCommit) {
  if (!accessionCommit) return [];
  let out = '';
  try {
    out = gitText(['log', '--reverse', '--pretty=%H%x09%aI', accessionCommit + '..HEAD', '--', rel]);
  } catch (e) {
    return [];
  }
  const changes = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const commit = line.slice(0, tab);
    const date = line.slice(tab + 1).slice(0, 10);
    let beforeCommit = null;
    try {
      gitBuf(['cat-file', '-e', commit + '^:' + rel]);
      beforeCommit = commit + '^';
    } catch (e) {
      beforeCommit = null;
    }
    changes.push({ commit: commit, date: date, before: beforeCommit, after: commit });
  }
  return changes;
}

function bannerEntry(commit, date) {
  return {
    date: date,
    commit: commit,
    what: 'banner text Vault to Archive',
    why: 'source text unchanged'
  };
}

const isoCache = new Map();
function commitIso(commit) {
  if (isoCache.has(commit)) return isoCache.get(commit);
  const iso = gitText(['log', '-1', '--pretty=%aI', commit]).trim();
  isoCache.set(commit, iso);
  return iso;
}

function entryTime(entry) {
  if (!entry.commit) return (entry.date || '9999-12-31') + 'T23:59:59Z';
  return commitIso(entry.commit);
}

function byTime(entries) {
  return entries.slice().sort(function (a, b) {
    const ia = entryTime(a);
    const ib = entryTime(b);
    if (ia !== ib) return ia < ib ? -1 : 1;
    const ca = a.commit || '';
    const cb = b.commit || '';
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
}

function plainLine(line) {
  return line
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lineDelta(before, after) {
  const b = before.toString('utf8').split('\n');
  const a = after.toString('utf8').split('\n');
  const count = function (rows) {
    const map = new Map();
    rows.forEach(function (row) { map.set(row, (map.get(row) || 0) + 1); });
    return map;
  };
  const cb = count(b);
  const ca = count(a);
  const removed = [];
  const added = [];
  cb.forEach(function (n, line) {
    const keep = ca.get(line) || 0;
    for (let i = keep; i < n; i++) removed.push(line);
  });
  ca.forEach(function (n, line) {
    const keep = cb.get(line) || 0;
    for (let i = keep; i < n; i++) added.push(line);
  });
  return { removed: removed, added: added };
}

function clip(text, max) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trim() + '…';
}

function grabWhy(page, changes) {
  if (page.kind === 'redirect') {
    return page.note || 'The restyled reader page now redirects to the original plain-text document, which is stored byte for byte.';
  }
  const list = (changes || []).filter(function (line) { return line.indexOf('none:') !== 0; });
  let why = 'The restyled reader page was replaced with the saved original grab.';
  if (!list.length) why += ' The served bytes match that grab.';
  else {
    why += ' ' + list.map(function (line) {
      return line.charAt(0).toUpperCase() + line.slice(1);
    }).join(' ');
  }
  return why;
}

function restoredGrab(record, after) {
  const page = record && record.original_page;
  if (!page) return null;
  const hash = sha256(after);
  if (page.grab_sha256 && hash === page.grab_sha256 && hash !== page.served_sha256) {
    return {
      banner: false,
      what: 'restored original grab',
      why: grabWhy(page, page.grab_changes || page.served_changes)
    };
  }
  if (page.served_sha256 !== hash) return null;
  let why = grabWhy(page, page.grab_changes || page.served_changes);
  if (page.cleanup && page.cleanup.why && page.grab_sha256 && hash !== page.grab_sha256) why += ' ' + page.cleanup.why;
  return { banner: false, what: 'restored original grab', why: why };
}

function strippedTrackers(before, after) {
  if (!before) return null;
  const earlier = before.toString('latin1');
  const later = after.toString('latin1');
  const had = /<script\b|<base\s[^>]*href\s*=\s*["']https?:/i.test(earlier);
  const clean = !/<script\b/i.test(later) && /Content-Security-Policy/i.test(later);
  if (!had || !clean) return null;
  return {
    banner: false,
    what: 'removed off-site scripts and trackers',
    why: 'Scripts, tracking pixels, off-site frames, and analytics images were removed. Stylesheets, fonts, images, and media were localized, or the reference was dropped when it could not be fetched. Links to other sites stay as links.'
  };
}

function describeByteChange(rel, beforeCommit, afterCommit, record) {
  const after = blobBytes(afterCommit, rel);
  const name = rel.split('/').pop();
  if (!beforeCommit) {
    const grab = restoredGrab(record, after);
    if (grab) return grab;
    if (/-display\.html$/i.test(name)) {
      const why = name === 'cypherpunk-research-readme-display.html'
        ? 'Relative links in the README point at files in tombusby/cypherpunk-research at commit be387755363b0d8c5bd38aabec8385f449a262ef. The display copy sends those links there. The archived file was not edited.'
        : 'Relative links in the archived page did not resolve on this site. The display copy points them at the original site. The archived file was not edited.';
      return {
        banner: false,
        what: 'added a display copy ' + name,
        why: why
      };
    }
    return {
      banner: false,
      what: 'added ' + name,
      why: 'This file was not in the accession commit. Its checksum is stored on the file itself.'
    };
  }
  const before = blobBytes(beforeCommit, rel);
  if (before.equals(after)) return null;
  if (isBannerOnly(before, after)) return { banner: true };
  const grab = restoredGrab(record, after);
  if (grab) return grab;
  const stripped = strippedTrackers(before, after);
  if (stripped) return stripped;
  const delta = lineDelta(before, after);
  const visible = function (line) {
    if (/[{}]/.test(line) && /:/.test(line)) return '';
    if (/\[Reading |\[executed on device:/.test(line)) return '';
    return plainLine(line);
  };
  const removedText = delta.removed.map(visible).filter(function (line) { return line.length > 20; });
  const addedText = delta.added.map(visible).filter(function (line) { return line.length > 20; });
  const toolAdded = delta.added.some(function (line) { return /\[Reading |\[executed on device:/.test(line); });
  const toolRemoved = delta.removed.some(function (line) { return /\[Reading |\[executed on device:/.test(line); });
  const titleOf = function (buf) {
    const match = buf.toString('utf8').match(/<title>([^<]*)<\/title>/i);
    return match ? match[1].trim() : '';
  };
  const oldTitle = titleOf(before);
  const newTitle = titleOf(after);
  let what = 'edited ' + name;
  let why = 'The served file is not byte-for-byte the previous commit.';
  if (toolAdded && !toolRemoved) {
    what = 'reader page wrapped with lines that are not part of the document';
    why = 'Those lines are not the paper. They were not in the previous commit.';
  } else if (toolRemoved && !toolAdded) {
    what = 'removed lines that are not part of the document';
    why = 'The extra lines are gone.';
    if (addedText[0] || removedText[0]) why += ' Other page text also changed. ' + clip(addedText[0] || removedText[0], 160);
  } else if (oldTitle && newTitle && oldTitle !== newTitle && removedText.length + addedText.length <= 8) {
    what = 'title changed on ' + name;
    why = 'From "' + clip(oldTitle, 120) + '" to "' + clip(newTitle, 120) + '".';
  } else if (removedText.length + addedText.length && removedText.length + addedText.length <= 8) {
    what = 'edited ' + name;
    const from = removedText[0] ? 'Removed: ' + clip(removedText[0], 140) : '';
    const to = addedText[0] ? 'Added: ' + clip(addedText[0], 140) : '';
    why = [from, to].filter(Boolean).join(' ');
  } else {
    what = 'revised ' + name;
    const bits = [];
    if (oldTitle && newTitle && oldTitle !== newTitle) bits.push('Title changed from "' + clip(oldTitle, 90) + '" to "' + clip(newTitle, 90) + '".');
    if (removedText[0]) bits.push('Removed: ' + clip(removedText[0], 120));
    if (addedText[0]) bits.push('Added: ' + clip(addedText[0], 120));
    why = bits.join(' ') || why;
  }
  return { banner: false, what: what, why: why };
}

function changesFor(record, accession) {
  if (!accession) return [];
  const byCommit = new Map();
  for (const file of record.files || []) {
    const rel = fileRel(record, file.path);
    for (const change of commitTouchedAfter(rel, accession.commit)) {
      let bucket = byCommit.get(change.commit);
      if (!bucket) {
        bucket = { commit: change.commit, date: change.date, parts: [] };
        byCommit.set(change.commit, bucket);
      }
      const described = describeByteChange(rel, change.before, change.after, record);
      if (described) bucket.parts.push(described);
    }
  }
  const out = [];
  for (const bucket of byCommit.values()) {
    if (!bucket.parts.length) continue;
    if (bucket.parts.every(function (p) { return p.banner; })) {
      out.push(bannerEntry(bucket.commit, bucket.date));
    } else {
      const specifics = [];
      bucket.parts.forEach(function (p) {
        if (p.banner) return;
        const prev = specifics[specifics.length - 1];
        if (prev && p.what === 'restored original grab' && prev.what === p.what && prev.why === p.why) return;
        specifics.push(p);
      });
      out.push({
        date: bucket.date,
        commit: bucket.commit,
        what: specifics.map(function (p) { return p.what; }).join('; '),
        why: specifics.map(function (p) { return p.why; }).join('; ')
      });
    }
  }
  return withPendingLast(squashSafeChanges(record, out));
}

// The commit-less entry is this branch's diff. A squash commit appends that
// diff after every ancestor, so the entry stays last instead of being sorted
// by a date that can fall before those ancestors.
function withPendingLast(entries) {
  const pending = [];
  const committed = [];
  entries.forEach(function (entry) {
    if (entry.commit) committed.push(entry);
    else pending.push(entry);
  });
  return byTime(committed).concat(pending);
}

function ancestorOf(commit, rev) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', commit, rev], { cwd: ROOT });
  return r.status === 0;
}

function blobExists(commit, rel) {
  const r = spawnSync('git', ['cat-file', '-e', commit + ':' + rel], { cwd: ROOT });
  return r.status === 0;
}

// Squash and rebase merges keep the file diff and drop branch commit SHAs.
// Commits that are already on origin/main stay in the log with those SHAs.
// Everything this branch adds is one entry with no commit SHA, described from
// the merge-base tree to HEAD, which is the same diff a squash commit has
// against main. Its date is the HEAD commit date. original_page.date is when
// the page was grabbed, and dating the entry from that put it before later
// ancestor commits until the squash commit landed and sorted it back.
function squashSafeChanges(record, entries) {
  let origin = 'origin/main';
  try { gitText(['rev-parse', '--verify', 'origin/main']); }
  catch (e) { return entries; }
  const kept = [];
  let branched = false;
  entries.forEach(function (entry) {
    if (entry.commit && ancestorOf(entry.commit, origin)) kept.push(entry);
    else branched = true;
  });
  if (!branched) return kept;
  let base = '';
  let head = '';
  try {
    base = gitText(['merge-base', 'HEAD', origin]).trim();
    head = gitText(['rev-parse', 'HEAD']).trim();
  } catch (e) {
    return kept;
  }
  if (!base || base === head) return kept;
  const parts = [];
  for (const file of record.files || []) {
    const rel = fileRel(record, file.path);
    if (!blobExists(head, rel)) continue;
    const before = blobExists(base, rel) ? base : null;
    if (before) {
      try {
        if (blobBytes(before, rel).equals(blobBytes(head, rel))) continue;
      } catch (e) { /* describe the pair below */ }
    }
    const described = describeByteChange(rel, before, head, record);
    if (described && !described.banner) parts.push(described);
  }
  if (!parts.length) return kept;
  const specifics = [];
  parts.forEach(function (part) {
    const prev = specifics[specifics.length - 1];
    if (prev && part.what === 'restored original grab' && prev.what === part.what && prev.why === part.why) return;
    specifics.push(part);
  });
  const headDate = gitText(['log', '-1', '--pretty=%aI', 'HEAD']).trim().slice(0, 10)
    || new Date().toISOString().slice(0, 10);
  kept.push({
    date: headDate,
    commit: null,
    what: specifics.map(function (p) { return p.what; }).join('; '),
    why: specifics.map(function (p) { return p.why; }).join('; ')
  });
  return kept;
}

function hashAt(records, id) {
  const row = records.find(function (r) { return r.id === id; });
  if (!row) return null;
  return row.accession_sha256 || row.hash || null;
}

function recordsHistory() {
  const out = gitText(['log', '--reverse', '--pretty=%H%x09%aI', '--', 'vault-app/records.js']);
  return out.split('\n').filter(Boolean).map(function (line) {
    const tab = line.indexOf('\t');
    return { commit: line.slice(0, tab), date: line.slice(tab + 1).slice(0, 10) };
  });
}

function explainTimestampError(record, keptHash) {
  const pdf = (record.files || []).find(function (f) { return /\.pdf$/i.test(f.path); });
  if (!pdf) throw new Error(record.id + ' has no PDF to restore a source hash from');
  const rel = fileRel(record, pdf.path);
  const bytes = readFileBytes(rel);
  if (!bytes) throw new Error('missing ' + rel);
  const pdfSha = sha256(bytes);
  const history = recordsHistory();
  let lastGood = null;
  const replacements = [];
  for (const row of history) {
    let records;
    try { records = loadRecordsAt(row.commit); } catch (e) { continue; }
    const value = hashAt(records, record.id);
    if (!value) continue;
    if (value === pdfSha) lastGood = row;
    else if (lastGood && (!replacements.length || replacements[replacements.length - 1].hash !== value)) {
      replacements.push({ commit: row.commit, date: row.date, hash: value });
    }
  }
  if (!lastGood) throw new Error('no historical commit records the PDF hash for ' + record.id);
  if (pdfSha !== sha256(blobBytes(lastGood.commit, rel))) {
    throw new Error('PDF bytes at ' + lastGood.commit + ' do not match the served PDF');
  }
  const pdfVersions = versions(rel).filter(function (v) { return v.sha256 === pdfSha; });
  if (!pdfVersions.length) throw new Error('no commit blob matches the served PDF');
  const fileChanges = changesFor(record, { commit: lastGood.commit, date: lastGood.date, rel: rel });
  const fileByCommit = new Map(fileChanges.map(function (entry) { return [entry.commit, entry]; }));
  const changes = [];
  for (const step of replacements) {
    let matchesStored = false;
    for (const file of record.files || []) {
      try {
        const buf = blobBytes(step.commit, fileRel(record, file.path));
        if (sha256(buf) === step.hash) matchesStored = true;
      } catch (e) { /* file may be absent in that commit */ }
    }
    const current = step.hash === keptHash;
    let what = current
      ? 'recorded hash replaced with the hash of an uncommitted working copy'
      : 'recorded hash replaced with a value that is not the PDF and not the file this commit stored';
    let why = matchesStored
      ? 'The Springer PDF bytes were not changed. Their hash is restored as source_sha256.'
      : 'That value matches no file stored in this commit. The Springer PDF bytes were not changed. Their hash is restored as source_sha256.';
    if (current) why += ' The value stays as the accession hash because a recorded hash is not edited.';
    const fileNote = fileByCommit.get(step.commit);
    if (fileNote && fileNote.what !== 'banner text Vault to Archive') {
      what += '. ' + fileNote.what;
      why += ' ' + fileNote.why;
    }
    changes.push({ date: step.date, commit: step.commit, what: what, why: why });
  }
  for (const entry of fileChanges) {
    if (!replacements.some(function (step) { return step.commit === entry.commit; })) changes.push(entry);
  }
  return {
    source_sha256: pdfSha,
    source_commit: pdfVersions[0].commit,
    source_path: rel,
    source_recorded_commit: lastGood.commit,
    changes: byTime(changes)
  };
}

function stampRecord(record) {
  const kept = accessionValue(record);
  if (!kept || !/^[0-9a-f]{64}$/.test(kept)) throw new Error(record.id + ' has no recorded hash');
  const files = (record.files || []).map(function (file) {
    const rel = fileRel(record, file.path);
    const bytes = readFileBytes(rel);
    if (!bytes) throw new Error(record.id + ' missing served file ' + rel);
    const next = { path: file.path, sha256: sha256(bytes), size: bytes.length };
    if (Object.prototype.hasOwnProperty.call(file, 'entry')) next.entry = file.entry;
    return next;
  });
  const accession = findAccession(record, kept);
  let extraChanges = [];
  let source = null;
  if (!accession) {
    if (record.id !== ERROR_RECORD_ID) throw new Error(record.id + ' hash matches no committed file');
    source = explainTimestampError(record, kept);
    extraChanges = source.changes;
  }
  const changes = accession ? changesFor(record, accession) : extraChanges;
  const out = {};
  for (const key of Object.keys(record)) {
    if (key === 'hash' || key === 'accession_sha256' || key === 'accession_commit' || key === 'accession_path' || key === 'source_sha256' || key === 'source_commit' || key === 'source_path' || key === 'changes') {
      if (key === 'hash' || key === 'accession_sha256') {
        out.accession_sha256 = kept;
        if (accession) {
          out.accession_commit = accession.commit;
          out.accession_path = accession.rel;
        } else {
          out.accession_commit = null;
          out.accession_path = null;
          out.source_sha256 = source.source_sha256;
          out.source_commit = source.source_commit;
          out.source_path = source.source_path;
        }
        out.changes = changes;
      }
      continue;
    }
    if (key === 'files') {
      out.files = files;
      continue;
    }
    out[key] = record[key];
  }
  if (!out.accession_sha256) {
    out.accession_sha256 = kept;
    out.accession_commit = accession ? accession.commit : null;
    out.accession_path = accession ? accession.rel : null;
    out.changes = changes;
  }
  return out;
}

function mainRecordsRev() {
  try {
    gitText(['rev-parse', '--verify', 'main']);
    return 'main';
  } catch (e) {
    return 'origin/main';
  }
}

function baselineRecords() {
  return loadRecordsAt(mainRecordsRev());
}

module.exports = {
  ROOT: ROOT,
  ERROR_RECORD_ID: ERROR_RECORD_ID,
  sha256: sha256,
  loadRecords: loadRecords,
  loadRecordsAt: loadRecordsAt,
  saveRecords: saveRecords,
  fileRel: fileRel,
  readFileBytes: readFileBytes,
  versions: versions,
  blobBytes: blobBytes,
  findAccession: findAccession,
  isBannerOnly: isBannerOnly,
  stampRecord: stampRecord,
  baselineRecords: baselineRecords,
  mainRecordsRev: mainRecordsRev,
  accessionValue: accessionValue
};
