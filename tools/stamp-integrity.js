#!/usr/bin/env node
'use strict';
// Rewrite vault-app/records.js integrity fields from served bytes and git.
// Recorded accession hashes are copied, never recomputed from the current file.
const lib = require('./integrity-lib');

const records = lib.loadRecords();
const stamped = [];
let banner = 0;
let other = 0;
let clean = 0;
for (let i = 0; i < records.length; i++) {
  const next = lib.stampRecord(records[i]);
  stamped.push(next);
  if (!next.changes.length) clean++;
  else if (next.changes.every(function (c) { return c.what === 'banner text Vault to Archive'; })) banner++;
  else other++;
  if ((i + 1) % 40 === 0) process.stderr.write('stamped ' + (i + 1) + '/' + records.length + '\n');
}
lib.saveRecords(stamped);
process.stderr.write('wrote ' + stamped.length + ' records. no file change since accession: ' + clean + ', banner only: ' + banner + ', other log: ' + other + '\n');
