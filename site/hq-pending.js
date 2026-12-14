/* HQ pending root documents. Staged originals are retrieved only when an
   authorized reviewer selects a ready job. No extraction runs in this view. */
(()=>{
  "use strict";
  let generation=0,timer=null,opening=false,jobsSnapshot=[],snapshotScope=null;
  const recovery=new Map();
  let recovering=false;
  const root=()=>document.getElementById("simpleHQPending");
  const reviewCopy=value=>String(value||"").replace(/\bHQ must inspect the original\b/g,"The original needs review").replace(/\bHQ must inspect boundaries\b/g,"Document boundaries need review").replace(/\bHQ must inspect\b/g,"Manual review required").replace(/\bHQ (?:layout )?inspection\b/g,"manual inspection").replace(/\bHQ reviewer\b/g,"Reviewer").replace(/\bHQ intake\b/g,"Document upload").replace(/\bHQ\s+/g,"");

  const currentScope=()=>[window.BillyAccounts?.organizationId?.(),window.BillyAccounts?.userId?.()].join(":");
  const visible=()=>document.body.dataset.billyScreen==="uploaded"&&!document.hidden&&window.BillyApp?.supportsHQReview?.()===true&&window.BillyAccounts?.active?.();
  const bubbleJobs=()=>visible()&&snapshotScope===currentScope()?jobsSnapshot:[];
  function stageText(job){
    if(job.archive_pending)return job.archive_failed?"Approved · archive needs attention":"Approved · archiving automatically";
    const children=jobsSnapshot.filter(j=>j.nested_parent_id===job.id);
    if(job.status==="ready"&&children.some(j=>["queued","running"].includes(j.status)))return "Processing attachments";
    if(job.status==="ready"&&children.some(j=>["failed","needs_type"].includes(j.status)))return "Attachment needs attention";
    if(job.nested_parent_id&&job.status==="ready"&&jobsSnapshot.some(p=>p.id===job.nested_parent_id))return "Extracted · approve parent first";
    return {queued:"Queued",running:"Processing",ready:"Ready for review",needs_type:"Needs attention",failed:"Processing failed"}[job.status]||"Pending";
  }
  function publish(jobs){jobsSnapshot=jobs;snapshotScope=currentScope();window.BillyBackground?.updateBubbles?.();}
  const el=(tag,label,cls)=>{const n=document.createElement(tag);if(label!=null)n.textContent=label;if(cls)n.className=cls;return n;};
  const button=(label,fn)=>{const n=el("button",label,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n;};
  async function get(query="",body=null){
    const headers=await window.BillyAccounts.sessionHeaders();
    const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/intake"+query,{headers:body?{...headers,"Content-Type":"application/json"}:headers,cache:"no-store",...(body?{method:"POST",body:JSON.stringify(body)}:{})});
    const result=await res.json();
    if(!res.ok)throw Error(reviewCopy(result.detail)||"Pending documents unavailable.");
    return result;
  }
  async function archive(job,message,scope){
    message.textContent="Finishing original archive…";
    const headers=await window.BillyAccounts.sessionHeaders();
    if(scope!==currentScope())throw Error("Account changed.");
    const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/original?record_id="+encodeURIComponent(job.id)+"&staged=1",{method:"POST",headers,cache:"no-store"});
    const result=await response.json();
    if(!response.ok||result.stored!==true)throw Error(reviewCopy(result.detail)||"Could not archive original. Retry.");
    if(scope!==currentScope())return;
    message.textContent="Original archived";
    publish(jobsSnapshot.filter(j=>j.id!==job.id));
    window.dispatchEvent(new CustomEvent("billy:original-archived",{detail:{recordId:job.id}}));
  }
  // Retry boundedly in an active HQ session as well as the scheduled server worker.
  async function recover(jobs,scope){
    if(recovering||scope!==currentScope())return;
    const job=jobs.find(j=>j.archive_pending&&(recovery.get(scope+":"+j.id)?.attempts||0)<3&&
      (recovery.get(scope+":"+j.id)?.next||0)<=Date.now());
    if(!job)return;
    const key=scope+":"+job.id,attempts=(recovery.get(key)?.attempts||0)+1;
    recovery.set(key,{attempts,next:Date.now()+Math.min(60000,10000*attempts)});
    recovering=true;
    try{await archive(job,{textContent:""},scope);recovery.delete(key);}
    catch{if(scope===currentScope()&&attempts>=3)publish(jobsSnapshot.map(j=>j.id===job.id?{...j,archive_failed:true}:j));}
    finally{recovering=false;}
  }
  async function open(job,control,message){
    if(opening||!visible())return;
    opening=true;clearTimeout(timer);control.disabled=true;
    const scope=currentScope(),version=++generation;
    try{
      if(job.archive_pending){if(recovering)return;await archive(job,message,scope);recovery.delete(scope+":"+job.id);return;}
      const data=await get("?job_id="+encodeURIComponent(job.id));
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(data.done)return;
      if(data.job_id!==job.id||data.result?.extraction_id!==job.id||data.result?.hq_intake!==true)
        throw Error("Pending document identity mismatch.");
      if(data.approved){await archive(job,message,scope);return;}
      const bytes=Uint8Array.from(atob(data.source_b64||""),c=>c.charCodeAt(0));
      if(!bytes.length)throw Error("Original unavailable.");
      const file=new File([bytes],data.filename,{type:data.source_mime});
      if(!window.BillyApp?.resumeExtraction?.(file,data.result))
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
      overlay.append(preview,el("p",reviewCopy(data.attention_reason)||"Inspect the original before retrying."));
      const status=el("p");status.setAttribute("role","status");
      const close=button("Close",()=>overlay.close());overlay.append(status,close);
      const submit=async body=>{
        if(scope!==currentScope())return;
        try{await get("?job_id="+encodeURIComponent(job.id)+"&attention=1",body);overlay.close();}
        catch(e){status.textContent=e.message;}
      };
      if(data.status==="failed")overlay.append(button("Retry processing",()=>void submit({action:"retry"})));
      if(data.attention_kind==="layout"&&data.classification?.multiple_documents_visible===true&&["image/jpeg","image/png"].includes(data.source_mime)){
        const editor=el("section");
        editor.style.cssText="display:grid;gap:8px;max-width:680px";
        const frame=el("div");frame.style.cssText="position:relative;display:table;margin:auto;max-width:100%";
        preview.replaceWith(frame);frame.append(preview);
        preview.style.cssText="display:block;width:auto;max-width:min(76vw,680px);height:auto;max-height:48vh;";
        const boxes=(data.classification.documents||[]).slice(0,4).map(b=>({...b}));
        const rows=el("div");rows.style.cssText="display:grid;gap:8px;";
        const paint=()=>{
          frame.querySelectorAll("[data-paper-boundary]").forEach(n=>n.remove());
          boxes.forEach((b,i)=>{
            const rect=el("div",String(i+1));rect.dataset.paperBoundary="1";
            rect.style.cssText="position:absolute;pointer-events:none;border:2px solid #61d9aa;color:#fff;text-shadow:0 1px 3px #000;box-sizing:border-box;font-weight:700;left:"+b.x1/10+"%;top:"+b.y1/10+"%;width:"+(b.x2-b.x1)/10+"%;height:"+(b.y2-b.y1)/10+"%;";
            frame.append(rect);
          });
        };
        const rebuild=()=>{
          rows.replaceChildren();
          boxes.forEach((b,i)=>{
            const row=el("div");row.style.cssText="display:flex;gap:6px;align-items:center;flex-wrap:wrap";
            row.append(el("strong",(i+1)+". "+String(b.label||"Paper").replaceAll("_"," ")));
            for(const [key,name] of [["x1","Left"],["y1","Top"],["x2","Right"],["y2","Bottom"]]){
              const label=el("label",name+" ");const input=el("input");
              input.type="number";input.min="0";input.max="1000";input.step="1";input.value=b[key];input.style.width="64px";
              input.setAttribute("aria-label","Paper "+(i+1)+" "+name);
              input.addEventListener("input",()=>{b[key]=input.value===""?NaN:Number(input.value);paint();});
              label.append(input);row.append(label);
            }
            row.append(button("Remove",()=>{boxes.splice(i,1);rebuild();}));rows.append(row);
          });
          paint();
        };
        editor.append(el("p","Confirm every full paper is inside its own box. Coordinates are relative to the image (0–1000). Do not split overlapping papers here."),rows,
          button("Add paper",()=>{if(boxes.length<4){boxes.push({label:"Paper",x1:100,y1:100,x2:500,y2:500});rebuild();}}),
          button("Confirm boundaries and process",()=>void submit({action:"split_photo",boxes,confirmed:true})));
        overlay.append(editor);rebuild();
      }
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
    return {active,review:active.filter(j=>j.status==="ready"&&!j.archive_pending).length,
      archive:active.filter(j=>j.archive_pending).length,
      working:active.filter(j=>["queued","running"].includes(j.status)).length,
      attention:active.filter(j=>["needs_type","failed"].includes(j.status)).length};
  }
  function render(jobs,more){
    // The existing header processing strip is the single source of queue UI.
    const panel=root();panel.replaceChildren();panel.hidden=true;
    publish(queueSummary(jobs).active.map(job=>({...job,archive_failed:job.archive_pending&&(recovery.get(currentScope()+":"+job.id)?.attempts||0)>=3,attention_reason:reviewCopy(job.attention_reason)})));
  }
  function openBubble(job,control,message){
    if(!bubbleJobs().some(j=>j.id===job.id&&j.status===job.status))return;
    if(job.status==="ready")return open(job,control,message);
    if(["needs_type","failed"].includes(job.status))return attention(job,control,message);
  }
  async function refresh(){
    clearTimeout(timer);
    const panel=root();if(!panel)return;
    if(!visible()){generation++;panel.hidden=true;panel.replaceChildren();publish([]);return;}
    if(opening)return;
    const version=++generation,scope=currentScope();
    try{
      const data=await get();
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(!data.can_review){panel.hidden=true;panel.replaceChildren();publish([]);return;}
      const jobs=Array.isArray(data.jobs)?data.jobs:[];
      render(jobs,data.has_more===true);
      void recover(jobs,scope);
    }catch(error){
      if(version!==generation||scope!==currentScope()||!visible())return;
      panel.hidden=false;panel.replaceChildren(el("p","Pending documents unavailable. "+error.message,"simple-subline"),button("Retry",()=>void refresh()));
    }finally{if(version===generation&&visible())timer=setTimeout(()=>void refresh(),10000);}
  }
  window.addEventListener("billy:account-ready",()=>{generation++;opening=false;recovery.clear();publish([]);void refresh();});
  window.addEventListener("billy:engine-updated",()=>void refresh());
  window.addEventListener("billy:original-archived",()=>void refresh());
  document.addEventListener("visibilitychange",()=>void refresh());
  window.BillyHQ={refresh,bubbleJobs,stageText,openBubble};
})();
