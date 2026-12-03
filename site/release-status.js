/* Billy release status: compare the running shell with a fresh published manifest. */
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const loaded=document.querySelector('meta[name="billy-release"]')?.content||"development";
  const buildPattern=/^\d+:[a-f0-9]{40}$/;
  const validBuild=id=>typeof id==="string"&&buildPattern.test(id);
  const format=id=>validBuild(id)?id.split(":")[0]+" · "+id.split(":")[1].slice(0,7):"Development";
  let checking=false,applying=false,checked=false,published=null;
  function show(message,status="neutral"){
    $("billyReleaseStatus").textContent=message;
    $("billyReleaseStatus").dataset.status=status;
  }
  async function check(){
    if(checking||applying)return;
    checking=true;
    $("billyCheckRelease").disabled=true;
    $("billyApplyRelease").hidden=true;
    published=null;
    show("Checking versions…");
    try{
      const [web,vision]=await Promise.allSettled([
        (async()=>{
          if(navigator.onLine===false)throw Error("Offline");
          const response=await fetch("./release.json?check="+Date.now(),{
            cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(10000)
          });
          if(!response.ok)throw Error("Unavailable");
          const data=await response.json();
          if(!validBuild(data?.build)||!Number.isSafeInteger(data.minimum_vision)||data.minimum_vision<1)
            throw Error("Invalid manifest");
          return data;
        })(),
        window.BillyApp?.checkVisionRelease?.()??Promise.reject(Error("Vision unavailable"))
      ]);
      const engine=vision.status==="fulfilled"?vision.value:null;
      $("billyVisionBuild").textContent=Number.isSafeInteger(engine)&&engine>0?"v"+engine:"Unavailable";
      if(web.status!=="fulfilled"||!validBuild(loaded)){
        show("Unable to verify published build");
        return;
      }
      published=web.value;
      if(published.build!==loaded){
        show("Web update available","update");
        $("billyApplyRelease").hidden=false;
      }else if(!Number.isSafeInteger(engine)||engine<1){
        show("Web current · Vision unverified");
      }else if(engine<published.minimum_vision){
        show("Web current · Vision update required","update");
      }else{
        show("Up to date","current");
      }
    }catch{show("Unable to check versions");}
    finally{checking=false;checked=true;$("billyCheckRelease").disabled=false;}
  }
  async function apply(){
    if(applying||checking||!published||published.build===loaded)return;
    if(window.BillyApp?.isBusy?.()){show("Finish processing before updating","update");return;}
    if(!window.confirm("Reload Billy to install the latest web build? Unsaved work may be lost."))return;
    applying=true;
    $("billyApplyRelease").disabled=true;
    show("Preparing update…");
    try{
      if("serviceWorker" in navigator){
        const registration=await navigator.serviceWorker.getRegistration();
        if(registration)await registration.update();
      }
      if(window.BillyApp?.isBusy?.()){show("Finish processing before updating","update");return;}
      location.reload();
    }catch{show("Update unavailable. Try again.","update");}
    finally{applying=false;$("billyApplyRelease").disabled=false;}
  }
  $("billyWebBuild").textContent=format(loaded);
  $("billyCheckRelease").addEventListener("click",check);
  $("billyApplyRelease").addEventListener("click",apply);
  $("accountButton").addEventListener("click",()=>{
    if(!$("profileMenu").hidden&&!checked)void check();
  });
})();
