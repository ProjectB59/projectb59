#!/usr/bin/env node
'use strict';
// Catalog-only edits: citations, dates, page kind, and two own-work flags.
// Does not rewrite accession hashes or any file under content/.
const fs = require('fs');
const path = require('path');
const lib = require('./integrity-lib');

const WAYBACK = {
  'statistics.html': '20160417035203',
  'intrapoly.html': '20160717145748',
  'synch.html': '20160327021338',
  'smart.contracts.html': '20160306112751',
  'smart_contracts_2.html': '20150504111412',
  'video.html': '20160417035158',
  'multi.small.html': '20220824001339',
  'contractlanguage.html': '20160810220820',
  'proplets.html': '20150612225358',
  'scarce.html': '20160311183855',
  'hermeneutics.html': '20160417035001',
  'usenet.html': '20160417035135',
  'separationofduties.html': '20160306112755',
  'groupcontrols.html': '20160404162540',
  'coalition.html': '20160404161527',
  'authorities.html': '20160417035139',
  'privity.html': '20160417035006',
  'universal.html': '20160417034816',
  'lawlinks.html': '20160417035127',
  'brehon.html': '20160417035131',
  'measuringvalue.html': '20160919162114',
  'privacy_marketing.html': '20160417035013'
};

const HTTPS_OK = new Set([
  'http://pauillac.inria.fr/~doligez/ssl/announce.txt',
  'http://www.weidai.com/bmoney.txt',
  'http://www.weidai.com/pipenet.txt',
  'http://www.weidai.com/',
  'http://zooko.com/distnames.html'
]);

const changed = [];

function waybackFor(url) {
  let hostPath = url.replace(/^https?:\/\//i, '');
  const slash = hostPath.indexOf('/');
  const host = slash < 0 ? hostPath : hostPath.slice(0, slash);
  const rest = slash < 0 ? '' : hostPath.slice(slash + 1);
  if (!/^szabo\.best\.vwh\.net$/i.test(host)) return null;
  const file = rest.split('?')[0].replace(/^\//, '');
  const ts = WAYBACK[file];
  if (!ts) throw new Error('no verified snapshot for ' + url);
  return 'https://web.archive.org/web/' + ts + '/http://szabo.best.vwh.net/' + file;
}

function rewriteText(text, id, field) {
  if (!text) return text;
  return text.replace(/https?:\/\/[^\s<>"']+/g, function (raw) {
    let end = '';
    let url = raw;
    while (url && /[),.;]$/.test(url)) {
      end = url.slice(-1) + end;
      url = url.slice(0, -1);
    }
    let next = url;
    let label = false;
    if (/^http:\/\/web\.archive\.org\//i.test(url)) {
      next = 'https://web.archive.org/' + url.slice('http://web.archive.org/'.length);
      if (/szabo\.best\.vwh\.net/i.test(url)) label = true;
    } else if (/^https?:\/\/szabo\.best\.vwh\.net\//i.test(url)) {
      next = waybackFor(url);
      label = true;
    } else if (HTTPS_OK.has(url)) {
      next = 'https://' + url.slice('http://'.length);
    }
    const at = text.indexOf(raw);
    const after = at < 0 ? '' : text.slice(at + raw.length, at + raw.length + 48);
    const needsLabel = label && !/original site defunct/.test(after);
    if (next !== url || needsLabel) changed.push({ id: id, field: field, from: url, to: next, label: needsLabel });
    let out = next + end;
    if (needsLabel) out += ' (original site defunct)';
    return out;
  });
}

function pageKind(record) {
  const entry = (record.files || []).filter(function (f) { return f.entry; })[0] || (record.files || [])[0];
  if (!entry || !/\.html?$/i.test(entry.path)) return 'file';
  const rel = lib.fileRel(record, entry.path);
  const html = fs.readFileSync(path.join(lib.ROOT, rel), 'utf8');
  if (/Why it matters|Research note|Research description|Evidence boundary|Assembled record|profile record/i.test(html)) return 'summary';
  return 'full text';
}

const DATE_NOTES = {
  'B59-904.021': 'The date is unknown. The Facebook reply was deleted, and no permalink or timestamp was recovered with the screenshot.',
  'B59-904.022': 'The date is unknown. The Young Sheldon episode has not been identified, so there is no verified air date.',
  'B59-904.023': 'The date of the message is unknown. 9 October 2026 is only when the screenshot was given to Project B59, not when the message was written.'
};

const records = lib.loadRecords();
records.forEach(function (record) {
  ['citation', 'provenance', 'external_url', 'description'].forEach(function (field) {
    if (record[field]) record[field] = rewriteText(record[field], record.id, field);
  });
  record.page_kind = pageKind(record);
  if (record.id === 'B59-302.002' || record.id === 'B59-904.008') record.own_work = true;
  if (DATE_NOTES[record.id]) record.date_note = DATE_NOTES[record.id];
});
lib.saveRecords(records);

const counts = {};
records.forEach(function (r) { counts[r.page_kind] = (counts[r.page_kind] || 0) + 1; });
console.log('page_kind', counts);
console.log('changed urls', changed.length);
changed.forEach(function (row) {
  console.log(row.id + '\t' + row.field + '\t' + row.from + '\t=>\t' + row.to + (row.label ? '\t(original site defunct)' : ''));
});
