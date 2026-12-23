/* HQ Audit Lab v0.2. Source-specific staging after explicit reviewer consent.
   JetRead never receives Billy session headers or permission to approve documents. */
(()=>{
  "use strict";
  const SOURCE="https://myjet.jetread.io",PROTOCOL="billy-audit-bridge/1",LIMIT=2*1024*1024;
  const challenge=new URLSearchParams(location.search).get("audit_bridge");
  const validChallenge=/^[a-f0-9-]{36}$/i.test(challenge||"");
  const opener=validChallenge?window.opener:null;
  const WIRE="billy-audit-mailbox/2";
  const scope=()=>window.BillyAccounts?.active?.()&&window.BillyApp?.supportsHQReview?.()===true?
    [window.BillyAccounts.organizationId?.(),window.BillyAccounts.userId?.()].join(":"):null;
  const e=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n};
  const button=(txt,fn)=>{const n=e("button",txt,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n};
  const names={exact_source_candidate:"Exact source candidate",source_family_attention:"Source family needs review",metadata_candidate:"Metadata candidate",multiple_candidates:"Multiple candidates",unresolved:"Unresolved identity",source_unavailable:"Source unavailable"};
  let savedScope=null,manifest=null,report=null,waiting=false,busy=false,generation=0,controller=null,autoOpened=false,waitingTimer,wirePending=null,batchBusy=false,pauseRequested=false,bridgeActive=false;
  const launch=document.getElementById("billyAuditLabLaunch");
  const dialog=e("dialog",null,"billy-audit-dialog");dialog.setAttribute("aria-label","Billy Audit Lab");
  const header=e("header"),heading=e("h1","Audit Lab"),close=button("Close",()=>{if(batchBusy){pauseRequested=true;status.textContent="Pausing after current source…";return;}dialog.close();});
  header.append(heading,close);
  const intro=e("p","Reconcile sources, detect possible duplicates and stage new files for independent Billy processing. Approval remains manual.");
  const status=e("p",null,"billy-audit-status");status.setAttribute("aria-live","polite");
  const actions=e("div",null,"billy-audit-actions"),connect=button("Authorize manifest transfer",requestManifest),run=button("Run reconciliation",()=>void reconcile()),save=button("Export report",exportReport);
  const file=e("input");file.type="file";file.accept=".json,application/json";file.hidden=true;
  const importButton=button("Open local manifest",()=>file.click());
  const cutoff=e("input");cutoff.type="date";cutoff.setAttribute("aria-label","Last manual upload date");
  cutoff.value="2026-12-09";
  const cutoffLabel=e("label","Last manual upload date (hold this date and earlier) ");cutoffLabel.append(cutoff);
  cutoff.addEventListener("change",()=>{report=null;body.replaceChildren();refresh();});
  const canary=button("Stage first 3 sources",()=>void batch(3)),
    stage=button("Stage eligible sources",()=>void batch(100)),pause=button("Pause after current source",()=>{pauseRequested=true;status.textContent="Pausing after the current source response…";refresh();});
  const body=e("div",null,"billy-audit-body");
  actions.append(connect,importButton,run,save,canary,stage,pause,file);dialog.append(header,intro,cutoffLabel,status,actions,body);document.body.append(dialog);
  const style=e("style");style.textContent=".billy-audit-dialog{box-sizing:border-box;width:min(960px,95vw);max-height:88vh;overflow:auto;background:var(--surface,#121719);color:var(--text,#edf1f3);border:1px solid #48545a;border-radius:14px;padding:20px;text-align:left}.billy-audit-dialog::backdrop{background:#0009}.billy-audit-dialog header{display:flex;align-items:center;justify-content:space-between;gap:12px}.billy-audit-dialog h1{font-size:23px;margin:0}.billy-audit-dialog h2{font-size:16px;margin:18px 0 8px}.billy-audit-dialog p{font-size:13px;line-height:1.55}.billy-audit-actions{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.billy-audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px}.billy-audit-tile{border:1px solid #48545a;padding:10px;border-radius:8px;font-size:12px;overflow-wrap:anywhere}.billy-audit-tile strong{display:block;font-size:22px}.billy-audit-dialog table{width:100%;border-collapse:collapse;font-size:12px}.billy-audit-dialog th,.billy-audit-dialog td{text-align:left;padding:7px;vertical-align:top;border-bottom:1px solid #48545a;overflow-wrap:anywhere}.billy-audit-scroll{overflow:auto;max-height:45vh}.billy-audit-dialog select{max-width:100%;font:inherit;margin:8px 0;padding:5px}.billy-audit-dialog details{margin:12px 0}.billy-audit-status{min-height:1.5em;color:#a6bbc9}";document.head.append(style);
  function invalidate(){
    if(savedScope===scope())return;
    controller?.abort();controller=null;wirePending?.reject(Error("Account changed."));wirePending=null;pauseRequested=true;batchBusy=false;generation++;savedScope=scope();manifest=null;report=null;waiting=false;busy=false;bridgeActive=false;clearTimeout(waitingTimer);body.replaceChildren();
    status.textContent=savedScope?"Ready. Authorize the JetRead manifest or open a local backup.":"Sign in to an HQ reviewer account.";
  }
  function refresh(){
    invalidate();
    if(launch)launch.hidden=!savedScope;
    connect.hidden=!validChallenge;
    connect.disabled=!savedScope||busy||waiting||batchBusy;
    importButton.disabled=!savedScope||busy||waiting||batchBusy;
    run.disabled=!savedScope||!manifest||busy||waiting||batchBusy;
    save.disabled=!savedScope||!report||busy||batchBusy;
    cutoff.disabled=busy||waiting||batchBusy;
    const available=!!report?.batch_plan?.counts?.new_candidate;
    canary.disabled=!savedScope||!bridgeActive||!available||busy||waiting||batchBusy;
    const canaryReady=report?.batch_plan?.groups?.filter(g=>g.disposition==="already_staged"&&["ready","done","split"].includes(g.job_status)).length||0;
    stage.disabled=canary.disabled||canaryReady<3;
    pause.hidden=!batchBusy;pause.disabled=pauseRequested;
    if(savedScope&&validChallenge&&!autoOpened){autoOpened=true;open()}
    if(!savedScope&&dialog.open)dialog.close();
  }
  function open(){if(!scope())return;invalidate();if(!dialog.open)dialog.showModal();refresh()}
  launch?.addEventListener("click",open);
  dialog.addEventListener("cancel",ev=>{if(batchBusy){ev.preventDefault();pauseRequested=true;refresh();}});
  function wire(kind,fields={},timeout=95000){
    if(wirePending)return Promise.reject(Error("Bridge request already active."));
    const request_id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{if(wirePending?.id===request_id){wirePending=null;reject(Error("Bridge request timed out. Check the JetRead tab."));}},timeout);
      wirePending={id:request_id,kind,resolve:x=>{clearTimeout(timer);resolve(x);},reject:x=>{clearTimeout(timer);reject(x);}};
      window.postMessage({protocol:WIRE,channel:challenge,kind,request_id,...fields},location.origin);
    });
  }
  window.addEventListener("message",ev=>{
    const d=ev.data,p=wirePending;
    if(!p||ev.source!==window||ev.origin!==location.origin||d?.protocol!==WIRE||d.channel!==challenge||d.request_id!==p.id)return;
    if(d.kind!=="error"&&d.kind!==(p.kind==="get-source"?"source":"manifest"))return;
    wirePending=null;
    if(d.kind==="error")p.reject(Error(d.message||"Transfer failed."));else p.resolve(d);
  });
  async function requestManifest(){
    if(!savedScope||!validChallenge||waiting||busy||batchBusy)return;
    if(!window.confirm("Allow this JetRead invitation to provide metadata and fingerprints to this Billy HQ account? Source uploads require a separate confirmation."))return;
    const currentScope=savedScope;waiting=true;status.textContent="Connecting to the authorized JetRead invitation…";refresh();
    try{
      const data=await wire("get-manifest",{},5000);
      if(!waiting||currentScope!==scope())return;
      waiting=false;bridgeActive=true;accept(data.manifest);void reconcile();
    }catch(err){
      if(!waiting||currentScope!==scope())return;
      if(opener){
        opener.postMessage({protocol:PROTOCOL,kind:"request-manifest",challenge},SOURCE);
        waitingTimer=setTimeout(()=>{if(waiting){waiting=false;status.textContent="No response. Update the Bridge or open a local manifest.";refresh();}},12000);
      }else{waiting=false;status.textContent=err.message+" Update the Tampermonkey bridge or open a local manifest.";refresh();}
    }
  }
  function accept(value){
    const encoded=JSON.stringify(value);
    if(!encoded||new TextEncoder().encode(encoded).byteLength>LIMIT||value?.schema!==PROTOCOL||!Array.isArray(value.records)||value.records.length>500)
      throw Error("Invalid or oversized manifest.");
    manifest=value;report=null;
    if(cutoff.value.slice(0,7)!==value.month)cutoff.value=value.month+"-01";
    status.textContent="Received "+value.records.length+" source records for "+value.month+". Ready for read-only reconciliation.";
    body.replaceChildren();refresh();
  }
  window.addEventListener("message",ev=>{
    if(!waiting||!savedScope||savedScope!==scope()||!opener||ev.source!==opener||ev.origin!==SOURCE||ev.data?.protocol!==PROTOCOL||ev.data?.challenge!==challenge||ev.data?.kind!=="manifest")return;
    waiting=false;clearTimeout(waitingTimer);
    try{accept(ev.data.manifest);void reconcile();}catch(e){status.textContent=e.message;refresh();}
  });
  file.addEventListener("change",async()=>{
    const currentScope=savedScope;
    try{
      const f=file.files?.[0];if(!f||f.size>LIMIT)throw Error("Invalid file or manifest too large.");
      const value=JSON.parse(await f.text());
      if(!currentScope||currentScope!==scope()||busy||waiting||batchBusy)return;
      bridgeActive=false;accept(value);void reconcile();
    }catch(err){status.textContent=err.message||"Unable to read manifest.";}
    finally{file.value="";refresh();}
  });
  async function reconcile(){
    if(busy||batchBusy||!savedScope||!manifest||savedScope!==scope())return;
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
      report=result;status.textContent="Dry-run complete. No uploads or approvals performed by reconciliation.";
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
  async function batch(max){
    if(batchBusy||busy||waiting||!savedScope||savedScope!==scope()||!bridgeActive||!report?.batch_plan)return;
    const eligible=report.batch_plan.groups.filter(g=>g.disposition==="new_candidate");
    const ready=report.batch_plan.groups.filter(g=>g.disposition==="already_staged"&&["ready","done","split"].includes(g.job_status)).length;
    if(max>3&&ready<3)return;
    const selected=max===3?[...new Set([eligible.find(g=>g.source_ids.length===1&&g.mime!=="application/pdf"),
      eligible.find(g=>g.source_ids.length>1),eligible.find(g=>g.mime==="application/pdf"),...eligible].filter(Boolean))].slice(0,3):eligible.slice(0,max);
    if(!selected.length)return;
    if(!window.confirm("Stage "+selected.length+" source file(s) for AI processing (may incur provider usage charges)? Each source will be rechecked against current Billy records; possible duplicates are held. No documents will be approved. Keep both tabs open."))return;
    const currentScope=savedScope,c=new AbortController(),batchManifest=manifest,day=cutoff.value;
    controller=c;batchBusy=true;pauseRequested=false;let accepted=0,held=0,problem="";
    refresh();
    try{
      for(const group of selected){
        if(pauseRequested||c.signal.aborted||currentScope!==scope())break;
        status.textContent="Source "+(accepted+held+1)+"/"+selected.length+" · "+accepted+" staged · "+held+" held";
        const item=batchManifest.records.find(x=>x.record.id===group.source_ids[0]);
        if(!item)throw Error("Source not in manifest.");
        const payload=await wire("get-source",{source_id:item.record.id,sha256:group.sha256});
        if(c.signal.aborted||currentScope!==scope()||pauseRequested)break;
        if(!(payload.bytes instanceof ArrayBuffer)||payload.bytes.byteLength!==group.bytes||payload.mime!==group.mime)throw Error("Invalid source payload.");
        const actual=[...new Uint8Array(await crypto.subtle.digest("SHA-256",payload.bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
        if(actual!==group.sha256)throw Error("Source fingerprint changed; rescan.");
        const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"}[group.mime];
        if(!ext)throw Error("Unsupported source media.");
        const headers=await window.BillyAccounts.sessionHeaders();
        if(c.signal.aborted||currentScope!==scope()||pauseRequested)break;
        const form=new FormData();form.set("manifest",JSON.stringify(batchManifest));form.set("cutoff",day);form.set("sha256",group.sha256);
        form.set("file",new Blob([payload.bytes],{type:group.mime}),"jetread-"+item.record.id+"."+ext);
        const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge?mode=stage",{
          method:"POST",headers,body:form,cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(90000)])});
        const data=await res.json();
        if(res.ok&&data.accepted===true&&typeof data.job_id==="string"){accepted++;continue;}
        if(res.status===409&&data.state==="held"){held++;continue;}
        throw Error(data.detail||"Receipt unconfirmed. Reconcile and retry; the ledger prevents repeat staging.");
      }
    }catch(err){problem=String(err.message||"Transfer stopped.");}
    finally{
      if(currentScope===scope()&&!c.signal.aborted){
        batchBusy=false;controller=null;refresh();
        await reconcile();
        if(currentScope===scope())status.textContent=accepted+" source(s) staged/confirmed · "+held+" held. "+(problem|| (pauseRequested?"Paused.":"Batch transfer finished."))+(report?" Processing continues in the existing HQ queue.":" Reconciliation refresh failed; run it again before retrying.");
      }
    }
  }
  function exportReport(){
    if(!report||savedScope!==scope())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"})),a=e("a");
    a.href=url;a.download="billy-audit-preflight-"+report.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  for(const name of ["billy:engine-updated","billy:account-updated","billy:session-updated"])window.addEventListener(name,refresh);
  // Also catch account/role or engine transitions even if no UI event fires.
  const timer=setInterval(refresh,1500);window.addEventListener("pagehide",()=>{clearInterval(timer);controller?.abort();wirePending?.reject(Error("Page closed."));clearTimeout(waitingTimer);});
  refresh();
})();
