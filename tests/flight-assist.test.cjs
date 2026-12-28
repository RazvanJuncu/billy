const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const crypto=require("node:crypto").webcrypto;
const edge=fs.readFileSync("supabase/functions/billy-vision/index.ts","utf8");
const airport=fs.readFileSync("supabase/functions/billy-vision/airport-intelligence.js","utf8");
const ui=fs.readFileSync("site/ramp-review.js","utf8");
const plain=x=>JSON.parse(JSON.stringify(x));
const fixture=(extra={})=>{
  const d={aircraft_registration:"YR-TST",airport_icao:"LOWW",service_date:"2026-01-02",arrival_datetime:"2026-01-02 11:00 LT",departure_datetime:"2026-01-02 14:00 LT",...extra};
  return {id:"test-doc",organization_id:"test-org",created_by:"test-uploader",state:"extracted",source_sha256:"test-source",document_type:"invoice",extracted_data:d,
    regions_data:Object.entries(d).filter(([,v])=>v).map(([field_path,transcription])=>({field_path,transcription,visual_clarity:"clear",script_type:"printed",alternate_readings:[]})),
    review_metadata:{intake_submission_id:"test-doc",classification:{profile:"handling_invoice"}}};
};
const leg=(id,mission,from,to,obt,ibt,number="TST101")=>({id,mission_number:mission,flight_number:number,aircraft_registration:"YR-TST",departure_icao:from,arrival_icao:to,scheduled_date:"2026-01-02",scheduled_obt:obt,
 operational_data:{status:"COMPLETED",actual_date:"2026-01-02",actual_obt:obt,actual_ibt:ibt,actual_departure_icao:from,actual_arrival_icao:to}});
const a=leg("a","M1","LRBS","LOWW","08:00","10:00"),b=leg("b","M1","LOWW","LIRQ","13:00","14:00");
const principal={role:"reviewer",organization_id:"test-org",user_id:"test-reviewer"};
function harness(record=fixture(),rows=[a,b],approval=false){
  const calls=[];
  const h=vm.createContext({approvalTest:approval,crypto,TextEncoder,TextDecoder,Intl,Date,console,URL,Response,Request,Headers,Deno:{serve(){},env:{get(){return "";}}}});
  vm.runInContext(airport,h);
  const source=edge.replace('import "./airport-intelligence.js";','');
  vm.runInContext(source+`
    database=async(p,m,t,q,body)=>globalThis.mockDb(p,m,t,q,body);
    intakeEnabled=async()=>true;
    intakeReviewAccess=async(p,id)=>globalThis.mockAccess(p,id);
    if(globalThis.approvalTest){
      intakeGroupContext=async()=>null;
      intakeFuelSequenceYearConflict=async()=>null;
      intakeFamilyResolution=async()=>null;
      loadCrossCheckAudit=async()=>({evidence:[],report:{checks:[],promotions:[]}});
      saveCrossCheckAudit=async()=>{};
      autoRegisterApprovedVendor=async()=>"skipped";
      reconcileSamePhoto=async()=>"skipped";
      reconcilePhotoBatch=async()=>null;
      reconcileIndependentPayment=async()=>"skipped";
      archiveStagedIntake=async()=>({ok:true});
    }
    globalThis.api={approve,assistantValue,airportResolution,flightAssistProposal,flightShadowReview,flightAssistDecision,flightAssistReject,flightShadowLegs,flightAssistEdited,flightAssistEligible,flightAssistRevision};
  `,h);
  h.mockAccess=(p,id)=>p.organization_id===record.organization_id&&id===record.id?{record,job:{created_by:record.created_by}}:null;
  h.mockDb=async(p,m,t,q,body)=>{
    calls.push({p,m,t,q,body});
    if(m==="GET"){assert.equal(q.organization_id,"eq."+record.organization_id);return t==="document_records"?[]:rows;}
    assert.equal(t,"document_records");
    assert.equal(q.organization_id,"eq."+record.organization_id);
    assert.equal(q.created_by,"eq."+record.created_by);
    assert.equal(q.state,"eq.extracted");
    if(record.state!=="extracted")return [];
    const rev=record.review_metadata.operational_revision;
    if(q["review_metadata->>operational_revision"]!==(rev?"eq."+rev:"is.null"))return [];
    Object.assign(record,body);
    return [{id:record.id}];
  };
  return {...h.api,calls,record,rows};
}
const claim=(p,action="accept",candidate_index=0)=>({confirmed:true,action,candidate_index,proposal_token:p.proposal_token,extraction_id:"test-doc"});
test("strong turnaround prefills context, not source; opening review makes only scoped reads",async()=>{
 const h=harness(),before=JSON.stringify(h.record),p=await h.flightShadowReview(principal,h.record);
 assert.equal(p.status,"strong_candidate");assert.equal(p.prefill,true);
 assert.equal(p.candidates[0].context.scope,"turnaround");assert.equal(p.candidates[0].context.mission_number,"M1");
 assert.equal(p.candidates[0].context.flight_id,null);assert.deepEqual(plain(p.candidates[0].context.leg_ids),["a","b"]);
 assert.equal(JSON.stringify(h.record),before);assert.deepEqual(h.calls.map(x=>x.m),["GET"]);
 const decision=h.flightAssistDecision(p,claim(p),principal.user_id);
 assert.equal(decision.selected.mission_number,"M1");assert.equal(decision.validation,"operator_decision_not_independent_ground_truth");
 assert.equal(JSON.stringify(h.record),before);
});
test("cross-mission turnaround preserves both missions and no single mission or leg id",async()=>{
 const h=harness(fixture(),[a,{...b,mission_number:"M2",flight_number:"TST102"}]);
 const p=await h.flightShadowReview(principal,h.record),c=p.candidates[0].context;
 assert.equal(p.prefill,true);assert.equal(c.mission_number,null);assert.equal(c.flight_number,null);assert.equal(c.flight_id,null);
 assert.deepEqual(plain(c.mission_numbers),["M1","M2"]);
});
test("review-only and ambiguous proposals do not prefill; selection is explicit",async()=>{
 const r=fixture({service_date:null,issue_date:"2026-01-02",arrival_datetime:null,departure_datetime:null,flight_number:"TST101"});
 const h=harness(r,[a]);const p=await h.flightShadowReview(principal,r);
 assert.equal(p.status,"review_candidate");assert.equal(p.prefill,false);
 assert.equal(h.flightAssistDecision(p,claim(p),"reviewer").selected.scope,"leg");
 const j=harness(r,[a,{...b,mission_number:"M2"}]);const q=await j.flightShadowReview(principal,r);
 assert.equal(q.status,"ambiguous");assert.equal(q.prefill,false);
 assert.throws(()=>j.flightAssistDecision(q,{...claim(q),candidate_index:null},"reviewer"));
 const correction=j.flightAssistDecision(q,claim(q,"correct",1),"reviewer");
 assert.equal(correction.action,"correct");assert.equal(correction.selected.mission_number,"M2");
});
test("conflict, insufficient evidence, payment and approved records abstain",async()=>{
 const r=fixture({departure_datetime:"2026-01-02 18:30 LT"}),h=harness(r);
 const p=await h.flightShadowReview(principal,r);assert.equal(p.status,"conflicting");assert.equal(p.prefill,false);
 assert.throws(()=>h.flightAssistDecision(p,claim(p),"reviewer"));
 for(const record of [fixture({service_date:null,arrival_datetime:null,departure_datetime:null}),{...fixture(),state:"approved"}]){
   const j=harness(record),q=await j.flightShadowReview(principal,record);
   assert.equal(q.prefill??false,false);assert.equal(q.candidates.length,0);
 }
 const slip=fixture();slip.review_metadata.classification.profile="payment_slip";
 const s=harness(slip);assert.equal((await s.flightShadowReview(principal,slip)).candidates.length,0);assert.equal(s.calls.length,0);
 assert.equal(await s.flightShadowReview({...principal,role:"operator"},slip),null);
});
test("stale registry, edited evidence and missing confirmation cannot approve",async()=>{
 const h=harness(),p=await h.flightShadowReview(principal,h.record);
 assert.throws(()=>h.flightAssistDecision(p,{...claim(p),confirmed:false},"r"));
 assert.throws(()=>h.flightAssistDecision(p,{...claim(p),candidate_index:99},"r"));
 const changed=await h.flightAssistProposal(h.record,h.flightShadowLegs([a,{...b,mission_number:"M2"}]));
 assert.notEqual(changed.proposal_token,p.proposal_token);
 assert.throws(()=>h.flightAssistDecision(changed,claim(p),"r"));
 assert.equal(h.flightAssistEdited(h.record.extracted_data,{...h.record.extracted_data,aircraft_registration:"YR-NEW"},null),true);
 assert.equal(h.flightAssistEdited(h.record.extracted_data,{...h.record.extracted_data,grand_total:"22"},null),false);
 assert.equal(h.flightAssistEdited(h.record.extracted_data,h.record.extracted_data,"2026-01-02"),true);
});
test("rejection persists in scoped pending metadata and suppresses future prefills; no assignment",async()=>{
 const h=harness(),p=await h.flightShadowReview(principal,h.record);
 const req=x=>({json:async()=>x});
 const res=await h.flightAssistReject(req(claim(p,"reject")),principal);
 assert.equal(res.status,200);assert.equal(h.record.review_metadata.operational_decisions[0].action,"reject");
 assert.equal(h.record.review_metadata.flight_context,undefined);
 const again=await h.flightShadowReview(principal,h.record);assert.equal(again.rejected,true);assert.equal(again.prefill,false);
 assert.throws(()=>h.flightAssistDecision(again,claim(again),"r"));
 assert.equal((await h.flightAssistReject(req(claim(p,"reject")),principal)).status,409);
 assert.equal((await h.flightAssistReject(req(claim(p,"reject")),{...principal,role:"operator"})).status,403);
 assert.equal((await h.flightAssistReject(req(claim(p,"reject")),{...principal,organization_id:"other"})).status,409);
 assert.equal(h.calls.filter(c=>c.m==="PATCH").length,1);
 h.record.state="approved";assert.equal((await h.flightAssistReject(req(claim(p,"reject")),principal)).status,409);
});
test("only explicit pending HQ approval can commit context, separate from approved OCR and provenance",()=>{
 assert.match(edge,/if\(data\.operational_decision!=null\)/);
 assert.match(edge,/!intakeAccess\|\|!flightAssistEligible\(standaloneSelection\?/);
 assert.match(edge,/flightAssistEdited\(source.extracted_data,checked,organizationDate\)/);
 assert.match(edge,/flightAssistDecision\(proposal,data.operational_decision,principal.user_id\)/);
 assert.match(edge,/state:"approved",reviewed_data:checked,validation_warnings:warnings,\s*review_metadata:reviewMetadata/);
 assert.match(edge,/\.\.\.flightAssistRevision\(source\)/);
 assert.match(ui,/let operationalDecision=null/);
 assert.match(ui,/operational_decision:operationalEdited\(\)\?null:operationalDecision/);
 assert.match(ui,/Registry inference, not OCR/);
 assert.match(ui,/candidate_index:index,proposal_token:operational.proposal_token,confirmed:true/);
 assert.match(ui,/flight-assist-reject/);
});
test("archive groups confirmed turnaround separately from individual leg and preserves OCR",async()=>{
 const h=harness(),p=await h.flightShadowReview(principal,h.record);
 const ctx={window:{},Intl,Date,Map,Set};
 vm.runInNewContext(fs.readFileSync("site/documents-index.js","utf8"),ctx);
 const info=ctx.window.BillyDocumentsIndex.info;
 const record={...h.record,state:"approved",reviewed_data:h.record.extracted_data,review_metadata:{...h.record.review_metadata,flight_context:plain(p.candidates[0].context)}};
 const x=info(record);assert.equal(x.flight.key,"turnaround:a|b");assert.equal(x.flight.scope,"turnaround");
 assert.equal(info({...record,review_metadata:{...record.review_metadata,flight_context:plain(p.candidates[1].context)}}).flight.scope,"leg");
 assert.equal(record.reviewed_data.flight_number,undefined);
});

test("Approved operational context is used by archive and downstream reporting without rewriting OCR",async()=>{
 const h=harness(),p=await h.flightShadowReview(principal,h.record);
 const context=plain(p.candidates[0].context);
 const record={...h.record,state:"approved",reviewed_data:{...h.record.extracted_data,airport_icao:null},review_metadata:{...h.record.review_metadata,flight_context:context}};
 assert.equal(h.assistantValue(record,"flight"),"TST101");
 assert.equal(h.airportResolution(record).source,"hq_confirmed_operational_inference");
 assert.equal(h.assistantValue(record,"airport"),"LOWW");
 assert.equal(h.assistantValue({...record,state:"extracted"},"flight"),"");
 const raw={...record,reviewed_data:{...record.reviewed_data,flight_number:"TST999",airport_icao:"LIRQ"}};
 assert.equal(h.assistantValue(raw,"flight"),"TST999");assert.equal(h.airportResolution(raw).icao,"LIRQ");
 assert.equal(record.reviewed_data.flight_number,undefined);
});
test("Approved CSV render includes separately labelled confirmed registry fields and preserves multi-mission identity",()=>{
 const review=fs.readFileSync("site/vision-review.js","utf8");
 const start=review.indexOf("function escapeCell(value)"),end=review.indexOf("function auditChanges()");
 const draft={flight_number:null,airport_icao:null,lines:[]};
 const context={approved:true,draft,documentType:"invoice",fieldKeys:[["flight_number","Flight"],["airport_icao","Airport"]],lineKeys:[],
   approvalResult:{review_metadata:{flight_context:{source:"hq_confirmed_operational_inference",scope:"turnaround",flight_numbers:["TST101","TST102"],mission_numbers:["M1","M2"],airport_icao:"LOWW",route:[]}}},
   download(text){this.csv=text;}};
 vm.runInNewContext(review.slice(start,end)+"\nvar report=getApprovedSpreadsheetData();exportCSV();",context);
 assert.equal(context.report.details.find(r=>r.key==="registry_flight_number").value,"TST101 / TST102");
 assert.equal(context.report.details.find(r=>r.key==="registry_mission_number").value,"M1 / M2");
 assert.equal(context.report.details.find(r=>r.key==="registry_airport_icao").value,"LOWW");
 assert.equal(draft.flight_number,null);assert.equal(draft.airport_icao,null);
});

test("Actual approve handler commits a confirmed context atomically while leaving extracted and reviewed flight absent",async()=>{
 const r=fixture({supplier_name:"Synthetic FBO",invoice_number:"TEST-1",currency:"EUR",grand_total:"10",lines:[],notes:[]});
 r.id="00000000-0000-4000-8000-000000000001";r.review_metadata.intake_submission_id=r.id;
 r.regions_data=r.regions_data.filter(x=>!["notes","lines"].includes(x.field_path));
 const h=harness(r,[a,b],true),p=await h.flightShadowReview(principal,r);
 const request=document=>({json:async()=>({extraction_id:r.id,document_type:"invoice",document,confirmed:true,manual_confirmations:["aircraft_registration"],operational_decision:claim(p)})});
 assert.equal(p.prefill,true);
 assert.equal(h.calls.filter(c=>c.m==="PATCH").length,0);
 const stale=await h.approve(request({...r.extracted_data,aircraft_registration:"YR-NEW"}),principal);
 assert.equal(stale.status,409);assert.equal(r.state,"extracted");
 const res=await h.approve(request(r.extracted_data),principal);
 assert.equal(res.status,200,JSON.stringify(await res.clone().json()));
 assert.equal(r.state,"approved");
 assert.equal(r.review_metadata.flight_context.flight_number,"TST101");
 assert.equal(r.review_metadata.flight_context.source,"hq_confirmed_operational_inference");
 assert.equal(r.reviewed_data.flight_number,null);assert.equal(r.extracted_data.flight_number,undefined);
 assert.equal(h.calls.filter(c=>c.m==="PATCH").length,1);
});

test("Internal approval dry run traverses actual approve handler and never touches approval, payment or archive writes",async()=>{
 const r=fixture({aircraft_registration:"YR-WHO",supplier_name:"Synthetic FBO",invoice_number:"TEST-1",issue_date:"2026-01-02",currency:"EUR",grand_total:"10",lines:[],notes:[]});
 r.id="00000000-0000-4000-8000-000000000001";r.review_metadata.intake_submission_id=r.id;
 r.regions_data=r.regions_data.filter(x=>!["notes","lines"].includes(x.field_path));
 const h=harness(r,[],true),before=JSON.stringify(r);
 const request=()=>({json:async()=>({extraction_id:r.id,document_type:"invoice",document:r.extracted_data,confirmed:true,manual_confirmations:[]})});
 const ctx={record_id:r.id,source_sha256:r.source_sha256,native:plain(r.extracted_data),metadata:plain(r.review_metadata),money:{amount_minor:1000,currency:"EUR"},role:"expense"};
 const response=await h.approve(request(),principal,ctx);assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 const result=await response.json();assert.equal(result.mode,"read_only");assert.equal(result.approved,false);assert.equal(result.financial_agreement,true);
 assert.equal(h.calls.filter(c=>c.m!=="GET").length,0);assert.equal(JSON.stringify(r),before);
 const wrong=await h.approve(request(),principal,{...ctx,source_sha256:"changed"});
 assert.equal(wrong.status,409);assert.equal(JSON.stringify(r),before);
});

test("Explicit synthetic canary commit preserves provenance and posts exactly one unchanged expense after dry run",async()=>{
 const r=fixture({aircraft_registration:"YR-WHO",supplier_name:"Synthetic FBO",invoice_number:"TEST-1",issue_date:"2026-01-02",currency:"EUR",grand_total:"10",lines:[],notes:[]});
 r.id="00000000-0000-4000-8000-000000000001";r.review_metadata.intake_submission_id=r.id;
 r.regions_data=r.regions_data.filter(x=>!["notes","lines"].includes(x.field_path));
 const h=harness(r,[],true),native=plain(r.extracted_data);
 const request=()=>({json:async()=>({extraction_id:r.id,document_type:"invoice",document:r.extracted_data,confirmed:true,manual_confirmations:[]})});
 const ctx={record_id:r.id,source_sha256:r.source_sha256,native,metadata:plain(r.review_metadata),money:{amount_minor:1000,currency:"EUR"},role:"expense",commit:true,batch_id:"test-batch",source_id:"test-source",manifest_sha256:"test-manifest",evidence_key:"test-key"};
 const blocked=await h.approve(request(),principal,{...ctx,money:{amount_minor:1100,currency:"EUR"}});assert.equal(blocked.status,409);assert.equal(h.calls.filter(c=>c.m==="PATCH").length,0);
 const response=await h.approve(request(),principal,ctx);assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 const result=await response.json();assert.equal(result.mode,"assisted_canary");assert.equal(result.approved,true);assert.equal(result.financial_linking,"skipped");
 assert.equal(r.review_metadata.origin,"hq_assisted_audit_canary");assert.equal(r.review_metadata.audit_assisted_approval.source_id,"test-source");
 assert.deepEqual(plain(r.extracted_data),native);assert.equal(r.state,"approved");assert.equal(h.calls.filter(c=>c.m==="PATCH").length,1);
 const second=await h.approve(request(),principal,ctx);assert.equal(second.status,409);assert.equal(h.calls.filter(c=>c.m==="PATCH").length,1);
});
