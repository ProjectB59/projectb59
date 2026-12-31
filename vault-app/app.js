// Project B59: The Vault : core app (catalog, detail, extropy reader, crypto wars, routing)
(function(){
'use strict';
var R = window.B59_RECORDS || [];
var B59_REDIRECT = {}; // old flat/provisional id -> BDC id (vault-app/id-redirect.json, loaded at boot)
var esc = function(s){ return String(s==null?'':s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); };

// Format labels only, no per-type colour coding. The B59 Decimal class (below)
// is the vault's real taxonomy now; format is a plain mono label everywhere.
var TYPES = {
  writing:{label:'Writing'},
  website:{label:'Website'},
  video:{label:'Video'},
  audio:{label:'Audio'},
  image:{label:'Image'},
  code:{label:'Code'}
};

// ── B59 Decimal Classification ──────────────────────────────
var CLASSES = [
  {id:'0', name:'Reference & archive meta'},
  {id:'1', name:'Cryptography'},
  {id:'2', name:'Digital cash & payments'},
  {id:'3', name:'Cypherpunks & privacy'},
  {id:'4', name:'Consensus & distributed systems'},
  {id:'5', name:'Smart contracts & digital law'},
  {id:'6', name:'Economics & monetary theory'},
  {id:'7', name:'Extropians & transhumanism'},
  {id:'8', name:'Artificial intelligence'},
  {id:'9', name:'Virtual worlds & games'}
];
function classOf(rec){
  if(rec.id==='B59-000') return null; // the keystone, no class
  var m = /^B59-(\d)/.exec(rec.id);
  return m ? m[1] : null;
}
function classNameOf(rec){
  var c = classOf(rec);
  return c ? (CLASSES.filter(function(x){return x.id===c;})[0]||{}).name : (rec.id==='B59-000' ? 'Keystone' : '');
}

// Curated cross-cuts. Tag lists are kept tight so the sidebar counts stay honest
// against the full 240-record corpus; the B59 Decimal class (the id prefix) is the
// primary taxonomy.
var COLLECTIONS = [
  {id:'hal',      name:'Hal Finney Papers',        tags:['hal-finney']},
  {id:'szabo',    name:'Szabo & Smart Contracts',  tags:['nick-szabo']},
  {id:'lists',    name:'Lists & Remailers',        tags:['remailers','mixmaster','mailing-list']},
  {id:'cash',     name:'Digital Cash',             tags:['digital-cash','blind-signatures','b-money','bit-gold','ecash','digicash']},
  {id:'wars',     name:'The Crypto Wars',          tags:['crypto-wars','export-controls','clipper-chip','des','bernstein']},
  {id:'extropy',  name:'Extropians',               tags:['extropians','transhumanism','max-more','cryonics']},
  {id:'markets',  name:'Digital Markets',          tags:['phil-salin','amix','information-markets','agoric']},
  {id:'ai',       name:'Artificial Intelligence',  tags:['neural-networks','deep-learning','reinforcement-learning','ai-safety','machine-learning']},
  {id:'gaming',   name:'Virtual Worlds & Games',   tags:['video-games','game-design','virtual-worlds','habitat','mud','intellivision','atari']},
  {id:'research', name:'Research & Reference',     tags:['research-compilation','external-reference']}
];

function collFor(rec){
  var out = [];
  COLLECTIONS.forEach(function(c){
    if((rec.tags||[]).some(function(t){ return c.tags.indexOf(t)>=0; })) out.push(c.id);
  });
  return out;
}
R.forEach(function(r){ r._colls = collFor(r); });

var state = { q:'', type:null, coll:null, cls:null, view:'archive', sort:'date-desc', yrFrom:null, yrTo:null };

// ── Routing ────────────────────────────────────────────────
var VIEWS = ['archive','timeline','extropy','cryptowars','people','boards','feed','network','reader','thread'];
function route(){
  var h = (location.hash||'').replace(/^#\/?/,'');
  var parts = h.split('/');
  // Overlays (record detail, Channel 59, donate) float on top of whatever
  // view is showing and were previously only closed by their own × button,
  // Escape, or a backdrop click, never by navigation. That left a stale
  // overlay stuck on screen after following any link out of it, e.g.
  // "Read in the vault": the destination rendered correctly underneath,
  // just invisibly, behind the still-open record card. Close everything
  // not tied to the route we're headed to before acting on it.
  closeCh59();
  var donateOv = document.getElementById('bz-donate-overlay');
  if(donateOv) donateOv.classList.remove('open');
  if(parts[0]!=='record') closeRecord();
  if(parts[0]==='record' && parts[1]){ show('archive'); openRecord(B59_REDIRECT[parts[1]] || parts[1]); return; }
  if(parts[0]==='people' && parts[1] && window.B59People){ show('people'); window.B59People.openPerson(parts[1]); return; }
  if(parts[0]==='read' && parts[1] && window.B59Reader){ show('reader'); window.B59Reader.open(B59_REDIRECT[parts[1]] || parts[1]); return; }
  if(parts[0]==='thread' && parts[1] && window.B59Thread){ show('thread'); window.B59Thread.open(parts[1]); return; }
  var v = VIEWS.indexOf(parts[0])>=0 ? parts[0] : 'archive';
  show(v);
}
function show(v){
  state.view = v;
  VIEWS.forEach(function(x){
    var el = document.getElementById('view-'+x);
    if(el) el.style.display = (x===v)?'':'none';
    var nav = document.querySelector('[data-nav="'+x+'"]');
    if(nav) nav.classList.toggle('act', x===v);
  });
  if(v==='boards' && window.B59Boards) window.B59Boards.ensure();
  if(v==='feed' && window.B59Feed) window.B59Feed.init();
  if(v==='people' && window.B59People) window.B59People.ensure();
  if(v==='timeline' && window.B59Timeline){ window.B59Timeline.init(); } else if(window.B59Timeline){ window.B59Timeline.stop(); }
  var nhb = document.getElementById('new-here-banner');
  if(nhb) nhb.style.display = (v==='archive') ? 'none' : '';
  window.scrollTo(0,0);
}
window.addEventListener('hashchange', route);

// ── Facets ─────────────────────────────────────────────────
function counts(){
  var t={}, c={}, k={};
  R.forEach(function(r){
    t[r.type]=(t[r.type]||0)+1;
    r._colls.forEach(function(id){ c[id]=(c[id]||0)+1; });
    var cl = classOf(r); if(cl) k[cl]=(k[cl]||0)+1;
  });
  return {types:t, colls:c, classes:k};
}
function renderFacets(){
  var n = counts();
  var el = document.getElementById('facets');
  var html = '<div class="facet"><h3>Class <span style="text-transform:none;letter-spacing:0;color:var(--paper-mute)">B59 Decimal</span></h3><ul>';
  html += '<li data-cls="" class="'+(!state.cls?'act':'')+'">All records <span class="n">'+R.length+'</span></li>';
  CLASSES.forEach(function(c){
    if(!n.classes[c.id]) return;
    html += '<li data-cls="'+c.id+'" class="'+(state.cls===c.id?'act':'')+'"><span><span class="mono" style="color:var(--lime)">'+c.id+'</span>&nbsp; '+esc(c.name)+'</span><span class="n">'+(n.classes[c.id]||0)+'</span></li>';
  });
  html += '</ul></div>';
  html += '<div class="facet"><h3>Collections</h3><ul>';
  html += '<li data-coll="" class="'+(!state.coll?'act':'')+'">All records <span class="n">'+R.length+'</span></li>';
  COLLECTIONS.forEach(function(c){
    html += '<li data-coll="'+c.id+'" class="'+(state.coll===c.id?'act':'')+'">'+esc(c.name)+' <span class="n">'+(n.colls[c.id]||0)+'</span></li>';
  });
  html += '</ul></div><div class="facet"><h3>Format</h3><ul>';
  html += '<li data-type="" class="'+(!state.type?'act':'')+'">All formats <span class="n">'+R.length+'</span></li>';
  Object.keys(TYPES).forEach(function(k2){
    if(!n.types[k2]) return;
    html += '<li data-type="'+k2+'" class="'+(state.type===k2?'act':'')+'">'+TYPES[k2].label+' <span class="n">'+n.types[k2]+'</span></li>';
  });
  html += '</ul></div>';
  html += '<div class="facet"><h3>Availability</h3><ul>'+
    '<li data-off="1" class="'+(state.off?'act':'')+'">Hosted copy in archive <span class="n">'+R.filter(function(r){return r.local;}).length+'</span></li></ul></div>';
  el.innerHTML = html;
  el.querySelectorAll('[data-cls]').forEach(function(li){
    li.addEventListener('click', function(){ state.cls = li.getAttribute('data-cls')||null; renderFacets(); renderResults(); });
  });
  el.querySelectorAll('[data-coll]').forEach(function(li){
    li.addEventListener('click', function(){ state.coll = li.getAttribute('data-coll')||null; renderFacets(); renderResults(); });
  });
  el.querySelectorAll('[data-type]').forEach(function(li){
    li.addEventListener('click', function(){ state.type = li.getAttribute('data-type')||null; renderFacets(); renderResults(); });
  });
  el.querySelectorAll('[data-off]').forEach(function(li){
    li.addEventListener('click', function(){ state.off = !state.off; renderFacets(); renderResults(); });
  });
}

// ── Results ────────────────────────────────────────────────
// Query operators: author: tag: year: (single or a-b range) class: has:offline.
// Anything left over after pulling operators out is a free-text substring match
// against id/title/author/description/tags/hash.
function parseQuery(raw){
  var out = {free:[], author:null, tag:null, year:null, cls:null, has:null, inText:false};
  (raw||'').split(/\s+/).filter(Boolean).forEach(function(tok){
    var m = /^(author|tag|year|class|has|in):(.+)$/i.exec(tok);
    if(!m){ out.free.push(tok); return; }
    var k = m[1].toLowerCase(), v = m[2].toLowerCase();
    if(k==='author') out.author = v;
    else if(k==='tag') out.tag = v;
    else if(k==='class') out.cls = v;
    else if(k==='has') out.has = v;
    else if(k==='in'){ if(v==='text') out.inText = true; }
    else if(k==='year'){
      var r = /^(\d{3,4})-(\d{3,4})$/.exec(v);
      out.year = r ? [+r[1], +r[2]] : [+v, +v];
    }
  });
  out.free = out.free.join(' ');
  return out;
}
// ── Full-text index (vault-app/fulltext-index.json) ─────────
// Record id -> array of body paragraphs, built offline by tools/build-
// fulltext-index.js from each record's primary HTML file. Fetched once,
// lazily, the first time a search is attempted; cached in FT thereafter.
// A static JSON file, so this stays true to the offline-first, no-build-
// -step client. The index just ships as one more asset in the repo.
var FT = null, FT_PROMISE = null;
function loadFullText(){
  if(FT_PROMISE) return FT_PROMISE;
  FT_PROMISE = fetch('vault-app/fulltext-index.json').then(function(r){ return r.ok?r.json():{}; })
    .then(function(j){ FT = j; return FT; }).catch(function(){ FT = {}; return FT; });
  return FT_PROMISE;
}
function fullTextHits(term, limit){
  if(!FT || !term) return [];
  term = term.toLowerCase();
  var out = [];
  for(var id in FT){
    var paras = FT[id];
    for(var i=0;i<paras.length;i++){
      var idx = paras[i].toLowerCase().indexOf(term);
      if(idx>=0){ out.push({id:id, para:i, text:paras[i], at:idx}); break; }
    }
    if(limit && out.length>=limit) break;
  }
  return out;
}
function matchesQuery(r, pq){
  if(pq.author && !(r.author||'').toLowerCase().includes(pq.author)) return false;
  if(pq.tag && (r.tags||[]).indexOf(pq.tag)<0 && !(r.tags||[]).some(function(t){return t.indexOf(pq.tag)>=0;})) return false;
  if(pq.cls && classOf(r)!==pq.cls) return false;
  if(pq.has==='offline' && !r.local) return false;
  if(pq.year){
    var y = +((r.date||'').slice(0,4));
    if(!y || y<pq.year[0] || y>pq.year[1]) return false;
  }
  if(pq.free){
    if(pq.inText){
      if(!FT) return false; // index still loading; loadFullText() triggers a re-render when it lands
      var paras = FT[r.id];
      if(!paras || !paras.some(function(p){ return p.toLowerCase().indexOf(pq.free.toLowerCase())>=0; })) return false;
    } else {
      var hay = (r.id+' '+r.title+' '+(r.author||'')+' '+(r.description||'')+' '+(r.tags||[]).join(' ')+' '+(r.accession_sha256||'')+' '+(r.source_sha256||'')+' '+((r.files||[]).map(function(f){ return f.sha256||''; }).join(' '))).toLowerCase();
      if(hay.indexOf(pq.free.toLowerCase())<0) return false;
    }
  }
  return true;
}
function filtered(){
  var pq = parseQuery(state.q);
  var list = R.filter(function(r){
    if(state.type && r.type!==state.type) return false;
    if(state.coll && r._colls.indexOf(state.coll)<0) return false;
    if(state.cls && classOf(r)!==state.cls) return false;
    if(state.off && !r.local) return false;
    if(state.yrFrom || state.yrTo){
      var y = +((r.date||'').slice(0,4));
      if(!y) return false;
      if(state.yrFrom!=null && y<state.yrFrom) return false;
      if(state.yrTo!=null && y>state.yrTo) return false;
    }
    return matchesQuery(r, pq);
  });
  if(state.sort==='id') list.sort(function(a,b){ return a.id<b.id?-1:a.id>b.id?1:0; });
  else{
    list.sort(function(a,b){ return (a.date||'').localeCompare(b.date||''); });
    if(state.sort==='date-desc') list.reverse();
  }
  return list;
}
function renderResults(){
  var list = filtered();
  document.getElementById('result-count').textContent = list.length + ' of ' + R.length + ' records';
  var el = document.getElementById('results');
  el.innerHTML = list.map(function(r){
    var year = (r.date||'').slice(0,4);
    var cls = classOf(r);
    return '<article class="rec" data-id="'+r.id+'">'+
      '<div class="call">'+r.id+(cls?' <span class="cls-badge">'+cls+'</span>':'')+'<span class="era">'+esc(year)+' · '+esc((TYPES[r.type]||{}).label||r.type)+'</span></div>'+
      '<div><div class="title">'+esc(r.title)+'</div>'+
      '<p class="desc">'+esc((r.description||'').slice(0,220))+((r.description||'').length>220?'…':'')+'</p>'+
      '<div class="meta">'+
        '<span><b>'+esc(r.author||'Unknown')+'</b></span>'+
        (r.accession_sha256?'<span>hash <b>'+esc(r.accession_sha256.slice(0,4))+'…'+esc(r.accession_sha256.slice(-4))+'</b></span>':'')+
        (r.own_work?'<span class="off-badge">● Project B59 page</span>':(r.local?'<span class="off-badge">● hosted copy</span>':(r.external_url?'<span class="pend-badge">↗ external source</span>':'<span class="pend-badge">○ source pending</span>')))+
      '</div></div></article>';
  }).join('') || '<div class="empty">Nothing matches. Clear a filter or try the Archivist.</div>';
  el.querySelectorAll('.rec').forEach(function(a){
    a.addEventListener('click', function(){ openRecord(a.getAttribute('data-id')); });
  });
}

// ── Record detail ──────────────────────────────────────────
function rightsLabel(r){
  var s = r.rights_status || (r.local ? 'preserved-source' : 'external-reference');
  var labels = {
    'public-domain':'Public domain',
    'licensed':'Licensed',
    'permission':'Permission',
    'preserved-research':'Preserved for research',
    'rights-review':'Rights review',
    'external-reference':'External reference',
    'preserved-source':'Preserved source'
  };
  return labels[s] || s.replace(/-/g,' ');
}
function plainCitation(r){
  if(r.citation) return r.citation;
  var bits = [r.author||'Unknown']; if(r.date) bits.push('('+r.date.slice(0,4)+')');
  bits.push('"'+r.title+'."'); bits.push(r.id+'.'); bits.push('Project B59 Archive.');
  if(r.accession_sha256) bits.push('Accession SHA-256 '+r.accession_sha256.slice(0,8)+'…'+r.accession_sha256.slice(-8)+'.');
  var served = (r.files||[])[0];
  if(served && served.sha256 && served.sha256!==r.accession_sha256) bits.push('Served file SHA-256 '+served.sha256.slice(0,8)+'…'+served.sha256.slice(-8)+'.');
  return bits.join(' ');
}
function seeAlso(r){
  if(r.see_also && r.see_also.length){
    return r.see_also.map(function(id){ id = B59_REDIRECT[id]||id; return R.filter(function(x){return x.id===id;})[0]; }).filter(Boolean);
  }
  if(!r.tags || !r.tags.length) return [];
  var scored = R.filter(function(x){ return x.id!==r.id; }).map(function(x){
    var n = (x.tags||[]).filter(function(t){ return r.tags.indexOf(t)>=0; }).length;
    return {x:x, n:n};
  }).filter(function(s){ return s.n>0; }).sort(function(a,b){ return b.n-a.n; });
  return scored.slice(0,3).map(function(s){ return s.x; });
}
function recordBase(r){
  return (r.content_path || ('content/'+r.id)).replace(/\/$/,'');
}
function baseName(p){
  var s = String(p||'');
  var i = s.lastIndexOf('/');
  return i<0 ? s : s.slice(i+1);
}
// A display copy is the accession HTML plus one <base href> line. foo.html
// and foo.htm are both written out as foo-display.html.
function displaySiblingName(filePath){
  if(!/\.html?$/i.test(filePath)) return '';
  return filePath.replace(/\.html?$/i, '-display.html');
}
// The restyled full-text page the #/read/ route renders. A -display copy can
// itself be flagged entry; that file is still the original grab.
function isRestyledEntry(f){
  return !!(f && f.entry && /\.(html?|mht)$/i.test(f.path) && !/-display\.html$/i.test(f.path));
}
function fileHref(filePath, r){
  if(!filePath || /:\/\//.test(filePath) || filePath.charAt(0)==='/') return '';
  if(filePath.indexOf('/')>=0) return filePath;
  return recordBase(r)+'/'+filePath;
}
// The file "Open original" points at. It is the same file as the record's
// entry, which is the one canonical original page. The reader opens it too.
function originalHref(r){
  var files = r.files || [];
  var entry = files.filter(function(f){ return f.entry; })[0];
  if(entry){
    var href = fileHref(entry.path, r);
    if(href) return href;
  }
  if(r.accession_path){
    var disp = displaySiblingName(baseName(r.accession_path));
    if(disp){
      var hit = files.filter(function(f){ return f.path===disp || baseName(f.path)===disp; })[0];
      if(hit){
        var href = fileHref(baseName(hit.path), r);
        if(href) return href;
      }
    }
    return fileHref(r.accession_path, r);
  }
  var fb = files.filter(function(f){ return !isRestyledEntry(f); })[0];
  return fb ? fileHref(fb.path, r) : '';
}
function firstSentence(text){
  var s = String(text||'').replace(/\s+/g,' ').trim();
  if(!s) return '';
  var re = /[.!?]["']?(?=\s|$)/g;
  var abbr = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|vs|etc|e\.g|i\.e|U\.S|U\.K|Vol|Nos|No|pp|Fig|cf|al|eds|ed|Inc|Ltd|Co|ca)|(?:^|\s)[A-Z]|\bv)\.$/;
  var m;
  while((m = re.exec(s))){
    var end = m.index+1;
    if(s.charAt(end)==='"' || s.charAt(end)==="'") end++;
    if(abbr.test(s.slice(0, end).replace(/["']$/,''))) continue;
    return s.slice(0, end);
  }
  return s;
}
function sourceRow(r){
  var fromProv = externalSource(r);
  var url = '', host = '';
  if(fromProv && /^https?:\/\//i.test(fromProv.url)){ url = fromProv.url; host = fromProv.host; }
  else if(r.external_url && /^https?:\/\//i.test(r.external_url)) url = r.external_url;
  if(!url) return '';
  if(!host){
    host = (url.match(/^https?:\/\/([^\/:?#]+)/i)||[])[1]||'';
    host = host.replace(/^www\./i,'');
  }
  var extra = '';
  if(r.external_url && /^https?:\/\//i.test(r.external_url) && r.external_url!==url){
    extra = '<div><a href="'+esc(r.external_url)+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+esc(r.external_url)+' ↗</a></div>';
  }
  return '<dt>Source</dt><dd>'+esc(host)+' · <a href="'+esc(url)+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+esc(url)+' ↗</a>'+extra+'</dd>';
}
function openRecord(id){
  var r = R.filter(function(x){ return x.id===id; })[0];
  if(!r) return;
  var ov = document.getElementById('detail-overlay');
  var gh = 'https://github.com/ProjectB59/projectb59/tree/main/' + (r.content_path || ('content/'+r.id));
  var files = (r.files||[]).map(function(f){
    var size = f.size>1048576?(f.size/1048576).toFixed(1)+' MB':Math.round((f.size||0)/1024)+' KB';
    return '<li>'+esc(f.path)+' <span class="n">'+size+'</span>'+(f.sha256?'<div class="d-hash">'+esc(f.sha256)+'</div>':'')+'</li>';
  }).join('');
  var changeRows = r.changes||[];
  var changeHtml = '<dt>Change log</dt><dd>'+(changeRows.length?changeRows.map(function(c){
    return esc((c.date||'')+' '+String(c.commit||'').slice(0,7)+': '+(c.what||'')+'; '+(c.why||''));
  }).join('<br>'):'None. The served file matches the accession hash.')+'</dd>';
  var integrityNote = '<p class="d-integrity-note">The accession hash is the checksum recorded when the file entered the archive, the current hash is the checksum of the file this page serves now, and the change log lists every difference between those two.</p>';
  var cls = classOf(r), clsName = classNameOf(r);
  var related = seeAlso(r);
  var entryFile = (r.files||[]).filter(function(f){ return f.entry; })[0] || (r.files||[])[0];
  var raw = (r.files||[]).filter(function(f){ return !f.entry; })[0] || (r.files||[])[0];
  var readable = !!(entryFile && /\.(html?|mht)$/i.test(entryFile.path));
  var original = originalHref(r);
  var lead = firstSentence(r.description);
  var extras = (!readable && r.local) ? r.local.filter(function(p){ return p!==original; }) : [];
  var docLinks = extras.map(function(p,i){
    var label = extras.length>1 ? 'Read document '+(i+1) : 'Read document';
    return '<a href="'+esc(encodeURI(p))+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+label+' ↗</a>';
  }).join('<br>');
  var originalLink = original ? esc(encodeURI(original)) : '';
  var shareUrl = location.origin + '/record/' + r.id;
  var badge = '<div class="d-call">'+esc(r.id)+' · '+esc((TYPES[r.type]||{}).label||r.type)+
      (cls?' <span class="cls-badge">'+esc(cls)+' · '+esc(clsName)+'</span>':(r.id==='B59-000'?' <span class="cls-badge">keystone</span>':''))+
    '</div>';
  ov.innerHTML = '<div class="detail" role="dialog" aria-label="'+esc(r.title)+'">'+
    '<button class="d-close" aria-label="Close">×</button>'+
    '<h2 class="d-title">'+esc(r.title)+'</h2>'+
    '<p class="d-author">'+esc(r.author||'Unknown')+'</p>'+
    '<p class="d-date">'+esc(r.date||'')+'</p>'+
    (lead?'<p class="d-lead">'+esc(lead)+'</p>':'')+
    (originalLink?'<a class="d-open" href="'+originalLink+'" target="_blank" rel="noopener">Open original ↗</a>':'')+
    '<p class="d-share"><a href="'+esc(shareUrl)+'">'+esc(shareUrl)+'</a></p>'+
    '<details class="d-more">'+
      '<summary><span class="d-more-label">Details</span> <span class="d-more-id">'+esc(r.id)+'</span></summary>'+
      '<div class="d-more-body">'+
        badge+
        (r.date_note?'<p class="d-desc">'+esc(r.date_note)+'</p>':'')+
        (r.excerpt?'<blockquote class="d-quote">'+esc(r.excerpt)+'</blockquote>':'')+
        (r.description?'<p class="d-desc">'+esc(r.description)+'</p>':'')+
        '<dl class="d-meta">'+
          (originalLink?'<dt>Original file</dt><dd><a href="'+originalLink+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+esc(original)+' ↗</a></dd>':'')+
          (docLinks?'<dt>Read document</dt><dd>'+docLinks+'</dd>':'')+
          (r.citation?'<dt>Citation</dt><dd>'+esc(r.citation)+'</dd>':'')+
          (r.provenance?'<dt>Provenance</dt><dd>'+esc(r.provenance)+'</dd>':'')+
          sourceRow(r)+
          '<dt>Rights status</dt><dd>'+esc(rightsLabel(r))+' · <a href="rights.html?record='+encodeURIComponent(r.id)+'" style="color:var(--cyan)">rights / takedown</a></dd>'+
          (r.accession_sha256?'<dt>Accession SHA-256</dt><dd class="d-hash">'+esc(r.accession_sha256)+(r.accession_commit?'<div>Recorded at <a href="https://github.com/ProjectB59/projectb59/commit/'+esc(r.accession_commit)+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+esc(r.accession_commit.slice(0,7))+'</a></div>':'<div>This recorded value matches no committed file. The change log says why.</div>')+'</dd>':'')+
          (r.source_sha256?'<dt>Source SHA-256</dt><dd class="d-hash">'+esc(r.source_sha256)+(r.source_commit?'<div>PDF bytes at <a href="https://github.com/ProjectB59/projectb59/commit/'+esc(r.source_commit)+'" target="_blank" rel="noopener" style="color:var(--cyan)">'+esc(r.source_commit.slice(0,7))+'</a></div>':'')+'</dd>':'')+
          (files?'<dt>Current files</dt><dd><ul class="d-files">'+files+'</ul></dd>':'')+
          changeHtml+
        '</dl>'+
        integrityNote+
        (raw&&raw.sha256?'<details class="d-verify"><summary>Verify this file yourself</summary><div class="body">'+
          'Download <span class="mono">'+esc(raw.path||raw)+'</span>, then run:'+
          '<code>sha256sum '+esc(raw.path||raw)+'</code>'+
          'A result equal to the current file hash '+esc(raw.sha256)+' means the download matches the file this page serves now.'+
        '</div></details>':'')+
        '<div class="d-tags">'+(r.tags||[]).map(function(t){ return '<span>'+esc(t)+'</span>'; }).join('')+'</div>'+
        (related.length?'<div class="d-seealso"><span class="lbl">See also</span>'+
          related.map(function(x){ return '<a href="#/record/'+x.id+'"><b>'+esc(x.id)+'</b>: '+esc(x.title)+'</a>'; }).join('')+
        '</div>':'')+
        '<div class="d-actions">'+
          '<button type="button" id="d-cite-btn">Cite</button>'+
          '<button type="button" id="d-link-btn">Copy link</button>'+
          (r.local?'<a class="btn-ghost" href="'+esc(gh)+'" target="_blank" rel="noopener">Files on GitHub ↗</a>':'')+
        '</div>'+
        '<div class="d-cite" id="d-cite" style="display:none">'+
          '<div class="ch"><b id="d-cite-copy">Copy citation</b></div>'+
          '<p id="d-cite-text">'+esc(plainCitation(r))+'</p>'+
        '</div>'+
      '</div>'+
    '</details>'+
  '</div>';
  ov.classList.add('open');
  ov.querySelector('.d-close').addEventListener('click', closeRecord);
  var citeBtn = document.getElementById('d-cite-btn'), citeBox = document.getElementById('d-cite');
  if(citeBtn) citeBtn.addEventListener('click', function(){ citeBox.style.display = citeBox.style.display==='none'?'block':'none'; });
  var citeCopy = document.getElementById('d-cite-copy');
  if(citeCopy) citeCopy.addEventListener('click', function(){
    var t = document.getElementById('d-cite-text').textContent;
    (navigator.clipboard&&navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject()).then(function(){ citeCopy.textContent='Copied'; setTimeout(function(){ citeCopy.textContent='Copy citation'; },1400); }).catch(function(){});
  });
  var linkBtn = document.getElementById('d-link-btn');
  if(linkBtn) linkBtn.addEventListener('click', function(){
    var url = shareUrl;
    (navigator.clipboard&&navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject()).then(function(){ linkBtn.textContent='Copied'; setTimeout(function(){ linkBtn.textContent='Copy link'; },1400); }).catch(function(){});
  });
}
// First http(s) URL in the provenance note, skipping this site. Trailing
// sentence punctuation is not part of the URL.
function externalSource(r){
  var text = r.provenance || '';
  var re = /https?:\/\/[^\s<>"']+/gi;
  var m;
  while ((m = re.exec(text))) {
    var url = m[0];
    while (url && '.,);'.indexOf(url.charAt(url.length-1)) >= 0) url = url.slice(0, -1);
    var host = (url.match(/^https?:\/\/([^\/:?#]+)/i) || [])[1] || '';
    host = host.replace(/^www\./i, '');
    if (!host || /(^|\.)projectb59\.com$/i.test(host)) continue;
    return { url: url, host: host };
  }
  return null;
}
function closeRecord(){ document.getElementById('detail-overlay').classList.remove('open'); }
document.addEventListener('keydown', function(e){ if(e.key==='Escape') closeRecord(); });
document.getElementById('detail-overlay').addEventListener('click', function(e){ if(e.target===this) closeRecord(); });

// ── Extropian Vault : month links to the public archive ────
var EXI = window.B59_EXTROPY_INDEX || {base:'https://lists.extropy.org/pipermail/extropy-chat/', months:[]};
var exState = { monthQ:'' };
var EX_ERAS = [
  {y:'1988', t:'Extropy journal', d:'Max More launches Extropy: The Journal of Transhumanist Thought, bringing together work on AI, nanotechnology, and transhumanist politics and economics.'},
  {y:'1990', t:'Transhumanism named', d:'More publishes Transhumanism: Toward a Futurist Philosophy in Extropy #6, the essay that introduced the word in its modern sense.'},
  {y:'1995', t:'Lists and cypherpunks', d:'The Extropian Principles 2.6 appear while the Extropy Institute lists overlap heavily with the cypherpunks.'},
  {y:'2003', t:'This index begins', d:'Principles of Extropy 3.11 is dated September. The public Extropy-Chat months linked on this page start in October.'},
  {y:'2008', t:'Bitcoin, and after', d:'The Bitcoin whitepaper is posted. Hal Finney, who wrote on the Extropy lists across his career, received the first Bitcoin transaction in January 2009.'}
];
var EX_YEAR_NOTES = {
  '2003': 'Public archive on this page begins in October.',
  '2008': 'Bitcoin whitepaper.',
  '2009': 'Genesis block. First Bitcoin transaction to Hal Finney.'
};

function renderExtropy(){
  paintExCensus();
  paintExEras();
  paintExRecords();
  paintMonths();
}

function monthUrl(label, view){ return EXI.base + label + '/' + view + '.html'; }

function paintExCensus(){
  var el = document.getElementById('ex-census');
  if(!el) return;
  var months = EXI.months||[];
  var first = months[0], last = months[months.length-1];
  var span = (first && last) ? (first.mon + ' ' + first.y + ' to ' + last.mon + ' ' + last.y) : '';
  el.innerHTML =
    '<div><dt>Months linked</dt><dd>'+months.length+' months of Extropy-Chat</dd></div>'+
    '<div><dt>Span</dt><dd>'+esc(span)+'</dd></div>'+
    '<div><dt>Public archive</dt><dd><a href="'+esc(EXI.base)+'" target="_blank" rel="noopener">lists.extropy.org</a></dd></div>';
}

function paintExEras(){
  var el = document.getElementById('ex-eras');
  if(!el) return;
  el.innerHTML = EX_ERAS.map(function(e){
    return '<li class="ex-era"><div class="y">'+esc(e.y)+'</div><div><h3>'+esc(e.t)+'</h3><p>'+esc(e.d)+'</p></div></li>';
  }).join('');
}

function paintExRecords(){
  var host = document.getElementById('ex-records');
  var count = document.getElementById('ex-rec-count');
  if(!host) return;
  var recs = R.filter(function(r){ return r._colls.indexOf('extropy')>=0; });
  recs.sort(function(a,b){ return String(a.date||'').localeCompare(String(b.date||'')); });
  if(count) count.textContent = recs.length + ' records';
  host.innerHTML = recs.map(function(r){
    return '<a class="ex-rec" href="#/record/'+esc(r.id)+'"><span class="call">'+esc(r.id)+'</span>'+
      '<span class="t">'+esc(r.title)+'</span>'+
      '<span class="a">'+esc(r.author||'')+'</span></a>';
  }).join('');
}

function paintMonths(){
  var el = document.getElementById('ex-months');
  var jump = document.getElementById('ex-yearjump');
  if(!el) return;
  var months = EXI.months||[];
  var q = exState.monthQ.trim().toLowerCase();
  var shown = q ? months.filter(function(m){
    return m.label.toLowerCase().indexOf(q)>=0 || String(m.y).indexOf(q)>=0 || m.mon.toLowerCase().indexOf(q)>=0;
  }) : months;
  var countEl = document.getElementById('ex-month-count');
  if(countEl) countEl.textContent = shown.length + ' months';
  var years = {};
  shown.forEach(function(m){ (years[m.y]=years[m.y]||[]).push(m); });
  var order = Object.keys(years).sort(function(a,b){ return b-a; });
  if(jump){
    jump.innerHTML = order.map(function(y){
      return '<button type="button" data-year="'+y+'">'+y+'</button>';
    }).join('');
    jump.querySelectorAll('button').forEach(function(btn){
      btn.addEventListener('click', function(){
        var target = document.getElementById('ex-year-'+btn.getAttribute('data-year'));
        if(target) target.scrollIntoView({behavior:'smooth', block:'start'});
      });
    });
  }
  if(!order.length){
    el.innerHTML = '<p class="ex-empty">No months match that year or name.</p>';
    return;
  }
  el.innerHTML = order.map(function(y){
    var note = EX_YEAR_NOTES[y] ? '<p class="ex-yearnote">'+esc(EX_YEAR_NOTES[y])+'</p>' : '';
    return '<section class="ex-yeargrp" id="ex-year-'+y+'"><div><h4>'+y+'</h4>'+note+'</div><div class="ex-monrow">'+
      years[y].map(function(m){
        var thread = monthUrl(m.label,'thread');
        return '<article class="ex-mon">'+
          '<a class="ex-monname" href="'+thread+'" target="_blank" rel="noopener">'+esc(m.mon)+'</a>'+
          '<div class="ex-views">'+
            '<a href="'+thread+'" target="_blank" rel="noopener">Thread</a>'+
            '<a href="'+monthUrl(m.label,'subject')+'" target="_blank" rel="noopener">Subject</a>'+
            '<a href="'+monthUrl(m.label,'author')+'" target="_blank" rel="noopener">Author</a>'+
            '<a href="'+monthUrl(m.label,'date')+'" target="_blank" rel="noopener">Date</a>'+
          '</div></article>';
      }).join('')+'</div></section>';
  }).join('');
}
var exMonthSearch = document.getElementById('ex-month-search');
if(exMonthSearch) exMonthSearch.addEventListener('input', function(){ exState.monthQ = this.value; paintMonths(); });

// ── Crypto Wars exhibit ────────────────────────────────────
var CW_EVENTS = [
  {y:'1976', t:'DES review at Stanford', d:'NBS/NSA meeting transcript: Diffie and Hellman challenge the 56-bit key. The first public battle over deliberately weakened cryptography.', rec:'B59-301.001'},
  {y:'1991', t:'PGP 1.0 released', d:'Phil Zimmermann publishes Pretty Good Privacy; strong crypto reaches everyone with a modem, and triggers a federal export investigation.', rec:null},
  {y:'1992', t:'Cypherpunks convene', d:'Hughes, May and Gilmore start the list; "Cypherpunks write code" becomes the movement\'s answer to policy.', rec:'B59-002.003'},
  {y:'1993', t:'Clipper Chip announced', d:'The White House proposes key-escrow encryption. The backlash unites technologists and civil libertarians.', rec:'B59-302.007'},
  {y:'1994', t:'Remailer networks mature', d:'Hal Finney operates and documents anonymous remailers: privacy infrastructure built while the law is still hostile.', rec:'B59-303.004'},
  {y:'1995', t:'The SSL Challenge', d:'Hal Finney\'s challenge to break Netscape\'s export-grade 40-bit SSL is solved in days, proving weak-by-law crypto protects no one.', rec:'B59-106.002'},
  {y:'1995', t:'Bernstein v. DOJ filed', d:'With EFF backing, Daniel Bernstein sues: code is speech. Courts eventually agree.', rec:'B59-305.001'},
  {y:'1996', t:'Export controls loosen', d:'Crypto moves from the Munitions List to Commerce; the wall starts to crack.', rec:null},
  {y:'2000', t:'The wars (mostly) won', d:'US export rules are liberalized. Strong cryptography ships by default in browsers everywhere.', rec:'B59-106.003'}
];
function renderCryptoWars(){
  var tl = document.getElementById('cw-timeline');
  tl.innerHTML = CW_EVENTS.map(function(e){
    var rec = e.rec ? R.filter(function(r){ return r.id===e.rec; })[0] : null;
    return '<div class="cw-item">'+
      '<div class="cw-year">'+e.y+'</div>'+
      '<div class="cw-body"><h3>'+esc(e.t)+'</h3><p>'+esc(e.d)+'</p>'+
      (rec?'<a class="cw-rec" href="#/record/'+rec.id+'">'+rec.id+' · '+esc(rec.title)+' →</a>':'')+
      '</div></div>';
  }).join('');
  var wars = R.filter(function(r){ return r._colls.indexOf('wars')>=0; });
  document.getElementById('cw-records').innerHTML = wars.map(function(r){
    return '<a class="cw-card" href="#/record/'+r.id+'"><span class="call">'+r.id+'</span>'+
      '<span class="t">'+esc(r.title)+'</span>'+
      '<span class="a">'+esc(r.author||'')+'</span></a>';
  }).join('');
  document.getElementById('cw-count').textContent = wars.length + ' records in this collection';
}

// ── Channel 59 modal ───────────────────────────────────────
function openCh59(){
  var ov = document.getElementById('ch59-overlay');
  ov.innerHTML = '<div class="ch59">'+
    '<button class="d-close" aria-label="Close">×</button>'+
    '<div class="ch59-head">CHANNEL 59: LIVE FROM THE NODE</div>'+
    '<div class="ch59-tv"><iframe src="https://stream.nodeb59.com/embed/video" allowfullscreen title="Channel 59 stream"></iframe></div>'+
    '<div class="ch59-foot"><span>If the signal is down, the mainframe sleeps.</span>'+
    '<a href="https://nodeb59.com/channel59.html" target="_blank" rel="noopener">Open full Channel 59 ↗</a></div></div>';
  ov.classList.add('open');
  ov.querySelector('.d-close').addEventListener('click', closeCh59);
  ov.addEventListener('click', function(e){ if(e.target===ov) closeCh59(); });
}
// Clears innerHTML (not just hides) so the live stream iframe actually stops,
// rather than continuing to load/play muted behind whatever view comes next.
function closeCh59(){
  var ov = document.getElementById('ch59-overlay');
  if(ov && ov.classList.contains('open')){ ov.classList.remove('open'); ov.innerHTML=''; }
}
document.querySelectorAll('[data-ch59]').forEach(function(b){ b.addEventListener('click', openCh59); });

// ── Search wiring ──────────────────────────────────────────
// The hero field doubles as a live-results dropdown: catalogue metadata
// (title, author, tags, hash, the operators above) plus, once the full-text
// index has loaded, hits inside the archived document bodies themselves,
// shown as a second group with the matched paragraph as a snippet.
var q = document.getElementById('q');
var drop = document.getElementById('search-drop');
var dropSel = -1;
function snippetFor(text, term){
  var i = text.toLowerCase().indexOf(term.toLowerCase());
  if(i<0) return esc(text.slice(0,140));
  var start = Math.max(0, i-60), end = Math.min(text.length, i+term.length+80);
  var pre = (start>0?'…':'')+esc(text.slice(start,i));
  var hit = '<mark>'+esc(text.slice(i,i+term.length))+'</mark>';
  var post = esc(text.slice(i+term.length,end))+(end<text.length?'…':'');
  return pre+hit+post;
}
function paintDrop(){
  var v = q.value.trim();
  if(!v){ drop.classList.remove('open'); drop.innerHTML=''; return; }
  var pq = parseQuery(v);
  var metaHits = pq.inText ? [] : R.filter(function(r){ return matchesQuery(r, pq); }).slice(0,6);
  var term = pq.free;
  var bodyHits = term && FT ? fullTextHits(term, 6) : [];
  var html = '';
  if(metaHits.length){
    html += '<div class="grp">Catalogue: title, author, tags</div>';
    html += metaHits.map(function(r){
      return '<div class="hit" data-id="'+r.id+'">'+
        '<div class="c">'+r.id+'<br><span style="color:var(--paper-mute)">'+esc((r.date||'').slice(0,4))+'</span></div>'+
        '<div><div class="h">'+esc(r.title)+'</div><div class="a">'+esc(r.author||'')+'</div></div></div>';
    }).join('');
  }
  if(bodyHits.length){
    html += '<div class="grp">Inside document text'+(!FT?' (loading…)':'')+'</div>';
    html += bodyHits.map(function(h){
      var r = R.filter(function(x){return x.id===h.id;})[0];
      if(!r) return '';
      return '<div class="hit" data-id="'+r.id+'">'+
        '<div class="c">'+r.id+'<br><span style="color:var(--paper-mute)">'+esc((r.date||'').slice(0,4))+'</span></div>'+
        '<div><div class="h">'+esc(r.title)+'</div><div class="snip">'+snippetFor(h.text, term)+'</div></div></div>';
    }).join('');
  }
  if(!FT) loadFullText().then(function(){ if(q.value.trim()===v) paintDrop(); });
  drop.innerHTML = html || '<div class="foot"><span>No catalogue or document-text matches.</span></div>';
  var hitEls = drop.querySelectorAll('.hit');
  dropSel = hitEls.length ? 0 : -1;
  hitEls.forEach(function(h,i){ h.classList.toggle('sel', i===dropSel); });
  drop.insertAdjacentHTML('beforeend', '<div class="foot"><span>'+hitEls.length+' shown</span><a href="#" id="drop-ask">Ask the Archivist instead →</a></div>');
  drop.classList.add('open');
  drop.querySelectorAll('.hit').forEach(function(h){ h.addEventListener('click', function(){ openRecord(h.getAttribute('data-id')); drop.classList.remove('open'); }); });
  var da = document.getElementById('drop-ask');
  if(da) da.addEventListener('click', function(e){ e.preventDefault(); drop.classList.remove('open'); document.querySelector('[data-ask-open]').click(); document.getElementById('ask-input').value = v; });
}
q.addEventListener('input', function(){ state.q = q.value; renderResults(); paintDrop(); });
q.addEventListener('focus', function(){ loadFullText(); });
q.addEventListener('keydown', function(e){
  var hits = drop.querySelectorAll('.hit');
  if(e.key==='ArrowDown' && hits.length){ e.preventDefault(); dropSel=(dropSel+1)%hits.length; hits.forEach(function(h,i){h.classList.toggle('sel',i===dropSel);}); }
  else if(e.key==='ArrowUp' && hits.length){ e.preventDefault(); dropSel=(dropSel-1+hits.length)%hits.length; hits.forEach(function(h,i){h.classList.toggle('sel',i===dropSel);}); }
  else if(e.key==='Enter'){
    e.preventDefault();
    state.q = q.value;
    renderResults();
    if(q.value.trim()) paintDrop();
  }
  else if(e.key==='Escape'){ drop.classList.remove('open'); q.blur(); }
});
document.addEventListener('click', function(e){ if(!drop.contains(e.target) && e.target!==q) drop.classList.remove('open'); });
document.addEventListener('keydown', function(e){
  if(e.key==='/' && document.activeElement!==q && !/input|textarea/i.test(document.activeElement.tagName)){ e.preventDefault(); location.hash='#/archive'; q.focus(); }
});

// ── Catalog sort + year-range ────────────────────────────────
var sortSel = document.getElementById('sort-sel'), yrFrom = document.getElementById('yr-from'), yrTo = document.getElementById('yr-to');
if(sortSel) sortSel.addEventListener('change', function(){ state.sort = sortSel.value; renderResults(); });
function readYr(el){ var v = parseInt(el.value,10); return isNaN(v) ? null : v; }
if(yrFrom) yrFrom.addEventListener('input', function(){ state.yrFrom = readYr(yrFrom); renderResults(); });
if(yrTo) yrTo.addEventListener('input', function(){ state.yrTo = readYr(yrTo); renderResults(); });

// ── Stats ──────────────────────────────────────────────────
var hostedCount = R.filter(function(r){ return r.local; }).length;
document.getElementById('stat-records').textContent = R.length;
var ledgerCount = document.getElementById('ledger-count'); if(ledgerCount) ledgerCount.textContent = R.length;
document.getElementById('stat-offline').textContent = hostedCount;
document.getElementById('stat-threads').textContent = ((window.B59_EXTROPY_INDEX||{}).months||[]).length;
var footRecords = document.getElementById('foot-records'); if(footRecords) footRecords.textContent = R.length;
var footHosted = document.getElementById('foot-hosted'); if(footHosted) footHosted.textContent = hostedCount;
var footMonths = document.getElementById('foot-months'); if(footMonths) footMonths.textContent = ((window.B59_EXTROPY_INDEX||{}).months||[]).length;

// ── Reading room (homepage featured strip) ──────────────────
(function(){
  var room = document.getElementById('reading-room');
  if(!room) return;
  var FEATURED = ['B59-000','B59-204.003','B59-302.004','B59-106.002','B59-402.001','B59-904.003'];
  var picks = FEATURED.map(function(id){ return R.filter(function(r){ return r.id===id; })[0]; }).filter(Boolean);
  room.innerHTML = picks.map(function(r){
    var cls = classOf(r);
    return '<div class="room-card" data-id="'+r.id+'">'+
      '<div class="top"><span class="id">'+r.id+'</span>'+(cls?'<span class="cls-badge">'+cls+'</span>':'')+'</div>'+
      '<h3>'+esc(r.title)+'</h3>'+
      '<div class="by">'+esc(r.author||'Unknown')+' · '+esc((r.date||'').slice(0,4))+'</div>'+
      '<p>'+esc(r.description||'')+'</p>'+
    '</div>';
  }).join('');
  room.querySelectorAll('.room-card').forEach(function(c){
    c.addEventListener('click', function(){ openRecord(c.getAttribute('data-id')); });
  });
  var catalogLink = document.getElementById('room-catalog-link');
  if(catalogLink) catalogLink.addEventListener('click', function(){
    var anchor = document.getElementById('catalog-anchor');
    if(anchor) anchor.scrollIntoView({behavior:'smooth', block:'start'});
  });
})();

// ── Boards mode toggle + live IRC ─────
// Primary: our OWN Modulo59 network, embedded (see vault-app/m59irc.js);
// possible because it's our server and allows this origin. Secondary: the
// wider rooms on Libera.Chat, which forbid embedding, so those open in a
// new tab.
(function(){
  var LIVE_CHANS = ['#bitcoin','#cryptography','##crypto','#monero','#nostr','#tor'];
  var painted = false;
  function liberaUrl(ch){
    // web.libera.chat reads the channel from the literal URL fragment,
    // keep the '#'s unencoded (##crypto stays ##crypto).
    return 'https://web.libera.chat/' + ch;
  }
  function openChan(ch){
    window.open(liberaUrl(ch), '_blank', 'noopener');
  }
  function paintChans(){
    var el = document.getElementById('live-chans');
    if(!el) return;
    el.innerHTML = LIVE_CHANS.map(function(c){
      return '<button class="live-chan" data-ch="'+c+'" type="button">'+c+' ↗</button>';
    }).join('');
    el.querySelectorAll('.live-chan').forEach(function(b){
      b.addEventListener('click', function(){ openChan(b.getAttribute('data-ch')); });
    });
  }
  function ensureLive(){
    if(painted) return; painted = true;
    paintChans();
    // Connect + mount our embedded Modulo59 client on first entry to Live IRC.
    var host = document.getElementById('m59-client');
    if(host && window.B59M59IRC) window.B59M59IRC.mount(host);
  }

  document.querySelectorAll('.bmode').forEach(function(b){
    b.addEventListener('click', function(){
      var mode = b.getAttribute('data-bmode');
      document.querySelectorAll('.bmode').forEach(function(x){ x.classList.toggle('act', x===b); });
      document.getElementById('boards-archive').style.display = mode==='archive'?'':'none';
      document.getElementById('boards-live').style.display = mode==='live'?'':'none';
      if(mode==='live') ensureLive();
    });
  });
  var joinForm = document.getElementById('live-join');
  if(joinForm) joinForm.addEventListener('submit', function(e){
    e.preventDefault();
    var v = document.getElementById('live-input').value.trim();
    if(!v) return;
    if(v.charAt(0)!=='#') v = '#'+v;
    openChan(v);
  });
})();

// ── Boot ───────────────────────────────────────────────────
window.B59 = { openRecord:openRecord, records:R, collections:COLLECTIONS, types:TYPES, classes:CLASSES, classOf:classOf, esc:esc };
renderFacets(); renderResults(); renderExtropy(); renderCryptoWars(); route();
fetch('vault-app/id-redirect.json').then(function(r){ return r.ok ? r.json() : null; }).then(function(j){ if(j){ B59_REDIRECT = j; route(); } }).catch(function(){});
})();
