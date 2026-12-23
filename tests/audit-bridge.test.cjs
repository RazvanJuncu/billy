const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const bridge=require("../tools/jetread-audit-bridge.user.js");
const backend=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const helper=backend.slice(backend.indexOf("/* AUDIT_BRIDGE_START"),backend.indexOf("/* AUDIT_BRIDGE_END"));
const schema="billy-audit-bridge/1", H="a".repeat(64), H2="b".repeat(64);
function makeApi(db=async()=>[]) {
  const calls=[];
  const context=vm.createContext({Response,Request,TextDecoder,TextEncoder,console,Date,
    canReviewIntake:p=>["owner","reviewer"].includes(p.role),
    database:async(...args)=>{calls.push(args);return await db(...args)},
    json:v=>Response.json(v),error:(detail,status)=>Response.json({detail},{status})});
  vm.runInContext(helper+"\nthis.api={auditBridgeManifest,auditBridgeReconcile,auditBridgeCompare,auditBridgeAmount,auditBridgeDate,auditBridgePreflight,auditBridgeReadAll};",context);
  return {...context.api,calls};
}
const src=(sha256=H)=>({state:"retrieved",sha256,bytes:1000,mime:"image/jpeg"});
const record=(over={})=>({id:"jr1",filename:"example.jpg",media_type:"image/jpeg",vendor:"Example Company",document_date:"2026-12-08",service_date:"2026-12-08",amount:14,currency:"EUR",invoice_number:"STAN12345",status:"reviewed",record_kind:"line_item",registration:"YR-TST",flight_number:"MYJ100",...over});
const row=(id="b1",hash=H,over={})=>({id,state:"approved",source_sha256:hash,extracted_data:{supplier_name:"Example Company",issue_date:"08.12.2026",invoice_number:"STAN12345",grand_total:"14,00",currency:"EUR",vat_total:"2,00"},...over});
const item=(r=record(),s=src())=>({record:r,source:s});
const manifest=(items=[item()])=>({schema,month:"2026-12",records:items});
function reconcile(items,records=[],jobs=[],bg=[]){const a=makeApi();return a.auditBridgeReconcile(a.auditBridgeManifest(manifest(items)),records,jobs,bg)}
test("client whitelist excludes secrets and additional API fields",()=>{
  const r=bridge.normalizeRecord(record({sender_phone:"private",cookie:"secret",access_token:"secret"}));
  assert.equal(r.sender_phone,undefined);assert.equal(r.cookie,undefined);assert.equal(r.access_token,undefined);
  assert.throws(()=>bridge.normalizeRecord(record({id:"../escape"})));
});
test("magic bytes identify source media independently of extension",()=>{
  assert.equal(bridge.signature(Uint8Array.from([255,216,255])),"image/jpeg");
  assert.equal(bridge.signature(new TextEncoder().encode("%PDF-1.7")),"application/pdf");
  assert.equal(bridge.signature(Uint8Array.from([137,80,78,71,13,10,26,10])),"image/png");
  assert.equal(bridge.signature(new TextEncoder().encode("RIFF0000WEBP")),"image/webp");
  assert.equal(bridge.signature(new TextEncoder().encode("<html>sign in")) ,null);
});
test("streamed downloads reject oversized body rather than buffering entire response",async()=>{
  await assert.rejects(bridge.boundedBytes(new Response("123456"),5),/size limit/);
  assert.equal(new TextDecoder().decode(await bridge.boundedBytes(new Response("1234"),5)),"1234");
});
test("manifest has only bounded selected data and requires unique scoped IDs",()=>{
  const a=makeApi();
  assert.throws(()=>a.auditBridgeManifest(manifest([item(),item()])),/repeated/);
  assert.throws(()=>a.auditBridgeManifest(manifest([item(record({document_date:"2026-11-08"}))])),/record ID\/date/);
  assert.throws(()=>a.auditBridgeManifest(manifest([item(record(),src("not-a-hash"))])),/fingerprint/);
  assert.throws(()=>a.auditBridgeManifest(manifest([item(record({vendor:["invalid"]}))])),/field type/);
  assert.throws(()=>a.auditBridgeManifest(manifest([item(record({pays_document_ids:"not-array"}))])),/relationship/);
  const x=a.auditBridgeManifest(manifest([item(record({secret:"secret"}))]));
  assert.equal(x.records[0].record.secret,undefined);
});
test("exact source candidate compares native and reviewed separately",()=>{
  const r=reconcile([item()],[row("b1",H,{reviewed_data:{supplier_name:"Example Company",grand_total:"15.00",currency:"EUR"}})]);
  assert.equal(r.counts.exact_source_candidate,1);
  assert.equal(r.results[0].native_comparison.amount,"agreement");
  assert.equal(r.results[0].reviewed_comparison.amount,"difference");
  assert.equal(r.results[0].native_comparison.flight_number,"billy_missing");
  assert.equal(r.mode,"read_only");assert.equal(r.uploads_authorized,false);
});
test("separates Billy-only field from error, ambiguous money abstains",()=>{
  const a=makeApi();assert.equal(a.auditBridgeAmount("1,234"),null);assert.equal(a.auditBridgeAmount("1.234,56"),123456);
  assert.equal(a.auditBridgeAmount("1,234.56"),123456);assert.equal(a.auditBridgeAmount(14),1400);
  assert.equal(a.auditBridgeDate("31/02/2026"),null);
  const comp=a.auditBridgeCompare(record({amount:null}),row().extracted_data);
  assert.equal(comp.amount,"billy_only");
});
test("two JetRead logical documents sharing a physical source never auto-resolve",()=>{
  const r=reconcile([item(),item(record({id:"jr2",invoice_number:"other"}))],[row()]);
  assert.equal(r.counts.source_family_attention,2);
  assert.equal(r.records_without_exact_source,1);
  assert.equal(r.results[0].native_comparison,undefined);
});
test("attached or confirmed duplicate is kept and identified as requiring family attention",()=>{
  const r=reconcile([item(record({attached_to:"parent"}))],[row()]);
  assert.equal(r.counts.source_family_attention,1);
});
test("intake retry record and job with same ID/hash do not create false ambiguity",()=>{
  const r=reconcile([item()],[row()],[{id:"b1",source_sha256:H,status:"ready"}]);
  assert.equal(r.counts.exact_source_candidate,1);
});
test("split intake parent and attachment jobs are not logical matches",()=>{
  assert.equal(reconcile([item()],[],[{id:"j1",source_sha256:H,status:"split"}]).counts.source_family_attention,1);
  assert.equal(reconcile([item()],[],[],[{id:"j1",source_sha256:H,status:"queued",parent_id:"b1"}]).counts.source_family_attention,1);
});
test("recompressed or transformed bytes produce candidates, not an automatic duplicate",()=>{
  const r=reconcile([item(record(),src(H2))],[row()]);
  assert.equal(r.counts.metadata_candidate,1);assert.equal(r.records_without_exact_source,1);
  assert.equal(r.results[0].native_comparison,undefined);
});
test("distinct receipts with equal vendor/date/amount cannot be silently merged",()=>{
  const r=reconcile([item(record({invoice_number:"OTHER"}),src(H2))],[row(),row("b2","c".repeat(64))]);
  assert.equal(r.counts.multiple_candidates,1);
});
test("one Billy candidate claimed by distinct metadata rows is withheld",()=>{
  const r=reconcile([item(record(),src(H2)),item(record({id:"jr2"}),src("c".repeat(64)))],[row()]);
  assert.equal(r.counts.multiple_candidates,2);
});
test("metadata candidate overlapping exact source match is withheld",()=>{
  const r=reconcile([item(),item(record({id:"jr2"}),src(H2))],[row()]);
  assert.equal(r.counts.exact_source_candidate,1);assert.equal(r.counts.multiple_candidates,1);
});
test("unmatched and retrieval failure never become permission to upload",()=>{
  const r=reconcile([item(record(),src(H2)),item(record({id:"jr2"}),{state:"failed"})]);
  assert.equal(r.counts.unresolved,1);assert.equal(r.counts.source_unavailable,1);assert.equal(r.uploads_authorized,false);
});
test("backend denies operator before reading body or database",async()=>{
  const a=makeApi();const res=await a.auditBridgePreflight(new Request("https://example.test",{method:"POST",body:"invalid"}),{role:"operator"});
  assert.equal(res.status,403);assert.equal(a.calls.length,0);
});
test("HQ preflight is tenant-scoped and read-only; includes current queue and attachment jobs",async()=>{
  const a=makeApi(async(_p,_method,table)=>table==="document_records"?[row()]:[]);
  const res=await a.auditBridgePreflight(new Request("https://example.test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(manifest())}),{role:"reviewer",organization_id:"org1"});
  assert.equal(res.status,200);assert.equal((await res.json()).counts.exact_source_candidate,1);
  assert.equal(a.calls.length,3);for(const [,method,,query] of a.calls){assert.equal(method,"GET");assert.equal(query.organization_id,"eq.org1");}
});
test("oversized or malformed request fails before any DB access",async()=>{
  const a=makeApi();
  const req=new Request("https://example.test",{method:"POST",headers:{"content-type":"application/json"},body:"x".repeat(2*1024*1024+1)});
  assert.equal((await a.auditBridgePreflight(req,{role:"owner"})).status,413);
  assert.equal(a.calls.length,0);
});
test("bounded inventory fails closed when there is no complete page",async()=>{
  const a=makeApi(async()=>Array.from({length:250},(_,i)=>({id:String(i)})));
  await assert.rejects(a.auditBridgeReadAll({organization_id:"org"},"records","id"),/safe scan limit/);
});
test("new route remains behind trusted principal and exact allowed-origin wrapper",()=>{
  assert.ok(backend.indexOf('const principal=await trusted(req)')<backend.indexOf('return await auditBridgePreflight(req,principal)'));
  assert.ok(backend.includes('suffix==="/api/vision/audit-bridge"||suffix==="/api/vision/intake"'));
  assert.ok(backend.includes('const ALLOWED_ORIGINS = new Set([ORIGIN, "https://billy-dpi.pages.dev"])'));
});
test("browser handoff validates origin, window and one-time challenge; no session credentials travel to JetRead",()=>{
  const jetread=fs.readFileSync(path.join(__dirname,"../tools/jetread-audit-bridge.user.js"),"utf8");
  const hq=fs.readFileSync(path.join(__dirname,"../site/audit-lab.js"),"utf8");
  assert.ok(jetread.includes('e.source!==peer||e.origin!==HQ'));
  assert.ok(hq.includes('ev.source!==opener||ev.origin!==SOURCE'));
  assert.ok(jetread.includes('peer=null;challenge=null;\n      paint'));
  assert.ok(hq.includes('kind:"request-manifest",challenge},SOURCE'));
  assert.ok(!jetread.includes('sessionHeaders'));
  assert.ok(hq.includes('uploads_authorized!==false'));
  assert.ok(!hq.includes('/api/vision/intake'));
});
