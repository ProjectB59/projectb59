// Project B59: inline reader. The #/read/<id> route shows the record's
// original page in an iframe (the saved grab, or the plain-text original
// when the reader page is a redirect). It does not restyle the document.
(function(){
'use strict';
var esc = function(s){ return String(s==null?'':s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); };

function ensureCss(){
  if(document.getElementById('b59-reader-frame-css')) return;
  var style = document.createElement('style');
  style.id = 'b59-reader-frame-css';
  style.textContent = [
    '.reader-frame-col{min-width:0}',
    '.reader-frame-col h1{font-size:32px;font-weight:500;line-height:1.2;margin-bottom:8px}',
    '.reader-frame{display:block;width:100%;min-height:70vh;height:70vh;border:1px solid var(--hair);background:#fff}',
    '.reader-file{font-family:var(--mono);font-size:12px;margin-top:12px;color:var(--paper-dim)}',
    '.reader-file a{color:var(--lime)}'
  ].join('');
  document.head.appendChild(style);
}

function readerFile(r){
  var files = r.files || [];
  var page = r.original_page;
  if(page && page.kind === 'redirect' && page.original){
    var txt = files.filter(function(f){ return f.path === page.original; })[0];
    if(txt && /\.txt$/i.test(txt.path)) return txt;
  }
  return files.filter(function(f){ return f.entry; })[0] || files[0];
}

function fitFrame(frame){
  try {
    var doc = frame.contentDocument;
    if(!doc) return;
    var h = Math.max(
      doc.body ? doc.body.scrollHeight : 0,
      doc.documentElement ? doc.documentElement.scrollHeight : 0
    );
    if(h > 200) frame.style.height = h + 'px';
  } catch (e) {}
}

function renderChrome(r, url, entry){
  ensureCss();
  var host = document.getElementById('reader-wrap');
  var cls = (window.B59 && window.B59.classOf) ? window.B59.classOf(r) : null;
  host.innerHTML =
    '<div class="reader-top"><a class="reader-back" href="#/record/'+r.id+'">← back to record</a></div>'+
    '<div class="reader-grid">'+
      '<div class="reader-frame-col">'+
        '<h1>'+esc(r.title)+'</h1>'+
        '<div class="reader-byline">'+esc(r.author||'Unknown')+' · '+esc(r.date||'')+' · '+r.id+'</div>'+
        '<iframe class="reader-frame" id="reader-frame" title="'+esc(r.title)+'" src="'+encodeURI(url)+'"></iframe>'+
        '<p class="reader-file">Original file: <a href="'+encodeURI(url)+'" target="_blank" rel="noopener">'+esc(entry.path)+'</a></p>'+
      '</div>'+
      '<aside class="reader-side">'+
        '<h4>This document</h4>'+
        '<dl>'+
          '<dt>Record</dt><dd>'+r.id+(cls?' · class '+cls:'')+'</dd>'+
          (r.accession_sha256?'<dt>Accession SHA-256</dt><dd>'+esc(r.accession_sha256.slice(0,12))+'…</dd>':'')+
          (entry&&entry.sha256?'<dt>Current file SHA-256</dt><dd>'+esc(entry.sha256.slice(0,12))+'…</dd>':'')+
          '<dt>What these mean</dt><dd>The accession hash is the checksum recorded when the file entered the archive, the current hash is the checksum of the file this page serves now, and the change log lists every difference between those two.</dd>'+
          (r.provenance?'<dt>Provenance</dt><dd>'+esc(r.provenance)+'</dd>':'')+
        '</dl>'+
        '<div class="reader-tools">'+
          '<button type="button" id="reader-cite">Cite</button>'+
          '<button type="button" id="reader-link">Copy permalink</button>'+
        '</div>'+
      '</aside>'+
    '</div>';
  var frame = document.getElementById('reader-frame');
  if(frame) frame.addEventListener('load', function(){ fitFrame(frame); });
  var citeBtn = document.getElementById('reader-cite');
  if(citeBtn) citeBtn.addEventListener('click', function(){
    var bits = [r.author||'Unknown']; if(r.date) bits.push('('+r.date.slice(0,4)+')');
    bits.push('"'+r.title+'."'); bits.push(r.id+'.'); bits.push('Project B59 Archive.');
    var t = r.citation || bits.join(' ');
    (navigator.clipboard&&navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject()).then(function(){ citeBtn.textContent='Copied'; setTimeout(function(){ citeBtn.textContent='Cite'; },1400); }).catch(function(){});
  });
  var linkBtn = document.getElementById('reader-link');
  if(linkBtn) linkBtn.addEventListener('click', function(){
    var link = location.origin + location.pathname + '#/read/' + r.id;
    (navigator.clipboard&&navigator.clipboard.writeText ? navigator.clipboard.writeText(link) : Promise.reject()).then(function(){ linkBtn.textContent='Copied'; setTimeout(function(){ linkBtn.textContent='Copy permalink'; },1400); }).catch(function(){});
  });
}

function open(id){
  var R = window.B59_RECORDS || [];
  var r = R.filter(function(x){ return x.id===id; })[0];
  var host = document.getElementById('reader-wrap');
  if(!r){ host.innerHTML = '<p class="reader-err">Record not found.</p>'; return; }
  var entry = readerFile(r);
  if(!entry || !/\.(html?|mht|txt|pdf)$/i.test(entry.path)){
    location.hash = '#/record/' + r.id; return;
  }
  var url = (r.content_path || ('content/'+r.id)) + '/' + entry.path;
  host.innerHTML = '<div class="reader-loading">Loading '+esc(r.title)+'…</div>';
  fetch(url).then(function(res){ if(!res.ok) throw new Error('fetch failed'); return res; })
    .then(function(){ renderChrome(r, url, entry); })
    .catch(function(){
      host.innerHTML = '<div class="reader-top"><a class="reader-back" href="#/record/'+r.id+'">← back to record</a></div>'+
        '<p class="reader-err">Could not load this document inline. <a href="'+encodeURI(url)+'" target="_blank" rel="noopener">Open file ↗</a></p>';
    });
}

window.B59Reader = { open: open };
})();
