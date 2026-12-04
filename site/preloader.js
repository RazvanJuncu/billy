/* BillyDPI 1.2. Orbit while busy, finish at the top of the next revolution,
   morph into the original logo, then reveal the brand name on site load.
   Processing loaders omit the name. */
(() => {
  "use strict";
  const splash=document.getElementById("billySplash");
  const work=document.getElementById("billyWorkLoader");
  if(!splash || !work)return;
  const reducedMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches??false;
  const activeWork=new Map();
  const workStatus=work.querySelector(".billy-work-status");
  // Decorative elapsed-time texture only; never use field counts or signal
  // extraction progress. Bound the DOM and stop independently of the loader.
  const texture=work.querySelector(".billy-work-texture");
  const tileBanks=texture?Array.from(texture.querySelectorAll(".billy-work-tile-bank")):[];
  let textureTimer=0,tileCount=0,textureRunning=false;
  function stopFieldTexture(clear=false){
    textureRunning=false;
    window.clearTimeout(textureTimer);
    textureTimer=0;
    if(clear&&texture){
      texture.hidden=true;
      for(const bank of tileBanks)bank.replaceChildren();
      tileCount=0;
    }
  }
  function startFieldTexture(){
    if(reducedMotion||!texture||tileBanks.length!==2||textureRunning)return;
    stopFieldTexture(true);
    textureRunning=true;
    texture.hidden=false;
    function revealTile(){
      textureTimer=0;
      if(!textureRunning||!activeWork.has("ai")||tileCount>=64)return;
      const tile=document.createElement("span");
      tile.className="billy-work-tile";
      // A coprime stride visits all 32 distinct slots in each bank, spreading
      // new tiles across the full height rather than growing a stack.
      const side=tileCount%2;
      const slot=(Math.floor(tileCount/2)*13+(side?19:5))%32;
      tile.style.setProperty("--tile-column",String(slot%4+1));
      tile.style.setProperty("--tile-row",String(Math.floor(slot/4)+1));
      tile.style.setProperty("--tile-mobile-column",String(slot%2+1));
      tile.style.setProperty("--tile-mobile-row",String(Math.floor(slot/2)+1));
      tileBanks[side].append(tile);
      tileCount++;
      if(tileCount<64)textureTimer=window.setTimeout(revealTile,1000);
    }
    textureTimer=window.setTimeout(revealTile,650);
  }
  function showWorkStatus(label){
    const text=label||"Processing document…";
    if(workStatus&&workStatus.textContent!==text)workStatus.textContent=text;
    if(!workStatus)work.setAttribute("aria-label",text);
  }
  function setWorkStatus(key,label){
    if(!activeWork.has(key))return;
    activeWork.set(key,label);
    if([...activeWork.keys()].at(-1)===key)showWorkStatus(label);
  }
  let pageLoaded=document.readyState==="complete";
  let authReady=document.documentElement.dataset.billyAuthReady==="1";
  let splashFinishing=false;
  let cancelWorkFinish=()=>{};

  // The animationiteration event is fired at exactly 360 degrees.
  // Do not stop it between frames and let the small circle jump.
  function settleAtTop(container,afterSettle) {
    const orbit=container.querySelector(".billy-orbit");
    if(!orbit) {afterSettle();return ()=>{};}
    let done=false;
    let settleTimer=0,watchdog=0;
    function stopOrbit() {
      if(done)return;
      done=true;
      orbit.removeEventListener("animationiteration",stopOrbit);
      window.clearTimeout(watchdog);
      container.classList.add("is-settling");
      settleTimer=window.setTimeout(afterSettle,reducedMotion?0:390);
    }
    if(reducedMotion)stopOrbit();
    else{
      orbit.addEventListener("animationiteration",stopOrbit);
      // Guard against browsers that suppress animation events in background tabs.
      watchdog=window.setTimeout(stopOrbit,3300);
    }
    return ()=>{
      orbit.removeEventListener("animationiteration",stopOrbit);
      window.clearTimeout(watchdog);
      window.clearTimeout(settleTimer);
      done=true;
    };
  }
  function reveal() {
    if(splash.hidden)return;
    splash.classList.add("is-revealing");
    window.setTimeout(()=>{
      splash.classList.add("is-leaving");
      splash.setAttribute("aria-hidden","true");
      window.setTimeout(()=>{splash.hidden=true},reducedMotion?120:330);
    },reducedMotion?160:590);
  }
  function maybeFinishSplash(){
    if(!pageLoaded||!authReady||splashFinishing)return;
    splashFinishing=true;
    settleAtTop(splash,reveal);
  }
  if(!pageLoaded)window.addEventListener("load",()=>{
    pageLoaded=true;maybeFinishSplash();
  },{once:true});
  window.addEventListener("billy:auth-resolved",()=>{
    authReady=true;maybeFinishSplash();
  });
  // If Supabase never responds, expose its error instead of covering the page.
  window.setTimeout(()=>{authReady=true;maybeFinishSplash()},8000);
  maybeFinishSplash();

  function startWork(key,label){
    if(!activeWork.size){
      cancelWorkFinish();
      work.classList.remove("is-settling");
      stopFieldTexture(true);
      work.hidden=false;
    }
    const newScan=key==="ai"&&!activeWork.has(key);
    activeWork.delete(key);activeWork.set(key,label);
    if(newScan)startFieldTexture();
    showWorkStatus(label);
    document.body.setAttribute("aria-busy","true");
  }
  function endWork(key){
    activeWork.delete(key);
    if(key==="ai")stopFieldTexture(activeWork.size>0);
    if(activeWork.size){showWorkStatus([...activeWork.values()].at(-1));return;}
    if(work.hidden)return;
    cancelWorkFinish=settleAtTop(work,()=>{
      if(activeWork.size)return;
      work.hidden=true;
      stopFieldTexture(true);
      document.body.removeAttribute("aria-busy");
    });
  }
  window.BillyLoader={startWork,endWork,setWorkStatus,isBusy:()=>activeWork.size>0};
})();
