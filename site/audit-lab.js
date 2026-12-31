/* HQ Audit Lab v0.4. Source-specific staging after explicit reviewer consent.
   JetRead never receives Billy session headers or permission to approve documents. */
(()=>{
  "use strict";
  const SOURCE="https://myjet.jetread.io",PROTOCOL="billy-audit-bridge/1",LIMIT=2*1024*1024;
  const challenge=new URLSearchParams(location.search).get("audit_bridge");
  const validChallenge=/^[a-f0-9-]{36}$/i.test(challenge||"");

  const WIRE="billy-audit-mailbox/3";
  // Account identity is independent from transient engine health. Server-side HQ
  // authorization is still required for every operation.
  const ready=()=>window.BillyApp?.supportsHQReview?.()===true;
  const scope=()=>{
    const a=window.BillyAccounts,v=window.BillyApp?.visionStatus?.();
    if(!a?.active?.()||!["owner","reviewer"].includes(a.role?.())||!a.organizationId?.()||!a.userId?.())return null;
    if(v?.online&&!v.connecting&&!ready())return null; // explicit healthy denial
    return [a.organizationId(),a.userId()].join(":");
  };
  const PREF="billy-audit-ui/1:";
  function uiPrefs(key){
    try{return JSON.parse(sessionStorage.getItem(PREF+key)||"{}")||{};}catch{return {};}
  }
  function savePrefs(patch){
    if(!savedScope||savedScope!==scope())return;
    try{sessionStorage.setItem(PREF+savedScope,JSON.stringify({...uiPrefs(savedScope),...patch}));}catch{}
  }
  const e=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n};
  const button=(txt,fn)=>{const n=e("button",txt,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n};
  const names={exact_source_candidate:"Exact source candidate",source_family_attention:"Source family needs review",metadata_candidate:"Metadata candidate",multiple_candidates:"Multiple candidates",unresolved:"Unresolved identity",source_unavailable:"Source unavailable"};
  let savedScope=null,manifest=null,report=null,waiting=false,busy=false,generation=0,controller=null,autoOpened=false,waitingTimer,wirePending=null,batchBusy=false,pauseRequested=false,bridgeActive=false,batchState=null,controlBusy=false,pipelineState=null,verificationBusy=false,engineeringReport=null,verificationHistory=[],financeReport=null,epoch=0,attentionKey=null,restoreView=null,lastReady=false,batchFresh=false,approvalValidation=new Map(),bulkValidation=new Map(),pollAfter=0;
  const launch=document.getElementById("billyAuditLabLaunch");
  const dialog=e("dialog",null,"billy-audit-dialog");dialog.setAttribute("aria-label","Billy Audit Lab");
  const header=e("header"),heading=e("h1","Audit Lab"),close=button("Close",()=>{if(batchBusy||verificationBusy){pauseRequested=true;status.textContent="Pausing after current source…";return;}savePrefs({open:false});dialog.close();});
  header.append(heading,close);
  const intro=e("p","Reconcile sources, detect possible duplicates and stage new files for independent Billy processing. Approval remains manual.");
  const connection=e("p",null,"billy-audit-status");connection.setAttribute("role","status");
  const status=e("p",null,"billy-audit-status");status.setAttribute("aria-live","polite");
  const actions=e("div",null,"billy-audit-actions"),connect=button("Authorize manifest transfer",requestManifest),run=button("Run reconciliation",()=>void reconcile()),save=button("Export report",exportReport);
  const file=e("input");file.type="file";file.accept=".json,application/json";file.hidden=true;
  const importButton=button("Open local manifest",()=>file.click());
  const cutoff=e("input");cutoff.type="date";cutoff.setAttribute("aria-label","Last manual upload date");
  cutoff.value="2026-12-09";
  const cutoffLabel=e("label","Last manual upload date (hold this date and earlier) ");cutoffLabel.append(cutoff);
  cutoff.addEventListener("change",()=>{resetMonth();savePrefs({cutoff:cutoff.value,finance:false,engineering:false});refresh();void control("status");});
  const canary=button("Run / resume three-source canary",()=>void batch(3)),
    stage=button("Run / resume bulk pipeline",()=>void batch(100)),pause=button("Pause after current source",()=>{pauseRequested=true;status.textContent="Pausing after the current source response…";refresh();});
  const body=e("div",null,"billy-audit-body"),discoveryBody=e("div");
  const safety=e("div",null,"billy-audit-safety"),summary=e("p","No migration batch loaded.");
  const loadBatch=button("Refresh batch status",()=>void control("status")),
    admission=button("Pause migration admission",()=>void control(batchState?.paused?"resume":"pause")),
    unlock=button("Unlock bulk after canary review",()=>void unlockBatch()),
    cleanup=button("Preview batch cleanup",()=>void cleanupBatch());
  const pipelineSummary=e("p","No persistent work list loaded.");
  const attentionSummary=e("p","No attention snapshot loaded."),attentionList=e("div");
  const acknowledge=button("Acknowledge current exceptions",()=>void acknowledgeAttention());
  const fuelContinue=button("Preview fuel-release continuation",()=>void extendFuel());
  const manifestContinue=button("Preview fresh-manifest continuation",()=>void extendManifest());
  const overlapContinue=button("Preview reviewed pre-cutoff continuation",()=>void extendOverlap());
  const reviewedContinue=button("Review one pinned fuel source",()=>void extendReviewedSource());
  const retryFailed=button("Retry failed transfers once",()=>void retryPipeline());
  const auditButton=button("Refresh engineering audit",()=>void engineeringAudit());
  const verifyButton=button("Verify disputed fields with AI",()=>void verifyDisputes());
  const exportIssues=button("Export regression candidates",exportEngineering);
  const tokenBudget=e("input");tokenBudget.type="number";tokenBudget.min="100000";tokenBudget.max="2500000";tokenBudget.step="100000";tokenBudget.value="500000";tokenBudget.setAttribute("aria-label","Recorded native extraction token threshold");
  const budgetLabel=e("label","Recorded extraction-token stop threshold ");budgetLabel.append(tokenBudget);
  const raiseBudget=button("Raise threshold",()=>void raisePipelineBudget());
  const engineBody=e("div"),financeBody=e("div");
  const financeButton=button("Refresh financial reconciliation",()=>void reconcileFinance()),financeExport=button("Export reconciliation",exportFinance);
  safety.append(e("h2","Migration safety"),summary,loadBatch,admission,unlock,cleanup,
    e("h2","Persistent transfer controller"),pipelineSummary,budgetLabel,raiseBudget,retryFailed,fuelContinue,overlapContinue,manifestContinue,reviewedContinue,
    e("h2","Processing exceptions"),attentionSummary,acknowledge,attentionList,
    e("p","One transfer at a time; backpressure at 5 active source families. Three exhausted transfers or 3 new or changed processing families needing attention pause admission. Acknowledged exceptions remain unresolved and available for review. The token threshold counts stored native extraction tokens only, not total provider billing."));
  actions.append(connect,importButton,run,save,canary,stage,pause,file);dialog.append(header,intro,cutoffLabel,connection,status,actions,discoveryBody,safety,
    e("h2","Inventory & financial reconciliation"),financeButton,financeExport,financeBody,
    e("h2","Engineering audit"),auditButton,verifyButton,exportIssues,engineBody,body);document.body.append(dialog);
  const style=e("style");style.textContent=".billy-audit-dialog{box-sizing:border-box;width:min(960px,95vw);max-height:88vh;overflow:auto;background:var(--surface,#121719);color:var(--text,#edf1f3);border:1px solid #48545a;border-radius:14px;padding:20px;text-align:left}.billy-audit-dialog::backdrop{background:#0009}.billy-audit-dialog header{display:flex;align-items:center;justify-content:space-between;gap:12px}.billy-audit-dialog h1{font-size:23px;margin:0}.billy-audit-dialog h2{font-size:16px;margin:18px 0 8px}.billy-audit-dialog p{font-size:13px;line-height:1.55}.billy-audit-actions{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.billy-audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px}.billy-audit-tile{border:1px solid #48545a;padding:10px;border-radius:8px;font-size:12px;overflow-wrap:anywhere}.billy-audit-tile strong{display:block;font-size:22px}.billy-audit-dialog table{width:100%;border-collapse:collapse;font-size:12px}.billy-audit-dialog th,.billy-audit-dialog td{text-align:left;padding:7px;vertical-align:top;border-bottom:1px solid #48545a;overflow-wrap:anywhere}.billy-audit-scroll{overflow:auto;max-height:45vh}.billy-audit-dialog select{max-width:100%;font:inherit;margin:8px 0;padding:5px}.billy-audit-dialog details{margin:12px 0}.billy-audit-status{min-height:1.5em;color:#a6bbc9}";document.head.append(style);
  function resetMonth(){
    batchFresh=false;batchState=null;pipelineState=null;engineeringReport=null;verificationHistory=[];report=null;financeReport=null;attentionKey=null;
    approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();engineBody.replaceChildren();body.replaceChildren();
  }
  function invalidate(){
    if(savedScope===scope())return;
    epoch++;controller?.abort();controller=null;wirePending?.reject(Error("Account changed."));wirePending=null;pauseRequested=true;batchBusy=false;generation++;savedScope=scope();manifest=null;report=null;waiting=false;busy=false;bridgeActive=false;batchState=null;pipelineState=null;engineeringReport=null;verificationHistory=[];verificationBusy=false;controlBusy=false;clearTimeout(waitingTimer);body.replaceChildren();discoveryBody.replaceChildren();engineBody.replaceChildren();financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();
    attentionKey=null;lastReady=false;batchFresh=false;autoOpened=false;restoreView=null;
    if(dialog.open)dialog.close();
    if(savedScope){
      restoreView=uiPrefs(savedScope);
      cutoff.value=/^\d{4}-\d{2}-\d{2}$/.test(restoreView.cutoff||"")?restoreView.cutoff:"2026-12-09";
    }
    status.textContent=savedScope?"Ready. Authorize the JetRead manifest or open a local backup.":"Sign in to an HQ reviewer account.";
  }
  function refresh(){
    invalidate();
    const connected=!!savedScope&&ready(),reconnected=connected&&!lastReady;
    lastReady=connected;if(!connected)batchFresh=false;
    if(launch)launch.hidden=!savedScope;
    const connectionText=!savedScope?"HQ access required.":!connected?"Connection temporarily unavailable. Your workspace is retained; transfers and actions are disabled until HQ reconnects.":controlBusy?"Checking server state…":!batchFresh?"HQ connected. Refresh batch status before changing migration state.":"HQ connected. Server-side migration state is retained.";
    if(connection.textContent!==connectionText)connection.textContent=connectionText;
    connect.hidden=!validChallenge;
    connect.disabled=!connected||busy||waiting||batchBusy||controlBusy||verificationBusy;
    importButton.disabled=!connected||busy||waiting||batchBusy||controlBusy||verificationBusy;
    run.disabled=!connected||!manifest||manifest.month!==cutoff.value.slice(0,7)||busy||waiting||batchBusy||controlBusy||verificationBusy;
    save.disabled=!connected||!report||busy||batchBusy;
    cutoff.disabled=!connected||busy||waiting||batchBusy||controlBusy||verificationBusy;
    const available=pipelineState?.state==="configured"?!!pipelineState?.counts?.pending||!!pipelineState?.counts?.leased:!!report?.batch_plan?.counts?.new_candidate;
    const locked=!connected||busy||waiting||batchBusy||controlBusy||verificationBusy;
    const active=batchState?.state==="active", safe=connected&&batchFresh, matches=!active||batchState.cutoff===cutoff.value;
    canary.disabled=!safe||!savedScope||!bridgeActive||!available||locked||!matches||!!batchState?.paused||(active&&batchState.sources>=3);
    stage.disabled=!safe||!savedScope||!bridgeActive||!available||locked||!matches||!active||batchState.paused||!batchState.bulk_enabled;
    loadBatch.disabled=!savedScope||locked||!cutoff.value;
    admission.disabled=!safe||!savedScope||locked||!active;
    admission.textContent=batchState?.paused?"Resume migration admission":"Pause migration admission";
    unlock.disabled=!safe||!savedScope||locked||!active||!batchState.canary_ready||batchState.paused||batchState.bulk_enabled||!matches;
    cleanup.disabled=!safe||!savedScope||locked||!active;
    summary.textContent=active?batchState.sources+" source(s) · "+batchState.jobs+" intake jobs · "+batchState.records+"/"+batchState.expected_records+" expected logical records · "+(batchState.paused?"Admission paused":batchState.bulk_enabled?"Bulk unlocked":"Canary limited to 3")+
      (matches?"":" · Batch uses cutoff "+batchState.cutoff)+". "+Object.entries(batchState.job_statuses||{}).map(([k,v])=>v+" "+k).join(" · ")+". Recorded extraction tokens: "+(batchState.recorded_extraction_tokens??0)+" (not total provider usage). Pausing stops new admission; existing AI jobs may finish.":"No active migration batch loaded. Existing documents are not part of cleanup.";
    const configured=pipelineState?.state==="configured";
    pipelineSummary.textContent=configured?Object.entries(pipelineState.counts||{}).map(([k,v])=>v+" "+k).join(" · ")+" · persisted on server":"No persistent work list loaded.";
    tokenBudget.disabled=locked;raiseBudget.disabled=!safe||!configured||locked||Number(tokenBudget.value)<=pipelineState?.token_limit||Number(tokenBudget.value)>2000000;
    fuelContinue.disabled=!safe||!configured||locked||!batchState?.paused||!batchState?.bulk_enabled||pipelineState?.items?.some(x=>["pending","leased","failed"].includes(x.state));
    overlapContinue.disabled=fuelContinue.disabled;reviewedContinue.disabled=fuelContinue.disabled;
    manifestContinue.disabled=fuelContinue.disabled||!bridgeActive||!manifest;
    retryFailed.disabled=!safe||!configured||locked||!pipelineState.items?.some(x=>x.state==="failed"&&x.retry_generation===0);
    const exceptions=pipelineState?.attention||[],unack=exceptions.filter(x=>!x.acknowledged_at);
    const newRoots=new Set(unack.map(x=>x.root_id)),heldRoots=new Set(exceptions.filter(x=>x.acknowledged_at&&!newRoots.has(x.root_id)).map(x=>x.root_id));
    attentionSummary.textContent=configured?newRoots.size+" new/changed attention families · "+heldRoots.size+" acknowledged unresolved families":"No attention snapshot loaded.";
    acknowledge.disabled=!safe||!configured||locked||!batchState?.paused||!batchState?.bulk_enabled||!unack.length||!pipelineState.attention_snapshot;
    const nextAttention=JSON.stringify(exceptions);
    if(nextAttention!==attentionKey){
      const wasOpen=attentionList.querySelector("details")?.open||false;
      attentionKey=nextAttention;attentionList.replaceChildren();
    if(exceptions.length){
      const details=e("details");details.open=wasOpen;details.append(e("summary","View "+exceptions.length+" attention job(s)"));
      for(const x of exceptions)details.append(e("p",(x.acknowledged_at?"Acknowledged · ":"Needs acknowledgement · ")+(x.evidence?.filename||x.job_id)+" · "+(x.evidence?.kind||x.evidence?.status||"")+" · "+(x.evidence?.reason||"Inspect in HQ")));
      attentionList.append(details);
    }}
    auditButton.disabled=!savedScope||locked||(!configured&&!report?.engineering);
    verifyButton.disabled=!safe||!configured||locked||batchState?.paused;
    exportIssues.disabled=!engineeringReport||locked;
    financeButton.disabled=!configured||locked;financeExport.disabled=!financeReport||locked;
    const approvalButton=financeBody.querySelector("[data-approval-validate]");if(approvalButton)approvalButton.disabled=!safe||!configured||locked||!financeReport?.approval_plan?.candidates.some(x=>x.canary_eligible&&!approvalValidation.has(x.record_id));
    const approveButton=financeBody.querySelector("[data-approval-canary]");if(approveButton)approveButton.disabled=!safe||!configured||locked||!batchState?.paused||!financeReport?.approval_plan?.assisted_canary_available||![...approvalValidation.values()].some(v=>v.state==="validation_passed"&&v.evidence_key);
    const bulkValidate=financeBody.querySelector("[data-bulk-validate]");if(bulkValidate)bulkValidate.disabled=!safe||!configured||locked||!financeReport?.bulk_automation?.approval_candidates.some(x=>!bulkValidation.has(x.record_id));
    const bulkApprove=financeBody.querySelector("[data-bulk-approve]");if(bulkApprove)bulkApprove.disabled=!safe||!configured||locked||!batchState?.paused||!financeReport?.bulk_automation?.approval_available||!bulkValidatedTargets(financeReport).length;
    pause.hidden=!batchBusy&&!verificationBusy;pause.disabled=pauseRequested;
    if(connected&&!autoOpened&&(validChallenge||restoreView?.open)){
      autoOpened=true;void open();
    }else if(reconnected&&dialog.open&&!controlBusy&&!busy&&!waiting&&!batchBusy&&!verificationBusy){if(restoreView)void open();else void control("status");}
    if(!savedScope&&dialog.open)dialog.close();
  }
  async function open(){
    if(!scope())return;invalidate();autoOpened=true;
    if(!dialog.open)dialog.showModal();
    savePrefs({open:true,cutoff:cutoff.value});
    const restore=restoreView,runEpoch=epoch;
    refresh();
    if(!ready())return;
    restoreView=null;
    const loaded=await control("status");
    if(epoch!==runEpoch||!dialog.open||!loaded||!pipelineState)return;
    // Recover only server-backed read-only views. Never restore a bridge
    // invitation, upload authorization, raw manifest or paid operation.
    if(restore?.finance)await reconcileFinance();
    if(epoch===runEpoch&&dialog.open&&restore?.engineering)await engineeringAudit();
  }
  launch?.addEventListener("click",open);
  dialog.addEventListener("cancel",ev=>{if(batchBusy||verificationBusy){ev.preventDefault();pauseRequested=true;refresh();}else savePrefs({open:false});});
  function wire(kind,fields={},timeout=95000){
    if(wirePending)return Promise.reject(Error("Bridge request already active."));
    const bus=document.getElementById("billy-audit-bridge-v3");
    if(!bus||bus.dataset.channel!==challenge)return Promise.reject(Error("Tampermonkey HQ agent is missing or outdated. Update the script and refresh HQ."));
    const [response,request]=bus.querySelectorAll("textarea");
    if(!response||!request)return Promise.reject(Error("Bridge agent is incomplete. Refresh HQ."));
    const request_id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);bus.removeEventListener("billy-audit-reply-v3",receive);if(wirePending?.id===request_id)wirePending=null;};
      const fail=err=>{cleanup();reject(err);};
      const receive=()=>{
        let d;try{d=JSON.parse(response.value);}catch{return;}
        if(d?.protocol!==WIRE||d.channel!==challenge||d.request_id!==request_id)return;
        if(d.kind==="error")return fail(Error(d.message||"Transfer failed."));
        if(d.kind!==(kind==="get-source"?"source":"manifest"))return;
        try{
          if(kind==="get-source"){
            if(typeof d.data!=="string"||d.data.length>13981016)throw Error("Invalid source payload.");
            d.bytes=Uint8Array.from(atob(d.data),c=>c.charCodeAt(0)).buffer;delete d.data;
          }
          cleanup();resolve(d);
        }catch(err){fail(err);}
      };
      const timer=setTimeout(()=>fail(Error("Bridge request timed out. Check that the JetRead tab is open.")),timeout);
      wirePending={id:request_id,reject:fail};
      bus.addEventListener("billy-audit-reply-v3",receive);
      request.value=JSON.stringify({protocol:WIRE,channel:challenge,kind,request_id,...fields});
      bus.dispatchEvent(new Event("billy-audit-request-v3"));
      request.value="";
    });
  }
  async function requestManifest(){
    if(!ready()||!savedScope||!validChallenge||waiting||busy||batchBusy||controlBusy||verificationBusy)return;
    if(!window.confirm("Allow this JetRead invitation to provide metadata and fingerprints to this Billy HQ account? Source uploads require a separate confirmation."))return;
    const currentScope=savedScope;waiting=true;status.textContent="Connecting to the authorized JetRead invitation…";refresh();
    try{
      const data=await wire("get-manifest",{},5000);
      if(!waiting||currentScope!==scope())return;
      bridgeActive=true;accept(data.manifest);waiting=false;void reconcile();
    }catch(err){
      if(!waiting||currentScope!==scope())return;
      waiting=false;bridgeActive=false;status.textContent=err.message+" Open HQ again from JetRead or use a local manifest for read-only review.";refresh();
    }
  }
  function accept(value){
    const encoded=JSON.stringify(value);
    if(!encoded||new TextEncoder().encode(encoded).byteLength>LIMIT||value?.schema!==PROTOCOL||!Array.isArray(value.records)||value.records.length>500)
      throw Error("Invalid or oversized manifest.");
    manifest=value;report=null;financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();
    if(cutoff.value.slice(0,7)!==value.month){resetMonth();cutoff.value=value.month+"-01";savePrefs({cutoff:cutoff.value,finance:false,engineering:false});}
    status.textContent="Received "+value.records.length+" source records for "+value.month+". Ready for read-only reconciliation.";
    body.replaceChildren();refresh();
  }
  function showDiscovery(value){
    const rows=value.records;
    if(value.mode!=="read_only_discovery"||!Array.isArray(rows)||rows.length>5000||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month||"")||
      rows.some(x=>!x?.record||typeof x.record.id!=="string"||!Array.isArray(x.reasons)||x.reasons.some(v=>typeof v!=="string")))throw Error("Invalid discovery report.");
    const summary=e("details");summary.open=true;
    summary.append(e("summary","Inventory Discovery · "+value.month+" · "+rows.length+" candidate records"),
      e("p","Local read-only discovery evidence. Not a migration manifest; no source transfer or approval is authorized."),
      e("p",rows.filter(x=>x.reasons.includes("undated_or_invalid_date")).length+" undated/invalid · "+rows.filter(x=>x.reasons.includes("recent_timestamp")).length+" recent timestamp · "+rows.filter(x=>x.source?.state==="verified_discovery").length+" discovery hashes"));
    const visible=rows.filter(x=>x.reasons.some(r=>r!=="dated_month")||x.metadata_state!=="unchanged");
    const viewport=e("div",null,"billy-audit-scroll");
    viewport.append(table(["Source ID","Document date","Status","Discovery evidence","Source hash state"],visible.map(x=>[
      x.record.id,String(x.record.document_date||"—"),String(x.record.status||"—"),x.reasons.join(", ")+" · "+String(x.metadata_state||"not compared"),String(x.source?.state||"not checked")])));
    summary.append(viewport);discoveryBody.replaceChildren(summary);
  }
  file.addEventListener("change",async()=>{
    const currentScope=savedScope;
    try{
      const f=file.files?.[0];if(!f||f.size>8*1024*1024)throw Error("Invalid file or manifest too large.");
      const value=JSON.parse(await f.text());
      if(!ready()||!currentScope||currentScope!==scope()||busy||waiting||batchBusy||controlBusy||verificationBusy)return;
      if(value?.schema==="billy-audit-discovery/1"){showDiscovery(value);return;}
      if(f.size>LIMIT)throw Error("Invalid file or manifest too large.");
      bridgeActive=false;accept(value);void reconcile();
    }catch(err){status.textContent=err.message||"Unable to read manifest.";}
    finally{file.value="";refresh();}
  });
  async function reconcile(){
    if(!ready()||busy||batchBusy||verificationBusy||controlBusy||!savedScope||!manifest||savedScope!==scope())return;
    const runId=++generation,runScope=savedScope,c=new AbortController();controller=c;busy=true;report=null;body.replaceChildren();
    status.textContent="Checking Billy records and intake jobs…";refresh();
    try{
      const headers=await window.BillyAccounts.sessionHeaders();
      if(runScope!==scope()||c.signal.aborted)return;
      const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge?mode=plan",{
        method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({manifest,cutoff:cutoff.value}),cache:"no-store",
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(60000)])
      });
      const result=await response.json();
      if(!response.ok||result.mode!=="read_only"||result.uploads_authorized!==false)throw Error(result.detail||"Bridge backend unavailable.");
      if(runId!==generation||runScope!==scope())return;
      report=result;engineeringReport=result.engineering||null;renderEngineering();status.textContent="Dry-run complete. No uploads or approvals performed by reconciliation.";
      render();
    }catch(err){if(runId===generation&&runScope===scope())status.textContent=err.message||"Reconciliation failed.";}
    finally{if(runId===generation){busy=false;controller=null;refresh();}}
  }
  function tile(label,value){const n=e("div",label,"billy-audit-tile");n.append(e("strong",String(value??0)));return n}
  function table(headers,rows){
    const wrap=e("div",null,"billy-audit-scroll"),t=e("table"),head=e("thead"),tr=e("tr"),tb=e("tbody");
    for(const h of headers)tr.append(e("th",h));head.append(tr);t.append(head,tb);
    for(const row of rows){const r=e("tr");for(const value of row)r.append(e("td",String(value??"—")));tb.append(r);}
    wrap.append(t);return wrap;
  }
  function renderSourceReview(w){
    if(!w||w.mode!=="read_only"||w.uploads_authorized!==false||!Array.isArray(w.groups))return e("p","Source review worklist is unavailable on this backend.");
    const details=e("details");details.open=true;
    details.append(e("summary","Unmatched source review · "+w.source_families+" families / "+w.logical_records+" records"),
      e("p","No exact stored source hash. Metadata is review evidence only, not a confirmed match or proof of a missing document. Financial display normalization does not change approvals or totals."));
    if(!w.complete_scan)details.append(e("p","Incomplete source scan; counts cover verified hashes only."));
    const labels={complete_metadata_support:"Complete metadata support",partial_metadata_support:"Partial metadata support",possible_existing:"Other possible existing",held_or_unresolved:"Held or unresolved"};
    const grid=e("div",null,"billy-audit-grid");for(const [k,label] of Object.entries(labels))grid.append(tile(label,w.counts[k]||0));details.append(grid);
    const filter=e("select"),batch=e("select"),targets=e("textarea"),list=e("div");
    for(const [k,label] of [["all","All unmatched families"],...Object.entries(labels)]){const o=e("option",label);o.value=k;filter.append(o);}
    targets.readOnly=true;targets.rows=5;targets.style.width="100%";targets.setAttribute("aria-label","Pinned photo export targets");
    const chosen=()=>w.groups.filter(g=>filter.value==="all"||g.status===filter.value);
    const showTargets=()=>{targets.value=chosen().slice(Number(batch.value||0)*50,Number(batch.value||0)*50+50).map(g=>g.source_ids[0]+" "+g.sha256).join("\n");};
    const show=()=>{
      const rows=chosen();batch.replaceChildren();
      for(let i=0;i<rows.length;i+=50){const o=e("option","Batch "+(i/50+1)+" · "+(Math.min(50,rows.length-i))+" images");o.value=String(i/50);batch.append(o);}
      batch.value="0";showTargets();
      list.replaceChildren(table(["Source family / record","Review evidence","Financial comparison","Other candidates / safeguard"],rows.flatMap(g=>g.logical.map(r=>[
        g.sha256.slice(0,12)+" · "+r.source_id+" · "+[r.vendor,r.reference,r.date,r.role].filter(Boolean).join(" / "),
        (labels[g.status]||g.status)+" · "+(r.unique_support?r.unique_support.record_id+" ("+r.unique_support.stage+", "+r.unique_support.signals.join(", ")+")":r.strong_candidates.map(c=>c.record_id+" ("+(c.claimed?"claimed, ":"")+c.competing+" competing)").join("; ")||"No unique support"),
        r.money?[r.money.status,r.money.reference_minor==null?null:(r.money.reference_minor/100).toFixed(2)+" "+(r.money.reference_currency||"?"),r.money.observed_minor==null?null:(r.money.observed_minor/100).toFixed(2)+" "+(r.money.observed_currency||"?")].filter(Boolean).join(" · "):"—",
        [...g.reasons,...r.other_candidates.map(c=>c.record_id+(c.claimed?" (already claimed)":"")), ...g.potential_record_ids.map(id=>"Potential: "+id)].join(" · ")]))));
    };
    filter.addEventListener("change",show);batch.addEventListener("change",showTargets);
    details.append(filter,e("p","Copy the pinned lines into Bridge → Inventory Discovery → Source image evidence. One representative per physical file; up to 50 per ZIP."),batch,targets,list);show();return details;
  }
  function render(){
    body.replaceChildren();
    const grid=e("div",null,"billy-audit-grid");grid.append(tile("JetRead records",report.source_records),tile("Billy records",report.billy_records),tile("Approved",report.billy_approved),tile("Billy without exact source",report.records_without_exact_source));
    body.append(grid);
    if(report.batch_plan){
      const plan=report.batch_plan,g=e("div",null,"billy-audit-grid");
      g.append(tile("Physical source files",plan.physical_sources),tile("New batch candidates",plan.counts.new_candidate),
        tile("Already staged",plan.counts.already_staged),tile("Existing source",plan.counts.existing_source),
        tile("Possible existing / conflict",(plan.counts.possible_existing||0)+(plan.counts.identity_conflict||0)),tile("Held",plan.counts.hold));
      body.append(e("h2","Batch intake"),g,e("p","Only reviewed, retrieved source families after the selected cutoff and without current duplicate signals are eligible. Same source bytes are staged once. This is not a guarantee against transformed duplicates."));
      if(plan.groups.filter(g=>g.disposition==="already_staged"&&["ready","done","split"].includes(g.job_status)).length<3)
        body.append(e("p","Start with three sources. Once the worker has processed them, run reconciliation again, inspect the HQ results, then the remaining-batch button becomes available."));
      if(!bridgeActive)body.append(e("p","To stage files, use Open Billy HQ in the updated JetRead Bridge and authorize the invitation. Local manifests support reconciliation only."));
      const groupDetails=e("details");groupDetails.append(e("summary","Source families and diagnostic evidence"));
      const lookup=new Map(manifest.records.map(x=>[x.record.id,x.record]));
      const f=e("select");
      for(const type of ["all","new_candidate","already_staged","existing_source","possible_existing","identity_conflict","hold"]){const opt=e("option",type.replaceAll("_"," "));opt.value=type;f.append(opt);}
      const list=e("div");
      const show=()=>list.replaceChildren(table(["Source family","State","Diagnostic","Intake status"],plan.groups.filter(x=>f.value==="all"||f.value===x.disposition).map(x=>[
        x.source_ids.map(id=>lookup.get(id)?.vendor||lookup.get(id)?.filename||id).join(" / ")+" · "+x.source_ids.length+" record(s)",
        x.disposition.replaceAll("_"," "),[...x.reasons,...(x.potential_record_ids.length?[x.potential_record_ids.length+" possible existing records"]:[]),
          ...x.mappings.filter(m=>m.reference_candidate).map(m=>"Reference candidate: "+m.source_id+" → "+m.reference_candidate.slice(0,8))].join(" · ")||"—",
        [x.job_status,x.job_attempts!=null?"attempts "+x.job_attempts:null,x.job_attention].filter(Boolean).join(" · ")||"—"])));
      f.addEventListener("change",show);groupDetails.append(f,list);show();body.append(groupDetails);
    }
    if(report.source_review)body.append(renderSourceReview(report.source_review));
    body.append(e("h2","Identity reconciliation"));
    const grid2=e("div",null,"billy-audit-grid");for(const [key,label] of Object.entries(names))grid2.append(tile(label,report.counts?.[key]||0));body.append(grid2);
    body.append(e("p","An exact reported hash identifies source bytes, not necessarily the individual paper. Metadata matches and unresolved records are not permission to upload or skip."));
    const compare=e("details");compare.append(e("summary","Field comparison (exact-source candidates only)"));
    for(const stage of ["native","reviewed"]){
      compare.append(e("h2",stage==="native"?"Native extraction":"Reviewed values"));
      compare.append(table(["Field","Agreement","Difference","Billy missing","Billy only","Not compared"],
        Object.entries(report.fields?.[stage]||{}).map(([field,s])=>[field,s.agreement||0,s.difference||0,s.billy_missing||0,s.billy_only||0,s.not_compared||0])));
    }
    compare.append(e("p","Agreement is not ground truth. Operational values can have a different provenance; fields absent in JetRead are not errors."));body.append(compare);
    body.append(e("h2","Source records"));
    const filter=e("select");filter.setAttribute("aria-label","Filter disposition");
    for(const [key,label] of [["all","All dispositions"],...Object.entries(names)]){const opt=e("option",label);opt.value=key;filter.append(opt);}
    const list=e("div");
    const local=new Map(manifest.records.map(x=>[x.record.id,x.record]));
    function show(){
      const rows=report.results.filter(x=>filter.value==="all"||x.disposition===filter.value);
      list.replaceChildren(table(["JetRead source","Review status","Disposition","Billy candidates"],rows.map(x=>{
        const src=local.get(x.source_id)||{};
        return [String(src.vendor||src.filename||"Document")+" · "+String(src.document_date||"")+" · "+x.source_id,x.jetread_status,names[x.disposition]||x.disposition,
          (x.candidates||[]).map(c=>c.id.slice(0,8)+"… ("+c.kind+", "+c.state+(c.evidence?.length?", "+c.evidence.join(", "):"")+")").join("\n")||"None"];
      })));
    }
    filter.addEventListener("change",show);body.append(filter,list);show();
  }
  async function control(action,token=null){
    if(!ready()||!savedScope||controlBusy||savedScope!==scope()||!cutoff.value||(action!=="status"&&!batchFresh))return null;
    const account=savedScope,day=cutoff.value,id=batchState?.batch_id,runEpoch=epoch;
    controlBusy=true;refresh();
    try{
      const headers=await window.BillyAccounts.sessionHeaders();
      if(account!==scope()||runEpoch!==epoch||!ready())throw Error("HQ connection changed.");
      const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge?mode=control",{
        method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({action,month:day.slice(0,7),cutoff:day,batch_id:action==="start"?null:id,preview_token:token}),
        cache:"no-store",signal:AbortSignal.timeout(30000)});
      const result=await res.json().catch(()=>({}));
      if(account!==scope()||runEpoch!==epoch||day!==cutoff.value)return null;
      if(!res.ok){if(res.status===546)pollAfter=Date.now()+60000;throw Error((result.state||result.detail||result.code||result.message||"Batch control failed (HTTP "+res.status+").")+(result.blockers?.length?": "+result.blockers.join(", "):""));}
      if(batchState?.batch_id!==result.batch_id&&result.state==="active"){pipelineState=null;financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();engineeringReport=null;engineBody.replaceChildren();}
      batchState=result.state==="active"?result:null;batchFresh=true;
      if(action==="status"&&batchState){try{await pipelineRequest("status");}catch(err){if(runEpoch===epoch){batchFresh=false;status.textContent="Batch loaded; work-list refresh failed: "+err.message;}}}
      if(!batchState){pipelineState=null;financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();if(action==="rollback"){engineeringReport=null;verificationHistory=[];engineBody.replaceChildren();}}
      if(action==="rollback")status.textContent="Cleanup complete: "+result.sources+" sources, "+result.jobs+" jobs and "+result.records+" unapproved records removed. Earlier records untouched. Source receipt retained.";
      else if(action!=="status")status.textContent=action==="pause"?"New admission paused. Existing AI jobs may finish.":action==="unlock"?"Bulk admission unlocked. Approval remains manual.":"Batch "+action+" confirmed.";
      return result;
    }catch(err){if(runEpoch===epoch&&account===scope()){batchFresh=false;status.textContent=err.message;}return null;}
    finally{if(runEpoch===epoch&&account===scope()){controlBusy=false;refresh();}}
  }
  async function unlockBatch(){
    if(!window.confirm("I have inspected the three completed canary source families, including all split and nested documents. Unlock bulk staging? No approvals will be automated."))return;
    await control("unlock");
  }
  async function cleanupBatch(){
    if(!batchState?.paused){
      if(!window.confirm("Pause admission before inspecting cleanup? Already queued AI processing can finish."))return;
      if(!await control("pause"))return;
    }
    const p=await control("preview");if(!p)return;
    const counts=p.sources+" sources, "+p.jobs+" jobs, "+p.records+" records";
    if(p.blockers?.length){status.textContent="Cleanup blocked ("+counts+"): "+p.blockers.join(", ")+". No data changed.";return;}
    status.textContent="Cleanup preview: "+counts+". Only unapproved, batch-owned records qualify.";
    if(!window.confirm("Permanently remove this migration batch: "+counts+"? Approved records and all earlier uploads are protected. AI charges already incurred cannot be reversed. Source identities and cleanup receipt are retained."))return;
    const result=await control("rollback",p.preview_token);
    if(result?.state==="rolled_back"){const message=status.textContent;report=null;body.replaceChildren();if(manifest)await reconcile();status.textContent=message;}
  }
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function pipelineRequest(action,fields={},signal=null){
    if(!ready()||!batchState?.batch_id||savedScope!==scope())throw Error("Batch or HQ connection unavailable.");
    const account=savedScope,id=batchState.batch_id,runEpoch=epoch,headers=await window.BillyAccounts.sessionHeaders();
    if(account!==scope()||runEpoch!==epoch||id!==batchState?.batch_id||!ready())throw Error("HQ connection changed.");
    const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge?mode=pipeline",{
      method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({action,batch_id:id,...fields}),cache:"no-store",
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)});
    const data=await res.json().catch(()=>({}));
    if(account!==scope()||runEpoch!==epoch||id!==batchState?.batch_id)throw Error("Account changed.");
    if(!res.ok){if(res.status===546)pollAfter=Date.now()+60000;throw Error(data.state||data.detail||data.code||data.message||"Pipeline request failed (HTTP "+res.status+").");}
    if(data.state==="configured"){const previous=pipelineState;pipelineState=data;if(action==="status"&&!batchBusy&&document.activeElement!==tokenBudget&&(!previous||Number(tokenBudget.value)<data.token_limit))tokenBudget.value=String(data.token_limit);refresh();}
    else if(action==="status"&&data.state==="not_configured"){pipelineState=null;refresh();}
    return data;
  }
  async function extendFuel(){
    if(fuelContinue.disabled)return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{
      const data=await pipelineRequest("fuel_preview");
      if(runEpoch!==epoch)return;
      if(data.state!=="fuel_preview"){status.textContent=data.state==="no_candidates"?"No additional eligible fuel-release sources.":data.state;return;}
      if(!window.confirm("Append "+data.count+" reviewed fuel-release sources to this paused batch? Existing records and work items will not change. No processing starts until you resume.\n\n"+data.groups.map(g=>g.source_id).join(", ")))return;
      const result=await pipelineRequest("fuel_extend",{reason:data.snapshot});
      if(runEpoch!==epoch)return;
      if(result.state!=="fuel_extended")throw Error(result.state);
      await pipelineRequest("status");
      status.textContent=result.count+" fuel sources appended. Admission remains paused. Check token threshold and provider balance before resuming.";
    }catch(err){if(runEpoch===epoch){status.textContent=err.message;try{await pipelineRequest("status");}catch{}}}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function extendManifest(){
    if(manifestContinue.disabled)return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{
      const token_limit=Math.min(2500000,pipelineState.token_limit+500000),fields={manifest,token_limit};
      const data=await pipelineRequest("manifest_preview",fields);
      if(runEpoch!==epoch)return;
      if(data.state==="no_changes"){status.textContent="No changes detected. All "+data.new_count+" source records are unchanged; migration admission remains paused.";return;}
      if(data.state!=="manifest_preview"){status.textContent="Fresh manifest not extended: "+data.state;return;}
      if(!confirm("Append "+data.count+" eligible new source families ("+data.previous_count+" → "+data.new_count+" reference records)? "+(data.held?.length||0)+" new families remain held. Prior records and work stay unchanged. Recorded extraction-token ceiling: "+token_limit+" (not a provider billing cap). Admission stays paused until you resume."))return;
      const result=await pipelineRequest("manifest_extend",{...fields,reason:data.snapshot,confirmed:true});
      if(runEpoch!==epoch)return;
      if(result.state!=="manifest_extended")throw Error(result.state);
      await pipelineRequest("status");financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();
      status.textContent=result.count+" verified new source families appended. Admission remains paused. Resume only when ready.";
    }catch(err){if(runEpoch===epoch)status.textContent=err.message;}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function extendReviewedSource(){
    if(reviewedContinue.disabled)return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{
      const raw=window.prompt("Enter reviewed evidence JSON for ONE pinned operational fuel source. Compare the original image, reference, uplift station and every listed alias/candidate before attesting. No upload or expense approval occurs here.",
        JSON.stringify({sha256:"",token_limit:0,evidence:{attested:false,reference:"",vendor:"",date:"",registration:"",airport:"",litres:0,alias_hashes:[],candidate_ids:[]}},null,2));
      if(!raw)return;
      const parsed=JSON.parse(raw),fields={sha256:parsed.sha256,token_limit:parsed.token_limit,evidence:parsed.evidence};
      const data=await pipelineRequest("reviewed_preview",fields);
      if(runEpoch!==epoch)return;
      if(data.state!=="reviewed_preview"){status.textContent="Reviewed source blocked: "+data.state;return;}
      if(!window.confirm("Authorize only the following source for a later explicit resume? No expense approval. One root, then admission pauses. Recorded-token ceiling (not a provider cap): "+data.token_ceiling+"\n"+JSON.stringify(data.decision,null,2)))return;
      if(runEpoch!==epoch)return;
      const result=await pipelineRequest("reviewed_extend",{...fields,reason:data.snapshot,confirmed:true});
      if(runEpoch!==epoch)return;
      if(result.state!=="reviewed_extended")throw Error(result.state);
      await pipelineRequest("status");
      status.textContent="Receipt "+result.snapshot+" saved. Admission remains paused. Separately authorize extraction before resuming; receipt expires after 60 minutes.";
    }catch(err){if(runEpoch===epoch)status.textContent=err.message;}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function extendOverlap(){
    if(overlapContinue.disabled)return;
    const runEpoch=epoch,id=batchState?.batch_id;controlBusy=true;refresh();
    try{
      const data=await pipelineRequest("overlap_preview");
      if(runEpoch!==epoch||id!==batchState?.batch_id)return;
      if(data.state!=="overlap_preview"){status.textContent=data.state==="no_candidates"?"No additional pre-cutoff candidates without observed overlap.":data.state;return;}
      const candidates=data.review.candidates.filter(x=>x.state==="no_observed_overlap");
      const details=candidates.flatMap(x=>x.documents.map(d=>[d.date,d.vendor,d.reference,d.amount_minor==null?"Nonmonetary":(d.amount_minor/100).toFixed(2)+" "+d.currency,d.source_id].filter(Boolean).join(" · "))).join("\n");
      if(!window.confirm("Append "+data.count+" pre-cutoff source families?\nThe audit found no matching Billy record; transformed originals can still exist. Confirm only after excluding your manual uploads. Possible duplicates remain held. The original cutoff remains unchanged. No processing starts until you resume.\n\n"+details))return;
      if(runEpoch!==epoch||id!==batchState?.batch_id)return;
      const result=await pipelineRequest("overlap_extend",{reason:data.snapshot,confirmed:true});
      if(runEpoch!==epoch||id!==batchState?.batch_id)return;
      if(result.state!=="overlap_extended")throw Error(result.state);
      await pipelineRequest("status");financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();
      status.textContent=result.count+" reviewed sources appended. Admission remains paused. Verify the budget and resume the existing bulk pipeline when ready.";
    }catch(err){if(runEpoch===epoch){status.textContent=err.message;try{await pipelineRequest("status");}catch{}}}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function acknowledgeAttention(){
    const snapshot=pipelineState?.attention_snapshot,rows=(pipelineState?.attention||[]).filter(x=>!x.acknowledged_at);
    if(!ready()||!batchFresh||!snapshot||!rows.length||!batchState?.paused||!batchState?.bulk_enabled||controlBusy||batchBusy)return;
    const roots=new Set(rows.map(x=>x.root_id)).size;
    const descriptions=rows.map(x=>(x.evidence?.filename||x.job_id)+": "+(x.evidence?.reason||x.evidence?.status)).join("\n");
    if(!window.confirm("Acknowledge "+roots+" unresolved source families so they no longer count against admission? No documents are approved, deleted or retried. New or changed exceptions still count toward the breaker.\n\n"+descriptions))return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{
      const data=await pipelineRequest("acknowledge_attention",{reason:snapshot});
      if(runEpoch!==epoch)return;
      if(data.state!=="configured")throw Error("Acknowledgement not applied: "+data.state+". Refresh and review the current exceptions.");
      status.textContent="Exceptions acknowledged and retained for review. Resume migration admission, then run bulk.";
    }catch(err){if(runEpoch===epoch){status.textContent=err.message;try{await pipelineRequest("status");}catch{}}}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function retryPipeline(){
    if(retryFailed.disabled)return;
    if(!window.confirm("Retry exhausted transfers once? Previously staged files remain deduplicated."))return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{await pipelineRequest("retry_failed");if(runEpoch===epoch)status.textContent="Failed transfers are eligible for one additional bounded retry cycle. Resume admission if paused.";}catch(err){if(runEpoch===epoch)status.textContent=err.message;}finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function raisePipelineBudget(){
    if(raiseBudget.disabled)return;
    const n=Number(tokenBudget.value);
    if(!Number.isInteger(n)||n<=pipelineState?.token_limit||n>2000000)return;
    if(!window.confirm("Raise the recorded native extraction token threshold? This is not a provider spending cap."))return;
    const runEpoch=epoch;controlBusy=true;refresh();
    try{await pipelineRequest("budget",{token_limit:n});if(runEpoch===epoch)status.textContent="Recorded token threshold raised. Resume admission if paused.";}catch(err){if(runEpoch===epoch)status.textContent=err.message;}finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function batch(max){
    if(!ready()||!batchFresh||batchBusy||busy||waiting||verificationBusy||controlBusy||!savedScope||savedScope!==scope()||!bridgeActive||(!report?.batch_plan&&!pipelineState))return;
    if(max>3&&!batchState?.bulk_enabled||batchState?.paused)return;
    const eligible=report?.batch_plan?.groups?.filter(g=>g.disposition==="new_candidate")||[];
    if(!pipelineState&&!eligible.length)return;
    if(!window.confirm(max===3?"Run the three-source canary? It will resume existing work without duplicating files. AI processing may incur charges.":"Run the remaining persisted work list with bounded retries and backpressure? AI processing may incur charges. No approvals are automated."))return;
    if(!batchState){const started=await control("start");if(!started||started.state!=="active")return;}
    if(batchState.paused||batchState.cutoff!==cutoff.value)return;
    const account=savedScope,migrationBatch=batchState.batch_id,c=new AbortController();
    controller=c;batchBusy=true;pauseRequested=false;let accepted=0,held=0,problem="",idleSince=Date.now();
    refresh();
    const alive=()=>ready()&&!c.signal.aborted&&!pauseRequested&&account===scope()&&migrationBatch===batchState?.batch_id;
    try{
      if(!pipelineState){
        const configured=await pipelineRequest("configure",{manifest,token_limit:Number(tokenBudget.value)},c.signal);
        if(configured.state!=="configured")throw Error("Pipeline configuration: "+configured.state);
      }
      while(alive()){
        const next=await pipelineRequest("claim",{},c.signal);
        if(next.state==="canary_limit"){problem="Canary admission complete. Wait for processing, then inspect the three source families and unlock bulk.";break;}
        if(next.state==="complete"){problem="Transfer work list complete. Remaining AI processing continues in HQ.";break;}
        if(next.state==="circuit_breaker"){problem="Admission paused by circuit breaker: "+next.reason;break;}
        if(next.state==="paused"||next.state==="batch_unavailable"){problem="Migration admission paused or unavailable.";break;}
        if(["retry_wait","backpressure","transfer_busy"].includes(next.state)){
          status.textContent=next.state==="backpressure"?"Waiting for Billy workers (5 source families active)…":next.state==="transfer_busy"?"Waiting for the previous transfer lease or another tab…":"Waiting before bounded retry…";
          if(Date.now()-idleSince>20*60*1000){problem="Waiting limit reached. Resume the persistent work list later.";break;}
          await sleep(5000);continue;
        }
        if(next.state!=="claimed"||!next.work)throw Error("Unexpected queue state: "+next.state);
        idleSince=Date.now();
        const w=next.work,fields={sha256:w.source_sha256,lease_id:w.lease_id};
        status.textContent="Transferring source · "+accepted+" confirmed this session · "+held+" held · attempt "+w.attempts+"/3";
        let phase="source";
        try{
          const payload=await wire("get-source",{source_id:w.source_id,sha256:w.source_sha256});
          if(!alive()){await pipelineRequest("fail",{...fields,reason:"receipt_unknown"});break;}
          if(!(payload.bytes instanceof ArrayBuffer)||payload.bytes.byteLength!==w.source_bytes||payload.mime!==w.source_mime)throw Error("Source integrity mismatch.");
          const actual=[...new Uint8Array(await crypto.subtle.digest("SHA-256",payload.bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
          if(actual!==w.source_sha256)throw Error("Source fingerprint changed.");
          const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"}[w.source_mime];
          if(!ext)throw Error("Unsupported source media.");
          const headers=await window.BillyAccounts.sessionHeaders();if(!alive())break;
          const form=new FormData();form.set("sha256",w.source_sha256);form.set("batch_id",migrationBatch);form.set("lease_id",w.lease_id);
          form.set("file",new Blob([payload.bytes],{type:w.source_mime}),"jetread-"+w.source_id+"."+ext);
          phase="admission";
          const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge?mode=pipeline-stage",{
            method:"POST",headers,body:form,cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(90000)])});
          const data=await res.json();
          if(res.ok&&["queued","already_staged"].includes(data.state)&&typeof data.job_id==="string"){accepted++;continue;}
          if(res.status===409&&["held","source_changed","identity_conflict","existing_source","cutoff_hold","invalid"].includes(data.state)){
            await pipelineRequest("hold",{...fields,reason:data.state==="source_changed"?"source_changed":"identity_hold"});held++;continue;
          }
          if(["canary_limit","batch_unavailable"].includes(data.state)){await pipelineRequest("fail",{...fields,reason:data.state});problem=data.state;break;}
          if([401,403].includes(res.status))throw Error("Authorization expired.");
          throw Error("Receipt unconfirmed.");
        }catch(err){
          const message=String(err.message||"Transfer error");
          const integrity=/fingerprint|integrity|source changed|unsupported source/i.test(message);
          const auth=/invitation|agent is missing|not responding|authorization|expired|account changed/i.test(message);
          if(!alive())break;
          try{await pipelineRequest(integrity?"hold":"fail",{...fields,reason:integrity?"integrity":auth?"auth":phase==="admission"?"receipt_unknown":"network"});}
          catch{problem="Transfer receipt uncertain. The server will recover the lease; resume later.";break;}
          if(integrity){held++;continue;}
          if(auth){problem=message+" Reconnect JetRead and resume.";break;}
          status.textContent="Transient failure; retrying safely with server-side receipts.";
          await sleep(3500);
        }
      }
    }catch(err){problem=String(err.message||"Transfer stopped.");}
    finally{
      if(account===scope()&&!c.signal.aborted){
        if(!ready())problem="HQ connection interrupted. Check server status and explicitly resume when ready.";
        batchBusy=false;controller=null;refresh();
        if(pauseRequested)await control("pause");
        if(manifest)await reconcile();
        await control("status");
        if(account===scope())status.textContent=accepted+" staged/confirmed this session · "+held+" held. "+(problem||(pauseRequested?"Paused.":"Transfer stopped."));
      }
    }
  }
  function renderFinance(){
    financeBody.replaceChildren();
    if(!financeReport)return;
    const r=financeReport.reconciliation,grid=e("div",null,"billy-audit-grid");
    grid.append(tile("JetRead logical records",r.source_records),tile("Physical sources",r.physical_sources),tile("Billy records",r.billy_records),
      tile("Exact source correspondence",r.inventory_counts.exact_source_correspondence),tile("Metadata candidates only",r.inventory_counts.metadata_supported_review),
      tile("Other unresolved reference rows",r.source_records-(r.inventory_counts.exact_source_correspondence||0)-(r.inventory_counts.metadata_supported_review||0)),
      tile("Completed registry legs",r.registry.completed));
    financeBody.append(grid,e("p","Read-only snapshot · "+financeReport.generated_at+". Expense totals use reviewed, nonduplicate JetRead records; comparable totals require one-to-one source correspondence and comparable monetary roles. Pending Billy amounts are provisional. Agreement is not approval; currencies are never netted. Missing amounts and unverified identities are excluded from comparable amounts."));
    const fmt=v=>Number.isSafeInteger(v)?(v/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}):"—";
    const moneyTable=items=>table(["Group","Currency","JetRead total","Comparable records","JetRead comparable","Billy comparable","Billy − JetRead","JetRead not comparable"],items.map(x=>[x.group,x.currency,fmt(x.reference_minor),x.comparable_count+"/"+x.reference_count,fmt(x.comparable_jetread_minor),fmt(x.comparable_billy_minor),fmt(x.comparable_delta_minor),fmt(x.noncomparable_reference_minor)]));
    if(financeReport.source_review)financeBody.append(renderSourceReview(financeReport.source_review));
    financeBody.append(e("h2","Expense reconciliation"),moneyTable(r.reference_expense_money));
    if(financeReport.bulk_automation)renderBulkAutomation(financeReport.bulk_automation,fmt);
    if(financeReport.approval_plan)renderApprovalPlan(financeReport.approval_plan,fmt);
    const dimension=e("select"),dimOut=e("div");
    for(const k of ["category","aircraft","mission","vendor"]){const o=e("option",k);o.value=k;dimension.append(o);}
    const showDim=()=>dimOut.replaceChildren(moneyTable(r.dimensions[dimension.value]||[]));
    dimension.addEventListener("change",showDim);showDim();
    financeBody.append(e("p","Breakdown uses JetRead reference groups; missions require completed registry support."),dimension,dimOut);
    const approved=e("details");approved.append(e("summary","Approved Billy ledger · "+r.approved_ledger.count+" canonical expenses"),e("p","Separate from provisional reconciliation. "+(r.approved_ledger.truncated?"Ledger truncated. ":"")+r.approved_ledger.unpriced_ids.length+" unpriced expense(s)."));
    approved.append(table(["Date coverage","Currency","Expenses","Billy total"],[[r.month,r.approved_ledger.dated_month],["Undated",r.approved_ledger.undated],["Other month",r.approved_ledger.outside_month]].flatMap(([label,rows])=>rows.map(x=>[label,x.currency,x.count,fmt(x.amount_minor)]))));
    const proofs=e("details");proofs.append(e("summary","Payment evidence and statements (not expenses)"),e("h2","Payments"),moneyTable(r.payment_evidence_money),e("h2","Statements"),moneyTable(r.statement_money));
    financeBody.append(approved,proofs);
    const counts=e("details");counts.append(e("summary","Inventory / monetary / operational classification"),table(["Axis","Status","Count"],[["Source family disposition",r.source_family_counts],["Identity",r.inventory_counts],["Role",r.role_counts],["Financial",r.financial_counts],["Skylegs",r.operation_summary]].flatMap(([axis,obj])=>Object.entries(obj).map(([k,v])=>[axis,k,v]))));financeBody.append(counts);
    if(financeReport.manifest_delta){
      const d=financeReport.manifest_delta,delta=e("details");delta.open=true;
      delta.append(e("summary","Fresh manifest comparison · "+d.new_count+" vs "+d.saved_count+" saved records"),table(["Status","Count"],Object.entries(d.counts)),e("p","New/changed families are preview only; the batch manifest and transfer authorization are unchanged."),
        table(["Logical IDs","Disposition","New source preview","Evidence"],d.changed_family_preview.map(x=>[x.source_ids.join(", "),x.disposition,x.proposed_new_source?"Candidate":"Held / existing",x.reasons.join("; ")])));
      financeBody.append(delta);
    }
    const families=e("details");families.append(e("summary","Physical-source dispositions & evidence"),table(["Source IDs","Disposition","Transfer","Evidence"],r.source_families.map(x=>[x.source_ids.join(", "),x.disposition,x.transfer_state,x.reasons.join("; ")])));financeBody.append(families);
    const issues=e("details");issues.append(e("summary","Clustered exceptions · "+r.issues.length+" groups"),table(["Issue","Records"],r.issues.map(x=>[x.code,x.count])));financeBody.append(issues);
    const detail=e("details"),filter=e("select"),list=e("div");detail.append(e("summary","Inspect individual reference records"));
    for(const k of ["all","exceptions","unverified_identity","exact_source_correspondence"]){const o=e("option",k.replaceAll("_"," "));o.value=k;filter.append(o);}
    const showRows=()=>list.replaceChildren(table(["Reference","Identity / Billy","Amounts","Category","Registry","Exceptions"],r.rows.filter(x=>filter.value==="all"||filter.value==="exceptions"&&x.issues.length||filter.value==="unverified_identity"&&x.identity_status!=="exact_source_correspondence"||filter.value===x.identity_status).map(x=>[
      [x.source_id,x.reference.vendor,x.reference.document_date,x.reference.reference].filter(Boolean).join(" · "),
      [x.identity_status,x.record_state,x.record_id].filter(Boolean).join(" · "),
      "JetRead "+fmt(x.jetread_money.amount_minor)+" "+(x.jetread_money.currency||"")+" / Billy "+fmt(x.billy_money.amount_minor)+" "+(x.billy_money.currency||"")+" · "+x.financial_status,
      [x.reference_role,x.category.expected,x.category.reviewed,x.category.status].filter(Boolean).join(" · "),
      [x.operation.status,x.operation.context?.mission_number,x.operation.candidate_leg_ids?.length+" legs"].filter(Boolean).join(" · "),x.issues.join("; ")])));
    filter.addEventListener("change",showRows);detail.append(filter,list);showRows();financeBody.append(detail);
    const orphan=e("details");orphan.append(e("summary","Billy records without exact logical correspondence · "+r.unmapped_billy_records.length),table(["Billy ID","State","Profile","Metadata candidate sources"],r.unmapped_billy_records.map(x=>[x.record_id,x.state,x.profile,x.candidate_sources.join(", ")])));financeBody.append(orphan);
  }
  function bulkValidatedTargets(snapshot){
    return (snapshot?.bulk_automation?.approval_candidates||[]).filter(x=>bulkValidation.get(x.record_id)?.state==="validation_passed"&&bulkValidation.get(x.record_id)?.evidence_key).slice(0,25);
  }
  function bulkMoneySummary(targets,fmt){
    const map=new Map();for(const x of targets){if(x.role!=="expense"||!Number.isSafeInteger(x.money?.amount_minor)||!x.money.currency)continue;map.set(x.money.currency,(map.get(x.money.currency)||0)+x.money.amount_minor);}
    return [...map.entries()].sort().map(([c,a])=>fmt(a)+" "+c).join(" · ")||"No monetary expenses";
  }
  function renderBulkAutomation(b,fmt){
    const panel=e("section"),grid=e("div",null,"billy-audit-grid");
    grid.append(tile("Corroborated metadata identities",b.metadata_correspondence.length),tile("Full payment proposals",b.payment_groups.filter(x=>x.state==="full_payment_proposal").length),tile("Bulk approval candidates",b.approval_candidates.length),tile("Validated",bulkValidatedTargets(financeReport).length));
    panel.append(e("h2","Bulk reconciliation & repair"),grid,e("p","Additional logical matches are automatically recomputed from independent metadata and money. They are NOT source-hash matches and do not change the strict totals or authorize imports. Payment proposals are read-only and add no expense."));
    panel.append(table(["Currency","Additional expense records","JetRead amount","Billy amount"],b.additional_expense_comparison.map(x=>[x.currency,x.count,fmt(x.reference_minor),fmt(x.billy_minor)])));
    const identities=e("details");identities.append(e("summary","Corroborated logical correspondence · "+b.metadata_correspondence.length),table(["Reference source","Billy record","Role / state","Proof"],b.metadata_correspondence.map(x=>[x.source_id,x.record_id,x.role+" · "+x.record_state,x.proof.join("; ")])));panel.append(identities);
    const payments=e("details");payments.append(e("summary","Payment proposals and residual blockers · "+b.payment_groups.length),table(["Payment source","Expense source","State","Amount","Blockers"],b.payment_groups.map(x=>[x.payment_source_id,x.expense_source_id,x.state,fmt(x.money.amount_minor)+" "+(x.money.currency||""),x.blockers.join("; ")])));panel.append(payments);
    const validate=button("Validate next 25 bulk candidates (read-only)",()=>void validateBulk());validate.dataset.bulkValidate="1";
    const apply=button("Approve validated batch (up to 25)",()=>void approveBulk());apply.dataset.bulkApprove="1";
    panel.append(validate,apply,e("p","Explicit HQ confirmation only. Native fields and source bytes are preserved; permitted accounting repairs are a reviewed category or a confirmed standalone POS expense. Other conflicts remain pending. A post-approval archive problem stops further approval until checked."));
    if(b.quarantined_child_ids.length)panel.append(e("p",b.quarantined_child_ids.length+" queued child item(s) are isolated behind quarantined parents; their families remain unresolved."));
    if(!b.approval_available)panel.append(e("p","Approval is unavailable: pause and settle claimable migration work first."));
    const candidates=e("details");candidates.open=true;candidates.append(e("summary","Bulk candidates · "+b.approval_candidates.length),table(["Document","Role","Reference amount","Repair","Validation"],b.approval_candidates.map(x=>[[x.vendor,x.date,x.reference,x.record_id].filter(Boolean).join(" · "),x.role,fmt(x.money?.amount_minor)+" "+(x.money?.currency||""),[x.repair.kind,x.repair.category].filter(Boolean).join(" · "),bulkValidation.get(x.record_id)?.detail||bulkValidation.get(x.record_id)?.state||"Not validated"])));panel.append(candidates);
    panel.append(e("p","Validated incremental expense total (not posted): "+bulkMoneySummary(bulkValidatedTargets(financeReport),fmt)));financeBody.append(panel);
  }
  async function validateBulk(){
    if(!ready()||!batchFresh||controlBusy||batchBusy||verificationBusy||busy||waiting||!financeReport?.bulk_automation)return;
    const snapshot=financeReport,runEpoch=epoch,id=batchState?.batch_id,targets=snapshot.bulk_automation.approval_candidates.filter(x=>!bulkValidation.has(x.record_id)).slice(0,25);
    if(!targets.length)return;controlBusy=true;refresh();
    try{for(let i=0;i<targets.length;i++){
      const x=targets[i];if(runEpoch!==epoch||id!==batchState?.batch_id||financeReport!==snapshot)break;
      status.textContent="Bulk validation "+(i+1)+"/"+targets.length+" · no paid AI or writes.";
      try{
        const r=await pipelineRequest("bulk_approval_validate",{record_id:x.record_id,source_id:x.source_id,manifest_sha256:snapshot.manifest_sha256});
        if(runEpoch!==epoch||financeReport!==snapshot)break;
        if(r.mode!=="read_only"||r.approved!==false)throw Error("Unexpected validation response.");
        bulkValidation.set(x.record_id,{state:r.state,evidence_key:r.evidence_key||null,detail:r.state==="validation_passed"?"Validated — not approved":(r.warnings||[]).join("; ")||"Server gate blocked this candidate."});
      }catch(err){if(runEpoch!==epoch||financeReport!==snapshot)break;bulkValidation.set(x.record_id,{state:"validation_blocked",detail:err.message});if(/WORKER_RESOURCE_LIMIT|HTTP 546/i.test(err.message))break;}
    }
    if(runEpoch===epoch&&financeReport===snapshot){renderFinance();status.textContent="Bulk validation finished. No document was changed or approved.";}}
    finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function approveBulk(){
    if(!ready()||!batchFresh||controlBusy||batchBusy||verificationBusy||busy||waiting||!batchState?.paused||!financeReport?.bulk_automation?.approval_available)return;
    const snapshot=financeReport,runEpoch=epoch,id=batchState.batch_id,targets=bulkValidatedTargets(snapshot),fmt=v=>Number.isSafeInteger(v)?(v/100).toFixed(2):"—";
    if(!targets.length)return;
    const list=targets.map(x=>[x.vendor,x.reference,x.role,fmt(x.money?.amount_minor)+" "+(x.money?.currency||""),x.repair.kind,x.repair.category,x.record_id].filter(Boolean).join(" · ")).join("\n");
    if(!window.confirm("Approve "+targets.length+" individually validated documents?\nIncremental expenses: "+bulkMoneySummary(targets,fmt)+"\n\n"+list+"\n\nEach record is independently revalidated before approval. No OCR changes or payment links. Stale candidates are skipped; uncertain results stop the batch."))return;
    if(runEpoch!==epoch||financeReport!==snapshot||id!==batchState?.batch_id)return;
    controlBusy=true;refresh();let confirmed=0,skipped=0,stopped="";
    try{for(let i=0;i<targets.length;i++){
      const x=targets[i];if(runEpoch!==epoch||id!==batchState?.batch_id||financeReport!==snapshot){stopped="Session changed.";break;}
      status.textContent="Approving validated documents "+(i+1)+"/"+targets.length+" · "+confirmed+" confirmed.";
      try{
        const r=await pipelineRequest("bulk_approval_commit",{record_id:x.record_id,source_id:x.source_id,manifest_sha256:snapshot.manifest_sha256,evidence_key:bulkValidation.get(x.record_id).evidence_key,confirmed:true});
        if(runEpoch!==epoch||financeReport!==snapshot)break;
        if(r.mode!=="assisted_bulk"||r.approved!==true||r.approval_id!==x.record_id)throw Error("Unexpected approval receipt.");
        confirmed++;
        if(r.original_archive!=="stored"){stopped="Approval saved, original archival needs checking.";break;}
      }catch(err){
        if(runEpoch!==epoch||financeReport!==snapshot)break;
        // These explicit server responses guarantee no approval for this request.
        if(["candidate_no_longer_eligible","validation_blocked"].includes(err.message)||err.message.includes("Canary evidence changed")){skipped++;continue;}
        stopped="Uncertain or blocked response: "+err.message+". Refresh saved state before retrying.";break;
      }
    }}finally{if(runEpoch===epoch&&id===batchState?.batch_id){financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();controlBusy=false;batchFresh=false;status.textContent="Bulk approval: "+confirmed+" confirmed · "+skipped+" skipped · "+(targets.length-confirmed-skipped)+" not confirmed. "+stopped+" Refresh batch and financial reconciliation.";refresh();}}
  }
  function renderApprovalPlan(a,fmt){
    const panel=e("section"),grid=e("div",null,"billy-audit-grid");
    grid.append(tile("Pending Billy records",a.pending_records),tile("Canary candidates",a.counts.canary_candidate||0),
      tile("Proposed repairs",a.counts.repair_then_recheck||0),tile("Need evidence",a.counts.needs_evidence||0),
      tile("Identity review",a.counts.identity_review||0));
    panel.append(e("h2","Approval readiness"),grid,e("p","No approval or edit occurs. Candidates passed snapshot gates only. Validate up to 25 candidates using the real server approval checks without saving anything. Reference-only values are not printed OCR; operational proposals remain separate."));
    const validate=button("Validate up to 25 candidates (read-only)",()=>void validateApprovalCanary());validate.dataset.approvalValidate="1";
    validate.disabled=controlBusy||!batchFresh||!a.candidates.some(x=>x.canary_eligible&&!approvalValidation.has(x.record_id));
    panel.append(validate);
    const commit=button("Approve one validated canary",()=>void approveValidatedCanary());commit.dataset.approvalCanary="1";
    commit.disabled=controlBusy||!batchFresh||!batchState?.paused||!a.assisted_canary_available||![...approvalValidation.values()].some(v=>v.state==="validation_passed"&&v.evidence_key);
    panel.append(commit,e("p","Canary approval requires explicit HQ confirmation, paused and settled migration, unchanged evidence and a second server validation. It approves only one document, not its payment or operational assignments. No unattended approval."));
    if(approvalValidation.size)panel.append(table(["Billy record","Validation result","Detail"],[...approvalValidation.entries()].map(([id,v])=>[id,v.state,v.detail||"No document changed."])));
    panel.append(e("p","Potential incremental expense total of snapshot canary candidates (not posted):"),table(["Currency","Records","Amount"],a.projected_expenses.map(x=>[x.currency,x.count,fmt(x.amount_minor)])));
    const candidates=e("details");candidates.open=true;
    candidates.append(e("summary","Canary candidates · "+(a.counts.canary_candidate||0)),table(["Document","Role","Reference amount","Operational follow-up"],a.candidates.filter(x=>x.canary_eligible).map(x=>[[x.vendor,x.date,x.reference,x.record_id].filter(Boolean).join(" · "),x.role,fmt(x.money?.amount_minor)+" "+(x.money?.currency||""),x.followups.join("; ")])));
    panel.append(candidates);
    const blockers=e("details");blockers.append(e("summary","Engineering exception clusters · "+a.blockers.length),table(["Blocker","Affected pending records"],a.blockers.map(x=>[x.code,x.count])));panel.append(blockers);
    const repairs=e("details");repairs.append(e("summary","Proposed enrichments and repairs (not applied)"),table(["Document","State","Proposals and provenance","Other blockers"],a.candidates.filter(x=>x.proposals.length).map(x=>[[x.vendor,x.date,x.reference,x.record_id].filter(Boolean).join(" · "),x.state,x.proposals.map(p=>p.field+": "+(typeof p.value==="object"?JSON.stringify(p.value):String(p.value))+" · "+p.provenance).join("; "),[...new Set(x.blockers.map(b=>b.code))].join("; ")])));panel.append(repairs);
    const pairs=e("details");pairs.append(e("summary","Payment relationship validation · "+a.payment_groups.length+" reference slips"),table(["Expense source","Payment source","Status","Blockers"],a.payment_groups.map(x=>[x.expense_source_id,x.payment_source_id,x.state,x.blockers.join("; ")])));panel.append(pairs);
    const inventory=e("details");inventory.append(e("summary","Second migration inventory"),table(["Source family state","Count"],Object.entries(a.inventory_counts)),
      e("p",a.second_migration_candidates.length+" new candidates under current automatic admission policy; "+a.second_migration_review.length+" pre-cutoff sources have no candidate but require exclusion of transformed manual originals. Neither list authorizes an upload."),
      table(["Logical IDs","Disposition","Reason"],[...a.second_migration_candidates,...a.second_migration_review].map(x=>[x.source_ids.join(", "),x.disposition,x.reason||x.reasons.join("; ")])));
    if(a.overlap_review){
      const o=a.overlap_review,review=e("details");review.open=true;
      review.append(e("summary","Pre-cutoff overlap check · "+o.candidate_count+" candidates / "+o.duplicate_review_count+" possible duplicates"),
        e("p",o.policy),
        table(["Documents","Disposition","Possible Billy matches"],o.candidates.map(x=>[
          x.documents.map(d=>[d.vendor,d.date,d.reference,fmt(d.amount_minor)+" "+(d.currency||""),d.source_id].filter(Boolean).join(" · ")).join("; "),
          x.state.replaceAll("_"," "),x.evidence.map(v=>v.record_id+" · "+v.signals.join(", ")).join("; ")||"None observed"
        ])));
      inventory.append(review);
    }
    const clusters=new Map();
    for(const c of a.candidates)for(const p of c.proposals){const key=p.field+" · "+p.provenance;const ids=clusters.get(key)||new Set();ids.add(c.record_id);clusters.set(key,ids);}
    const grouped=e("details");grouped.append(e("summary","Proposed repair clusters · "+clusters.size),table(["Field and provenance","Affected records"],[...clusters.entries()].sort((a,b)=>b[1].size-a[1].size).map(([k,ids])=>[k,ids.size])));
    panel.append(grouped,inventory);financeBody.append(panel);
  }
  async function validateApprovalCanary(){
    if(!ready()||!batchFresh||controlBusy||batchBusy||verificationBusy||busy||waiting||!financeReport?.approval_plan)return;
    const runEpoch=epoch,id=batchState?.batch_id,snapshot=financeReport;
    const targets=snapshot.approval_plan.candidates.filter(x=>x.canary_eligible&&!approvalValidation.has(x.record_id)).slice(0,25);
    if(!targets.length)return;
    controlBusy=true;refresh();
    try{
      for(let i=0;i<targets.length;i++){
        const x=targets[i];if(runEpoch!==epoch||id!==batchState?.batch_id||financeReport!==snapshot)break;
        status.textContent="Read-only approval validation "+(i+1)+"/"+targets.length+" · no writes or model calls.";
        try{
          const r=await pipelineRequest("approval_validate",{record_id:x.record_id,source_id:x.source_id,manifest_sha256:snapshot.manifest_sha256});
          if(runEpoch!==epoch||financeReport!==snapshot)break;
          if(r.mode!=="read_only"||r.approved!==false)throw Error("Unexpected validation response.");
          approvalValidation.set(x.record_id,{state:r.state,evidence_key:r.evidence_key||null,detail:(r.warnings||[]).join("; ")||(!r.financial_agreement?"Canonical money failed comparison.":!r.unmodified_native?"Native evidence would change.":"No document changed.")});
        }catch(err){
          if(runEpoch!==epoch||financeReport!==snapshot)break;
          approvalValidation.set(x.record_id,{state:"validation_blocked",detail:err.message});
          if(/WORKER_RESOURCE_LIMIT|HTTP 546/i.test(err.message))break;
        }
      }
      if(runEpoch===epoch&&financeReport===snapshot){renderFinance();status.textContent="Read-only canary validation finished. No approvals, uploads or paid AI calls.";}
    }finally{if(runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function approveValidatedCanary(){
    if(!ready()||!batchFresh||controlBusy||batchBusy||verificationBusy||busy||waiting||!batchState?.paused||!financeReport?.approval_plan?.assisted_canary_available)return;
    const snapshot=financeReport,runEpoch=epoch,id=batchState.batch_id;
    const x=snapshot.approval_plan.candidates.find(x=>x.canary_eligible&&approvalValidation.get(x.record_id)?.state==="validation_passed"&&approvalValidation.get(x.record_id)?.evidence_key);
    if(!x)return;
    const amount=x.money?.amount_minor==null?"Nonmonetary":(x.money.amount_minor/100).toFixed(2)+" "+x.money.currency;
    if(!window.confirm("Approve ONE validated document?\n"+[x.vendor,x.date,x.reference,amount,x.record_id].filter(Boolean).join(" · ")+"\nNative evidence is unchanged. This creates a real approval and archives the original. No payment linking or operational assignment. Other documents remain untouched."))return;
    if(runEpoch!==epoch||financeReport!==snapshot||id!==batchState?.batch_id)return;
    controlBusy=true;refresh();
    let message;
    try{
      const data=await pipelineRequest("approval_canary",{record_id:x.record_id,source_id:x.source_id,manifest_sha256:snapshot.manifest_sha256,evidence_key:approvalValidation.get(x.record_id).evidence_key,confirmed:true});
      if(runEpoch!==epoch||id!==batchState?.batch_id)return;
      if(data.mode!=="assisted_canary"||data.approved!==true||data.approval_id!==x.record_id)throw Error("Unexpected canary receipt.");
      message="Canary approved: "+amount+". Original archive: "+data.original_archive+". Refresh financial reconciliation before any further approval.";
    }catch(err){
      if(runEpoch!==epoch||id!==batchState?.batch_id)return;
      message="Canary response not confirmed. Do not retry blindly; refresh batch and financial reconciliation to check the saved state. "+err.message;
    }finally{
      if(runEpoch===epoch&&id===batchState?.batch_id){financeReport=null;approvalValidation.clear();bulkValidation.clear();financeBody.replaceChildren();controlBusy=false;batchFresh=false;status.textContent=message||"Refresh reconciliation.";refresh();}
    }
  }
  async function reconcileFinance(){
    if(financeButton.disabled)return;
    const account=scope(),day=cutoff.value,runEpoch=epoch;controlBusy=true;refresh();
    try{
      const data=await pipelineRequest("finance_report",manifest?{manifest}:{});
      if(account!==scope()||runEpoch!==epoch||day!==cutoff.value)return;
      if(data.state!=="finance_report"||data.mode!=="read_only")throw Error("Unexpected reconciliation response.");
      financeReport=data;approvalValidation.clear();bulkValidation.clear();renderFinance();savePrefs({finance:true});status.textContent="Financial reconciliation complete. No uploads, approvals, or paid AI calls.";
    }catch(err){if(account===scope()&&runEpoch===epoch)status.textContent="Financial refresh failed; previous report retained. "+err.message;}
    finally{if(account===scope()&&runEpoch===epoch){controlBusy=false;refresh();}}
  }
  function exportFinance(){
    if(!ready()||!financeReport||savedScope!==scope())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(financeReport,null,2)],{type:"application/json"})),a=e("a");
    a.href=url;a.download="billy-financial-reconciliation-"+financeReport.reconciliation.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function renderEngineering(){
    engineBody.replaceChildren();
    if(!engineeringReport)return;
    const r=engineeringReport,grid=e("div",null,"billy-audit-grid");
    grid.append(tile("Matched logical documents",r.counts?.matched_logical_records),tile("Issue groups",r.counts?.issues),tile("High priority groups",r.counts?.high_priority_issues),tile("Targeted verification candidates",r.counts?.verification_candidates));
    engineBody.append(grid,e("p","Issue groups are recurring symptoms, not diagnosed bugs. Agreement is not ground truth. Billy-only fields are not treated as errors."));
    const issues=e("details");issues.open=true;issues.append(e("summary","Grouped engineering exceptions"));
    const ordered=r.issues||[];
    for(const group of ordered){
      const detail=e("details"),label=group.code.replaceAll(":"," / ").replaceAll("_"," ");
      detail.append(e("summary",group.priority.toUpperCase()+" · "+label+" · "+group.occurrences.length+" occurrences"));
      detail.append(table(["JetRead source","Billy record","Evidence"],group.occurrences.map(x=>[x.source_id||x.source_sha256?.slice(0,12),x.record_id||"—",x.detail?JSON.stringify(x.detail):"Compare matched document"])));
      issues.append(detail);
    }
    engineBody.append(issues);
    const inspect=e("details");inspect.append(e("summary","Processing inspector / matched evidence"));
    const select=e("select"),output=e("div");
    for(const m of r.matches||[]){const o=e("option",m.source_id+" · "+m.profile+" · "+m.record_id.slice(0,8));o.value=m.record_id;select.append(o);}
    const show=()=>{
      const m=r.matches.find(x=>x.record_id===select.value);if(!m){output.replaceChildren();return;}
      const text=e("pre",JSON.stringify({basis:m.basis,native:m.native,reviewed:m.reviewed,values:m.values,targets:m.targets,processing:m.inspector,independent_readings:verificationHistory.filter(v=>v.record_id===m.record_id)},null,2));
      text.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;font-size:12px";
      output.replaceChildren(text);
    };select.addEventListener("change",show);inspect.append(select,output);show();engineBody.append(inspect);
    if(verificationHistory.length){
      const v=e("details");v.open=true;v.append(e("summary","Independent readings · "+verificationHistory.length+" attempts"),table(["Source","Field","Reading","Evidence"],verificationHistory.flatMap(x=>x.result?.readings?.length?x.result.readings.map(y=>[x.source_id,y.field,y.value||y.clarity,y.matches_jetread&&y.matches_billy?"Both agree":y.matches_jetread?"Supports JetRead":y.matches_billy?"Supports Billy":"Unresolved"]):[[x.source_id,"—",x.state,x.result?.status||"Awaiting result"]])));engineBody.append(v);
    }
    refresh();
  }
  async function engineeringAudit(withinVerification=false){
    if(!ready()||!savedScope||savedScope!==scope()||(!withinVerification&&(controlBusy||busy||batchBusy||waiting||verificationBusy)))return;
    const runEpoch=epoch; if(!withinVerification){controlBusy=true;refresh();}
    try{
    if(!batchState?.batch_id||!pipelineState){engineeringReport=report?.engineering||null;renderEngineering();return;}
    const x=await pipelineRequest("report");if(runEpoch!==epoch)return;engineeringReport=x.engineering;verificationHistory=x.verification_history||[];renderEngineering();savePrefs({engineering:true});
    }catch(err){if(runEpoch===epoch)status.textContent=err.message;}
    finally{if(!withinVerification&&runEpoch===epoch){controlBusy=false;refresh();}}
  }
  async function verifyDisputes(){
    if(!ready()||!batchFresh||verificationBusy||batchBusy||controlBusy||busy||waiting||!pipelineState||batchState?.paused)return;
    if(!window.confirm("Run an independent AI read only for disputed printed fields in uniquely matched, migrated documents? Up to 30 paid calls per batch; no values are overwritten. Previously attempted evidence is not charged again."))return;
    const account=savedScope,runEpoch=epoch,c=new AbortController();controller=c;verificationBusy=true;pauseRequested=false;refresh();
    try{
      await engineeringAudit(true);
      const candidates=(engineeringReport?.matches||[]).filter(m=>m.verification_eligible&&!verificationHistory.some(v=>v.record_id===m.record_id&&v.evidence_key===m.evidence_key));
      let n=0,stopped="";
      for(const m of candidates){
        if(!ready()||pauseRequested||c.signal.aborted||account!==scope())break;
        status.textContent="Blind verification "+(++n)+"/"+candidates.length+" · reading printed evidence only";
        const r=await pipelineRequest("verify",{record_id:m.record_id,source_id:m.source_id},c.signal);
        if(["verification_limit","verification_busy","batch_unavailable","provider_not_configured"].includes(r.state)){stopped=r.state;break;}
        if(r.state==="failed"){stopped="Independent provider failure; stopped to avoid repeated charges.";break;}
      }
      if(runEpoch!==epoch)return;
      await engineeringAudit(true);if(runEpoch!==epoch)return;status.textContent=(stopped?stopped+". ":"")+"Independent comparison refreshed. No document values or approvals changed.";
    }catch(err){if(runEpoch===epoch)status.textContent=err.message;}
    finally{if(runEpoch===epoch&&account===scope()){verificationBusy=false;controller=null;refresh();}}
  }
  function exportEngineering(){
    if(!ready()||!engineeringReport||savedScope!==scope())return;
    const data={schema:"billy-audit-regression-candidates/1",month:cutoff.value.slice(0,7),validation:"unconfirmed_engineering_candidates",engineering:engineeringReport,verification_history:verificationHistory};
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})),a=e("a");
    a.href=url;a.download="billy-regression-candidates-"+data.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function exportReport(){
    if(!ready()||!report||savedScope!==scope())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"})),a=e("a");
    a.href=url;a.download="billy-audit-preflight-"+report.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  for(const name of ["billy:engine-updated","billy:account-ready","billy:account-updated","billy:session-updated"])window.addEventListener(name,refresh);
  // Also catch account/role or engine transitions even if no UI event fires.
  let timer,poll;
  function startTimers(){
    clearInterval(timer);clearInterval(poll);
    timer=setInterval(refresh,1500);
    poll=setInterval(()=>{if(dialog.open&&ready()&&!busy&&!waiting&&!batchBusy&&!controlBusy&&!verificationBusy&&Date.now()>=pollAfter)void control("status");},15000);
  }
  startTimers();
  window.addEventListener("pagehide",()=>{clearInterval(timer);clearInterval(poll);controller?.abort();wirePending?.reject(Error("Page closed."));clearTimeout(waitingTimer);});
  window.addEventListener("pageshow",event=>{if(event.persisted){startTimers();refresh();if(dialog.open&&ready())void control("status");}});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){refresh();if(dialog.open&&ready()&&!controlBusy&&!busy&&!waiting&&!batchBusy&&!verificationBusy)void control("status");}});
  refresh();
})();

