/* Ramp capture-to-intake handoff. No AI extraction or review in this screen.
   Keep the file and submission ID only in memory until the server confirms.
   A retry uses the same ID; failed/unknown uploads never become success. */
(()=>{
  "use strict";
  const $=id=>document.getElementById(id);
  let current=null,lastUploadMetrics=null;
  const clock=()=>typeof performance==="undefined"?Date.now():performance.now();
  const scope=()=>window.BillyAccounts?.active?.()?
    [window.BillyAccounts.organizationId?.(),window.BillyAccounts.userId?.()].join(":"):null;
  const mode=()=>window.BillyApp?.intakeMode?.();
  function paint(){
    if(!current)return;
    const {state,file,message}=current;
    const confirmed=state==="accepted",failed=state==="failed";
    $("intakeTitle").textContent=confirmed?"Document uploaded.":failed?"Upload not confirmed.":state==="checking"?"Connecting to Billy…":"Uploading document.";
    $("intakeFilename").textContent=file?.name||current.filename||"";
    $("intakeFilename").hidden=confirmed;
    $("simpleIntake").dataset.intakeState=state;
    $("intakeMessage").textContent=confirmed?"Ready for background processing.":failed?message:"Keep Billy open until upload is confirmed.";
    $("intakeSuccessIcon").hidden=!confirmed;
    $("intakeRetry").hidden=!failed;$("intakeDiscard").hidden=!failed;
    $("intakeAnother").hidden=!confirmed;$("intakeHome").hidden=!confirmed;
  }
  async function submit(item){
    if(item!==current||item.state==="sending"||item.state==="accepted")return;
    if(!item.scope||item.scope!==scope()){item.state="failed";item.message="Account changed. Sign in to the original team before retrying.";paint();return;}
    item.state="sending";paint();
    try{
      const started=clock();
      const headers=await window.BillyAccounts.sessionHeaders();
      const authenticated=clock();
      if(item!==current||item.scope!==scope())return;
      const body=new FormData();body.set("file",item.file);body.set("submission_id",item.id);
      const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/intake",{
        method:"POST",headers,body,cache:"no-store",signal:AbortSignal.timeout(60000)});
      const result=await response.json();
      if(response.status!==202||result.accepted!==true||result.submission_id!==item.id)
        throw Error(result.detail||"Billy did not confirm receipt. Retry the same upload.");
      if(item!==current||item.scope!==scope())return;
      const timing=result.intake_timing||{};
      lastUploadMetrics={client_total_ms:Math.round(clock()-started),session_headers_ms:Math.round(authenticated-started),source_bytes:item.file.size};
      for(const key of ["multipart_ms","read_hash_ms","duplicate_check_ms","encode_ms","database_write_ms","retry_lookup_ms","handler_total_ms"])
        if(Number.isFinite(timing[key])&&timing[key]>=0)lastUploadMetrics[key]=timing[key];
      item.state="accepted";item.filename=item.file.name;item.file=null;
      item.accepted?.();paint();
    }catch(error){
      if(item!==current||item.scope!==scope())return;
      item.state="failed";item.message="Receipt was not confirmed. "+String(error.message||"Check your connection.")+" Retry to avoid a duplicate.";paint();
    }
  }
  function advance(item){
    if(item!==current||item.state==="sending"||item.state==="accepted")return;
    const value=mode();
    if(value===false){
      // A server explicitly reporting the feature disabled is the only
      // permitted transition back to the legacy workflow, before any POST.
      if(item.attempted){item.state="failed";item.message="Document uploads are temporarily unavailable. Please retry.";paint();return;}
      current=null;item.legacy?.();return;
    }
    if(value!==true){
      item.state="checking";paint();
      const status=window.BillyApp?.visionStatus?.();
      if(status?.error&&!status.connecting){item.state="failed";item.message="Could not connect to Billy. Retry upload.";paint();}
      return;
    }
    item.attempted=true;void submit(item);
  }
  function capture(file,callbacks={}){
    if(typeof window.BillyApp?.intakeMode!=="function"||mode()===false)return false;
    if(current&&blocksNavigation())return true;
    current={file,id:crypto.randomUUID(),scope:scope(),state:"checking",attempted:false,...callbacks};
    window.BillySimple?.showScreen("intake");paint();advance(current);
    if(current?.state==="checking"&&!window.BillyApp?.visionStatus?.().connecting)
      void window.BillyApp?.connectVision?.();
    return true;
  }
  function blocksNavigation(){return !!current&&current.state!=="accepted";}
  function leave(){
    if(!current||current.state!=="accepted")return;
    current=null;window.BillySimple?.showScreen("home");
  }
  $("intakeRetry").addEventListener("click",()=>{
    if(current?.state!=="failed")return;
    const item=current;
    if(mode()===true){advance(item);return;}
    item.state="checking";paint();void window.BillyApp?.connectVision?.();
  });
  $("intakeDiscard").addEventListener("click",()=>{
    if(current?.state!=="failed")return;
    if(!window.confirm("Upload was not confirmed. Billy may already have received the document. Leave this upload?"))return;
    current=null;window.BillySimple?.showScreen("home");
  });
  $("intakeHome").addEventListener("click",leave);
  $("intakeAnother").addEventListener("click",()=>{
    if(current?.state!=="accepted")return;
    leave();
    if(document.documentElement.dataset.billyMobile==="1"&&window.BillyQuickScan?.begin)window.BillyQuickScan.begin();
    else window.BillySimple?.showScreen("new");
  });
  window.addEventListener("billy:engine-updated",()=>{if(current?.state==="checking")advance(current);});
  window.addEventListener("billy:account-ready",()=>{
    if(current&&current.scope!==scope()){current=null;window.BillySimple?.showScreen("home");}
  });
  window.addEventListener("beforeunload",event=>{
    if(blocksNavigation()){event.preventDefault();event.returnValue="";}
  });
  window.BillyRampIntake={capture,blocksNavigation,lastUploadMetrics:()=>lastUploadMetrics?{...lastUploadMetrics}:null};
})();
