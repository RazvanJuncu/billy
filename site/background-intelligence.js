/* Background attachment queue. Never approves an attachment or stores its crop in browser storage. */
(() => {
  "use strict";
  let requestVersion=0,refreshTimer=null,sourceUrl=null,inspecting=false;
  const $=id=>document.getElementById(id);
  const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(cls)node.className=cls;return node;};
  const profiles=["generic_invoice","fuel_release","fuel_invoice","handling_invoice","taxi_receipt",
    "city_tax_receipt","catering_bill","hotel_bill","pax_gifts_receipt","parking_receipt",
    "crew_expense_receipt","aircraft_supplies_invoice","other_expense","generic_receipt",
    "payment_slip","supplier_statement","generic_document"];
  const labels={queued:"Queued",running:"Processing",ready:"Ready for review",needs_type:"Choose document type",failed:"Processing needs attention"};
  function releasePreview(){if(sourceUrl){URL.revokeObjectURL(sourceUrl);sourceUrl=null;}inspecting=false;}
  function visible(){return document.body?.dataset.billyScreen==="uploaded"&&!document.hidden;}
  function button(text,action){
    const b=el("button",text,"simple-secondary-action");b.type="button";b.addEventListener("click",action);return b;
  }
  async function api(query="",body){
    const base=window.BILLY_AUTH_CONFIG?.apiUrl;
    if(!base||!window.BillyAccounts?.active?.())throw Error("Sign in to your Billy team.");
    const headers=await window.BillyAccounts.sessionHeaders();
    const response=await fetch(base+"/api/vision/background"+query,{
      method:body?"POST":"GET",headers:body?{...headers,"Content-Type":"application/json"}:headers,
      body:body?JSON.stringify(body):undefined,cache:"no-store"});
    const result=await response.json();
    if(!response.ok)throw Error(result.detail||"Background tasks unavailable.");
    return result;
  }
  function fileOf(data){
    const bytes=Uint8Array.from(atob(data.source_b64||""),char=>char.charCodeAt(0));
    if(!bytes.length)throw Error("The staged attachment is unavailable.");
    return new File([bytes],"attachment.jpg",{type:"image/jpeg"});
  }
  async function openJob(job,control,area){
    control.disabled=true;
    try{
      const data=await api("?job_id="+encodeURIComponent(job.id));
      if(data.done){void refresh(true);return;}
      if(!visible())return;
      const file=fileOf(data);
      if(data.status==="ready"){
        if(data.approved){
          if(!await window.BillyOriginals?.save(job.id,file))throw Error("Could not archive attachment. Retry.");
          void refresh(true);return;
        }
        if(!window.BillyApp?.resumeExtraction?.(file,data.result))throw Error("Finish the current scan before reviewing this attachment.");
        return;
      }
      releasePreview();inspecting=true;sourceUrl=URL.createObjectURL(file);
      const detail=el("div",null,"billy-background-detail");
      const image=el("img");image.src=sourceUrl;image.alt="Staged attachment";image.style.maxWidth="100%";image.style.maxHeight="400px";image.style.objectFit="contain";
      const select=el("select");select.setAttribute("aria-label","Attachment document type");
      const placeholder=el("option","Choose document type");placeholder.value="";select.append(placeholder);
      for(const profile of profiles){const option=el("option",profile.replaceAll("_"," "));option.value=profile;select.append(option);}
      const message=el("p","Inspect the crop before choosing its type.","simple-subline");
      const retry=button("Queue extraction",async()=>{
        if(!select.value){message.textContent="Choose the document type first.";return;}
        retry.disabled=true;
        try{await api("",{job_id:job.id,profile:select.value});releasePreview();void refresh(true);}
        catch(error){message.textContent=error.message;retry.disabled=false;}
      });
      const close=button("Close",()=>{releasePreview();detail.remove();control.disabled=false;void refresh(true);});
      detail.append(image,select,retry,close,message);area.append(detail);
    }catch(error){area.append(el("p",error.message||"Attachment unavailable.","simple-subline"));control.disabled=false;}
  }
  async function refresh(force=false){
    clearTimeout(refreshTimer);refreshTimer=null;
    const root=$("simpleBackgroundJobs");
    if(!root||!visible()||(!force&&inspecting))return;
    if(!window.BillyApp?.supportsBackgroundAttachments?.()){root.hidden=true;return;}
    if(force)releasePreview();
    const generation=++requestVersion;
    try{
      const {jobs=[]}=await api();
      if(generation!==requestVersion||!visible()||inspecting)return;
      root.replaceChildren();root.hidden=jobs.length===0;
      if(!jobs.length)return;
      const heading=el("h3","Background attachments","simple-heading");heading.style.fontSize="1.1rem";
      root.append(heading,el("p","These files are linked to approved parent documents. Review is required before they affect approved data.","simple-subline"));
      root.append(button("Refresh",()=>void refresh(true)));
      for(const job of jobs){
        const row=el("div",null,"billy-background-row");row.style.cssText="padding:12px 0;border-bottom:1px solid #444;";
        const stamp=job.created_at?new Date(job.created_at).toLocaleString():"";
        row.append(el("strong","Attachment "+job.slot+" · "+(labels[job.status]||job.status)),el("p",stamp,"simple-subline"));
        if(["ready","needs_type","failed"].includes(job.status)){
          const control=button(job.status==="ready"?"Open review":"Inspect attachment",()=>void openJob(job,control,row));
          row.append(control);
          if(job.status==="failed"){
            const retry=button("Retry automatically",async()=>{
              retry.disabled=true;
              try{await api("",{job_id:job.id});void refresh(true);}
              catch(error){row.append(el("p",error.message,"simple-subline"));retry.disabled=false;}
            });
            row.append(retry);
          }
        }
        root.append(row);
      }
      if(jobs.some(j=>["queued","running"].includes(j.status)))refreshTimer=setTimeout(()=>void refresh(),15000);
    }catch(error){
      if(generation!==requestVersion||!visible())return;
      root.hidden=false;root.replaceChildren(el("p",error.message||"Background queue temporarily unavailable.","simple-subline"),
        button("Retry",()=>void refresh(true)));
    }
  }
  window.addEventListener("billy:background-staged",event=>{
    const note=$("simpleBackgroundUploadNote");
    if(!note)return;
    const count=Number(event.detail?.count)||1;
    note.hidden=false;note.replaceChildren(document.createTextNode(count+" attachment"+(count===1?"":"s")+" safely queued for background processing. "));
    note.append(button("View background tasks",()=>window.BillySimple?.showScreen("uploaded")));
  });
  window.addEventListener("billy:document-loaded",()=>{
    releasePreview();requestVersion++;
    const note=$("simpleBackgroundUploadNote");if(note){note.hidden=true;note.replaceChildren();}
  });
  window.addEventListener("billy:account-ready",()=>{releasePreview();requestVersion++;void refresh(true);});
  window.addEventListener("billy:original-archived",()=>{if(visible())void refresh(true);});
  document.addEventListener("visibilitychange",()=>{if(visible())void refresh();});
  window.BillyBackground={refresh};
})();