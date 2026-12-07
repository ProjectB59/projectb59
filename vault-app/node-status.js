(function(){
  var URL='https://node.nodeb59.com/node-status.json';
  function fmt(n){return Number(n).toLocaleString('en-US');}
  function paint(s){
    var dot=document.getElementById('dot');
    var state=document.getElementById('state');
    if(!state) return;
    if(!s||!s.up){state.textContent='node unreachable right now';return;}
    if(dot) dot.className='dot on';
    var blocks=document.getElementById('blocks');
    var peers=document.getElementById('peers');
    if(blocks) blocks.textContent=fmt(s.blocks);
    if(peers) peers.textContent=fmt(s.peers);
    if(s.ibd){
      state.textContent='online · initial sync in progress';
      var w=document.getElementById('syncwrap'); if(w) w.style.display='';
      var blockPct = s.headers ? (s.blocks / s.headers) * 100 : 0;
      var dataPct = (s.progress || 0) * 100;
      var bar=document.getElementById('syncbar');
      if(bar) bar.style.width=Math.max(0.5,blockPct).toFixed(1)+'%';
      var text=document.getElementById('synctext');
      if(text) text.innerHTML=
        'Block '+fmt(s.blocks)+' of '+fmt(s.headers)+' &middot; '+blockPct.toFixed(0)+'% by block count.<br>'+
        'The earliest blocks are nearly empty, so by actual chain data the node is about '+
        dataPct.toFixed(0)+'% verified. Full sync is a few days out.';
    }else{
      state.textContent='online · fully synced';
      var wrap=document.getElementById('syncwrap');
      if(wrap) wrap.style.display='none';
    }
  }
  function load(){fetch(URL).then(function(r){return r.json();}).then(paint).catch(function(){paint(null);});}
  load();setInterval(load,60000);
})();
