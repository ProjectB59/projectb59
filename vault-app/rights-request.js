(function(){
  var q=new URLSearchParams(location.search), id=q.get('record');
  if(!id)return;
  var a=document.getElementById('contact');
  if(!a)return;
  var subject='Project B59 rights request: '+id;
  var body='Record: '+id+'\nURL: '+location.origin+'/#/record/'+encodeURIComponent(id)+'\n\nRequested action:\n\nRelationship to the material:\n';
  a.href='mailto:kat@projectb59.com?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
  a.textContent='Contact Project B59 about '+id;
})();
