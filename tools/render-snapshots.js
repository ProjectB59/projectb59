#!/usr/bin/env node
'use strict';
// Render an original page in Chromium, then save a static snapshot with
// scripts and trackers removed and images stored under original-files/.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const lib = require('./integrity-lib');
const offsite = require('./offsite');

const PAGES = [
  ['B59-902.003', 'the-unreal-estate-boom.html', 'https://www.wired.com/2003/01/gaming-2/'],
  ['B59-901.007', 'laws-of-online-world-design.html', 'https://www.raphkoster.com/games/laws-of-online-world-design/'],
  ['B59-903.003', 'formal-abstract-design-tools.html', 'https://www.gamedeveloper.com/design/formal-abstract-design-tools'],
  ['B59-601.002', 'pretence-of-knowledge.html', 'https://www.nobelprize.org/prizes/economic-sciences/1974/hayek/lecture/'],
  ['B59-400.005', 'wei-dai-satoshi-emails.html', 'https://gwern.net/doc/bitcoin/2008-nakamoto'],
  ['B59-305.002', 'bernstein-v-united-states.html', 'https://www.eff.org/cases/bernstein-v-us-dept-justice'],
  ['B59-306.001', 'crime-and-puzzlement.html', 'https://www.eff.org/pages/crime-and-puzzlement'],
  ['B59-306.002', 'across-the-electronic-frontier.html', 'https://www.eff.org/pages/across-electronic-frontier'],
  ['B59-306.003', 'not-terribly-brief-history-of-eff.html', 'https://www.eff.org/pages/not-terribly-brief-history-electronic-frontier-foundation'],
  ['B59-306.005', 'selling-wine-without-bottles.html', 'https://www.eff.org/pages/selling-wine-without-bottles-economy-mind-global-net'],
  ['B59-306.008', 'a-declaration-of-the-independence-of-cyberspace.html', 'https://www.eff.org/cyberspace-independence'],
  ['B59-601.001', 'use-of-knowledge-in-society.html', 'https://mises.org/mises-daily/use-knowledge-society']
];

const SNAP = `(() => {
  const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')].map(l => l.href).filter(Boolean);
  const images = [];
  document.querySelectorAll('img[src], image[href], source[src], video[poster]').forEach(el => {
    const v = el.currentSrc || el.src || el.getAttribute('href') || el.getAttribute('poster') || '';
    if (v && !v.startsWith('data:')) images.push(v);
  });
  document.querySelectorAll('[style*="url("]').forEach(el => {
    const m = el.getAttribute('style').match(/url\\((['"]?)(https?:[^)'"]+)\\1\\)/g) || [];
    m.forEach(bit => {
      const u = bit.replace(/^url\\((['"]?)/, '').replace(/['"]?\\)$/, '');
      if (u) images.push(u);
    });
  });
  document.querySelectorAll('script,noscript,iframe,object,embed').forEach(n => n.remove());
  document.querySelectorAll('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="onetrust" i],[class*="onetrust" i],[id*="sp_message" i],[class*="sp_message" i],[class*="ad-slot" i],ins.adsbygoogle').forEach(n => n.remove());
  document.querySelectorAll('*').forEach(n => {
    [...n.attributes].forEach(a => { if (/^on/i.test(a.name)) n.removeAttribute(a.name); });
  });
  let css = '';
  for (const sheet of [...document.styleSheets]) {
    try { for (const rule of sheet.cssRules) css += rule.cssText + '\\n'; } catch (e) {}
  }
  document.querySelectorAll('link[rel="stylesheet"]').forEach(n => n.remove());
  if (css) {
    const style = document.createElement('style');
    style.setAttribute('data-snapshot', '1');
    style.textContent = css;
    document.head.appendChild(style);
  }
  return { html: '<!DOCTYPE html>\\n' + document.documentElement.outerHTML, sheets, images };
})()`;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
function curl(url, out) {
  return new Promise(resolve => {
    execFile('curl', ['-sS', '-L', '--max-time', '25', '-A', 'Mozilla/5.0', '-o', out, '-w', '%{http_code}', url], { timeout: 30000 }, (err, stdout) => {
      resolve({ code: String(stdout || '').trim(), err });
    });
  });
}
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10); }

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.wait = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.wait.has(msg.id)) {
        const { resolve, reject } = this.wait.get(msg.id);
        this.wait.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'cdp'));
        else resolve(msg.result || {});
      }
    });
  }
  send(method, params, sessionId) {
    const id = this.next++;
    const body = { id, method, params: params || {} };
    if (sessionId) body.sessionId = sessionId;
    this.ws.send(JSON.stringify(body));
    return new Promise((resolve, reject) => this.wait.set(id, { resolve, reject }));
  }
}

async function download(url, dir, missing) {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return null;
  const extGuess = (url.split('?')[0].match(/\.(png|jpe?g|gif|webp|svg|woff2?|css)$/i) || [, 'bin'])[1].toLowerCase();
  const name = sha(Buffer.from(url)) + '.' + extGuess.replace('jpeg', 'jpg');
  const dest = path.join(dir, name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 32) return name;
  fs.mkdirSync('/tmp/snap-dl', { recursive: true });
  const tmp = '/tmp/snap-dl/' + name;
  const goodFile = () => {
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 32) return false;
    const head = fs.readFileSync(tmp).slice(0, 24);
    const text = head.toString('utf8');
    if (/<!doctype|<html/i.test(text) && !/\.svg$/i.test(name)) return false;
    if (head[0] === 0xFF && head[1] === 0xD8) return true;
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47) return true;
    if (text.startsWith('GIF8')) return true;
    if (text.startsWith('<svg') || text.includes('<svg')) return true;
    if (/\.(css|woff2?)$/i.test(name) && !/<html/i.test(text)) return true;
    return head.length > 32 && !/<html/i.test(text);
  };
  let got = await curl(url, tmp);
  let ok = got.code === '200' && goodFile();
  if (!ok) {
    const wb = 'https://web.archive.org/web/2020id_/' + url;
    got = await curl(wb, tmp);
    ok = (got.code === '200' || got.code === '302') && goodFile();
  }
  if (!ok) { missing.push(url); return null; }
  fs.copyFileSync(tmp, dest);
  return name;
}

function stripLeftovers(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function isJunk(url) {
  return /google-analytics|googletagmanager|doubleclick|facebook\.net|anon-stats|statcounter|quantserve|hotjar|\/cdn-cgi\/|fonts\.googleapis|fonts\.gstatic|bat\.bing\.com|analytics\.yahoo|pixel|tracker/i.test(url);
}

async function localizeRemaining(html, assetDir, missing) {
  const found = new Set();
  const take = (url) => { String(url).split(',').forEach(part => { const u = part.trim().split(/\s+/)[0]; if (/^https?:/i.test(u)) found.add(u); }); };
  let m;
  const urlRe = /url\(\s*(['"]?)(https?:[^)'"]+)\1\s*\)/gi;
  while ((m = urlRe.exec(html))) take(m[2]);
  const attrRe = /<(?!a\b)([a-z0-9]+)\b[^>]*?\s(?:src|href|poster|data-src)=["'](https?:[^"']+)["']/gi;
  while ((m = attrRe.exec(html))) take(m[2]);
  const setRe = /(?:srcset|data-srcset)=["']([^"']+)["']/gi;
  while ((m = setRe.exec(html))) take(m[1]);
  for (const url of found) {
    const decoded = url.replace(/&amp;/g, '&');
    if (isJunk(url) || isJunk(decoded)) {
      html = html.split(url).join('');
      missing.push(decoded + ' (tracker, dropped)');
      continue;
    }
    const name = await download(decoded, assetDir, missing);
    if (name) html = html.split(url).join('original-files/' + name);
    else html = html.replace(new RegExp('url\\(\\s*[\'"]?' + url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'"]?\\s*\\)', 'g'), 'none');
  }
  html = html.replace(/<link\b[^>]*rel=["'][^"']*(?:preconnect|dns-prefetch|prefetch|prerender)[^"']*["'][^>]*>/gi, '');
  offsite.problemsIn(html, { appScripts: false }).forEach(function (problem) {
    const found = problem.match(/https?:\/\/[^\s]+/);
    if (!found) return;
    const raw = found[0].replace(/&amp;/g, '&');
    html = html.split(found[0]).join('').split(raw).join('');
    missing.push(raw + ' (dropped)');
  });
  return html;
}

async function repairWritten() {
  const ids = ['B59-902.003', 'B59-901.007', 'B59-903.003', 'B59-601.002', 'B59-400.005'];
  const missing = [];
  for (const id of ids) {
    const record = lib.loadRecords().find(r => r.id === id);
    const file = PAGES.find(p => p[0] === id)[1];
    const dirRel = (record.content_path || ('content/' + id)).replace(/\/$/, '');
    const abs = path.join(lib.ROOT, dirRel, file);
    const assetDir = path.join(lib.ROOT, dirRel, 'original-files');
    fs.mkdirSync(assetDir, { recursive: true });
    let html = fs.readFileSync(abs, 'utf8');
    html = html.replace(/<link\b[^>]*rel=["'](?:preconnect|dns-prefetch|prefetch|prerender)["'][^>]*>/gi, '');
    html = await localizeRemaining(html, assetDir, missing);
    const localRe = /original-files\/[A-Za-z0-9._-]+/g;
    let localName;
    while ((localName = localRe.exec(html))) {
      if (!record.files.some(f => f.path === localName[0])) record.files.push({ path: localName[0] });
    }
    fs.writeFileSync(abs, html);
    const display = abs.replace(/\.html$/i, '-source-display.html');
    if (fs.existsSync(display)) {
      const prior = fs.readFileSync(display);
      const why = offsite.preservedReason(record, path.basename(display), require('crypto').createHash('sha256').update(prior).digest('hex'));
      if (!why) fs.writeFileSync(display, html);
    }
    const problems = offsite.problemsIn(html, { appScripts: false });
    lib.saveRecords(lib.loadRecords().map(r => r.id === id ? record : r));
    console.log(id, 'problems', problems.length);
    problems.slice(0, 6).forEach(p => console.log(' ', p.slice(0, 140)));
  }
  fs.writeFileSync('/tmp/snapshot-missing.json', JSON.stringify(missing, null, 2));
  console.log('still missing', missing.length);
}

async function main() {
  if (process.argv.includes('--repair')) return repairWritten();
  const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
  const chrome = spawn('google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=9333', '--user-data-dir=/tmp/chrome-snap-cdp', 'about:blank'
  ], { stdio: 'ignore' });
  let version;
  for (let i = 0; i < 40; i++) {
    try { version = await getJson('http://127.0.0.1:9333/json/version'); break; }
    catch (e) { await sleep(250); }
  }
  if (!version) { chrome.kill(); throw new Error('chrome did not start'); }
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  const cdp = new CDP(ws);
  const missing = [];
  const done = [];
  try {
    for (const [id, file, url] of PAGES) {
      if (only && !only.has(id)) continue;
      const record = lib.loadRecords().find(r => r.id === id);
      const dirRel = (record.content_path || ('content/' + id)).replace(/\/$/, '');
      const served = path.join(lib.ROOT, dirRel, file);
      process.stderr.write('render ' + id + ' ' + url + '\n');
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      try {
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Page.navigate', { url }, sessionId);
        await sleep(14000);
        fs.mkdirSync('/opt/cursor/artifacts/qa', { recursive: true });
        for (const width of [1920, 390]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: width, height: width === 1920 ? 1080 : 844, deviceScaleFactor: 1, mobile: width < 500
          }, sessionId);
          await sleep(300);
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
          fs.writeFileSync('/opt/cursor/artifacts/qa/' + id + '-' + width + '-original.png', Buffer.from(shot.data, 'base64'));
        }
        await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
        const evaluated = await cdp.send('Runtime.evaluate', { expression: SNAP, returnByValue: true, awaitPromise: true }, sessionId);
        const value = evaluated.result && evaluated.result.value;
        if (!value || !value.html) throw new Error('empty snapshot');
        const assetDir = path.join(lib.ROOT, dirRel, 'original-files');
        fs.mkdirSync(assetDir, { recursive: true });
        let html = value.html;
        const urls = [...new Set([].concat(value.images || [], value.sheets || []))];
        for (const assetUrl of urls) {
          const name = await download(assetUrl, assetDir, missing);
          if (!name) continue;
          const rel = 'original-files/' + name;
          html = html.split(assetUrl).join(rel);
          if (!record.files.some(f => f.path === rel)) record.files.push({ path: rel });
        }
        html = stripLeftovers(html);
        html = await localizeRemaining(html, assetDir, missing);
        const localRe = /original-files\/[A-Za-z0-9._-]+/g;
        let localName;
        while ((localName = localRe.exec(html))) {
          if (!record.files.some(f => f.path === localName[0])) record.files.push({ path: localName[0] });
        }
        if (!html.includes('Content-Security-Policy')) {
          html = html.replace(/<head[^>]*>/i, m => m + '<meta http-equiv="Content-Security-Policy" content="' + offsite.CSP + '">');
        } else {
          html = html.replace(/content="default-src[^"]*"/, 'content="' + offsite.CSP + '"');
        }
        const problems = offsite.problemsIn(html, { appScripts: false });
        fs.writeFileSync(served, html);
        const display = served.replace(/\.html?$/i, '-source-display.html');
        const displayRel = path.relative(lib.ROOT, display);
        const displayBuf = fs.existsSync(display) ? fs.readFileSync(display) : null;
        const preserved = displayBuf && offsite.preservedReason(record, path.basename(display), require('crypto').createHash('sha256').update(displayBuf).digest('hex'));
        if (fs.existsSync(display) && !preserved) fs.writeFileSync(display, html);
        lib.saveRecords(lib.loadRecords().map(r => r.id === id ? record : r));
        done.push({ id, file, problems: problems.length, sample: problems.slice(0, 4) });
        process.stderr.write('  wrote ' + id + ' problems ' + problems.length + '\n');
      } catch (err) {
        process.stderr.write('  FAIL ' + id + ' ' + err.message + '\n');
        done.push({ id, file, error: err.message });
      } finally {
        try { await cdp.send('Target.closeTarget', { targetId }); } catch (e) {}
      }
    }
  } finally {
    ws.close();
    chrome.kill();
  }
  fs.writeFileSync('/tmp/snapshot-report.json', JSON.stringify({ done, missing }, null, 2));
  console.log('snapshots', done.length, 'missing assets', missing.length);
}

main().catch(err => { console.error(err); process.exit(1); });
