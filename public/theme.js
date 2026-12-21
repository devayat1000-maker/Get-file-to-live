function applyTheme(s){
  var r=document.documentElement.style;
  var hex=function(h,d){return /^#[0-9a-f]{6}$/i.test(h||'')?h:d};
  var a=hex(s.colorAccent,'#fccb00'),bg=hex(s.colorBg,'#000000'),cd=hex(s.colorCard,'#000000'),tx=hex(s.colorText,'#ffffff');
  var rgb=function(h){return [1,3,5].map(function(i){return parseInt(h.slice(i,i+2),16)})};
  var lum=function(h){var c=rgb(h);return (0.299*c[0]+0.587*c[1]+0.114*c[2])/255};
  r.setProperty('--y',a);
  r.setProperty('--bg',bg);
  r.setProperty('--card','rgba('+rgb(cd).join(',')+',.88)');
  r.setProperty('--txt',tx);
  r.setProperty('--btnTxt',lum(a)>0.6?'#111111':'#ffffff');
  r.setProperty('--glow','rgba('+rgb(a).join(',')+',.25)');
  if(s.logo)r.setProperty('--logo','url("'+s.logo+'")');
  window.__tg=s.telegram||'';
  if(window.__fixFooter)window.__fixFooter();
}
/* footer e brand name click korle telegram channel khulbe */
document.addEventListener('DOMContentLoaded',function(){
  var pw=document.getElementById('pw');
  if(!pw)return;
  window.__fixFooter=function(){
    var b=pw.querySelector('b');
    if(!b||!window.__tg||b.querySelector('a'))return;
    var a=document.createElement('a');
    a.href=window.__tg;a.target='_blank';a.rel='noopener';a.textContent=b.textContent;
    b.textContent='';b.appendChild(a);
  };
  new MutationObserver(window.__fixFooter).observe(pw,{childList:true});
  window.__fixFooter();
});
