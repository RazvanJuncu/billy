/* Billy private original archive: one verified source file per approved record.
   Files never enter localStorage or an unauthenticated/public storage URL. */
(() => {
  "use strict";
  let pending=null,savedId=null;
  const outstanding=new Map();
  const scope=()=>window.BillyAccounts?.active?.()?String(window.BillyAccounts.userId?.()||"")+":"+String(window.BillyAccounts.organizationId?.()||""):null;
  const archiveProgress=(item,status)=>{if(!item.scope||item.scope!==scope())return;window.dispatchEvent(new CustomEvent("billy:archive-progress",{detail:{id:item.id,status,profile:item.profile,name:item.file.name,created_at:item.created_at}}));};
  const TYPES={"pdf":"application/pdf","jpg":"image/jpeg","jpeg":"image/jpeg","jpe":"image/jpeg","png":"image/png","webp":"image/webp"};
  function api(){
    const url=window.BILLY_AUTH_CONFIG?.apiUrl;
    if(!url||!window.BillyAccounts?.active?.())throw Error("Billy cloud is not connected.");
    return url;
  }
  function status(message,canRetry=false){
    const target=document.getElementById("simpleArchiveStatus");
    if(!target)return;
    target.hidden=!message;
    const text=target.querySelector(".billy-archive-message");
    if(text)text.textContent=message||"";
    const button=target.querySelector(".billy-archive-retry");
    if(button)button.hidden=!canRetry;
  }
  function ensureStatus(){
    if(document.getElementById("simpleArchiveStatus"))return;
    const note=document.getElementById("simpleUploadNote");
    if(!note)return;
    const wrapper=document.createElement("div");wrapper.id="simpleArchiveStatus";
    wrapper.className="billy-archive-status";wrapper.hidden=true;
    const label=document.createElement("span");label.className="billy-archive-message";
    const retry=document.createElement("button");retry.type="button";
    retry.className="billy-archive-retry";retry.textContent="Retry";
    retry.addEventListener("click",()=>{if(pending)void save(pending.id,pending.file);});
    wrapper.append(label,retry);note.after(wrapper);
  }
  function fileMime(file){
    const ext=(file.name||"").split(".").pop().toLowerCase();
    return TYPES[ext]||null;
  }
  function reset(){
    pending=null;savedId=null;ensureStatus();status("",false);
  }
  async function save(id,file,classification=null){
    ensureStatus();
    if(!id||!file||!file.size){status("Original unavailable. Archive not created.",false);return false;}
    const mime=fileMime(file);
    if(!mime||file.size>10*1024*1024){status("Original type or size not supported.",false);return false;}
    if(id===savedId){status("✓ Original archived",false);return true;}
    if(outstanding.get(id)?.status==="running")return false;
    const item={id,file,profile:classification?.profile||outstanding.get(id)?.profile||null,created_at:outstanding.get(id)?.created_at||new Date().toISOString(),status:"running",scope:scope()};
    outstanding.set(id,item);pending={id,file};status("Saving original…",false);archiveProgress(item,"running");
    try{
      const url=api()+"/api/vision/original?record_id="+encodeURIComponent(id);
      const headers=await window.BillyAccounts.sessionHeaders();
      if(item.scope!==scope())throw Error("Account changed.");
      const response=await fetch(url,{method:"POST",headers:{...headers,"Content-Type":mime},body:file,cache:"no-store"});
      const result=await response.json();
      if(!response.ok||result.stored!==true)throw Error(result.detail||"Archive unavailable.");
      if(pending?.id===id&&pending?.file===file){savedId=id;pending=null;status("✓ Original archived",false);}
      outstanding.delete(id);archiveProgress(item,"done");
      if(item.scope===scope())window.dispatchEvent(new CustomEvent("billy:original-archived",{detail:{recordId:id}}));
      return true;
    }catch(e){
      if(outstanding.get(id)===item){item.status="failed";archiveProgress(item,"failed");}
      if(pending?.id===id&&pending?.file===file)status("Original not saved. "+String(e.message||"Retry archive."),true);
      return false;
    }
  }
  async function retrieve(id){
    const url=api()+"/api/vision/original?record_id="+encodeURIComponent(id);
    const headers=await window.BillyAccounts.sessionHeaders();
    const response=await fetch(url,{headers,cache:"no-store"});
    if(!response.ok)throw Error("Could not load original.");
    const mime=(response.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
    if(!Object.values(TYPES).includes(mime))throw Error("Unexpected archived media type.");
    return {blob:await response.blob(),mime};
  }
  ensureStatus();
  async function retry(id){const item=outstanding.get(id);if(item?.status==="failed"&&item.scope===scope())return save(id,item.file,{profile:item.profile});return false;}
  window.addEventListener("billy:account-ready",()=>{for(const [id,item] of outstanding)if(item.scope!==scope())outstanding.delete(id);});
  window.BillyOriginals={save,retrieve,reset,retry};
})();
