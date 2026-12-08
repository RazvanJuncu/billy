/* HQ pending root documents. Staged originals are retrieved only when an
   authorized reviewer selects a ready job. No extraction runs in this view. */
(()=>{
  "use strict";
  let generation=0,timer=null,opening=false;
  const root=()=>document.getElementById("simpleHQPending");
  const currentScope=()=>[window.BillyAccounts?.organizationId?.(),window.BillyAccounts?.userId?.()].join(":");
  const visible=()=>document.body.dataset.billyScreen==="uploaded"&&!document.hidden&&window.BillyApp?.supportsHQReview?.()===true&&window.BillyAccounts?.active?.();
  const el=(tag,label,cls)=>{const n=document.createElement(tag);if(label!=null)n.textContent=label;if(cls)n.className=cls;return n;};
  const button=(label,fn)=>{const n=el("button",label,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n;};
  async function get(query="",body=null){
    const headers=await window.BillyAccounts.sessionHeaders();
    const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/intake"+query,{headers:body?{...headers,"Content-Type":"application/json"}:headers,cache:"no-store",...(body?{method:"POST",body:JSON.stringify(body)}:{})});
    const result=await res.json();
    if(!res.ok)throw Error(result.detail||"HQ queue unavailable.");
    return result;
  }
  async function open(job,control,message){
    if(opening||!visible())return;
    opening=true;clearTimeout(timer);control.disabled=true;
    const scope=currentScope(),version=++generation;
    try{
      const data=await get("?job_id="+encodeURIComponent(job.id));
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(data.done)return;
      if(data.job_id!==job.id||data.result?.extraction_id!==job.id||data.result?.hq_intake!==true)
        throw Error("Pending document identity mismatch.");
      const bytes=Uint8Array.from(atob(data.source_b64||""),c=>c.charCodeAt(0));
      if(!bytes.length)throw Error("Original unavailable.");
      const file=new File([bytes],data.filename,{type:data.source_mime});
      if(data.approved){
        message.textContent="Finishing original archive…";
        if(!await window.BillyOriginals?.save(job.id,file,data.result.classification))
          throw Error("Could not archive original. Retry.");
      }else if(!window.BillyApp?.resumeExtraction?.(file,data.result))
        throw Error("Finish the current scan before opening this review.");
    }catch(error){if(scope===currentScope()&&visible())message.textContent=error.message||"Unable to open review.";}
    finally{opening=false;control.disabled=false;if(visible()&&scope===currentScope())timer=setTimeout(()=>void refresh(),10000);}
  }
  async function attention(job,control,message){
    if(opening||!visible())return;
    opening=true;clearTimeout(timer);control.disabled=true;
    const scope=currentScope(),version=++generation;
    try{
      const data=await get("?job_id="+encodeURIComponent(job.id)+"&attention=1");
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(data.job_id!==job.id)throw Error("Document identity mismatch.");
      const bytes=Uint8Array.from(atob(data.source_b64||""),c=>c.charCodeAt(0));
      if(!bytes.length)throw Error("Original unavailable.");
      const url=URL.createObjectURL(new Blob([bytes],{type:data.source_mime}));
      const overlay=el("dialog");overlay.setAttribute("aria-label","Inspect original document");
      const heading=el("h2",data.filename);overlay.append(heading);
      const preview=el(data.source_mime==="application/pdf"?"iframe":"img");
      preview.src=url;preview.setAttribute("title","Original document");preview.style.cssText="display:block;width:min(78vw,680px);height:auto;max-height:58vh;object-fit:contain;";if(data.source_mime==="application/pdf")preview.style.height="55vh";
      overlay.append(preview,el("p",data.attention_reason||"Inspect the original before retrying."));
      const status=el("p");status.setAttribute("role","status");
      const close=button("Close",()=>overlay.close());overlay.append(status,close);
      const submit=async body=>{
        if(scope!==currentScope())return;
        try{await get("?job_id="+encodeURIComponent(job.id)+"&attention=1",body);overlay.close();}
        catch(e){status.textContent=e.message;}
      };
      if(data.status==="failed")overlay.append(button("Retry processing",()=>void submit({action:"retry"})));
      if(data.attention_kind==="classification"&&data.classification?.multiple_documents_visible===false){
        const profiles=document.getElementById("simpleManualProfile").cloneNode(true);
        profiles.removeAttribute("id");profiles.setAttribute("aria-label","Document profile");
        const categories=document.getElementById("simpleManualCategory").cloneNode(true);
        categories.removeAttribute("id");categories.setAttribute("aria-label","Expense category");
        if(data.classification.profile)profiles.value=data.classification.profile;
        if(!profiles.value)profiles.selectedIndex=0;
        if(data.classification.expense_category)categories.value=data.classification.expense_category;
        overlay.append(profiles,categories,button("Confirm single document and process",()=>{
          if(window.confirm("I confirm this file contains one document only."))
            void submit({action:"classify",profile:profiles.value,category:categories.value,confirmed:true});
        }));
      }
      overlay.addEventListener("close",()=>{URL.revokeObjectURL(url);overlay.remove();opening=false;control.disabled=false;void refresh();},{once:true});
      document.body.append(overlay);overlay.showModal();
      return;
    }catch(error){if(scope===currentScope()&&visible())message.textContent=error.message||"Unable to inspect original.";}
    opening=false;control.disabled=false;if(visible())timer=setTimeout(()=>void refresh(),10000);
  }
  function queueSummary(jobs){
    const active=jobs.filter(j=>!["done","split"].includes(j.status));
    return {active,review:active.filter(j=>j.status==="ready").length,
      working:active.filter(j=>["queued","running"].includes(j.status)).length,
      attention:active.filter(j=>["needs_type","failed"].includes(j.status)).length};
  }
  function render(jobs,more){
    const panel=root(),summary=queueSummary(jobs);
    panel.replaceChildren();panel.hidden=false;
    const header=el("div",null,"hq-queue-header");
    const title=el("div",null,"hq-queue-title");
    title.append(el("h2","Pending documents"),el("span",String(summary.active.length)+(more?"+":""),"hq-queue-count"));
    const refreshButton=button("Refresh",()=>void refresh());
    refreshButton.className="hq-queue-refresh";refreshButton.setAttribute("aria-label","Refresh pending documents");
    header.append(title,refreshButton);panel.append(header);
    if(more)panel.append(el("p","Showing the first 100 submissions.","hq-queue-meta"));
    if(!summary.active.length){panel.append(el("p","You're all caught up.","hq-queue-empty"));return;}
    const stats=el("div",null,"hq-queue-stats");
    for(const [count,label] of [[summary.review,"Ready to review"],[summary.working,"In queue / processing"],[summary.attention,"Needs attention"]]){
      const group=el("div",null,"hq-queue-stat");
      group.append(el("strong",String(count)),el("span",label));stats.append(group);
    }
    panel.append(stats);
    const list=el("div",null,"hq-queue-list");
    const statuses={queued:"Queued",running:"Processing",ready:"Ready for review",needs_type:"Needs attention",failed:"Processing failed"};
    const rank={ready:0,needs_type:1,failed:1,running:2,queued:3};
    const sorted=summary.active.slice().sort((a,b)=>(rank[a.status]??4)-(rank[b.status]??4));
    for(const job of sorted){
      const row=el("div",null,"hq-queue-item");
      const copy=el("div",null,"hq-queue-copy");
      const kind=job.nested_parent_id?"Attachment":job.batch_id?"PDF · pages "+job.page_from+"–"+job.page_to:job.source_mime==="application/pdf"?"PDF":"Document";
      copy.append(el("strong",job.filename,"hq-queue-filename"));
      const details=el("div",null,"hq-queue-meta");
      const state=el("span",job.nested_parent_id&&job.status==="queued"?"Waiting for parent approval":statuses[job.status]||job.status,"hq-queue-state");
      state.dataset.state=job.status;details.append(state,el("span","·"),el("span",kind));
      if(job.created_at){const date=new Date(job.created_at);if(!Number.isNaN(date.getTime()))details.append(el("span","·"),el("span",date.toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})));}
      copy.append(details);
      if(job.attention_reason)copy.append(el("p",job.attention_reason,"hq-queue-meta"));
      const message=el("p",null,"hq-queue-message");message.setAttribute("role","status");copy.append(message);
      row.append(copy);
      if(job.status==="ready"){
        const control=button("Review",()=>void open(job,control,message));control.className="hq-queue-action";row.append(control);
      }else if(["needs_type","failed"].includes(job.status)){
        const control=button("Inspect",()=>void attention(job,control,message));control.className="hq-queue-action";row.append(control);
      }
      list.append(row);
    }
    panel.append(list);
  }
  async function refresh(){
    clearTimeout(timer);
    const panel=root();if(!panel)return;
    if(!visible()){generation++;panel.hidden=true;panel.replaceChildren();return;}
    if(opening)return;
    const version=++generation,scope=currentScope();
    try{
      const data=await get();
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(!data.can_review){panel.hidden=true;panel.replaceChildren();return;}
      render(Array.isArray(data.jobs)?data.jobs:[],data.has_more===true);
    }catch(error){
      if(version!==generation||scope!==currentScope()||!visible())return;
      panel.hidden=false;panel.replaceChildren(el("p","Pending documents unavailable. "+error.message,"simple-subline"),button("Retry",()=>void refresh()));
    }finally{if(version===generation&&visible())timer=setTimeout(()=>void refresh(),10000);}
  }
  window.addEventListener("billy:account-ready",()=>{generation++;opening=false;void refresh();});
  window.addEventListener("billy:engine-updated",()=>void refresh());
  window.addEventListener("billy:original-archived",()=>void refresh());
  document.addEventListener("visibilitychange",()=>void refresh());
  window.BillyHQ={refresh};
})();
