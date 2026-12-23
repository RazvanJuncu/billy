// ==UserScript==
// @name         Billy Audit Bridge
// @namespace    billy.audit.bridge
// @version      0.1.0
// @description  Read-only JetRead inventory and source hashing, with HQ preflight handoff.
// @match        https://myjet.jetread.io/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(() => {
  "use strict";
  const SOURCE = "https://myjet.jetread.io";
  const HQ = "https://billy-dpi.pages.dev";
  const PROTOCOL = "billy-audit-bridge/1";
  const MAX_RECORDS = 500, MAX_BYTES = 10 * 1024 * 1024;
  const FIELDS = ["id","filename","media_type","vendor","amount","currency","document_date","service_date","invoice_number","category","applied_profile","record_kind","registration","flight_number","airport_icao","airport_iata","card_last4","paid","fiscal_document","pays_document_id","pays_document_ids","pays_state","attached_to","duplicate_of","duplicate_state","overall_confidence","status","review_missing","review_ready"];
  const ID = /^[A-Za-z0-9_-]{1,128}$/;
  function normalizeRecord(x) {
    if (!x || typeof x.id !== "string" || !ID.test(x.id)) throw Error("Invalid source ID.");
    const out = {};
    for (const k of FIELDS) {
      const v = x[k];
      if (v == null) out[k] = null;
      else if (typeof v === "string") {
        if (v.length > 1000) throw Error("Unexpected metadata length.");
        out[k] = v;
      } else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
      else if (Array.isArray(v) && v.length <= 100 && v.every(a => typeof a === "string" && a.length <= 128)) out[k] = v.slice();
      else throw Error("Unexpected metadata type.");
    }
    return out;
  }
  function signature(bytes) {
    if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0,5)) === "%PDF-") return "application/pdf";
    if (bytes.length >= 3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return "image/jpeg";
    if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return "image/png";
    if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4))==="RIFF" && String.fromCharCode(...bytes.slice(8,12))==="WEBP") return "image/webp";
    return null;
  }
  async function boundedBytes(response, limit) {
    const length = Number(response.headers.get("content-length"));
    if (length > limit) throw Error("Source exceeds size limit.");
    if (!response.body) throw Error("Missing response body.");
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw Error("Source exceeds size limit.");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    for(let i=0,offset=0;i<chunks.length;i++){bytes.set(chunks[i],offset);offset+=chunks[i].byteLength;}
    return bytes;
  }
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  async function get(path, signal) {
    for(let attempt=0;attempt<3;attempt++){
      if(signal.aborted) throw new DOMException("Stopped","AbortError");
      const res = await fetch(SOURCE+path,{method:"GET",credentials:"same-origin",redirect:"error",cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});
      if(res.ok) return res;
      if(res.status===401||res.status===403) throw Object.assign(Error("JetRead session or permission unavailable."),{fatal:true});
      if(res.status===429||res.status>=500){
        await res.body?.cancel().catch(()=>{});
        const wait = Number(res.headers.get("retry-after"));
        if(attempt<2 && (!Number.isFinite(wait)||wait<=30)){await sleep(Math.max(1000*(2**attempt),wait*1000||0));continue;}
        throw Object.assign(Error("JetRead asked the bridge to slow down or is unavailable."),{fatal:true});
      }
      await res.body?.cancel().catch(()=>{});
      throw Error("Source returned HTTP "+res.status+".");
    }
    throw Error("Request unavailable.");
  }
  async function inventory(month,signal){
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Choose a month.");
    const response=await get("/api/documents?hints=1",signal);
    const raw=JSON.parse(new TextDecoder().decode(await boundedBytes(response,16*1024*1024)));
    if(!Array.isArray(raw)) throw Error("Unexpected inventory format.");
    const scoped=raw.filter(x=>typeof x?.document_date==="string"&&x.document_date.slice(0,7)===month);
    if(scoped.length>MAX_RECORDS) throw Error("Inventory exceeds 500 records. Narrow the scope before proceeding.");
    const records=scoped.map(normalizeRecord);
    if(new Set(records.map(x=>x.id)).size!==records.length) throw Error("Inventory has repeated IDs; stopped.");
    return {all_count:raw.length,undated_count:raw.filter(x=>!x?.document_date).length,records};
  }
  async function sourceInfo(id,signal) {
    if (!ID.test(id)) throw Error("Invalid source ID.");
    const res=await get("/api/documents/"+encodeURIComponent(id)+"/photo",signal);
    const bytes=await boundedBytes(res,MAX_BYTES), mime=signature(bytes);
    if(!mime||bytes.length===0) throw Error("Unsupported or invalid source signature.");
    const header=(res.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    if(header && header!==mime && header!=="application/octet-stream") throw Error("Source MIME and signature disagree.");
    const sha256=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
    return {state:"retrieved",sha256,bytes:bytes.length,mime};
  }
  // Export only evidence, never cookies, tokens, arbitrary API fields or source bytes.
  const createManifest = (month, inv) => ({schema:PROTOCOL,month,created_at:new Date().toISOString(),all_count:inv.all_count,undated_count:inv.undated_count,records:inv.records.map(record=>({record,source:{state:"pending"}}))});
  if(typeof module!=="undefined"&&module.exports){module.exports={normalizeRecord,signature,boundedBytes,createManifest,inventory,sourceInfo};return;}
  if(location.origin!==SOURCE || window.top!==window.self) return;
  let manifest=null, controller=null, peer=null, challenge=null;
  const wrap=document.createElement("section");
  wrap.style.cssText="position:fixed;bottom:18px;left:18px;z-index:2147483646;width:min(330px,90vw);font:13px/1.5 system-ui;color:#17283b";
  const root=wrap.attachShadow({mode:"closed"});
  const css=document.createElement("style");css.textContent="section{background:#fff;border:1px solid #d5dce3;border-radius:12px;padding:14px;box-shadow:0 6px 24px #0002}h3{margin:0 0 8px}p{margin:6px 0;color:#526174;overflow-wrap:anywhere}button,input{font:inherit}button{border:1px solid #c8d1df;border-radius:6px;background:#f4f7fb;padding:6px 10px;cursor:pointer;margin:3px}button:disabled{opacity:.45;cursor:default}input{width:125px}progress{width:100%;height:9px}";root.append(css);
  const el=(tag,label)=>{const n=document.createElement(tag);if(label)n.textContent=label;return n};
  const box=el("section"),title=el("h3","Billy Audit Bridge"),status=el("p","Read-only inventory and source verification. No uploads.");
  const month=el("input");month.type="month";month.value="2026-12";month.setAttribute("aria-label","Audit month");
  const bar=el("progress");bar.max=1;bar.value=0;
  const btn=(label,fn)=>{const n=el("button",label);n.type="button";n.addEventListener("click",fn);return n};
  const scan=btn("Scan & hash",()=>void run(false)), resume=btn("Resume",()=>void run(true)), stop=btn("Pause",()=>controller?.abort()), save=btn("Save manifest",download), handoff=btn("Open Billy HQ",connect);
  const details=el("p"); details.setAttribute("aria-live","polite"); 
  box.append(title,month,status,bar,details,scan,resume,stop,save,handoff);root.append(box);document.body.append(wrap);
  function paint(message){
    if(message) status.textContent=message;
    const records=manifest?.records||[], done=records.filter(x=>x.source.state==="retrieved").length, failed=records.filter(x=>x.source.state==="failed").length;
    bar.max=Math.max(1,records.length);bar.value=done+failed;
    details.textContent=manifest?done+" verified · "+failed+" failed · "+(records.length-done-failed)+" pending · "+records.length+" records":"";
    month.disabled=!!controller;scan.disabled=!!controller;resume.disabled=!!controller||!manifest||done===records.length;
    stop.disabled=!controller;save.disabled=!manifest||!!controller;handoff.disabled=!manifest||!!controller;
  }
  async function run(reuse){
    if(controller)return;
    const c=new AbortController();controller=c;peer=null;challenge=null;paint("Scanning inventory…");
    try{
      if(!reuse)manifest=createManifest(month.value,await inventory(month.value,c.signal));
      for(const row of manifest.records){
        if(c.signal.aborted)break;
        if(row.source.state==="retrieved")continue;
        paint("Retrieving and hashing source files…");
        try{row.source=await sourceInfo(row.record.id,c.signal);}
        catch(e){
          if(c.signal.aborted)break;
          if(e.fatal)throw e;
          row.source={state:"failed",reason:String(e.message||"Source unavailable").slice(0,160)};
        }
        paint();await sleep(250);
      }
      paint(c.signal.aborted?"Paused. Resume this scan without repeating successful GETs.":"Scan complete. Open Billy HQ for a read-only reconciliation.");
    }catch(e){paint(c.signal.aborted?"Paused.":String(e.message||"Scan unavailable"));}
    finally{controller=null;paint();}
  }
  function download(){
    if(!manifest||controller)return;
    const blob=new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob);
    const a=el("a");a.href=url;a.download="billy-bridge-"+manifest.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function connect(){
    if(!manifest||controller)return;
    challenge=crypto.randomUUID();
    peer=window.open(HQ+"/?audit_bridge="+encodeURIComponent(challenge), "_blank");
    paint(peer?"Waiting for explicit authorization in the Billy HQ tab…":"Popup blocked. Allow popups or save the local manifest.");
  }
  window.addEventListener("message",e=>{
    if(!peer||e.source!==peer||e.origin!==HQ||e.data?.protocol!==PROTOCOL||e.data?.challenge!==challenge)return;
    if(e.data.kind==="request-manifest" && manifest && !controller){
      peer.postMessage({protocol:PROTOCOL,kind:"manifest",challenge,manifest},HQ);
      peer=null;challenge=null;
      paint("Manifest sent to Billy HQ. No source files or credentials transferred.");
    }
  });
  paint();
})();
