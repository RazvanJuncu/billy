const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
const backend=fs.readFileSync(require("node:path").join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const helper=backend.slice(backend.indexOf("/* AUDIT_BRIDGE_START"),backend.indexOf("/* AUDIT_BRIDGE_END"));
const H="a".repeat(64),H2="b".repeat(64),J="12345678-1234-1234-1234-123456789abc",J2="12345678-1234-1234-1234-123456789abd";
const src=(id,over={},hash=H)=>({record:{id,document_date:"2026-12-20",vendor:"Example Company",invoice_number:"INV123",amount:40,currency:"EUR",status:"reviewed",record_kind:"line_item",...over},source:{state:"retrieved",sha256:hash,bytes:8,mime:"application/pdf"}});
const manifest=records=>({schema:"billy-audit-bridge/1",month:"2026-12",records});
const record=(id,over={},hash=H)=>({id,state:"extracted",document_type:"invoice",source_sha256:hash,extracted_data:{supplier_name:"Example Company",invoice_number:"INV123",issue_date:"2026-12-20",grand_total:"40.00",currency:"EUR",...over},review_metadata:{classification:{profile:"generic_invoice"}}});
function api(over={}){
 const ctx=vm.createContext({Response,Request,TextDecoder,TextEncoder,Blob,File,Date,console,Uint8Array,atob,btoa,AbortSignal,
 INTAKE_UUID:/^[0-9a-f-]{36}$/,canReviewIntake:p=>["owner","reviewer"].includes(p.role),intakeEnabled:async()=>true,MAX_BYTES:10485760,
 MODEL:"test-model",providerKey:()=>"test-key",b64:bytes=>Buffer.from(bytes).toString("base64"),
 sha256:async bytes=>crypto.createHash("sha256").update(bytes).digest("hex"),
 json:(v,status=200)=>Response.json(v,{status}),error:(detail,status)=>Response.json({detail},{status}),database:async()=>[],...over});
 vm.runInContext(helper+"\nthis.api={auditBridgeManifest,auditBridgeBatchPlan,auditEngineering,auditPipelineOrder,auditPipelineControl,auditPipelineStage,auditBlindCompare,auditBlindRead};",ctx);return ctx.api;
}
const plan=(a,m,rs,js=[],bg=[],ledger=[])=>a.auditBridgeBatchPlan(a.auditBridgeManifest(m),rs,js,bg,ledger,"2026-12-09");
function eng(m,rs,js=[],bg=[],l=[]){const a=api();return a.auditEngineering(a.auditBridgeManifest(m),plan(a,m,rs,js,bg,l),rs,js,bg,l);}
test("shared source maps distinct papers by mutually unique native evidence, never by order",()=>{
 const m=manifest([src("invoice"),src("payment",{record_kind:"payment",invoice_number:"PAY456"})]);
 const first=record(J),second=record(J2,{invoice_number:"PAY456"});second.review_metadata.classification.profile="payment_slip";
 // Shared receipt amount/vendor/date alone cannot disambiguate; use distinct amounts.
 m.records[1].record.amount=42;second.extracted_data.grand_total="42.00";
 const r=eng(m,[second,first]);assert.equal(r.matches.length,2);
 assert.equal(r.matches.find(x=>x.source_id==="invoice").record_id,J);
 assert.equal(r.matches.find(x=>x.source_id==="payment").record_id,J2);
});
test("identical metadata in multi-paper family stays ambiguous instead of opportunistic assignment",()=>{
 const r=eng(manifest([src("one"),src("two")]),[record(J),record(J2)]);
 assert.equal(r.matches.length,0);assert.ok(r.issues.some(x=>x.code==="family:ambiguous_mapping"));
});
test("missing and extra logical docs are highlighted, not force matched",()=>{
 const r=eng(manifest([src("one"),src("two",{invoice_number:"OTHER",amount:5})]),[record(J)]);
 assert.ok(r.issues.some(x=>x.code==="family:logical_count_mismatch"));assert.equal(r.matches.length,1);
});
test("processing families do not generate premature missing-record issues",()=>{
 const r=eng(manifest([src("one"),src("two")]),[],[{id:J,source_sha256:H,status:"queued"}]);
 assert.equal(r.families[0].state,"processing");assert.ok(!r.issues.some(x=>x.code==="family:logical_count_mismatch"));
});
test("Billy-only VAT is not a missing benchmark; evidence gap only when printed totals suggest it",()=>{
 const m=manifest([src("one")]);let r=eng(m,[record(J,{vat_total:"8",subtotal:"32",supplier_tax_id:"EXAMPLE"})]);
 assert.ok(!r.issues.some(x=>x.code.includes("vat")));
 r=eng(m,[record(J,{subtotal:"32",vat_total:null})]);
 assert.ok(r.issues.some(x=>x.code==="internal:vat_evidence_gap"));
 assert.ok(r.matches[0].targets.includes("vat_total"));
});
test("context differences are not considered printed field targets, confirmed context resolves gaps",()=>{
 const m=manifest([src("one",{flight_number:"MYJ123"})]);let b=record(J);let r=eng(m,[b]);
 assert.ok(r.issues.some(x=>x.code==="context:billy_missing:flight_number"));assert.ok(!r.matches[0].targets.includes("flight_number"));
 b.review_metadata.flight_context={flight_number:"MYJ123"};
 r=eng(m,[b]);assert.ok(!r.issues.some(x=>x.code.includes("flight_number")));
});
test("same record overlapping two source families is not compared twice",()=>{
 const m=manifest([src("one"),src("two",{},H2)]);
 const b=record(J,{},H2),root={id:J2,source_sha256:H,status:"split"};
 const j={id:J,source_sha256:H2,batch_id:J2,status:"ready"};
 const r=eng(m,[b],[root,j]);assert.equal(r.matches.length,0);assert.ok(r.issues.some(x=>x.code==="family:overlapping_source_identity"));
});
test("paid-reading eligibility requires migrated ledger and ready logical job",()=>{
 const m=manifest([src("one",{amount:50})]),r=record(J);
 assert.equal(eng(m,[r]).matches[0].verification_eligible,false);
 const x=eng(m,[r],[{id:J,source_sha256:H,status:"ready"}],[],[{source_sha256:H,source_ids:["one"],job_id:J,migration_batch_id:J2}]);
 assert.equal(x.matches[0].verification_eligible,true);
});
test("blind AI request includes target names but not benchmark or native values; suggests only corroborated correction",async()=>{
 let prompt;
 const a=api({fetch:async(_url,opts)=>{
   const body=JSON.parse(opts.body);prompt=body.contents[0].parts[0].text;
   return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({readings:[{field:"amount",value:"987.65",clarity:"clear"},{field:"card_last4",value:"1234567890123456",clarity:"clear"}]})}]}}],usageMetadata:{totalTokenCount:111}});
 }});
 const r=await a.auditBlindRead(new Uint8Array([1,2]),"image/jpeg",["amount","card_last4"],{amount:987.65},{grand_total:"654.32"});
 assert.ok(!prompt.includes("987.65")&&!prompt.includes("654.32"));
 assert.equal(r.readings[0].matches_jetread,true);assert.equal(r.readings[0].matches_billy,false);
 assert.equal(r.readings[1].value,null);assert.equal(r.correction_candidates.length,1);
});
test("pipeline endpoint denies non-reviewers before DB; invalid lease never reaches RPC",async()=>{
 const calls=[];const a=api({database:async(...x)=>{calls.push(x);return {state:"configured"};}});
 const req=d=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)});
 assert.equal((await a.auditPipelineControl(req({action:"status",batch_id:J}),{role:"operator"})).status,403);
 assert.equal((await a.auditPipelineControl(req({action:"fail",batch_id:J,sha256:H}),{role:"reviewer"})).status,400);
 assert.equal(calls.length,0);
});
test("pipeline order chooses one photo, shared source and PDF; no holds",()=>{
 const a=api(),m=manifest([src("one",{},H),src("two",{},H2),src("three",{},"c".repeat(64)),src("four",{status:"pending"},"d".repeat(64))]);
 m.records[0].source.mime="image/jpeg";m.records.push(src("nested",{invoice_number:"PAY456"},H2));
 const rows=a.auditPipelineOrder(plan(a,m,[]));
 assert.equal(rows.length,3);assert.equal(rows[0].source_id,"one");assert.equal(rows[1].sha256,H2);
});
test("approved reviewed payment relationships are compared, never automatically linked",()=>{
 const a=api(),m=manifest([src("invoice"),src("payment",{record_kind:"payment",pays_document_id:"invoice",invoice_number:"PAY456",amount:42},H2)]);
 const one=record(J),two=record(J2,{invoice_number:"PAY456",grand_total:"42"},H2);one.state=two.state="approved";two.review_metadata.classification.profile="payment_slip";
 const p=plan(a,m,[one,two]);
 let r=a.auditEngineering(a.auditBridgeManifest(m),p,[one,two],[],[],[],[]);
 assert.ok(r.issues.some(x=>x.code==="pair:approved_link_missing"));
 r=a.auditEngineering(a.auditBridgeManifest(m),p,[one,two],[],[],[],[{payment_document_id:J2,expense_document_id:J,revoked_at:null}]);
 assert.ok(!r.issues.some(x=>x.code==="pair:approved_link_missing"));
});
test("complete one-to-one metadata support triages but never authorizes transformed duplicate skip or upload",()=>{
 const a=api(),m=manifest([src("one")]),b=record(J,{},H2),p=plan(a,m,[b]);
 const r=a.auditEngineering(a.auditBridgeManifest(m),p,[b],[],[],[]);
 assert.equal(p.groups[0].disposition,"possible_existing");assert.equal(r.matches.length,0);
 assert.ok(r.issues.some(x=>x.code==="identity:strong_metadata_candidate"));
 const multi=manifest([src("one"),src("two",{},"c".repeat(64))]),p2=plan(a,multi,[b]);
 const r2=a.auditEngineering(a.auditBridgeManifest(multi),p2,[b],[],[],[]);
 assert.ok(!r2.issues.some(x=>x.code==="identity:strong_metadata_candidate"));
});
