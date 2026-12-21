function initMusic(s){
  if(!s||!s.musicOn||!s.musicSrc)return;
  var a=new Audio(s.musicSrc);a.loop=true;a.preload='auto';
  a.volume=Math.max(0,Math.min(1,(parseFloat(s.musicVolume)||50)/100));
  var K='caMusicMuted',T='caMusicTime',muted=false;
  try{muted=localStorage.getItem(K)==='1'}catch(e){}
  var b=null;
  if(s.musicBtn){
    b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Music');
    b.style.cssText='position:fixed;right:16px;bottom:16px;width:48px;height:48px;border-radius:50%;border:2px solid var(--y);background:var(--card);color:var(--y);font-size:22px;line-height:1;cursor:pointer;z-index:50;box-shadow:0 2px 14px rgba(0,0,0,.5)';
    document.body.appendChild(b);
    var paint=function(){b.textContent=a.paused?'🔇':'🔊'};
    a.addEventListener('play',paint);a.addEventListener('pause',paint);paint();
    b.onclick=function(e){
      e.stopPropagation();
      if(a.paused){try{localStorage.setItem(K,'0')}catch(x){}a.play().catch(function(){})}
      else{try{localStorage.setItem(K,'1')}catch(x){}a.pause()}
    };
  }
  try{var t=parseFloat(sessionStorage.getItem(T));if(t>0)a.addEventListener('loadedmetadata',function(){try{a.currentTime=t}catch(e){}},{once:true})}catch(e){}
  setInterval(function(){if(!a.paused)try{sessionStorage.setItem(T,a.currentTime)}catch(e){}},1000);
  if(!muted){
    a.play().catch(function(){
      var evs=['click','touchend','keydown'];
      var go=function(e){
        if(b&&e&&e.target&&b.contains(e.target))return;
        evs.forEach(function(n){document.removeEventListener(n,go)});
        var m=false;try{m=localStorage.getItem(K)==='1'}catch(x){}
        if(!m&&a.paused)a.play().catch(function(){});
      };
      evs.forEach(function(n){document.addEventListener(n,go)});
    });
  }
}
