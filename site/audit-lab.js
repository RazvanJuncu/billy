/* HQ Audit Lab v0.1. Read-only preflight; JetRead does not receive session
   headers, production records, or permission to submit/approve documents. */
(()=>{
  "use strict";
  const SOURCE="https://myjet.jetread.io",PROTOCOL="billy-audit-bridge/1",LIMIT=2*1024*1024;
  const challenge=new URLSearchParams(location.search).get("audit_bridge");
  const validChallenge=/^[a-f0-9-]{36}$/i.test(challenge||"");
  const opener=validChallenge?window.opener:null;
  const scope=()=>window.BillyAccounts?.active?.()&&window.BillyApp?.supportsHQReview?.()===true?
    [window.BillyAccounts.organizationId?.(),window.BillyAccounts.userId?.()].join(":"):null;
  const e=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n};
  const button=(txt,fn)=>{const n=e("button",txt,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n};
  const names={exact_source_candidate:"Exact source candidate",source_family_attention:"Source family needs review",metadata_candidate:"Metadata candidate",multiple_candidates:"Multiple candidates",unresolved:"Unresolved identity",source_unavailable:"Source unavailable"};
  let savedScope=null,manifest=null,report=null,waiting=false,busy=false,generation=0,controller=null,autoOpened=false,waitingTimer;
  const launch=document.getElementById("billyAuditLabLaunch");
  const dialog=e("dialog",null,"billy-audit-dialog");dialog.setAttribute("aria-label","Billy Audit Lab");
  const header=e("header"),heading=e("h1","Audit Lab"),close=button("Close",()=>dialog.close());
  header.append(heading,close);
  const intro=e("p","Reconcile files retrieved from JetRead with existing Billy records and intake jobs. No upload or approval occurs in this mode.");
  const status=e("p",null,"billy-audit-status");status.setAttribute("aria-live","polite");
  const actions=e("div",null,"billy-audit-actions"),connect=button("Authorize manifest transfer",requestManifest),run=button("Run reconciliation",()=>void reconcile()),save=button("Export report",exportReport);
  const file=e("input");file.type="file";file.accept=".json,application/json";file.hidden=true;
  const importButton=button("Open local manifest",()=>file.click());
  const body=e("div",null,"billy-audit-body");
  actions.append(connect,importButton,run,save,file);dialog.append(header,intro,status,actions,body);document.body.append(dialog);
  const style=e("style");style.textContent=".billy-audit-dialog{box-sizing:border-box;width:min(960px,95vw);max-height:88vh;overflow:auto;background:var(--surface,#121719);color:var(--text,#edf1f3);border:1px solid #48545a;border-radius:14px;padding:20px;text-align:left}.billy-audit-dialog::backdrop{background:#0009}.billy-audit-dialog header{display:flex;align-items:center;justify-content:space-between;gap:12px}.billy-audit-dialog h1{font-size:23px;margin:0}.billy-audit-dialog h2{font-size:16px;margin:18px 0 8px}.billy-audit-dialog p{font-size:13px;line-height:1.55}.billy-audit-actions{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.billy-audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px}.billy-audit-tile{border:1px solid #48545a;padding:10px;border-radius:8px;font-size:12px;overflow-wrap:anywhere}.billy-audit-tile strong{display:block;font-size:22px}.billy-audit-dialog table{width:100%;border-collapse:collapse;font-size:12px}.billy-audit-dialog th,.billy-audit-dialog td{text-align:left;padding:7px;vertical-align:top;border-bottom:1px solid #48545a;overflow-wrap:anywhere}.billy-audit-scroll{overflow:auto;max-height:45vh}.billy-audit-dialog select{max-width:100%;font:inherit;margin:8px 0;padding:5px}.billy-audit-dialog details{margin:12px 0}.billy-audit-status{min-height:1.5em;color:#a6bbc9}";document.head.append(style);
  function invalidate(){
    if(savedScope===scope())return;
    controller?.abort();controller=null;generation++;savedScope=scope();manifest=null;report=null;waiting=false;busy=false;clearTimeout(waitingTimer);body.replaceChildren();
    status.textContent=savedScope?"Ready. Authorize the JetRead manifest or open a local backup.":"Sign in to an HQ reviewer account.";
  }
  function refresh(){
    invalidate();
    if(launch)launch.hidden=!savedScope;
    connect.hidden=!opener;
    connect.disabled=!savedScope||busy||waiting;
    importButton.disabled=!savedScope||busy||waiting;
    run.disabled=!savedScope||!manifest||busy||waiting;
    save.disabled=!savedScope||!report||busy;
    if(savedScope&&validChallenge&&!autoOpened){autoOpened=true;open()}
    if(!savedScope&&dialog.open)dialog.close();
  }
  function open(){if(!scope())return;invalidate();if(!dialog.open)dialog.showModal();refresh()}
  launch?.addEventListener("click",open);
  function requestManifest(){
    if(!savedScope||!opener||waiting||busy)return;
    if(!window.confirm("Allow this JetRead tab to send December/specified-month metadata and source fingerprints to this Billy HQ account for read-only audit? No files will be uploaded."))return;
    waiting=true;status.textContent="Waiting for JetRead…";refresh();
    opener.postMessage({protocol:PROTOCOL,kind:"request-manifest",challenge},SOURCE);
    waitingTimer=setTimeout(()=>{if(waiting){waiting=false;status.textContent="No response. If the browser isolated the tabs, use the local manifest fallback.";refresh();}},12000);
  }
  function accept(value){
    const encoded=JSON.stringify(value);
    if(!encoded||new TextEncoder().encode(encoded).byteLength>LIMIT||value?.schema!==PROTOCOL||!Array.isArray(value.records)||value.records.length>500)
      throw Error("Invalid or oversized manifest.");
    manifest=value;report=null;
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
      if(!currentScope||currentScope!==scope()||busy||waiting)return;
      accept(value);void reconcile();
    }catch(err){status.textContent=err.message||"Unable to read manifest.";}
    finally{file.value="";refresh();}
  });
  async function reconcile(){
    if(busy||!savedScope||!manifest||savedScope!==scope())return;
    const runId=++generation,runScope=savedScope,c=new AbortController();controller=c;busy=true;report=null;body.replaceChildren();
    status.textContent="Checking Billy records and intake jobs…";refresh();
    try{
      const headers=await window.BillyAccounts.sessionHeaders();
      if(runScope!==scope()||c.signal.aborted)return;
      const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/audit-bridge",{
        method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(manifest),cache:"no-store",
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(60000)])
      });
      const result=await response.json();
      if(!response.ok||result.mode!=="read_only"||result.uploads_authorized!==false)throw Error(result.detail||"Bridge backend unavailable.");
      if(runId!==generation||runScope!==scope())return;
      report=result;status.textContent="Dry-run complete. No production documents or approvals changed.";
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
    body.append(grid,e("h2","Identity reconciliation"));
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
          (x.candidates||[]).map(c=>c.id+" ("+c.kind+", "+c.state+(c.evidence?.length?", "+c.evidence.join(", "):"")+")").join("\n")||"None"];
      })));
    }
    filter.addEventListener("change",show);body.append(filter,list);show();
  }
  function exportReport(){
    if(!report||savedScope!==scope())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"})),a=e("a");
    a.href=url;a.download="billy-audit-preflight-"+report.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  for(const name of ["billy:engine-updated","billy:account-updated","billy:session-updated"])window.addEventListener(name,refresh);
  // Also catch account/role or engine transitions even if no UI event fires.
  const timer=setInterval(refresh,1500);window.addEventListener("pagehide",()=>{clearInterval(timer);controller?.abort();clearTimeout(waitingTimer);});
  refresh();
})();
