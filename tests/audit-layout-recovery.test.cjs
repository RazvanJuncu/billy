const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const code=fs.readFileSync(require("node:path").join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const ctx=vm.createContext({PROFILE_NAMES:["taxi_receipt","generic_receipt","handling_invoice","payment_slip","unknown"],NON_EXPENSE_PROFILES:["payment_slip","generic_document"],Date,AbortSignal,MODEL:"test-model",b64:()=>"base64",providerKey:()=>"test-key"});
const cut=(start,end)=>code.slice(code.indexOf(start),code.indexOf(end,code.indexOf(start)));
vm.runInContext(cut("function validDocumentBox(","// Classifier sees only")+cut("function photoSplitBoxes(","function createIntakePhotoPlanner(")+cut("const AUDIT_LAYOUT_SCHEMA=","// A truncated model answer")+"\nthis.api={auditLayoutRecoveryCandidate,photoSplitBoxes,validDocumentBox,recoverAuditPhotoLayout};",ctx);
const api=ctx.api;
const box=(x1,y1,x2,y2,label="receipt")=>({x1,y1,x2,y2,label});
const first={status:"confident",profile:"generic_receipt",multiple_documents_visible:true,nested_documents:[],documents:[box(0,58,498,721),box(483,0,1000,1000,"payment_slip")]};
const second={outcome:"separate_complete_papers",primary_profile:"generic_receipt",complete_financial_content:true,other_printed_paper_visible:true,documents:[box(0,58,493,721),box(493,0,1000,1000)],reason:"Separate papers and all printed fields visible."};
const taxi={...first,profile:"taxi_receipt",documents:[]};
const blank={outcome:"one_document_blank_fragment",primary_profile:"taxi_receipt",complete_financial_content:true,other_printed_paper_visible:false,documents:[],reason:"Only blank margin at edge."};
test("near-adjacent receipts need corroborated safe boxes; original tolerance unchanged",()=>{
 assert.equal(api.photoSplitBoxes(first.documents,api.validDocumentBox),null);
 const result=api.auditLayoutRecoveryCandidate(first,second,2);
 assert.ok(result?.layout_recovery);
 assert.equal(result.documents[1].label,"payment_slip");
 assert.ok(api.photoSplitBoxes(result.documents,api.validDocumentBox));
 assert.equal(result.layout_recovery.initial_documents[0].x2,498);
 assert.equal(first.documents[0].x2,498);
});
test("blank sheet fragment is independently distinguished from second financial paper",()=>{
 const r=api.auditLayoutRecoveryCandidate(taxi,blank,1);
 assert.equal(r.multiple_documents_visible,false);
 assert.equal(r.layout_recovery.initial_multiple,true);
 assert.equal(taxi.multiple_documents_visible,true);
});
test("manifest count can veto, but cannot supply missing positive layout evidence",()=>{
 assert.equal(api.auditLayoutRecoveryCandidate(taxi,blank,2),null);
 assert.equal(api.auditLayoutRecoveryCandidate(first,second,1),null);
 assert.equal(api.auditLayoutRecoveryCandidate({...first,documents:[]},second,2),null);
 assert.equal(api.auditLayoutRecoveryCandidate(taxi,{...blank,other_printed_paper_visible:true},1),null);
 assert.equal(api.auditLayoutRecoveryCandidate(taxi,{...blank,complete_financial_content:false},1),null);
});
test("existing approved geometry, dubious boundary, and partial printed paper stay blocked",()=>{
 assert.equal(api.auditLayoutRecoveryCandidate(taxi,blank,1,true),null);
 assert.equal(api.auditLayoutRecoveryCandidate({...taxi,lite_located_paper:true},blank,1),null);
 assert.equal(api.auditLayoutRecoveryCandidate({...taxi,unresolved_box_evidence:true},blank,1),null);
 assert.equal(api.auditLayoutRecoveryCandidate({...taxi,nested_documents:[box(100,100,300,300)]},blank,1),null);
 assert.equal(api.auditLayoutRecoveryCandidate(taxi,{...blank,primary_profile:"handling_invoice"},1),null);
 assert.equal(api.auditLayoutRecoveryCandidate(first,{...second,documents:[box(0,0,300,1000),box(300,0,1000,1000)]},2),null);
 assert.equal(api.auditLayoutRecoveryCandidate(first,{...second,documents:first.documents},2),null);
 assert.equal(api.auditLayoutRecoveryCandidate(first,{...second,outcome:"unresolved"},2),null);
});
test("bounded independent reading never sees the expected count or prior results",async()=>{
 let prompt,calls=0;
 ctx.fetch=async(_url,opts)=>{
   calls++;prompt=JSON.parse(opts.body).contents[0].parts[0].text;
   return {ok:true,json:async()=>({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify(blank)}]}}]})};
 };
 const r=await api.recoverAuditPhotoLayout(new Uint8Array([1]),"image/jpeg",{...taxi,reason:"SECRET PRIOR RESULT"},1);
 assert.equal(calls,1);assert.equal(r.multiple_documents_visible,false);
 assert.ok(!prompt.includes("SECRET PRIOR RESULT")&&!prompt.includes("JetRead"));
 ctx.fetch=async()=>{calls++;return {ok:false,status:429};};
 assert.equal(await api.recoverAuditPhotoLayout(new Uint8Array([1]),"image/jpeg",taxi,1),taxi);
 assert.equal(calls,2);
});
test("only trusted root migration intake enables the additional visual read; no crop guard weakened",()=>{
 assert.match(code,/intakeSubmissionId&&\["image\/jpeg","image\/png"\]\.includes\(mime\)\?Number\(form\.get\("audit_layout_expected_count"\)\)/);
 assert.match(code,/if\(auditLayoutCount&&!job\.batch_id&&!job\.nested_parent_id&&!job\.nested_boxes&&!job\.profile_override/);
 assert.match(code,/organization_id:"eq."\+job\.organization_id,\s*job_id:"eq."\+job\.id,source_sha256:"eq."\+job\.source_sha256/);
 assert.match(code,/const tolerance=10,relativeTolerance=\.02/);
});
