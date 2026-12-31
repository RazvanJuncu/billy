// ==UserScript==
// @name         Billy Audit Bridge
// @namespace    billy.audit.bridge
// @version      0.5.2
// @description  JetRead inventory and authorized one-file-at-a-time HQ transfer.
// @match        https://myjet.jetread.io/*
// @match        https://billy-dpi.pages.dev/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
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
  async function rawInventory(signal){
    const response=await get("/api/documents?hints=1",signal);
    const raw=JSON.parse(new TextDecoder().decode(await boundedBytes(response,16*1024*1024)));
    if(!Array.isArray(raw)) throw Error("Unexpected inventory format.");
    return raw;
  }
  async function inventory(month,signal){
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Choose a month.");
    const raw=await rawInventory(signal);
    const scoped=raw.filter(x=>typeof x?.document_date==="string"&&x.document_date.slice(0,7)===month);
    if(scoped.length>MAX_RECORDS) throw Error("Inventory exceeds 500 records. Narrow the scope before proceeding.");
    const records=scoped.map(normalizeRecord);
    if(new Set(records.map(x=>x.id)).size!==records.length) throw Error("Inventory has repeated IDs; stopped.");
    return {all_count:raw.length,undated_count:raw.filter(x=>!x?.document_date).length,records};
  }
  async function sourcePayload(id,signal) {
    if (!ID.test(id)) throw Error("Invalid source ID.");
    const res=await get("/api/documents/"+encodeURIComponent(id)+"/photo",signal);
    const bytes=await boundedBytes(res,MAX_BYTES), mime=signature(bytes);
    if(!mime||bytes.length===0) throw Error("Unsupported or invalid source signature.");
    const header=(res.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    if(header && header!==mime && header!=="application/octet-stream") throw Error("Source MIME and signature disagree.");
    const sha256=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
    return {info:{state:"retrieved",sha256,bytes:bytes.length,mime},bytes};
  }
  async function sourceInfo(id,signal){return (await sourcePayload(id,signal)).info;}
  // Export only evidence, never cookies, tokens, arbitrary API fields or source bytes.
  const createManifest = (month, inv) => ({schema:PROTOCOL,month,created_at:new Date().toISOString(),all_count:inv.all_count,undated_count:inv.undated_count,records:inv.records.map(record=>({record,source:{state:"pending"}}))});
  // Discovery is a separate, local-only evidence format. Timestamp names are
  // hypotheses until observed; never infer upload time from document_date.
  const DISCOVERY="billy-audit-discovery/1", MAX_DISCOVERY=5000;
  const TIMESTAMPS=["uploaded_at","created_at","updated_at","modified_at","uploadedAt","createdAt","updatedAt","modifiedAt"];
  function calendarDate(v){
    return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  }
  function timestamp(v){
    // Require explicit timezone; do not silently assign a timezone to ambiguous strings.
    if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!calendarDate(v.slice(0,10))||!Number.isFinite(Date.parse(v)))return null;
    return new Date(v).toISOString();
  }
  function fingerprint(s){
    return s?.state==="retrieved"&&/^[a-f0-9]{64}$/.test(s.sha256||"")&&Number.isInteger(s.bytes)&&s.bytes>0&&s.bytes<=MAX_BYTES&&["image/jpeg","image/png","image/webp","application/pdf"].includes(s.mime)?
      {sha256:s.sha256,bytes:s.bytes,mime:s.mime}:null;
  }
  function discoveryReport(raw,month,since,baseline=null,previous=null,now=new Date().toISOString()){
    if(!Array.isArray(raw)||raw.length>MAX_DISCOVERY||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!calendarDate(since)||!timestamp(now)||since>now.slice(0,10))throw Error("Invalid discovery scope or inventory exceeds 5000 records.");
    const seen=new Set(),field_coverage=Object.fromEntries(TIMESTAMPS.map(k=>[k,{present:0,valid:0,recent:0}]));
    const prior=new Map((baseline?.schema===PROTOCOL&&baseline.month===month?baseline.records:[]).map(x=>[x.record.id,x]));
    const previousIds=previous?.schema===DISCOVERY&&previous.month===month?new Set(previous.inventory_ids):null;
    const previousRows=new Map((previousIds?previous.records:[]).map(x=>[x.record.id,x]));
    const records=[],otherKeys=new Map();let undated=0,dated_month=0,recent=0,unreviewed=0;
    for(const x of raw){
      if(!x||typeof x.id!=="string"||!ID.test(x.id)||seen.has(x.id))throw Error("Invalid or repeated inventory ID.");
      seen.add(x.id);
      const timestamps={},recent_fields=[];
      // Report other plausible date/time field names only, never raw values.
      for(const k of Object.keys(x))if(!TIMESTAMPS.includes(k)&&/^[A-Za-z_]{1,60}$/.test(k)&&/(upload|creat|updat|modif|receiv|insert|ingest|timestamp)/i.test(k)){
        if(otherKeys.has(k)||otherKeys.size<32)otherKeys.set(k,(otherKeys.get(k)||0)+1);
      }
      for(const k of TIMESTAMPS){
        if(!Object.prototype.hasOwnProperty.call(x,k))continue;
        field_coverage[k].present++;
        const t=timestamp(x[k]);if(!t)continue;
        timestamps[k]=t;field_coverage[k].valid++;
        if(t>=since+"T00:00:00.000Z"&&t<=now){recent_fields.push(k);field_coverage[k].recent++;}
      }
      const date=calendarDate(x.document_date)?x.document_date:null, reasons=[];
      if(!date){undated++;reasons.push("undated_or_invalid_date");}
      else if(date.slice(0,7)===month){dated_month++;reasons.push("dated_month");}
      if(recent_fields.length){recent++;reasons.push("recent_timestamp");}
      if(x.status!=="reviewed"&&x.status!=="attached"){unreviewed++;reasons.push("not_reviewed");}
      // Outside-month unreviewed records are intentionally still visible.
      const new_id=previousIds? !previousIds.has(x.id):null;
      if(new_id)reasons.push("new_inventory_id");
      if(!reasons.length)continue;
      const record=normalizeRecord(x),old=prior.get(x.id),prev=previousRows.get(x.id);
      const compare=prev?.record||old?.record;
      const metadata_state=compare?JSON.stringify(normalizeRecord(compare))===JSON.stringify(record)?"unchanged":"changed":new_id?"new_inventory_id":date?.slice(0,7)===month&&baseline?.month===month?"absent_from_month_baseline":"not_compared";
      const historical=fingerprint(old?.source)|| (prev?.source?.state==="verified_discovery"?fingerprint({...prev.source,state:"retrieved"}):null);
      records.push({record,timestamps,recent_fields,reasons,metadata_state,
        source:historical?{state:"historical_only",...historical}:{state:"not_checked"}});
    }
    return {schema:DISCOVERY,mode:"read_only_discovery",month,since_utc:since,created_at:now,all_count:raw.length,undated_count:undated,dated_month_count:dated_month,recent_count:recent,unreviewed_count:unreviewed,
      field_coverage,other_candidate_field_names:Object.fromEntries(otherKeys),inventory_ids:[...seen],previous_snapshot_at:previousIds?previous.created_at:null,
      absent_previous_ids:previousIds?[...previousIds].filter(id=>!seen.has(id)):[],records};
  }
  function discoveryHashCandidates(report){
    // Re-fetch bytes for candidate changes. Historical fingerprints are never
    // promoted to current proof, and are not usable in the transfer protocol.
    return report.records.filter(x=>x.source.state!=="verified_discovery"&&(
      x.reasons.includes("undated_or_invalid_date")||x.reasons.includes("recent_timestamp")||x.metadata_state==="changed"||x.reasons.includes("new_inventory_id")||
      (x.reasons.includes("dated_month")&&x.source.state!=="historical_only")));
  }
  const MAX_TARGETS=50;
  function selectDiscoveryTargets(report,input){
    // Validate the entire selection before allowing any photo GET. No fallback
    // to the broad candidate list, even if an ID is unknown or malformed.
    if(!report||report.schema!==DISCOVERY||report.mode!=="read_only_discovery"||!Array.isArray(report.records))throw Error("Run Discover inventory first.");
    if(typeof input!=="string"||input.length>MAX_TARGETS*130)throw Error("Target list too long.");
    const tokens=input.trim().split(/[\s,;]+/).filter(Boolean);
    if(!tokens.length)throw Error("Enter at least one source ID.");
    if(tokens.some(id=>!ID.test(id)))throw Error("Invalid source ID. Separate IDs with spaces, commas or newlines.");
    const ids=[...new Set(tokens)];
    if(ids.length>MAX_TARGETS)throw Error("Select at most 50 unique source IDs.");
    const byId=new Map(report.records.map(row=>[row.record.id,row]));
    if(ids.some(id=>!byId.has(id)))throw Error("Some source IDs are not in the current discovery report. Rescan or check the IDs; no sources retrieved.");
    const rows=ids.map(id=>byId.get(id));
    return {selected:rows.length,alreadyVerified:rows.filter(row=>row.source.state==="verified_discovery").length,
      candidates:rows.filter(row=>row.source.state!=="verified_discovery")};
  }
  async function hashDiscoveryRows(candidates,signal,onProgress=()=>{},readSource=sourceInfo,delay=sleep){
    let attempted=0,verified=0,failed=0;
    for(const row of candidates){
      if(signal.aborted)break;
      onProgress(++attempted,candidates.length);
      try{
        const source=fingerprint(await readSource(row.record.id,signal));
        if(!source)throw Error("Invalid source fingerprint.");
        if(signal.aborted)break;
        row.source={...source,state:"verified_discovery",verified_at:new Date().toISOString()};
        verified++;
      }catch(err){
        if(signal.aborted)break;
        if(err.fatal)throw err;
        row.source={state:"failed"};failed++;
      }
      if(attempted<candidates.length&&!signal.aborted)await delay(250);
    }
    return {attempted,verified,failed};
  }
  // Evidence export is separate from the migration mailbox. Every selected ID
  // must be in the current discovery scope and pinned to expected bytes.
  function selectEvidenceTargets(report,input){
    if(typeof input!=="string"||input.length>MAX_TARGETS*196)throw Error("Evidence target list too long.");
    const lines=input.trim().split(/\r?\n/).filter(x=>x.trim());
    if(!lines.length||lines.length>MAX_TARGETS)throw Error("Enter 1–50 lines: source ID and SHA-256.");
    const pins=new Map();
    for(const line of lines){
      const m=line.trim().match(/^([A-Za-z0-9_-]{1,128})\s+([a-f0-9]{64})$/);
      if(!m)throw Error("Each line must contain an exact source ID and expected SHA-256.");
      if(pins.has(m[1])&&pins.get(m[1])!==m[2])throw Error("Conflicting fingerprints for one source ID.");
      pins.set(m[1],m[2]);
    }
    selectDiscoveryTargets(report,[...pins.keys()].join("\n"));
    const byId=new Map(report.records.map(x=>[x.record.id,x]));
    return [...pins].map(([id,sha256])=>{
      const prior=byId.get(id).source;
      if(["historical_only","verified_discovery"].includes(prior.state)&&prior.sha256!==sha256)
        throw Error("Fingerprint differs from the current discovery report. Review the ID before export.");
      return {id,sha256};
    });
  }
  const MAX_EVIDENCE_BYTES=100*1024*1024;
  async function collectEvidence(targets,signal,onProgress=()=>{},readSource=sourcePayload,delay=sleep){
    const files=[];let total=0;
    for(const target of targets){
      if(signal.aborted)throw Error("Evidence export paused; no archive created.");
      onProgress(files.length+1,targets.length);
      const payload=await readSource(target.id,signal),info=fingerprint(payload.info);
      if(signal.aborted)throw Error("Evidence export paused; no archive created.");
      if(!info||info.sha256!==target.sha256||payload.bytes.length!==info.bytes||signature(payload.bytes)!==info.mime)
        throw Error("Source changed or invalid: "+target.id+". No archive created. Rescan and review.");
      total+=info.bytes;if(total>MAX_EVIDENCE_BYTES)throw Error("Evidence exceeds 100 MiB. Select a smaller batch.");
      const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"}[info.mime];
      files.push({name:target.id+"."+ext,bytes:payload.bytes,info:{id:target.id,...info}});
      if(files.length<targets.length)await delay(250);
    }
    return files;
  }
  // ZIP32 store (no compression). All names are validated ASCII IDs; no paths.
  // Local and central headers include CRC32 and the same exact byte lengths.
  const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
  function evidenceZip(files,month){
    const index={schema:"billy-audit-source-evidence/1",mode:"local_review_only",month,created_at:new Date().toISOString(),sources:files.map(x=>({...x.info,filename:x.name}))};
    const encoder=new TextEncoder(),entries=[...files,{name:"evidence-index.json",bytes:encoder.encode(JSON.stringify(index,null,2))}];
    const parts=[],central=[];let offset=0,centralSize=0;
    for(const {name,bytes} of entries){
      const fn=encoder.encode(name);let crc=0xffffffff;
      for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);crc=(crc^0xffffffff)>>>0;
      const local=new Uint8Array(30),l=new DataView(local.buffer);
      l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(12,33,true);l.setUint32(14,crc,true);l.setUint32(18,bytes.length,true);l.setUint32(22,bytes.length,true);l.setUint16(26,fn.length,true);
      const dir=new Uint8Array(46),d=new DataView(dir.buffer);
      d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(14,33,true);d.setUint32(16,crc,true);d.setUint32(20,bytes.length,true);d.setUint32(24,bytes.length,true);d.setUint16(28,fn.length,true);d.setUint32(42,offset,true);
      parts.push(local,fn,bytes);central.push(dir,fn);offset+=local.length+fn.length+bytes.length;centralSize+=dir.length+fn.length;
    }
    const end=new Uint8Array(22),e=new DataView(end.buffer);
    e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
    return new Blob([...parts,...central,end],{type:"application/zip"});
  }
  if(typeof module!=="undefined"&&module.exports){module.exports={normalizeRecord,signature,boundedBytes,createManifest,inventory,sourceInfo,discoveryReport,discoveryHashCandidates,selectDiscoveryTargets,hashDiscoveryRows,selectEvidenceTargets,collectEvidence,evidenceZip,timestamp};return;}
  // Tampermonkey-owned, challenge-scoped mailbox avoids window.opener/COOP.
  // Never transmit an authenticated Billy header or JetRead cookie.
  const WIRE="billy-audit-mailbox/3", PREFIX="billy-audit-v3:", LIFE=4*60*60*1000;
  const validNonce=x=>typeof x==="string"&&/^[a-f0-9-]{36}$/i.test(x);
  const key=(channel,kind)=>PREFIX+channel+":"+kind;
  const getValue=(channel,kind)=>GM_getValue(key(channel,kind),null);
  const put=(channel,kind,value)=>GM_setValue(key(channel,kind),value);
  const del=(channel,kind)=>GM_deleteValue(key(channel,kind));
  function clearChannel(channel){for(const k of ["manifest","request","reply","heartbeat"])del(channel,k);}
  function cleanup(){
    for(const k of GM_listValues()){
      if(!k.startsWith(PREFIX))continue;
      const v=GM_getValue(k,null);
      if(!v||!Number.isFinite(v.expires)||v.expires<Date.now())GM_deleteValue(k);
    }
  }
  function encodeBytes(bytes){
    let out="";for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return btoa(out);
  }
  if(window.top!==window.self)return;
  cleanup();
  if(location.origin===HQ){
    const channel=new URLSearchParams(location.search).get("audit_bridge");
    if(!validNonce(channel))return;
    let active=false;
    // Shared DOM transport works across userscript isolated worlds without
    // window-proxy identity checks. Only the exact HQ origin can reach it.
    const bus=document.createElement("div");
    bus.hidden=true;bus.id="billy-audit-bridge-v3";bus.dataset.channel=channel;
    const respond=document.createElement("textarea");respond.hidden=true;bus.append(respond);
    const request=document.createElement("textarea");request.hidden=true;bus.append(request);
    document.documentElement.append(bus);
    const post=payload=>{
      respond.value=JSON.stringify({protocol:WIRE,channel,...payload});
      bus.dispatchEvent(new Event("billy-audit-reply-v3"));
      respond.value="";
    };
    bus.addEventListener("billy-audit-request-v3",async()=>{
      let d;try{d=JSON.parse(request.value);}catch{return;}
      request.value="";
      if(location.origin!==HQ||d?.protocol!==WIRE||d.channel!==channel||!validNonce(d.request_id))return;
      if(d.kind!=="get-manifest"&&d.kind!=="get-source")return;
      const env=getValue(channel,"manifest");
      if(!env||env.expires<Date.now()){post({kind:"error",request_id:d.request_id,message:"Bridge invitation expired. Open HQ again from JetRead."});return;}
      const heartbeat=getValue(channel,"heartbeat");
      if(!heartbeat||heartbeat.expires<Date.now()){post({kind:"error",request_id:d.request_id,message:"JetRead source tab is not responding. Keep it open and reconnect."});return;}
      if(d.kind==="get-manifest"){
        post({kind:"manifest",request_id:d.request_id,manifest:env.manifest});return;
      }
      if(active){post({kind:"error",request_id:d.request_id,message:"Another source transfer is active."});return;}
      const item=env.manifest.records.find(x=>x.record.id===d.source_id&&x.source.state==="retrieved"&&x.source.sha256===d.sha256);
      if(!item){post({kind:"error",request_id:d.request_id,message:"Source not included in this invitation."});return;}
      active=true;
      try{
        const expires=Date.now()+90000;
        del(channel,"reply");
        put(channel,"request",{request_id:d.request_id,source_id:d.source_id,sha256:d.sha256,expires});
        while(Date.now()<expires){
          await sleep(350);
          const reply=getValue(channel,"reply");
          if(!reply||reply.request_id!==d.request_id)continue;
          del(channel,"reply");
          if(reply.error)throw Error(reply.error);
          if(typeof reply.data!=="string"||reply.data.length>Math.ceil(MAX_BYTES/3)*4)throw Error("Invalid source payload.");
          const bytes=Uint8Array.from(atob(reply.data),c=>c.charCodeAt(0));
          if(bytes.length!==item.source.bytes||reply.mime!==item.source.mime)throw Error("Source changed.");
          post({kind:"source",request_id:d.request_id,data:reply.data,mime:reply.mime});return;
        }
        throw Error("Source transfer timed out. Keep the JetRead tab open and retry.");
      }catch(err){post({kind:"error",request_id:d.request_id,message:String(err.message||"Transfer failed").slice(0,200)});}
      finally{active=false;const req=getValue(channel,"request");if(req?.request_id===d.request_id)del(channel,"request");}
    });
    return;
  }
  if(location.origin!==SOURCE || window.top!==window.self) return;
  let discovery=null, discoveryBaseline=null, manifest=null, controller=null, peer=null, challenge=null, sourceBusy=false, invitation=null;
  const SESSION_INVITE="billy-audit-source-invitation-v3";
  // Recover the previously authorized invitation in this same JetRead tab
  // after a refresh; no credentials or document data in sessionStorage.
  try{
    const previous=sessionStorage.getItem(SESSION_INVITE);
    const env=validNonce(previous)?getValue(previous,"manifest"):null;
    if(env&&env.expires>Date.now()){invitation=previous;manifest=env.manifest;put(invitation,"heartbeat",{expires:Date.now()+120000});}
    else sessionStorage.removeItem(SESSION_INVITE);
  }catch{}
  function revokeInvitation(){if(invitation)clearChannel(invitation);invitation=null;try{sessionStorage.removeItem(SESSION_INVITE);}catch{}}
  const wrap=document.createElement("section");
  wrap.style.cssText="position:fixed;bottom:18px;left:18px;z-index:2147483646;width:min(330px,90vw);font:13px/1.5 system-ui;color:#17283b";
  const root=wrap.attachShadow({mode:"closed"});
  const css=document.createElement("style");css.textContent="section{background:#fff;border:1px solid #d5dce3;border-radius:12px;padding:14px;box-shadow:0 6px 24px #0002}h3{margin:0 0 8px}p{margin:6px 0;color:#526174;overflow-wrap:anywhere}button,input{font:inherit}button{border:1px solid #c8d1df;border-radius:6px;background:#f4f7fb;padding:6px 10px;cursor:pointer;margin:3px}button:disabled{opacity:.45;cursor:default}input{width:125px}progress{width:100%;height:9px}";root.append(css);
  const el=(tag,label)=>{const n=document.createElement(tag);if(label)n.textContent=label;return n};
  const box=el("section"),title=el("h3","Billy Audit Bridge"),status=el("p","Read-only inventory and source verification. No uploads.");
  const month=el("input");month.type="month";month.value=manifest?.month||"2026-12";month.setAttribute("aria-label","Audit month");
  const bar=el("progress");bar.max=1;bar.value=0;
  const btn=(label,fn)=>{const n=el("button",label);n.type="button";n.addEventListener("click",fn);return n};
  const scan=btn("Scan & hash",()=>void run(false)), resume=btn("Resume",()=>void run(true)), stop=btn("Pause",()=>controller?.abort()), save=btn("Save manifest",download), handoff=btn("Open Billy HQ",connect);
  const details=el("p"); details.setAttribute("aria-live","polite"); 
  const revoke=btn("Disconnect HQ",()=>{revokeInvitation();paint("Invitation revoked. No more source transfers.");});
  const discoveryDetails=el("details"),discoverySummary=el("summary","Inventory Discovery · read-only"),discoveryStatus=el("p","Find undated, unreviewed and recently changed records. No transfer authorization.");
  const since=el("input");since.type="date";since.value=new Date(Date.now()-7*86400000).toISOString().slice(0,10);since.setAttribute("aria-label","Recent timestamp since (UTC)");
  const discover=btn("Discover inventory",()=>void discoverInventory()),hashDiscover=btn("Hash discovery candidates",()=>void hashDiscovery()),saveDiscover=btn("Save discovery report",()=>saveJson(discovery,"billy-discovery-"+discovery.month+".json"));
  const targetLabel=el("label","Target source IDs (up to 50)");
  const targetIds=el("textarea");targetIds.rows=2;targetIds.maxLength=MAX_TARGETS*130;targetIds.placeholder="Paste exact source IDs, separated by commas or newlines";targetIds.setAttribute("aria-label","Target source IDs");
  targetIds.style.cssText="box-sizing:border-box;width:100%;margin:4px 0;resize:vertical;font:inherit";
  targetLabel.append(targetIds);
  const hashTargets=btn("Hash selected IDs",()=>void hashDiscovery(true));
  targetIds.addEventListener("input",()=>paint());
  const evidenceLabel=el("label","Source image evidence (ID + SHA-256, one pair per line)");
  const evidenceIds=el("textarea");evidenceIds.rows=3;evidenceIds.maxLength=MAX_TARGETS*196;evidenceIds.setAttribute("aria-label","Evidence source IDs and hashes");
  evidenceIds.style.cssText=targetIds.style.cssText;evidenceLabel.append(evidenceIds);
  const exportEvidence=btn("Export selected source images (ZIP)",()=>void exportSourceEvidence());
  evidenceIds.addEventListener("input",()=>paint());

  const discoveryFile=el("input");discoveryFile.type="file";discoveryFile.accept=".json,application/json";discoveryFile.hidden=true;
  const loadDiscover=btn("Load previous discovery",()=>discoveryFile.click());
  discoveryDetails.append(discoverySummary,el("p","Recent timestamps since (UTC)"),since,discoveryStatus,discover,targetLabel,hashTargets,hashDiscover,saveDiscover,loadDiscover,discoveryFile,evidenceLabel,exportEvidence);
  box.append(title,month,status,bar,details,scan,resume,stop,save,handoff,revoke,discoveryDetails);root.append(box);document.body.append(wrap);
  function paint(message){
    if(message) status.textContent=message;
    const records=manifest?.records||[], done=records.filter(x=>x.source.state==="retrieved").length, failed=records.filter(x=>x.source.state==="failed").length;
    bar.max=Math.max(1,records.length);bar.value=done+failed;
    details.textContent=manifest?done+" verified · "+failed+" failed · "+(records.length-done-failed)+" pending · "+records.length+" records":"";
    month.disabled=!!controller||sourceBusy;scan.disabled=!!controller||sourceBusy;resume.disabled=!!controller||sourceBusy||!manifest||done===records.length;
    discover.disabled=!!controller||sourceBusy;since.disabled=!!controller||sourceBusy;loadDiscover.disabled=!!controller||sourceBusy;
    hashDiscover.disabled=!!controller||sourceBusy||!discovery||!discoveryHashCandidates(discovery).length;
    targetIds.disabled=!!controller||sourceBusy;
    hashTargets.disabled=!!controller||sourceBusy||!discovery||!targetIds.value.trim();
    evidenceIds.disabled=!!controller||sourceBusy;exportEvidence.disabled=!!controller||sourceBusy||!discovery||!evidenceIds.value.trim();
    saveDiscover.disabled=!!controller||!discovery;
    stop.disabled=!controller;save.disabled=!manifest||!!controller;handoff.disabled=!manifest||!!controller||sourceBusy;revoke.disabled=!invitation;
  }
  function discoveryMessage(){
    const d=discovery,fields=Object.entries(d.field_coverage).filter(([,v])=>v.present).map(([k,v])=>k+": "+v.valid+"/"+v.present+" valid").join(" · ");
    const other=Object.keys(d.other_candidate_field_names||{});
    return d.all_count+" inventory · "+d.dated_month_count+" dated month · "+d.undated_count+" undated/invalid · "+d.recent_count+" recent · "+d.unreviewed_count+" not reviewed · "+d.records.length+" candidates. Timestamp coverage: "+(fields||"no recognized timestamp fields exposed")+(other.length?" · other candidate field names: "+other.join(", "):"")+". Fresh hashes: "+d.records.filter(x=>x.source.state==="verified_discovery").length+".";
  }
  async function discoverInventory(){
    if(controller||sourceBusy)return;
    const c=new AbortController();controller=c;paint();discoveryStatus.textContent="Reading inventory metadata…";
    try{
      const previous=discovery?.month===month.value?discovery:discoveryBaseline;
      discovery=discoveryReport(await rawInventory(c.signal),month.value,since.value,manifest,previous);
      discoveryStatus.textContent=discoveryMessage();
    }catch(err){discoveryStatus.textContent=c.signal.aborted?"Discovery paused; scan again.":String(err.message||"Discovery failed");}
    finally{controller=null;paint();}
  }
  async function hashDiscovery(targeted=false){
    if(controller||sourceBusy||!discovery)return;
    let selection;
    try{
      if(targeted){
        if(discovery.month!==month.value||discovery.since_utc!==since.value)throw Error("Discovery scope changed. Run Discover inventory again.");
        selection=selectDiscoveryTargets(discovery,targetIds.value);
      }
    }catch(err){discoveryStatus.textContent=err.message;return;}
    const candidates=targeted?selection.candidates:discoveryHashCandidates(discovery);
    if(candidates.length>MAX_RECORDS){discoveryStatus.textContent="Over 500 candidates; use the metadata report for review.";return;}
    if(targeted&&!candidates.length){discoveryStatus.textContent="All "+selection.selected+" selected source IDs already verified in this scan. No sources retrieved. "+discoveryMessage();return;}
    const c=new AbortController();controller=c;paint();
    try{
      const result=await hashDiscoveryRows(candidates,c.signal,(i,n)=>{
        discoveryStatus.textContent=(targeted?"Hashing selected IDs ":"Hashing discovery candidates ")+i+"/"+n+"…";
      });
      const summary=targeted?"Selected "+selection.selected+" · "+result.verified+" newly verified · "+selection.alreadyVerified+" already verified · "+result.failed+" failed · "+(candidates.length-result.verified-result.failed)+" remaining. ":"";
      discoveryStatus.textContent=(c.signal.aborted?"Paused. ":"")+summary+discoveryMessage();
    }catch(err){discoveryStatus.textContent=String(err.message||"Hashing stopped")+". "+discoveryMessage();}
    finally{controller=null;paint();}
  }
  async function exportSourceEvidence(){
    if(controller||sourceBusy||!discovery)return;
    let targets;
    try{
      if(discovery.month!==month.value||discovery.since_utc!==since.value)throw Error("Discovery scope changed. Run Discover inventory again.");
      targets=selectEvidenceTargets(discovery,evidenceIds.value);
    }catch(err){discoveryStatus.textContent=err.message;return;}
    const c=new AbortController();controller=c;paint();
    try{
      const files=await collectEvidence(targets,c.signal,(i,n)=>{discoveryStatus.textContent="Reading pinned source "+i+"/"+n+" for local ZIP…";});
      if(c.signal.aborted)throw Error("Evidence export paused; no archive created.");
      const blob=evidenceZip(files,discovery.month),url=URL.createObjectURL(blob),a=el("a");
      a.href=url;a.download="billy-source-evidence-"+discovery.month+".zip";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
      discoveryStatus.textContent=files.length+" source images exported locally with verified SHA-256. No upload or approval.";
    }catch(err){discoveryStatus.textContent=err.message||"Evidence export failed.";}
    finally{controller=null;paint();}
  }
  discoveryFile.addEventListener("change",async()=>{
    try{
      if(controller||sourceBusy)throw Error("Pause the scan first.");
      const f=discoveryFile.files?.[0];if(!f||f.size>8*1024*1024)throw Error("Invalid discovery backup size.");
      const d=JSON.parse(await f.text());
      if(d.schema!==DISCOVERY||d.mode!=="read_only_discovery"||!Array.isArray(d.inventory_ids)||d.inventory_ids.length>MAX_DISCOVERY||
        d.inventory_ids.some(id=>typeof id!=="string"||!ID.test(id))||new Set(d.inventory_ids).size!==d.inventory_ids.length||
        !Array.isArray(d.records)||d.records.length>MAX_DISCOVERY||d.records.some(x=>!x?.record||!d.inventory_ids.includes(x.record.id)))throw Error("Invalid discovery report.");
      discoveryBaseline=d;discovery=null;discoveryStatus.textContent="Previous discovery loaded for comparison only. Discover inventory again.";
    }catch(err){discoveryStatus.textContent=err.message;}finally{discoveryFile.value="";paint();}
  });
  function saveJson(value,name){
    if(!value||controller)return;
    const blob=new Blob([JSON.stringify(value,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob);
    const a=el("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  async function run(reuse){
    if(controller||sourceBusy)return;
    const c=new AbortController();controller=c;revokeInvitation();peer=null;challenge=null;paint("Scanning inventory…");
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
  const backup=el("input");backup.type="file";backup.accept=".json,application/json";backup.hidden=true;
  const load=btn("Load saved manifest",()=>backup.click());box.append(load,backup);
  backup.addEventListener("change",async()=>{
    try{
      if(controller||sourceBusy)throw Error("Pause the scan first.");
      const f=backup.files?.[0];if(!f||f.size>2*1024*1024)throw Error("Invalid manifest size.");
      const m=JSON.parse(await f.text());
      if(m.schema!==PROTOCOL||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)||!Array.isArray(m.records)||!m.records.length||m.records.length>MAX_RECORDS||
         new Set(m.records.map(x=>x.record?.id)).size!==m.records.length||
         m.records.some(x=>!x.record||!/^[A-Za-z0-9_-]{1,128}$/.test(x.record.id)||x.record.document_date?.slice(0,7)!==m.month||
           x.source?.state!=="retrieved"||!/^[a-f0-9]{64}$/.test(x.source.sha256)||!Number.isInteger(x.source.bytes)||x.source.bytes<1||x.source.bytes>MAX_BYTES||
           !["image/jpeg","image/png","image/webp","application/pdf"].includes(x.source.mime)))throw Error("Invalid or incomplete manifest; rescan.");
      revokeInvitation();manifest=m;month.value=m.month;paint("Backup loaded. Source bytes will be verified again before transfer.");
    }catch(err){paint(err.message);}finally{backup.value="";}
  });
  function download(){
    if(!manifest||controller)return;
    const blob=new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob);
    const a=el("a");a.href=url;a.download="billy-bridge-"+manifest.month+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function connect(){
    if(!manifest||controller||sourceBusy)return;
    if(!window.confirm("Allow this Billy HQ invitation to request the verified manifest and source files for up to four hours? Billy will require separate batch authorization. Keep this JetRead tab open."))return;
    revokeInvitation();
    cleanup();challenge=crypto.randomUUID();invitation=challenge;
    put(invitation,"manifest",{expires:Date.now()+LIFE,manifest});
    try{sessionStorage.setItem(SESSION_INVITE,invitation);}catch{}
    put(invitation,"heartbeat",{expires:Date.now()+120000});
    peer=window.open(HQ+"/?audit_bridge="+encodeURIComponent(challenge), "_blank");
    paint(peer?"HQ opened. Authorize the manifest, then select the batch in Billy. Keep this tab open.":"Popup blocked. Allow popups or save the local manifest.");
  }
  setInterval(async()=>{
    cleanup();
    if(!invitation||controller)return;
    put(invitation,"heartbeat",{expires:Date.now()+120000});
    if(sourceBusy)return;
    const channel=invitation,env=getValue(channel,"manifest"),request=getValue(channel,"request");
    if(!env||env.expires<Date.now()){revokeInvitation();paint("Invitation expired. Open Billy HQ again.");return;}
    if(!request||request.expires<Date.now()||!validNonce(request.request_id))return;
    del(channel,"request");sourceBusy=true;
    const row=manifest?.records.find(x=>x.record.id===request.source_id&&x.source.state==="retrieved"&&x.source.sha256===request.sha256);
    try{
      if(!row)throw Error("Unknown source request.");
      paint("Retrieving verified source for Billy…");
      const payload=await sourcePayload(row.record.id,AbortSignal.timeout(60000));
      if(payload.info.sha256!==row.source.sha256||payload.info.bytes!==row.source.bytes||payload.info.mime!==row.source.mime)
        throw Error("JetRead source changed since scan. Rescan.");
      if(invitation!==channel||request.expires<Date.now()||!getValue(channel,"manifest"))return;
      put(channel,"reply",{request_id:request.request_id,expires:Math.min(request.expires,Date.now()+60000),
        mime:payload.info.mime,data:encodeBytes(payload.bytes)});
      paint("Source sent to Billy. Waiting for the next authorized request.");
    }catch(err){
      if(invitation===channel&&request.expires>Date.now())put(channel,"reply",{request_id:request.request_id,expires:request.expires,error:String(err.message||"Source retrieval failed").slice(0,200)});
      paint("Source transfer failed. Check Billy.");
    }finally{sourceBusy=false;paint();}
  },750);
  paint(invitation?"Authorized invitation restored. Keep this tab open.":undefined);
})();

