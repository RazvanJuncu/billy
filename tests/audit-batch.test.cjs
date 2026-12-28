const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
const backend=fs.readFileSync(require("node:path").join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const helper=backend.slice(backend.indexOf("/* AUDIT_BRIDGE_START"),backend.indexOf("/* AUDIT_BRIDGE_END"));
const schema="billy-audit-bridge/1", H="a".repeat(64), H2="b".repeat(64), J="12345678-1234-1234-1234-123456789abc";
const src=(sha256=H)=>({state:"retrieved",sha256,bytes:8,mime:"application/pdf"});
const item=(id="jr1",over={},source=src())=>({record:{id,document_date:"2026-12-20",service_date:"2026-12-20",vendor:"Example Company",invoice_number:"INV123",amount:40,currency:"EUR",status:"reviewed",record_kind:"line_item",...over},source});
const manifest=(records=[item()])=>({schema,month:"2026-12",records});
const org={organization_id:"org1",user_id:"user1",role:"owner"};
function api(db=async()=>[]){
 const calls=[];
 const context=vm.createContext({Response,Request,TextDecoder,TextEncoder,Blob,File,Date,console,
  INTAKE_UUID:/^[0-9a-f-]{36}$/,canReviewIntake:p=>["owner","reviewer"].includes(p.role),intakeEnabled:async()=>true,
  sha256:async bytes=>crypto.createHash("sha256").update(bytes).digest("hex"),b64:bytes=>Buffer.from(bytes).toString("base64"),
  mimeOf:(_name,bytes)=>{if(Buffer.from(bytes).subarray(0,5).toString()!=="%PDF-")throw Error("bad signature");return "application/pdf";},
  safeFileName:s=>s, database:async(...a)=>{calls.push(a);return db(...a);},
  json:(v,status=200)=>Response.json(v,{status}),error:(detail,status)=>Response.json({detail},{status})});
 vm.runInContext(helper+"\nthis.api={auditBridgeManifest,auditBridgeBatchPlan,auditBridgeBatch,auditBridgeControl,auditBridgeCurrency,auditBridgeCompare};",context);
 return {...context.api,calls};
}
function plan(items,records=[],jobs=[],bg=[],ledger=[],cutoff="2026-12-09"){
 const a=api();return a.auditBridgeBatchPlan(a.auditBridgeManifest(manifest(items)),records,jobs,bg,ledger,cutoff);
}
test("shared photo is queued as one physical source; relationships remain intact",()=>{
 const p=plan([item(),item("jr2",{record_kind:"payment",pays_document_ids:["jr1"],pays_state:"confirmed"})]);
 assert.equal(p.physical_sources,1);assert.equal(p.counts.new_candidate,1);assert.equal(p.groups[0].source_ids.length,2);
});
test("date cutoff includes manual overlap, pending, statements and attached/duplicates",()=>{
 const p=plan([item("a",{document_date:"2026-12-09"}),item("b",{status:"pending"},src(H2)),
 item("c",{record_kind:"statement"},src("c".repeat(64))),item("d",{attached_to:"parent"},src("d".repeat(64))),
 item("e",{duplicate_state:"confirmed"},src("e".repeat(64)))]);
 assert.equal(p.counts.hold,5);
});
test("incomplete scan withholds all new sources",()=>{
 assert.equal(plan([item(),item("bad",{},{state:"failed"})]).counts.hold,2);
});
test("same hash with inconsistent length cannot stage",()=>{
 const p=plan([item(),item("jr2",{},{...src(),bytes:9})]);assert.equal(p.counts.hold,1);
});
test("exact parent includes split children and unique printed reference, never queues another family",()=>{
 const p=plan([item(),item("jr2",{record_kind:"payment",invoice_number:"RRN123"})],[
  {id:"b1",source_sha256:H2,extracted_data:{invoice_number:"INV123",supplier_name:"Example Company"}},
  {id:"b2",source_sha256:"c".repeat(64),extracted_data:{transaction_reference:"RRN123",supplier_name:"Example Company"}}],
 [{id:"root",source_sha256:H,status:"split"},{id:"b1",batch_id:"root"},{id:"b2",batch_id:"root"}]);
 assert.equal(p.counts.existing_source,1);assert.equal(p.groups[0].mappings[0].reference_candidate,"b1");assert.equal(p.groups[0].mappings[1].reference_candidate,"b2");
});
test("same reference cannot label two logical rows as the same document",()=>{
 const p=plan([item(),item("jr2")],[{id:"b1",source_sha256:H2,extracted_data:{invoice_number:"INV123",supplier_name:"Example Company"}}]);
 assert.equal(p.counts.possible_existing,1);assert.ok(p.groups[0].mappings.every(m=>m.reference_candidate===null));
});
test("broader duplicate signals hold even if previous matcher missed one",()=>{
 const p=plan([item()],[{id:"b1",source_sha256:H2,extracted_data:{invoice_number:"INV123"}}]);
 assert.equal(p.counts.possible_existing,1);
});
test("ledger is authoritative for idempotent physical source retry and changed-source conflict",()=>{
 const ledger=[{source_sha256:H,source_ids:["jr1"],job_id:J}];
 assert.equal(plan([item()],[],[],[],ledger).counts.already_staged,1);
 assert.equal(plan([item("jr1",{},src(H2))],[],[],[],ledger).counts.identity_conflict,1);
 assert.equal(plan([item(),item("jr2")],[],[],[],ledger).counts.identity_conflict,1);
 assert.equal(plan([item()],[],[],[],[{...ledger[0],job_id:null}]).counts.identity_conflict,1);
});
test("currency alias normalization doesn't create semantic differences",()=>{
 const a=api();assert.equal(a.auditBridgeCurrency("Kč"),"czk");
 assert.equal(a.auditBridgeCurrency("€"),"eur");assert.equal(a.auditBridgeCurrency("LEI"),"ron");
 assert.equal(a.auditBridgeCompare(item().record,{currency:"EURO"}).currency,"agreement");
});
function requestFixture(over={}){
 const bytes=Buffer.from("%PDF-1.7"),hash=crypto.createHash("sha256").update(bytes).digest("hex");
 const f=new FormData();f.set("file",new Blob([bytes],{type:"application/pdf"}),"source.pdf");
 f.set("manifest",JSON.stringify(manifest([item("jr1",over,{...src(hash),bytes:bytes.length})])));
 f.set("batch_id",J);f.set("cutoff","2026-12-09");f.set("sha256",hash);
 return {req:new Request("https://test.invalid?mode=stage",{method:"POST",body:f}),hash};
}
test("stage verifies bytes and writes only through atomic RPC, metadata remains evidence",async()=>{
 const a=api(async(_p,method,table)=>method==="POST"&&table==="rpc/billy_audit_batch_stage"?{state:"queued",job_id:J}:[]);
 const {req,hash}=requestFixture();
 const res=await a.auditBridgeBatch(req,org,"stage");
 assert.equal(res.status,202);assert.equal((await res.json()).job_id,J);
 const write=a.calls.filter(c=>c[1]==="POST");assert.equal(write.length,1);assert.equal(write[0][2],"rpc/billy_audit_batch_stage");assert.equal(write[0][4].p_hash,hash);
 assert.equal(write[0][4].p_records[0].invoice_number,"INV123");
 for(const c of a.calls.filter(c=>c[1]==="GET"))assert.equal(c[3].organization_id,"eq.org1");
});
test("stage blocks pending family, no mutation",async()=>{
 const a=api();const {req}=requestFixture({status:"pending"});
 assert.equal((await a.auditBridgeBatch(req,org,"stage")).status,409);
 assert.ok(a.calls.every(c=>c[1]==="GET"));
});
test("stage checks live duplicate candidates at time of upload",async()=>{
 const {req,hash}=requestFixture();const a=api(async(_p,_m,t)=>t==="billy_intake_jobs"?[{id:J,source_sha256:hash,status:"running"}]:[]);
 assert.equal((await a.auditBridgeBatch(req,org,"stage")).status,409);assert.ok(a.calls.every(c=>c[1]==="GET"));
});
test("retry of already staged source returns recorded job without write",async()=>{
 const {req,hash}=requestFixture();const a=api(async(_p,_m,t)=>t==="billy_audit_sources"?[{source_sha256:hash,source_ids:["jr1"],job_id:J}]:[]);
 const res=await a.auditBridgeBatch(req,org,"stage");assert.equal(res.status,200);assert.equal((await res.json()).state,"already_staged");
 assert.ok(a.calls.every(c=>c[1]==="GET"));
});
test("modified bytes rejected before database access; non-reviewer denied",async()=>{
 const a=api(),{req}=requestFixture();
 const form=await req.formData();form.set("file",new Blob(["%PDF-2.0"],{type:"application/pdf"}),"source.pdf");
 const changed=new Request("https://test.invalid",{method:"POST",body:form});
 assert.equal((await a.auditBridgeBatch(changed,org,"stage")).status,409);assert.equal(a.calls.length,0);
 assert.equal((await a.auditBridgeBatch(requestFixture().req,{...org,role:"operator"},"stage")).status,403);
 assert.equal(a.calls.length,0);
});
test("plan is strictly read-only and tenant scoped, never authorizes approval",async()=>{
 const a=api(),req=new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({manifest:manifest(),cutoff:"2026-12-09"})});
 const res=await a.auditBridgeBatch(req,org,"plan"),body=await res.json();
 assert.equal(res.status,200);assert.equal(body.batch_plan.counts.new_candidate,1);assert.equal(body.uploads_authorized,false);
 assert.equal(a.calls.length,5);assert.ok(a.calls.every(c=>c[1]==="GET"&&c[3].organization_id==="eq.org1"));
});
test("DOM bridge handles separate browser worlds, challenge, heartbeat and authorized source",async()=>{
 const code=fs.readFileSync(require("node:path").join(__dirname,"../tools/jetread-audit-bridge.user.js"),"utf8");
 const channel=J,request="abcdef12-1234-1234-1234-123456789abc",origin="https://billy-dpi.pages.dev";
 const key="billy-audit-v3:"+channel+":",memory=new Map(),posts=[];
 class Node{
   constructor(){this.dataset={};this.children=[];this.handlers={};this.value="";}
   append(...children){this.children.push(...children);}
   addEventListener(type,fn){this.handlers[type]=fn;}
   dispatchEvent(ev){return this.handlers[ev.type]?.(ev);}
 }
 const document={documentElement:new Node(),createElement:()=>new Node()};
 const window={};window.top=window.self=window;
 memory.set(key+"manifest",{expires:Date.now()+60000,manifest:manifest()});
 memory.set(key+"heartbeat",{expires:Date.now()+60000});
 const context=vm.createContext({window,document,Event,location:{origin,search:"?audit_bridge="+channel},URLSearchParams,Date,setTimeout,Uint8Array,atob,btoa,
 GM_getValue:(k,d)=>memory.get(k)??d,GM_deleteValue:k=>memory.delete(k),GM_listValues:()=>[...memory.keys()],
 GM_setValue:(k,v)=>{memory.set(k,v);if(k.endsWith(":request"))memory.set(key+"reply",{request_id:v.request_id,expires:Date.now()+10000,mime:"application/pdf",data:btoa("%PDF-1.7")});}});
 vm.runInContext(code,context);
 const bus=document.documentElement.children[0], [response,input]=bus.children;
 bus.addEventListener("billy-audit-reply-v3",()=>posts.push(JSON.parse(response.value)));
 const base={protocol:"billy-audit-mailbox/3",channel,request_id:request};
 const send=async data=>{input.value=JSON.stringify(data);await bus.dispatchEvent(new Event("billy-audit-request-v3"));};
 await send({...base,channel:"wrong",kind:"get-manifest"});assert.equal(posts.length,0);
 await send({...base,kind:"get-manifest"});assert.equal(posts[0].kind,"manifest");
 await send({...base,kind:"get-source",source_id:"foreign",sha256:H});assert.equal(posts[1].kind,"error");
 await send({...base,kind:"get-source",source_id:"jr1",sha256:H});assert.equal(posts[2].kind,"source");assert.equal(Buffer.from(posts[2].data,"base64").toString(),"%PDF-1.7");
 assert.equal(memory.has(key+"reply"),false);assert.equal(memory.has(key+"request"),false);
 memory.delete(key+"heartbeat");await send({...base,kind:"get-manifest"});assert.match(posts[3].message,/not responding/);
});
test("batch control checks authorization, batch identity and explicit cleanup token",async()=>{
 const a=api(async()=>({state:"active",batch_id:J}));
 const req=(data)=>new Request("https://test.invalid?mode=control",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({month:"2026-12",cutoff:"2026-12-09",...data})});
 assert.equal((await a.auditBridgeControl(req({action:"rollback",batch_id:J}),org)).status,400);
 assert.equal((await a.auditBridgeControl(req({action:"pause",batch_id:J}),{...org,role:"operator"})).status,403);
 assert.equal(a.calls.length,0);
 assert.equal((await a.auditBridgeControl(req({action:"rollback",batch_id:J,preview_token:H}),org)).status,200);
 assert.equal(a.calls[0][2],"rpc/billy_audit_batch_control");assert.equal(a.calls[0][4].p_org,"org1");
 assert.equal(a.calls[0][4].p_token,H);
});
const fuel=(id="fuel1",over={},source=src())=>item(id,{category:"fuel",applied_profile:"Fueling",amount:null,currency:null,registration:"YR-WHO",airport_icao:"LOWW",invoice_number:"REL123456",...over},source);
test("reviewed singleton fuel release can be identified without a monetary total",()=>{
 const p=plan([fuel()]);assert.equal(p.counts.new_candidate,1);assert.equal(p.groups[0].fuel_identity,true);
 for(const over of [{amount:50},{currency:"EUR"},{amount:"bad"},{applied_profile:"Invoice"},{registration:null},{airport_icao:"VIE"},{invoice_number:"11"},{status:"pending"},{service_date:"2026-12-19"},{document_date:"2026-12-09"}]){
   assert.equal(plan([fuel("f",over)]).counts.hold,1);
 }
});
test("fuel reference collisions block both sources and existing native or reviewed reference variants",()=>{
 for(const ref of ["REL123456","123456"]){
   const p=plan([fuel(),fuel("f2",{invoice_number:ref},src(H2))]);
   assert.equal(p.counts.hold,2);assert.ok(p.groups.every(g=>g.reasons.includes("fuel_reference_collision")));
   for(const stage of ["extracted_data","reviewed_data"]){
     const x=plan([fuel()], [{id:"existing",source_sha256:H2,[stage]:{release_number:ref}}]);
     assert.notEqual(x.groups[0].disposition,"new_candidate");assert.ok(x.groups[0].reasons.includes("fuel_reference_collision"));
   }
 }
});
test("fuel exception does not apply to a nested family or cutoff overlap",()=>{
 assert.equal(plan([fuel(),item("extra")]).counts.hold,1);
 assert.equal(plan([fuel("f",{document_date:"2026-12-09",service_date:"2026-12-09"})]).counts.hold,1);
});
