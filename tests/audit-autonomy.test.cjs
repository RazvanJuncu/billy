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
 ISO_CURRENCIES:new Set(["EUR","RON","USD","DKK","RSD","CZK","CHF","PLN","TRY"]),MODEL:"test-model",providerKey:()=>"test-key",b64:bytes=>Buffer.from(bytes).toString("base64"),
 sha256:async bytes=>crypto.createHash("sha256").update(bytes).digest("hex"),
 json:(v,status=200)=>Response.json(v,{status}),error:(detail,status)=>Response.json({detail},{status}),database:async()=>[],...over});
 vm.runInContext(backend.slice(backend.indexOf("function financialTransactionStatus("),backend.indexOf("function financialCardLast4("))+helper+"\nthis.api={auditReviewedSourceDecision,auditSourceReviewTicketIdentity,auditSourceReviewTicketAllocation,auditSourceReviewWorklist,auditSourceReviewAmount,auditSourceReviewCurrency,auditSourceReviewMoney,auditBridgeAmount,auditFinanceCurrency,auditBridgeManifest,auditBridgeBatchPlan,auditEngineering,auditPipelineOrder,auditPipelineControl,auditPipelineStage,auditBlindCompare,auditBlindRead,auditBlindEvidenceParts,auditFinanceReconciliation,auditFinanceManifestDelta,auditManifestContinuation,auditFinanceOperation,auditFinanceMoney,auditBridgeCache,auditApprovalPlan,auditApprovalCurrentReadings,auditBulkReconciliation,auditBulkRepairCandidate,auditBulkSettled,financialTransactionStatus};",ctx);return ctx.api;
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

function linkedCanary(paymentOver={},billOver={},posOver={}){
 const m=manifest([src("bill",{invoice_number:"BILL-001",amount:301.50}),
   src("payment",{record_kind:"payment",invoice_number:"POS-001",amount:301.50,card_last4:"1234",
     pays_state:"confirmed",pays_document_id:"bill",pays_document_ids:["bill"],...paymentOver})]);
 const bill=record(J,{invoice_number:null,grand_total:"301,50",...billOver});
 bill.review_metadata.classification.profile="catering_bill";
 const pos=record(J2,{invoice_number:null,grand_total:"301,50",card_last4:"5678",...posOver},H2);
 pos.review_metadata.classification.profile="payment_slip";
 const jobs=[{id:J,source_sha256:H,status:"ready"},{id:J2,source_sha256:H2,nested_parent_id:J,status:"ready"}];
 const ledger=[{source_sha256:H,source_ids:["bill","payment"],job_id:J,migration_batch_id:J2}];
 return {m,bill,pos,jobs,ledger};
}
test("confirmed nested linked pair with identical vendor, date and amount resolves by role without using disputed fields",()=>{
 const {m,bill,pos,jobs,ledger}=linkedCanary();
 for(const records of [[bill,pos],[pos,bill]]){
   const r=eng(m,records,jobs,[],ledger);
   assert.equal(r.matches.length,2);
   assert.ok(!r.issues.some(x=>x.code==="family:ambiguous_mapping"));
   const e=r.matches.find(x=>x.source_id==="bill"),p=r.matches.find(x=>x.source_id==="payment");
   assert.equal(e.record_id,J);assert.equal(p.record_id,J2);
   assert.equal(e.basis,"linked_expense_payment_roles");assert.equal(p.basis,e.basis);
   assert.equal(e.blind_document_role,"expense_document");assert.equal(p.blind_document_role,"payment_slip");
   assert.ok(e.targets.includes("reference")&&p.targets.includes("card_last4"));
   assert.ok(e.verification_eligible&&p.verification_eligible);
 }
});
test("role fallback abstains for unconfirmed, missing, or multiple payment relations",()=>{
 for(const mod of [{pays_state:"possible"},{pays_document_id:null,pays_document_ids:[]},
   {pays_document_ids:["bill","unknown"]}]){
   const {m,bill,pos,jobs,ledger}=linkedCanary(mod);
   assert.ok(eng(m,[bill,pos],jobs,[],ledger).issues.some(x=>x.code==="family:ambiguous_mapping"));
 }
});
test("role fallback requires full supporting evidence on both papers",()=>{
 for(const delta of [{supplier_name:"Unrelated vendor"},{grand_total:"301,51"},{issue_date:"2026-12-19"},{currency:"USD"}]){
   const {m,bill,pos,jobs,ledger}=linkedCanary({},delta);
   assert.ok(!eng(m,[bill,pos],jobs,[],ledger).matches.some(x=>x.basis==="linked_expense_payment_roles"));
 }
});
test("role fallback cannot override a rival printed reference",()=>{
 const {m,bill,pos,jobs,ledger}=linkedCanary({}, {}, {transaction_reference:"BILL-001"});
 assert.ok(!eng(m,[bill,pos],jobs,[],ledger).matches.some(x=>x.basis==="linked_expense_payment_roles"));
});
test("standalone POS, unknown profile, and extra papers remain protected",()=>{
 for(const type of ["standalone","unknown","extra"]){
   const {m,bill,pos,jobs,ledger}=linkedCanary(),records=[bill,pos];
   if(type==="standalone")pos.review_metadata.financial_treatment={kind:"standalone_expense"};
   if(type==="unknown")bill.review_metadata.classification.profile="unknown";
   if(type==="extra"){
     const id="12345678-1234-1234-1234-123456789abe",hash="c".repeat(64);
     records.push(record(id,{invoice_number:null,grand_total:"301,50"},hash));
     jobs.push({id,source_sha256:hash,nested_parent_id:J,status:"ready"});
   }
   assert.ok(!eng(m,records,jobs,[],ledger).matches.some(x=>x.basis==="linked_expense_payment_roles"));
 }
});
test("blind read role directs attention without sharing native or benchmark values; old cache identity is unchanged",async()=>{
 let prompt;
 const a=api({fetch:async(_url,opts)=>{
   prompt=JSON.parse(opts.body).contents[0].parts[0].text;
   return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({readings:[]})}]}}]});
 }});
 const row={source_sha256:H,extracted_data:{card_last4:"5678"}},jet={card_last4:"1234"},match={targets:["card_last4"]};
 assert.equal(JSON.stringify(a.auditBlindEvidenceParts(row,jet,match)),JSON.stringify(["0.4.0",H,row.extracted_data,jet,match.targets]));
 assert.notEqual(JSON.stringify(a.auditBlindEvidenceParts(row,jet,{...match,blind_document_role:"payment_slip"})),JSON.stringify(a.auditBlindEvidenceParts(row,jet,match)));
 await a.auditBlindRead(new Uint8Array([1]),"image/jpeg",match.targets,jet,row.extracted_data,"payment_slip");
 assert.ok(prompt.includes("card payment slip only"));assert.ok(!prompt.includes("5678")&&!prompt.includes("1234"));
 await a.auditBlindRead(new Uint8Array([1]),"image/jpeg",["reference"],{invoice_number:"JET-REF"},{invoice_number:"BILLY-REF"},"expense_document");
 assert.ok(prompt.includes("ignore any separate card payment slip"));assert.ok(!prompt.includes("JET-REF")&&!prompt.includes("BILLY-REF"));
});
function finance(m,rs,links=[],legs=[],approved=[],work=[]){
 const a=api(),p=plan(a,m,rs),e=a.auditEngineering(a.auditBridgeManifest(m),p,rs,[],[],[],links);
 return a.auditFinanceReconciliation(a.auditBridgeManifest(m),p,e,rs,links,work,legs,approved);
}
test("financial audit preserves signed amounts and rejects contradictions",()=>{
 const a=api();
 assert.equal(a.auditFinanceMoney({grand_total:"-40.20",currency:"EUR"}).amount_minor,-4020);
 assert.equal(a.auditFinanceMoney({grand_total:"40",payment_amount:"-40",currency:"EUR"}).amount_status,"conflicting_amounts");
 assert.equal(a.auditFinanceMoney({grand_total:"40",payment_amount:"1,234",currency:"EUR"}).amount_status,"unparseable_amount");
 assert.equal(a.auditFinanceMoney({grand_total:"40",currency:"invalid"}).currency,null);
});
test("metadata-only identity never contributes to comparable expense totals",()=>{
 const m=manifest([src("one")]),b=record(J,{},H2),r=finance(m,[b]);
 assert.equal(r.rows[0].identity_status,"metadata_supported_review");
 assert.equal(r.reference_expense_money[0].reference_minor,4000);
 assert.equal(r.reference_expense_money[0].comparable_count,0);
 assert.equal(r.reference_expense_money[0].noncomparable_reference_minor,4000);
 const m2=manifest([src("one"),src("two",{},"c".repeat(64))]);
 assert.ok(finance(m2,[b]).rows.every(x=>x.identity_status!=="metadata_supported_review"));
});
test("financial audit uses canonical approved ledger and keeps payments, fuel and currencies separate",()=>{
 const m=manifest([src("one",{category:"hotel"}),src("pay",{record_kind:"payment",amount:40},H2),src("fuel",{category:"fuel",applied_profile:"fueling",amount:null,currency:null},"c".repeat(64)),src("ron",{currency:"RON",amount:40},"d".repeat(64))]);
 const b=record(J),pay=record(J2,{},H2),fuel=record("3",{},"c".repeat(64)),ron=record("4",{currency:"RON"},"d".repeat(64));
 b.state="approved";b.reviewed_data=b.extracted_data;
 pay.review_metadata.classification.profile="payment_slip";fuel.review_metadata.classification.profile="fuel_release";
 const r=finance(m,[b,pay,fuel,ron],[],[],[{id:J,date:"2026-12-20",currency:"EUR",amount_minor:3900}]);
 assert.equal(r.rows.find(x=>x.source_id==="one").financial_status,"amount_difference");
 assert.equal(r.rows.find(x=>x.source_id==="fuel").reference_role,"nonmonetary_fuel");
 assert.equal(r.reference_expense_money.length,2);
 assert.equal(r.reference_expense_money.find(x=>x.currency==="EUR").reference_minor,4000);
 assert.equal(r.reference_expense_money.find(x=>x.currency==="EUR").comparable_delta_minor,-100);
 assert.equal(r.payment_evidence_money[0].reference_minor,4000);
 assert.equal(r.approved_ledger.dated_month[0].amount_minor,3900);
});
test("currency mismatch is excluded from comparable amounts; standalone payment slip is an expense",()=>{
 const m=manifest([src("one")]),b=record(J,{currency:"USD"});
 b.review_metadata.classification.profile="payment_slip";b.review_metadata.financial_treatment={kind:"standalone_expense"};
 const r=finance(m,[b]);
 assert.equal(r.rows[0].billy_role,"expense");
 assert.equal(r.rows[0].financial_status,"currency_difference");
 assert.equal(r.reference_expense_money[0].comparable_count,0);
});
test("registry requires completed station-local service date; conflicts and multiple legs remain visible",()=>{
 const a=api(),r=src("one",{registration:"YR-WHO",flight_number:"MYJ802",airport_icao:"LOWW",service_date:"2026-12-20"}).record;
 const leg={id:"leg",aircraft:"YR-WHO",number:"MYJ802",mission:"2802",status:"COMPLETED",arrival:{airport:"LOWW",local:{day:"2026-12-20"}}};
 let x=a.auditFinanceOperation(r,record(J),[leg]);assert.equal(x.status,"unique_registry_leg");
 assert.equal(a.auditFinanceOperation({...r,service_date:null},null,[leg]).status,"insufficient_reference_context");
 assert.equal(a.auditFinanceOperation(r,null,[{...leg,status:"SCHEDULED"}]).status,"no_completed_registry_match");
 assert.equal(a.auditFinanceOperation(r,null,[leg,{...leg,id:"leg2"}]).status,"multiple_legs_one_mission");
 assert.equal(a.auditFinanceOperation(r,record(J,{aircraft_registration:"YR-NKA"}),[leg]).status,"context_conflict");
});
test("fresh snapshot comparison detects metadata, bytes and missing rows without authorization",()=>{
 const a=api(),old=manifest([src("one"),src("two"),src("three")]);
 const next=manifest([src("one",{amount:41}),src("two",{},H2),src("four")]);
 const d=a.auditFinanceManifestDelta(old,next);
 assert.equal(d.counts.metadata_changed,1);assert.equal(d.counts.source_changed,1);
 assert.equal(d.counts.absent_from_new_snapshot,1);assert.equal(d.counts.new_logical_source,1);
 assert.equal(d.uploads_authorized,false);
});
test("finance report endpoint reads organization-scoped inventory only, without AI or RPC",async()=>{
 const calls=[],m=api().auditBridgeManifest(manifest([src("one")])),b=record(J);
 const a=api({loadFlightShadowLegs:async()=>[],financialOperations:()=>({ledger:[],records_truncated:false}),fetch:()=>{throw Error("paid request");},
  database:async(_p,method,table,query)=>{assert.equal(method,"GET");assert.equal(query.organization_id,"eq.org");calls.push(table);
   return table==="billy_audit_pipelines"?[{manifest:m,manifest_sha256:H}]:table==="billy_audit_batches"?[{id:J,cutoff:"2026-12-09"}]:table==="document_records"?[b]:[];}});
 const request=new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"finance_report",batch_id:J})});
 const response=await a.auditPipelineControl(request,{role:"reviewer",organization_id:"org"});
 assert.equal(response.status,200);const out=await response.json();assert.equal(out.mode,"read_only");
 assert.equal(out.reconciliation.approvals_authorized,false);assert.equal(out.reconciliation.rows.length,1);assert.ok(calls.includes("billy_financial_links"));
});

function approvalFixture(){
 const a=api(),m=a.auditBridgeManifest(manifest([src("one",{category:"hotel"})]));
 const b=record(J);b.review_metadata.classification.expense_category="hotel";
 b.review_metadata.normalization={extracted:{values:{grand_total:40,currency:"EUR",issue_date:"2026-12-20"},fields:{grand_total:{status:"normalized"},currency:{status:"unchanged"},issue_date:{status:"unchanged"}}}};
 b.validation_warnings=[];
 const jobs=[{id:J,status:"ready",source_sha256:H}],ledger=[{source_sha256:H,source_ids:["one"],job_id:J,migration_batch_id:J2}],work=[{source_sha256:H,state:"staged",job_id:J}];
 return {a,m,b,jobs,ledger,work};
}
function approvalReplay({a,m,b,jobs,ledger,work},others=[],links=[],verified=[]){
 const records=[b,...others],p=a.auditBridgeBatchPlan(m,records,jobs,[],ledger,"2026-12-09"),eng=a.auditEngineering(m,p,records,jobs,[],ledger,links);
 const fin=a.auditFinanceReconciliation(m,p,eng,records,links,work,[]);
 return a.auditApprovalPlan(m,p,eng,fin,records,jobs,links,ledger,work,verified);
}
test("approval preview counts each pending record once; clean exact expense is a candidate, not an approval",()=>{
 const f=approvalFixture(),out=approvalReplay(f);
 assert.equal(out.pending_records,1);assert.equal(out.counts.canary_candidate,1);assert.equal(out.projected_expenses[0].amount_minor,4000);
 assert.equal(out.approvals_authorized,false);assert.equal(out.automatic_approval_enabled,false);assert.equal(out.candidates[0].approval_authorized,false);
 assert.equal(out.inventory_counts.confirmed_existing,1);assert.equal(f.b.state,"extracted");
});
test("operational service-date enrichment does not overwrite OCR or itself block a clean expense",()=>{
 const f=approvalFixture();f.m.records[0].record.service_date="2026-12-19";
 const out=approvalReplay(f);assert.equal(out.counts.canary_candidate,1);
 assert.ok(out.candidates[0].proposals.some(x=>x.field==="service_date"&&x.kind==="operational_context"&&!x.writes_authorized));
 assert.equal(f.b.extracted_data.service_date,undefined);
});
test("money discrepancy, untyped canonical money, changed source, and uncertain VAT all block",()=>{
 for(const change of [
  f=>f.b.extracted_data.grand_total="42",
  f=>delete f.b.review_metadata.normalization.extracted.values.grand_total,
  f=>f.b.source_sha256=H2,
  f=>f.b.review_metadata.normalization.extracted.fields["lines[0].vat_rate"]={status:"ambiguous",raw:"7",reason:"not explicit"},
  f=>f.b.validation_warnings=["Needs verification: vat_total — unreadable"],
  f=>f.jobs[0].status="needs_type",
  f=>f.ledger.length=0
 ]){
   const f=approvalFixture();change(f);const out=approvalReplay(f);assert.equal(out.counts.canary_candidate||0,0);
   assert.equal(out.projected_expenses.length,0);
 }
});
test("an unresolved same-vendor same-date expense blocks a duplicate; separate printed invoice reference can disambiguate",()=>{
 const f=approvalFixture(),other=record(J2,{},H2);other.state="approved";other.extracted_data.invoice_number=null;
 assert.ok(approvalReplay(f,[other]).candidates[0].blockers.some(x=>x.code==="finance:potential_duplicate"));
 other.extracted_data.invoice_number="DISTINCT-123";
 assert.equal(approvalReplay(f,[other]).counts.canary_candidate,1);
});
test("payment evidence and POS accounting roles are never posted as independent canary expenses",()=>{
 const f=approvalFixture();f.b.review_metadata.classification.profile="payment_slip";
 const out=approvalReplay(f);assert.equal(out.counts.canary_candidate||0,0);
 assert.ok(out.candidates[0].proposals.some(x=>x.field==="financial_treatment"&&x.value==="standalone_expense"));
 assert.equal(out.projected_expenses.length,0);
});
test("precutoff unmatched source is a review candidate, not a second migration authorization",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([src("one",{document_date:"2026-12-08"})])),p=a.auditBridgeBatchPlan(m,[],[],[],[],"2026-12-09"),eng=a.auditEngineering(m,p,[],[],[]),fin=a.auditFinanceReconciliation(m,p,eng,[],[],[],[]);
 const out=a.auditApprovalPlan(m,p,eng,fin,[],[],[],[],[]);
 assert.equal(out.second_migration_candidates.length,0);assert.equal(out.second_migration_review.length,1);assert.equal(out.approvals_authorized,false);
});
test("current verifier evidence key required; stale reading cannot become a repair proposal",async()=>{
 const f=approvalFixture();f.b.extracted_data.grand_total="42";const p=f.a.auditBridgeBatchPlan(f.m,[f.b],f.jobs,[],f.ledger,"2026-12-09"),eng=f.a.auditEngineering(f.m,p,[f.b],f.jobs,[],f.ledger);
 const match=eng.matches[0],parts=f.a.auditBlindEvidenceParts(f.b,f.m.records[0].record,match);
 const key=crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
 const history=[{record_id:J,source_id:"one",state:"complete",evidence_key:key,result:{readings:[{field:"amount",clarity:"clear",value:"40"}]}}];
 assert.equal((await f.a.auditApprovalCurrentReadings(history,eng,[f.b],f.m))[0].readings[0].matches_jetread,true);
 f.b.extracted_data.grand_total="43";
 assert.equal((await f.a.auditApprovalCurrentReadings(history,eng,[f.b],f.m)).length,0);
});
test("approval validation endpoint rechecks live scoped eligibility and passes no invented manual confirmations",async()=>{
 const f=approvalFixture();let validated=0;
 const a=api({loadFlightShadowLegs:async()=>[],financialOperations:()=>({ledger:[],records_truncated:false}),
  approve:async(req,p,internal)=>{
    const data=await req.json();assert.deepEqual(data.manual_confirmations,[]);assert.equal(data.extraction_id,J);
    assert.equal(internal.record_id,J);assert.equal(internal.money.amount_minor,4000);validated++;return Response.json({state:"validation_passed",approved:false,mode:"read_only"});
  },database:async(_p,method,table,q)=>{assert.equal(method,"GET");assert.equal(q.organization_id,"eq.org");
    return ({billy_audit_pipelines:[{manifest:f.m,manifest_sha256:H}],billy_audit_batches:[{id:J2,cutoff:"2026-12-09"}],document_records:[f.b],billy_intake_jobs:f.jobs,billy_audit_sources:f.ledger,billy_audit_work_items:f.work})[table]||[];}});
 const request=over=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"approval_validate",batch_id:J2,record_id:J,source_id:"one",manifest_sha256:H,...over})});
 const p={role:"reviewer",organization_id:"org"};
 assert.equal((await a.auditPipelineControl(request({manifest_sha256:H2}),p)).status,409);
 assert.equal((await a.auditPipelineControl(request({}),p)).status,200);assert.equal(validated,1);
 f.b.validation_warnings=["Needs verification: grand_total"];
 assert.equal((await a.auditPipelineControl(request({}),p)).status,409);assert.equal(validated,1);
});

test("canary commit requires explicit HQ confirmation, settled paused batch, current evidence digest and second revalidation",async()=>{
 const f=approvalFixture();let validated=0,committed=0,paused=false;
 const a=api({loadFlightShadowLegs:async()=>[],financialOperations:()=>({ledger:[],records_truncated:false}),
  approve:async(req,p,internal)=>{
    assert.deepEqual((await req.json()).manual_confirmations,[]);
    if(internal.commit){committed++;assert.equal(internal.batch_id,J2);assert.equal(internal.source_id,"one");return Response.json({status:"approved",mode:"assisted_canary",approved:true});}
    validated++;return Response.json({state:"validation_passed",approved:false,mode:"read_only"});
  },database:async(_p,method,table,q)=>{assert.equal(method,"GET");assert.equal(q.organization_id,"eq.org");
    return ({billy_audit_pipelines:[{manifest:f.m,manifest_sha256:H}],billy_audit_batches:[{id:J2,cutoff:"2026-12-09",paused}],document_records:[f.b],billy_intake_jobs:f.jobs,billy_audit_sources:f.ledger,billy_audit_work_items:f.work})[table]||[];}});
 const request=over=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"approval_validate",batch_id:J2,record_id:J,source_id:"one",manifest_sha256:H,...over})});
 const p={role:"reviewer",organization_id:"org",user_id:"reviewer1"};
 const dry=await (await a.auditPipelineControl(request({}),p)).json();assert.ok(/^[a-f0-9]{64}$/.test(dry.evidence_key));assert.equal(validated,1);
 const commit={action:"approval_canary",confirmed:true,evidence_key:dry.evidence_key};
 assert.equal((await a.auditPipelineControl(request(commit),p)).status,409);
 paused=true;
 assert.equal((await a.auditPipelineControl(request({...commit,confirmed:false}),p)).status,400);
 assert.equal((await a.auditPipelineControl(request({...commit,evidence_key:H2}),p)).status,409);
 assert.equal((await a.auditPipelineControl(request(commit),{...p,user_id:"different-reviewer"})).status,409);
 f.jobs.push({id:J2,status:"queued",source_sha256:H2});
 assert.equal((await a.auditPipelineControl(request(commit),p)).status,409);
 f.jobs.pop();assert.equal(committed,0);
 assert.equal((await a.auditPipelineControl(request(commit),p)).status,200);assert.equal(committed,1);
 f.b.state="approved";assert.equal((await a.auditPipelineControl(request(commit),p)).status,409);assert.equal(committed,1);
});

test("hotel settlement offsets require independent charge sum and native paid evidence",()=>{
 const a=api(),d={grand_total:"55.44",payment_amount:"-55.44",currency:"EUR",transaction_status:"paid",payment_evidence:"PAID",lines:[{gross_amount:"50.00",description:"Room"},{gross_amount:"5.44",description:"Tax"},{gross_amount:"-55.44",description:"Visa"}]};
 const r=a.auditFinanceMoney(d,"hotel_bill");assert.equal(r.amount_minor,5544);assert.equal(r.settlement_offset.payment_offset_minor,-5544);assert.deepEqual([...r.observed_amounts],[5544,-5544]);
 for(const x of [{...d,transaction_status:"refunded"},{...d,transaction_type:"refund"},{...d,payment_evidence:"unverified"},{...d,payment_evidence:"NOT PAID"},{...d,lines:[{gross_amount:"55.44",description:"Room"},{gross_amount:"-55.44",description:"Discount"}]},{...d,lines:[{gross_amount:"55.43",description:"Room"}]}]){
   assert.equal(a.auditFinanceMoney(x,"hotel_bill").amount_status,"conflicting_amounts");
 }
 assert.equal(a.auditFinanceMoney(d,"generic_invoice").amount_status,"conflicting_amounts");
});
test("registry resolves deterministic IATA equivalence and explicit MYJ variants, not different flights",()=>{
 const a=api({BillyAirportIntelligence:{resolve:v=>v==="BBU"||v==="LRBS"?{status:"resolved",airport:{icao:"LRBS"}}:{status:"unresolved"}}});
 const r=src("one",{registration:"YR-WHO",flight_number:"MYJ802",airport_icao:"LRBS",service_date:"2026-12-20"}).record;
 const leg={id:"leg",aircraft:"YR-WHO",number:"MYJ0802",mission:"2802",status:"COMPLETED",arrival:{airport:"LRBS",local:{day:"2026-12-20"}}};
 let b=record(J,{airport_icao:"BBU",flight_number:"GAS MYJ0802"});
 let x=a.auditFinanceOperation(r,b,[leg]);assert.equal(x.status,"unique_registry_leg");assert.equal(x.raw_observed.airport_icao[0],"BBU");
 b.extracted_data.flight_number="MYJ802A";assert.equal(a.auditFinanceOperation(r,b,[leg]).status,"context_conflict");
 b.extracted_data.flight_number="MYJ802";b.extracted_data.airport_icao="XXX";assert.equal(a.auditFinanceOperation(r,b,[leg]).status,"context_conflict");
});
test("precutoff review does not mistake missing native dates for proof of absence",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([src("one",{document_date:"2026-12-08",invoice_number:"REF123"})]));
 const b=record(J,{issue_date:null,invoice_number:null},H2),cache=a.auditBridgeCache();
 const p=a.auditBridgeBatchPlan(m,[b],[],[],[],"2026-12-09",null,cache);
 const e=a.auditEngineering(m,p,[b],[],[],[]),f=a.auditFinanceReconciliation(m,p,e,[b],[],[],[]);
 const r=a.auditApprovalPlan(m,p,e,f,[b],[],[],[],[]);
 assert.equal(r.overlap_review.duplicate_review_count,1);assert.equal(r.overlap_review.candidate_count,0);
 assert.ok(r.overlap_review.candidates[0].evidence[0].signals.includes("vendor_and_money_even_if_date_missing"));
 assert.equal(r.overlap_review.candidates[0].uploads_authorized,false);
 const p2=a.auditBridgeBatchPlan(m,[],[],[],[],"2026-12-09"),e2=a.auditEngineering(m,p2,[],[],[],[]),f2=a.auditFinanceReconciliation(m,p2,e2,[],[],[],[]);
 const r2=a.auditApprovalPlan(m,p2,e2,f2,[],[],[],[],[]);
 assert.equal(r2.overlap_review.candidate_count,1);assert.equal(r2.overlap_review.candidates[0].uploads_authorized,false);assert.equal(r2.second_migration_candidates.length,0);
});

test("reviewed overlap continuation only offers screened families, requires explicit confirmation, and recomputes at extension",async()=>{
 const m=manifest([src("missing",{document_date:"2026-12-08",invoice_number:"EARLY123"},H),src("duplicate",{document_date:"2026-12-08",invoice_number:"EARLY456",amount:42},H2)]);
 const b=record(J,{grand_total:"42",issue_date:null,invoice_number:null},"c".repeat(64));
 const records=[b];let calls=0;
 const a=api({database:async(_p,method,table,q,body)=>{
   if(table==="rpc/billy_audit_overlap_inventory")return {state:"inventory",token:H};
   if(table==="rpc/billy_audit_overlap_continuation"){calls++;assert.equal(body.p_inventory,H);assert.deepEqual([...body.p_groups.map(x=>x.source_id)],calls===1?["missing"]:[]);return {state:body.p_action,groups:body.p_groups,snapshot:H2};}
   return ({billy_audit_pipelines:[{manifest:m}],billy_audit_batches:[{id:J2,cutoff:"2026-12-09",paused:true,bulk_enabled:true}],document_records:records})[table]||[];
 }});
 const req=over=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({batch_id:J2,action:"overlap_preview",...over})});
 const principal={role:"reviewer",organization_id:"org",user_id:"reviewer"};
 assert.equal((await a.auditPipelineControl(req({action:"overlap_extend",reason:H2}),principal)).status,400);
 const r=await (await a.auditPipelineControl(req({}),principal)).json();assert.equal(r.review.candidate_count,1);assert.equal(r.review.duplicate_review_count,1);
 records.push(record(J2,{grand_total:"40",issue_date:null,invoice_number:null},"d".repeat(64)));
 await a.auditPipelineControl(req({action:"overlap_extend",reason:H2,confirmed:true}),principal);
 assert.equal(calls,2);
});
test("precutoff transfer rechecks live overlap and sends only to receipt-bound stage",async()=>{
 const raw=Buffer.from("%PDF-early"),hash=crypto.createHash("sha256").update(raw).digest("hex"),m=manifest([src("early",{document_date:"2026-12-08",invoice_number:"EARLY123"},hash)]);
 m.records[0].source.bytes=raw.length;
 const records=[];let staged=0;
 const a=api({mimeOf:()=>"application/pdf",safeFileName:x=>x,database:async(_p,method,table,q,body)=>{
   if(table==="rpc/billy_audit_overlap_inventory")return {state:"inventory",token:H};
   if(table==="rpc/billy_audit_overlap_stage"){staged++;assert.equal(body.p_inventory,H);assert.equal(body.p_hash,hash);return {state:"queued",job_id:J};}
   assert.notEqual(table,"rpc/billy_audit_pipeline_stage");
   return ({billy_audit_pipelines:[{manifest:m}],billy_audit_batches:[{id:J2,cutoff:"2026-12-09",paused:false,bulk_enabled:true}],document_records:records})[table]||[];
 }});
 const req=()=>{const f=new FormData();f.set("file",new Blob([raw],{type:"application/pdf"}),"test.pdf");f.set("batch_id",J2);f.set("lease_id",J);f.set("sha256",hash);return new Request("https://test.invalid",{method:"POST",body:f});};
 const p={role:"reviewer",organization_id:"org",user_id:"reviewer"};
 assert.equal((await a.auditPipelineStage(req(),p)).status,200);assert.equal(staged,1);
 records.push(record(J,{issue_date:null,invoice_number:null},H2));
 assert.equal((await a.auditPipelineStage(req(),p)).status,409);assert.equal(staged,1);
});

test("corroborated transformed metadata is a separate money tier, requires exact vendor and native money, and never authorizes import",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([src("one")])),b=record(J,{},H2),cache=a.auditBridgeCache();
 const run=rs=>{const p=a.auditBridgeBatchPlan(m,rs,[],[],[],"2026-12-09"),e=a.auditEngineering(m,p,rs,[],[]),f=a.auditFinanceReconciliation(m,p,e,rs,[],[],[]);
  return {f,b:a.auditBulkReconciliation(m,f,{candidates:[]},rs,[],{available:false,quarantined_child_ids:[]})};};
 let x=run([b]);assert.equal(x.f.financial_counts.identity_unverified,1);assert.equal(x.f.reference_expense_money[0].comparable_count,0);
 assert.equal(x.b.metadata_correspondence.length,1);assert.equal(x.b.additional_expense_comparison[0].billy_minor,4000);assert.equal(x.b.approvals_authorized,false);
 b.extracted_data.grand_total="40.01";assert.equal(run([b]).b.metadata_correspondence.length,0);
 b.extracted_data.grand_total="40";b.extracted_data.supplier_name="Example Company Branch";assert.equal(run([b]).b.metadata_correspondence.length,0);
 b.extracted_data.supplier_name="Example Company";assert.equal(run([b,record(J2,{},"c".repeat(64))]).b.metadata_correspondence.length,0);
});
test("only genuinely quarantined queued children are isolated from bulk approval",()=>{
 const a=api(),batch={paused:true},parent={id:J,status:"needs_type"},child={id:J2,status:"queued",nested_parent_id:J};
 const state=(jobs,work=[],bg=[])=>a.auditBulkSettled(batch,work,jobs,bg);
 assert.equal(state([parent,child]).available,true);assert.equal(state([parent,child]).quarantined_child_ids[0],J2);
 for(const jobs of [[child],[{...parent,status:"done"},child],[{...parent,status:"running"},child],[parent,{...child,nested_parent_id:null}]])assert.equal(state(jobs).available,false);
 assert.equal(state([parent,child],[{state:"pending"}]).available,false);assert.equal(state([parent,child],[],[{status:"running"}]).available,false);
 assert.equal(a.auditBulkSettled({paused:false},[],[parent,child]).available,false);
});
test("bulk category repair allows accounting context only, rejects any unrelated blocker and prior human category",()=>{
 const f=approvalFixture(),b=f.b,row={identity_status:"exact_source_correspondence",billy_role:"expense",reference_role:"expense",financial_status:"agreement",category:{expected:"handling"},jetread_money:{amount_minor:4000,currency:"EUR"},native_money:{amount_minor:4000,currency:"EUR"}};
 const c={blockers:[{code:"category:difference"}],canary_eligible:false};
 assert.equal(f.a.auditBulkRepairCandidate(c,row,b).category,"handling");
 assert.equal(f.a.auditBulkRepairCandidate({...c,blockers:[...c.blockers,{code:"normalization:vat_total"}]},row,b),null);
 b.review_metadata.category_review={source:"operator_verified"};assert.equal(f.a.auditBulkRepairCandidate(c,row,b),null);
 delete b.review_metadata.category_review;assert.equal(f.a.auditBulkRepairCandidate(c,{...row,identity_status:"metadata_supported_review"},b),null);
});
test("bulk standalone POS needs native affirmative settlement, explicitly recognized sale, exact money, no conflicting links or other blocks",()=>{
 const f=approvalFixture(),b=f.b,a=f.a;b.review_metadata.classification.profile="payment_slip";b.extracted_data.transaction_status="APPROVATA";b.extracted_data.transaction_type="DEBIT";
 const money={amount_minor:4000,currency:"EUR"},row={identity_status:"exact_source_correspondence",reference_role:"expense",billy_role:"payment_evidence",category:{expected:"city_tax"},jetread_money:money,native_money:money,billy_money:money};
 const c={canary_eligible:false,blockers:["classification:role_difference","finance:role_difference","payment:explicit_treatment_required"].map(code=>({code}))};
 assert.equal(a.auditBulkRepairCandidate(c,row,b).financial_treatment,"standalone_expense");
 assert.equal(a.auditBulkRepairCandidate(c,row,b,[{payment_document_id:b.id}]),null);
 assert.equal(a.auditBulkRepairCandidate({...c,blockers:[...c.blockers,{code:"finance:potential_duplicate"}]},row,b),null);
 assert.equal(a.auditBulkRepairCandidate(c,{...row,billy_money:{...money,currency:"USD"}},b),null);
 b.extracted_data.transaction_type="RIMBORSO";assert.equal(a.auditBulkRepairCandidate(c,row,b),null);
 b.extracted_data.transaction_type="DEBIT";b.extracted_data.transaction_status="Autorisierung erfolgt";assert.equal(a.auditBulkRepairCandidate(c,row,b),null);
 assert.equal(a.financialTransactionStatus({reviewed_data:{transaction_status:"ODOBRENO",transaction_type:"PRODAJA"}}),"confirmed");
 assert.equal(a.financialTransactionStatus({reviewed_data:{transaction_status:"Transazione eseguita",transaction_type:"refund"}}),"failed");
});
test("bulk approval endpoint uses server repair, no manual claims, action-specific evidence token and blocks stale evidence",async()=>{
 const f=approvalFixture();f.b.review_metadata.classification.expense_category="taxi";let writes=0,validated=0;
 const a=api({loadFlightShadowLegs:async()=>[],financialOperations:()=>({ledger:[],records_truncated:false}),approve:async(req,p,internal)=>{
  const data=await req.json();assert.deepEqual(data.manual_confirmations,[]);assert.equal(data.reviewed_category,"hotel");assert.equal(internal.repair.kind,"reviewed_accounting_category");assert.equal(internal.bulk_mode,true);
  if(internal.commit){writes++;return Response.json({status:"approved",approved:true,mode:"assisted_bulk"});}validated++;return Response.json({state:"validation_passed",approved:false,mode:"read_only"});
 },database:async(_p,method,table,q)=>{assert.equal(method,"GET");assert.equal(q.organization_id,"eq.org");return ({billy_audit_pipelines:[{manifest:f.m,manifest_sha256:H}],billy_audit_batches:[{id:J2,cutoff:"2026-12-09",paused:true}],document_records:[f.b],billy_intake_jobs:f.jobs,billy_audit_sources:f.ledger,billy_audit_work_items:f.work})[table]||[];}});
 const req=over=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"bulk_approval_validate",batch_id:J2,record_id:J,source_id:"one",manifest_sha256:H,...over})}),p={role:"reviewer",organization_id:"org",user_id:"reviewer1"};
 const result=await a.auditPipelineControl(req({reviewed_category:"fuel"}),p);assert.equal(result.status,200);const dry=await result.json();assert.equal(validated,1);assert.equal(writes,0);
 const commit={action:"bulk_approval_commit",confirmed:true,evidence_key:dry.evidence_key};assert.equal((await a.auditPipelineControl(req({...commit,confirmed:false}),p)).status,400);
 f.b.extracted_data.grand_total="42";assert.equal((await a.auditPipelineControl(req(commit),p)).status,409);assert.equal(writes,0);
 f.b.extracted_data.grand_total="40.00";assert.equal((await a.auditPipelineControl(req(commit),p)).status,200);assert.equal(writes,1);
 f.b.state="approved";assert.equal((await a.auditPipelineControl(req(commit),p)).status,409);assert.equal(writes,1);
});

test("full payment proposals require one reviewed relationship, matching native monies and card; never double count or persist links",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([src("invoice",{},H),src("slip",{record_kind:"payment",invoice_number:"PAY555",pays_state:"confirmed",pays_document_id:"invoice",card_last4:"1234"},H2)]));
 const b=record(J),pay=record(J2,{invoice_number:"PAY555",card_last4:"1234",transaction_type:"sale",transaction_status:"approved"},H2);pay.review_metadata.classification.profile="payment_slip";
 const run=(links=[])=>{const rs=[b,pay],p=a.auditBridgeBatchPlan(m,rs,[],[],[],"2026-12-09"),e=a.auditEngineering(m,p,rs,[],[],[],links),f=a.auditFinanceReconciliation(m,p,e,rs,links,[],[]);return a.auditBulkReconciliation(m,f,{candidates:[]},rs,links,{available:true,quarantined_child_ids:[]}).payment_groups[0];};
 let x=run();assert.equal(x.state,"full_payment_proposal");assert.equal(x.expense_contribution,0);assert.equal(x.writes_authorized,false);
 pay.extracted_data.grand_total="39.99";assert.equal(run().state,"needs_evidence");pay.extracted_data.grand_total="40.00";
 pay.extracted_data.card_last4="4321";assert.equal(run().state,"needs_evidence");pay.extracted_data.card_last4="1234";
 assert.equal(run([{id:"link",state:"active",payment_document_id:J2,expense_document_id:"other",currency:"EUR",amount_minor:4000}]).state,"needs_evidence");
 m.records[1].record.pays_document_ids=["other"];assert.equal(run().state,"needs_evidence");
});
test("fresh manifest permits only new whole families under the existing matcher",()=>{
 const a=api(),old=a.auditBridgeManifest(manifest([src("old")]));
 const newer=manifest([src("old"),src("fresh",{invoice_number:"DISTINCT",amount:80},H2),src("duplicate",{duplicate_of:"fresh"},"c".repeat(64))]);
 const incoming=a.auditBridgeManifest(newer),p=plan(a,newer,[]),r=a.auditManifestContinuation(old,incoming,p);
 assert.equal(r.groups.length,1);assert.equal(r.groups[0].source_id,"fresh");assert.equal(r.held.length,1);
 assert.equal(a.auditManifestContinuation(old,a.auditBridgeManifest(manifest([src("old",{amount:99}),src("fresh",{},H2)])),p),null);
 assert.equal(a.auditManifestContinuation(old,a.auditBridgeManifest(manifest([src("old"),src("nested")])),p),null);
 assert.equal(a.auditManifestContinuation(old,a.auditBridgeManifest(manifest([src("fresh",{},H2)])),p),null);
});


test("identical complete fresh preview is a read-only no-op before matcher or RPC",async()=>{
 const saved=manifest([src("old"),src("old2",{},H2)]);
 const normalized=api().auditBridgeManifest(saved),calls=[];
 const a=api({database:async(p,method,table)=>{
  calls.push([method,table]);if(method!=="GET")throw Error("unexpected write or RPC");
  if(table==="billy_audit_pipelines")return [{manifest:normalized,token_limit:2500000}];
  if(table==="billy_audit_batches")return [{id:J,month:"2026-12",cutoff:"2026-12-09",paused:true,bulk_enabled:true}];
  throw Error("unexpected inventory read");
 }});
 const req=new Request("https://test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({batch_id:J,action:"manifest_preview",manifest:manifest([...saved.records].reverse()),token_limit:2500000})});
 const response=await a.auditPipelineControl(req,{role:"owner",organization_id:J,user_id:J2});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{state:"no_changes",count:0,previous_count:2,new_count:2,mode:"read_only",uploads_authorized:false});
 assert.equal(calls.length,2);
});
test("source review classifies unmatched hashes only; globally claimed or repeated candidates remain unverified",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([
  src("one",{invoice_number:"INV111"},H),
  src("two",{invoice_number:"INV222"},H2),
  src("three",{invoice_number:"INV333"},"c".repeat(64)),
  src("exact",{invoice_number:"INV333"},"d".repeat(64)),
  src("collision",{invoice_number:"INV222"},"e".repeat(64)),
  src("intake",{invoice_number:"INV444"},"f".repeat(64))
 ]));
 const rs=[record(J,{invoice_number:"INV111"},"9".repeat(64)),record(J2,{invoice_number:"INV222"},"8".repeat(64)),record("claimed",{invoice_number:"INV333"},"d".repeat(64))];
 const jobs=[{id:"job",source_sha256:"f".repeat(64),status:"ready"}];
 const p=a.auditBridgeBatchPlan(m,rs,jobs,[],[],"2026-12-09"),report=a.auditSourceReviewWorklist(m,p,rs,jobs,[]);
 assert.equal(report.source_families,4);
 assert.equal(report.counts.complete_metadata_support,1);
 assert.equal(report.groups.find(x=>x.source_ids[0]==="one").logical[0].unique_support.record_id,J);
 assert.equal(report.groups.find(x=>x.source_ids[0]==="two").logical[0].unique_support,null);
 assert.equal(report.groups.find(x=>x.source_ids[0]==="three").logical[0].strong_candidates[0].claimed,true);
 assert.equal(report.uploads_authorized,false);
 assert.equal(p.groups.find(x=>x.source_ids[0]==="one").disposition,"possible_existing");
});
test("mixed physical family remains partial, no logical child is assumed matched",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([src("supported"),src("unmatched",{invoice_number:"DIFFERENT"})]));
 const rs=[record(J,{},"9".repeat(64))],p=a.auditBridgeBatchPlan(m,rs,[],[],[],"2026-12-09");
 const r=a.auditSourceReviewWorklist(m,p,rs,[],[]);
 assert.equal(r.counts.partial_metadata_support,1);assert.equal(r.logical_records,2);
});
test("display-only monetary normalization handles TL and strict Swiss grouping without changing migration gates",()=>{
 const a=api();
 assert.equal(a.auditSourceReviewAmount("1'241.80"),124180);
 assert.equal(a.auditSourceReviewAmount("−1'241.80"),null);
 assert.equal(a.auditSourceReviewAmount("-1’241.80"),-124180);
 for(const x of ["12'41.80","1'241","1'241,80","1’234'567.89","1'241.801"])assert.equal(a.auditSourceReviewAmount(x),null);
 assert.equal(a.auditSourceReviewCurrency("TL"),"TRY");
 assert.equal(a.auditSourceReviewCurrency("tl"),"TRY");
 assert.equal(a.auditSourceReviewCurrency("T.L."),null);
 assert.equal(a.auditBridgeAmount("1'241.80"),null);
 assert.equal(a.auditFinanceCurrency("TL"),null);
 assert.equal(a.auditSourceReviewMoney({amount:"1'241.80",currency:"TL"},{grand_total:1241.8,currency:"TRY"}).status,"agreement");
 assert.equal(a.auditSourceReviewMoney({amount:40,currency:"TL"},{grand_total:40,payment_amount:-40,currency:"TRY"}).status,"not_comparable");
});

const reviewFuel=(id,hash=H,over={})=>src(id,{category:"fuel",applied_profile:"Fueling",vendor:"Example Fuel",invoice_number:"123",amount:null,currency:null,registration:"YR-TEST",airport_icao:"LRBS",...over},hash);
const proof=(over={})=>({attested:true,reference:"123",vendor:"Example Fuel",date:"2026-12-20",registration:"YR-TEST",airport:"LRBS",litres:500,alias_hashes:[],candidate_ids:[],...over});
test("reviewed exception is precise, limited to operational fuel, and ordinary plan stays held",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([reviewFuel("fuel")])),p=a.auditBridgeBatchPlan(m,[],[],[],[],"2026-12-09");
 assert.equal(p.groups[0].disposition,"hold");
 const run=e=>a.auditReviewedSourceDecision(m,p,[[],[],[],[]],H,e);
 assert.equal(run(proof()).kind,"reviewed_operational_fuel");
 for(const e of [proof({attested:false}),proof({reference:"124"}),proof({airport:"LROP"}),proof({litres:0}),proof({candidate_ids:[J]})])assert.equal(run(e),null);
 for(const over of [{amount:50,currency:"EUR"},{record_kind:"payment"},{record_kind:"statement"},{document_date:"2026-12-08"},{duplicate_of:"duplicate"},{status:"draft"}]){
   const f=a.auditBridgeManifest(manifest([reviewFuel("fuel",H,over)]));
   assert.equal(a.auditReviewedSourceDecision(f,a.auditBridgeBatchPlan(f,[],[],[],[],"2026-12-09"),[[],[],[],[]],H,proof()),null);
 }
});
test("review rejects exact source or printed reference and requires positive candidate exclusion",()=>{
 const a=api(),m=a.auditBridgeManifest(manifest([reviewFuel("fuel",H,{invoice_number:"FUEL12345"})]));
 const check=(rs,js=[],bg=[],l=[],e=proof({reference:"FUEL12345"}))=>a.auditReviewedSourceDecision(m,a.auditBridgeBatchPlan(m,rs,js,bg,l,"2026-12-09"),[rs,js,bg,l],H,e);
 for(const inv of [[[],[{id:J,source_sha256:H,status:"queued"}]],[[record(J,{},H)]],[[],[],[{id:J,source_sha256:H}]], [[],[],[],[{source_sha256:H,source_ids:["fuel"]}]]])assert.equal(check(...inv),null);
 const b=record(J,{supplier_name:"Example Fuel",invoice_number:"FUEL12345",aircraft_registration:"YR-OTHER",airport_icao:"LROP"},H2);
 assert.equal(check([b],[],[],[],proof({reference:"FUEL12345",candidate_ids:[J]})),null);
});
test("reviewed aliases require an explicit canonical PDF and matching operational metadata",()=>{
 const a=api(),one=reviewFuel("canonical",H,{invoice_number:"FUEL12345"}),two=reviewFuel("alias",H2,{invoice_number:"FUEL12345"});
 two.source.mime="image/jpeg";
 const m=a.auditBridgeManifest(manifest([one,two]));
 const run=(e,inv=[[],[],[],[]],hash=H)=>a.auditReviewedSourceDecision(m,a.auditBridgeBatchPlan(m,...inv,"2026-12-09"),inv,hash,e);
 assert.equal(run(proof({reference:"FUEL12345"})),null);
 assert.ok(run(proof({reference:"FUEL12345",alias_hashes:[H2]})));
 assert.equal(run(proof({reference:"FUEL12345",alias_hashes:[H]}),[[],[],[],[]],H2),null);
 assert.equal(run(proof({reference:"FUEL12345",alias_hashes:[H2]}),[[],[{source_sha256:H2}],[],[]]),null);
});
test("SBB ticket matching is display-only, requires structured token, validity, CHF fare and unique correspondence",()=>{
 const a=api(),r=src("rail",{vendor:"SBB",applied_profile:"Taxi",category:"taxi",invoice_number:"1234567890",amount:34,currency:"CHF",document_date:"2026-12-01"});
 const b=record(J,{supplier_name:"SBB",invoice_number:null,ticket_reference:"273 1234567890 01120817",ticket_valid_from:"2026-12-01T00:00:00",grand_total:"34",currency:"CHF"},H2);
 b.review_metadata.classification.profile="public_transport_ticket";
 const m=a.auditBridgeManifest(manifest([r])),run=rs=>a.auditSourceReviewWorklist(m,a.auditBridgeBatchPlan(m,rs,[],[],[],"2026-12-09"),rs,[],[]);
 assert.equal(run([b]).groups[0].logical[0].unique_support.signals[0],"sbb_ticket_token");
 for(const override of [{ticket_reference:"273 1234567891 01120817"},{ticket_reference:"X1234567890Y"},{ticket_valid_from:"2026-12-02T00:00:00"},{grand_total:"35"},{supplier_name:"Other Railway"},{currency:"EUR"}]){
   assert.equal(run([{...b,extracted_data:{...b.extracted_data,...override}}]).groups[0].logical[0].unique_support,null);
 }
 assert.equal(run([b,{...b,id:J2}]).groups[0].logical[0].unique_support,null);
 const p=a.auditBridgeBatchPlan(m,[b],[],[],[],"2026-12-09");assert.notEqual(p.groups[0].disposition,"new_candidate");
});
test("SBB shared receipt allocation cannot count same ticket twice or exceed receipt",()=>{
 const a=api(),t=record(J,{grand_total:"34",currency:"CHF"}),pay=record(J2,{grand_total:"68",currency:"CHF"});
 const l={expense_document_id:J,payment_document_id:J2,amount_minor:3400,currency:"CHF",state:"active"};
 assert.equal(a.auditSourceReviewTicketAllocation(t,[t,pay],[l,{...l,expense_document_id:"other"}]).status,"within_receipt_total");
 assert.equal(a.auditSourceReviewTicketAllocation(t,[t,pay],[l,{...l,expense_document_id:"other",amount_minor:3500}]).status,"allocation_conflict");
 assert.equal(a.auditSourceReviewTicketAllocation(t,[t,pay],[l,{...l}]).status,"ambiguous");
});
test("reviewed preview is role-gated and never invokes stage or paid verification",async()=>{
 const m=auditManifestForReview(),calls=[];
 function auditManifestForReview(){return api().auditBridgeManifest(manifest([reviewFuel("fuel")]));}
 const a=api({database:async(_p,_method,table,_q,body)=>{
  calls.push(table);
  if(table==="rpc/billy_audit_overlap_inventory")return {state:"inventory",token:H2};
  if(table==="rpc/billy_audit_reviewed_source"){assert.equal(body.p_decision.sha256,H);assert.equal(body.p_action,"reviewed_preview");return {state:"reviewed_preview",snapshot:H2};}
  return ({billy_audit_pipelines:[{manifest:m,manifest_sha256:H,token_limit:2500000}],billy_audit_batches:[{paused:true,bulk_enabled:true,cutoff:"2026-12-09"}]})[table]||[];
 }});
 const req=(over={})=>new Request("https://test.invalid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"reviewed_preview",batch_id:J,sha256:H,token_limit:2400000,evidence:proof(),...over})});
 const principal={role:"reviewer",organization_id:J,user_id:J2};
 assert.equal((await a.auditPipelineControl(req(),{role:"operator"})).status,403);
 assert.equal((await a.auditPipelineControl(req({action:"reviewed_extend"}),principal)).status,400);
 assert.equal(calls.length,0);
 assert.equal((await (await a.auditPipelineControl(req(),principal)).json()).state,"reviewed_preview");
 assert.ok(!calls.some(x=>/stage|verify/.test(x)));
});
test("reviewed transfer routes only to receipt RPC and changed inventory/bytes fail before staging",async()=>{
 const raw=Buffer.from("%PDF-test-fuel"),hash=crypto.createHash("sha256").update(raw).digest("hex");
 const srcrow=reviewFuel("fuel",hash);srcrow.source.bytes=raw.length;
 const a0=api(),m=a0.auditBridgeManifest(manifest([srcrow]));
 const decision=a0.auditReviewedSourceDecision(m,a0.auditBridgeBatchPlan(m,[],[],[],[],"2026-12-09"),[[],[],[],[]],hash,proof());
 let inventory=H2,stageCount=0;
 const a=api({mimeOf:()=>"application/pdf",safeFileName:x=>x,database:async(_p,_method,table,_q,body)=>{
  if(table==="rpc/billy_audit_overlap_inventory")return {state:"inventory",token:inventory};
  if(table==="rpc/billy_audit_reviewed_stage"){stageCount++;assert.equal(body.p_decision.sha256,hash);return {state:"queued",job_id:J};}
  assert.ok(!["rpc/billy_audit_pipeline_stage","rpc/billy_audit_overlap_stage"].includes(table));
  return ({billy_audit_pipelines:[{manifest:m,manifest_sha256:H}],billy_audit_batches:[{paused:false,bulk_enabled:true,cutoff:"2026-12-09"}],
    billy_audit_reviewed_source_receipts:[{decision,inventory_token:H2,manifest_sha256:H}]})[table]||[];
 }});
 const req=(data=raw)=>{const f=new FormData();f.set("file",new Blob([data],{type:"application/pdf"}),"test.pdf");f.set("batch_id",J2);f.set("lease_id",J);f.set("sha256",hash);return new Request("https://test.invalid",{method:"POST",body:f});};
 const principal={role:"reviewer",organization_id:J,user_id:J2};
 assert.equal((await a.auditPipelineStage(req(),principal)).status,200);
 inventory=H;assert.equal((await a.auditPipelineStage(req(),principal)).status,409);
 assert.equal((await a.auditPipelineStage(req(Buffer.from("different")),principal)).status,409);
 assert.equal(stageCount,1);
});
