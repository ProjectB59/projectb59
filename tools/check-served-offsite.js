#!/usr/bin/env node
'use strict';
// Fail when a served page would load a script, stylesheet, font, or image
// from anywhere but this site. Anchor links to other sites are allowed.
// Preserved accession grabs and saved source files are skipped: listTargets
// already leaves those out via preservedReason.
const fs = require('fs');
const path = require('path');
const offsite = require('./offsite');
const lib = require('./integrity-lib');

const listed = offsite.listTargets();
const failures = [];
listed.targets.forEach(function (target) {
  const html = fs.readFileSync(path.join(lib.ROOT, target.rel), 'utf8');
  offsite.problemsIn(html, { appScripts: target.appScripts }).forEach(function (problem) {
    failures.push(target.rel + ': ' + problem);
  });
});
if (failures.length) {
  console.error(failures.length + ' off-site load' + (failures.length === 1 ? '' : 's') + ' in served HTML:');
  failures.forEach(function (line) { console.error(line); });
  process.exit(1);
}
console.log('served off-site check ok: ' + listed.targets.length + ' pages, ' + listed.preserved.length + ' preserved grabs skipped');
