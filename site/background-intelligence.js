/* Background attachment queue. Never approves an attachment or stores its crop in browser storage. */
(() => {
  "use strict";
  let requestVersion=0,refreshTimer=null,sourceUrl=null,inspecting=false;
  let jobsSnapshot=[],bubbleHost=null,selectedBubble=null,scopeKey=null;
  const uploads=new Map();
  const profileCategory={fuel_release:"Fuel",fuel_invoice:"Fuel",handling_invoice:"Handling",taxi_receipt:"Taxi",public_transport_ticket:"Public Transport",city_tax_receipt:"City Tax",catering_bill:"Catering",hotel_bill:"Hotel",pax_gifts_receipt:"Pax Gifts",parking_receipt:"Parking",crew_expense_receipt:"Crew Expenses",aircraft_supplies_invoice:"Aircraft Supplies",payment_slip:"Receipt",generic_receipt:"Receipt"};
  function mergeBubbleJobs(uploads,attachments,intake){
    const live=uploads.filter(u=>!intake.some(j=>j.id===u.id));
    const active=attachments.filter(j=>["queued","running","ready","needs_type","failed"].includes(j.status))
      .map(j=>({...j,key:"job:"+j.id,kind:"attachment"}));
    const hq=intake.filter(j=>["queued","running","ready","needs_type","failed"].includes(j.status))
      .map(j=>({...j,key:"intake:"+j.id,kind:"intake"}));
    const rank={ready:0,needs_type:1,failed:1,running:2,queued:3};
    return [...live,...active,...hq].sort((a,b)=>(rank[a.status]??2)-(rank[b.status]??2));
  }
  const activeJobs=()=>mergeBubbleJobs([...uploads.values()],jobsSnapshot,window.BillyHQ?.bubbleJobs?.()||[]);
  const $=id=>document.getElementById(id);
  const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(cls)node.className=cls;return node;};
  const profiles=["generic_invoice","fuel_release","fuel_invoice","handling_invoice","taxi_receipt","public_transport_ticket",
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
  function profileLabel(p){return typeof p==="string"&&profiles.includes(p)?p.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase()):"Document";}
  function bubbleIcon(item){
    const category=profileCategory[item.profile]||"Receipt";
    const icon=window.BillyDocumentsIndex?.serviceIcon?.(category);
    if(icon)return icon;
    return el("span","▤","billy-processing-fallback");
  }
  function stageText(item){
    if(item.kind==="upload")return item.status==="failed"?"Original not archived":"Uploading original";
    if(item.kind==="intake")return window.BillyHQ?.stageText?.(item)||"Pending review";
    return {queued:"Waiting for background extraction",running:"Extracting attachment",ready:"Ready for review",needs_type:"Document type needs confirmation",failed:"Processing needs attention"}[item.status]||"Attachment";
  }
  function itemLabel(item){if(item.kind==="intake")return item.filename||"Document";return item.kind==="upload"?profileLabel(item.profile):item.profile?profileLabel(item.profile):"Attachment "+item.slot;}
  function renderBubbles(host=bubbleHost){
    if(!host||!host.isConnected)return;
    bubbleHost=host;
    if(inspecting&&host.contains?.(document.querySelector(".billy-background-detail")))return;
    const items=window.BillyAccounts?.active?.()?activeJobs():[];
    const hqVisible=window.BillyApp?.supportsHQReview?.()===true&&window.BillyAccounts?.active?.();
    const hqState=hqVisible?window.BillyHQ?.status?.():"complete";
    if(!items.some(i=>i.key===selectedBubble)&&selectedBubble!=="overflow")selectedBubble=null;
    if((!items.length||(!hqVisible&&items.length<=3))&&selectedBubble==="overflow")selectedBubble=null;
    host.replaceChildren();host.hidden=(!items.length&&!hqVisible)||!visible()||document.getElementById("simpleUploaded")?.dataset.billyDocView!=="Home";
    if(host.hidden)return;
    const strip=el("div",null,"billy-processing-strip");
    const toggle=key=>{releasePreview();selectedBubble=selectedBubble===key?null:key;renderBubbles(host);};
    if(!hqVisible){
      for(const item of items.slice(0,3)){
        const b=el("button",null,"billy-processing-bubble");b.type="button";b.dataset.status=item.status;
        b.setAttribute("aria-label",itemLabel(item)+": "+stageText(item));b.setAttribute("aria-expanded",String(selectedBubble===item.key));
        b.title=itemLabel(item)+" · "+stageText(item);
        const dot=el("span",null,"billy-processing-status-dot");dot.setAttribute("aria-hidden","true");
        b.append(bubbleIcon(item),el("span",null,"billy-processing-ring"),dot);
        b.addEventListener("click",()=>toggle(item.key));strip.append(b);
      }
      if(items.length>3){
        const b=el("button","+"+(items.length-3),"billy-processing-bubble billy-processing-overflow");b.type="button";
        b.setAttribute("aria-label","Show "+(items.length-3)+" more documents");b.setAttribute("aria-expanded",String(selectedBubble==="overflow"));
        b.addEventListener("click",()=>toggle("overflow"));strip.append(b);
      }
    }
    const queue=window.BillyHQ?.queueSummary?.(window.BillyHQ?.bubbleJobs?.()||[]);
    if(hqVisible&&queue){
      const recap=el("div",null,"billy-processing-summary");
      recap.append(el("span","Intake jobs","billy-hub-metric-label"));
      const available=hqState==="complete"||hqState==="partial";
      const label=available?String(queue.active.length)+(hqState==="partial"?"+":""):hqState==="stale"?"Unavailable":"Loading…";
      recap.append(el("strong",label,available?"billy-hub-metric-value":"billy-hub-metric-unavailable"));
      if(available){
        const detail=el("span",null,"billy-hub-metric-detail billy-queue-breakdown");
        detail.append(el("span",queue.review+" ready","billy-queue-ready"),el("span",queue.working+" processing/queued"),el("span",queue.attention+" attention",queue.attention?"billy-queue-attention":""));
        if(queue.archive)detail.append(el("span",queue.archive+" archiving"));
        recap.append(detail);
        if(hqState==="partial")recap.append(el("small","Partial queue"));
      }
      host.append(recap);
    }
    if(hqVisible&&items.length){
      const open=el("button",selectedBubble==="overflow"?"Close queue":"Open queue →","billy-hub-link billy-queue-open");
      open.type="button";open.setAttribute("aria-label","Open processing queue");open.setAttribute("aria-expanded",String(!!selectedBubble));
      open.addEventListener("click",()=>toggle("overflow"));host.append(open);
    }else if(!hqVisible)host.append(strip);
    if(!selectedBubble)return;
    const panel=el("div",null,"billy-processing-popover");panel.setAttribute("role","region");panel.setAttribute("aria-label","Background processing details");
    const top=el("div",null,"billy-processing-popover-head");
    const close=button("×",()=>{releasePreview();selectedBubble=null;renderBubbles(host);void refresh();});
    close.className="billy-processing-close";close.setAttribute("aria-label","Close pending documents");
    top.append(el("strong","Pending jobs · "+items.length+" shown"),close);panel.append(top);
    panel.append(el("p","Ready jobs may already have extracted records in the archive. These are work items, not additional documents.","billy-processing-note"));
    for(const item of selectedBubble==="overflow"?items:items.filter(i=>i.key===selectedBubble)){
      const row=el("div",null,"billy-processing-preview");row.dataset.status=item.status;
      if(item.kind==="intake")row.classList.add("billy-processing-intake");
      const badge=el("span",null,"billy-processing-preview-icon");badge.append(bubbleIcon(item));
      const copy=el("div",null,"billy-processing-copy");
      const name=itemLabel(item);
      const title=el("strong",item.kind==="intake"&&/^camera-capture(?:-billy-enhanced)?\.[a-z0-9]+$/i.test(name)?"Scanned document":name);
      title.title=name;
      const status=el("span",stageText(item),"billy-processing-state");
      if(item.kind==="intake"&&item.created_at){
        const stamp=new Date(item.created_at);
        if(!Number.isNaN(stamp.valueOf()))status.append(document.createTextNode(" · "+stamp.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})));
      }
      copy.append(title,status);
      if(item.kind==="upload"&&item.name)copy.append(el("span",item.name));
      if(item.parent_label)copy.append(el("span","Parent: "+item.parent_label));
      if(item.kind!=="intake"&&item.created_at){const stamp=new Date(item.created_at);if(!Number.isNaN(stamp.valueOf()))copy.append(el("span",(item.kind==="upload"?"Started ":"Queued ")+stamp.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})));}
      if(item.kind==="intake"){
        if(item.attention_reason)copy.append(el("span",item.attention_reason));
        if(["ready","needs_type","failed"].includes(item.status)&&(!item.archive_pending||item.archive_failed)){
          const message=el("p",null,"simple-subline");message.setAttribute("role","status");
          const control=button(item.archive_pending?"Retry archive":item.status==="ready"?"Review":"Inspect",()=>void window.BillyHQ?.openBubble?.(item,control,message));
          control.classList.add("billy-processing-action");
          message.classList.add("billy-processing-message");
          copy.append(message);row.append(badge,copy,control);panel.append(row);continue;
        }
      }
      if(item.status==="failed"&&item.kind==="upload")copy.append(button("Retry upload",()=>void window.BillyOriginals?.retry?.(item.id)));
      if(item.kind==="attachment"&&["ready","needs_type","failed"].includes(item.status)){
        const control=button(item.status==="ready"?"Open review":"Inspect attachment",()=>void openJob(item,control,copy));
        copy.append(control);
        if(item.status==="failed"){
          const retry=button("Retry automatically",async()=>{
            retry.disabled=true;
            try{await api("",{job_id:item.id});void refresh(true);}
            catch(error){copy.append(el("p",error.message));retry.disabled=false;}
          });
          copy.append(retry);
        }
      }
      row.append(badge,copy);panel.append(row);
    }
    host.append(panel);
  }
  function updateBubbles(){renderBubbles();}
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
      if(!visible()||!area.isConnected)return;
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
      jobsSnapshot=jobs;updateBubbles();
      // The entire task lifecycle stays in the compact header.
      root.replaceChildren();root.hidden=true;
      if(jobs.some(j=>["queued","running"].includes(j.status)))refreshTimer=setTimeout(()=>void refresh(),10000);

    }catch(error){
      if(generation!==requestVersion||!visible())return;
      jobsSnapshot=[];updateBubbles();
      root.hidden=true;root.replaceChildren();
      // Retry transient queue failures quietly while the hub is open.
      refreshTimer=setTimeout(()=>void refresh(),10000);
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
  window.addEventListener("billy:account-ready",event=>{const key=String(event.detail?.organizationId||"")+":"+String(window.BillyAccounts?.userId?.()||"");if(key!==scopeKey){uploads.clear();jobsSnapshot=[];selectedBubble=null;scopeKey=key;updateBubbles();}releasePreview();requestVersion++;void refresh(true);});
  window.addEventListener("billy:archive-progress",event=>{const d=event.detail;if(!d?.id||!window.BillyAccounts?.active?.())return;if(d.status==="done")uploads.delete(d.id);else uploads.set(d.id,{...d,key:"upload:"+d.id,kind:"upload"});updateBubbles();});
  window.addEventListener("billy:original-archived",()=>{if(visible())void refresh(true);});
  document.addEventListener("visibilitychange",()=>{if(visible())void refresh();});
  window.BillyBackground={refresh,renderBubbles,updateBubbles};
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&selectedBubble){releasePreview();selectedBubble=null;updateBubbles();void refresh();}});
})();