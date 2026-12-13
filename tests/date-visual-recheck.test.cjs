const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const begin=edge.indexOf("const DATE_VISUAL_SCHEMA=");
const end=edge.indexOf("// Background attachments:",begin);
const canonical=edge.slice(edge.indexOf("function canonicalDate("),edge.indexOf("function canonicalRegistration(",edge.indexOf("function canonicalDate(")));
assert.ok(begin>0&&end>begin);
const context={Math,Number,Set,Map,JSON,Date,AbortSignal,
  DATE_FIELDS:new Set(["issue_date","delivery_date","service_date"]),
  MODEL:"test",CATEGORIES:[],providerKey:()=> "test",b64:()=>"base64",
  fetch:async()=>{throw Error("not mocked")}};
const matcher=edge.slice(edge.indexOf("const EVIDENCE_LABELS="),edge.indexOf("// Resolve separator ambiguity"));
vm.runInNewContext(matcher+"\n"+canonical+"\n"+edge.slice(begin,end)+
  "\nthis.request=suspiciousDateFields;this.apply=applyDateVisualReadings;this.run=visuallyRecheckDates;",context);
const evidence=(text,clarity="slight_uncertainty")=>[{
  field_path:"issue_date",page:1,box_2d:[210,250,420,650],
  transcription:text,visual_clarity:clarity,alternate_readings:["09.11.2026"],
  visual_reason:"Last digit slightly distorted"}];
const result=(text,clarity="clear")=>[{
  field_path:"issue_date",printed_date:text,clarity,visual_reason:"Four year digits legible"}];
test("Mismatching region transcription or uncertainty triggers independent date reread",()=>{
  assert.equal(context.request({issue_date:"09.11.2020"},evidence("09.11.2026")).length,1);
  assert.equal(context.request({issue_date:"09.11.2026"},evidence("09.11.2026","clear")).length,0);
  assert.equal(context.request({issue_date:"09.11.2020"},evidence("09.11.2026","clear")).length,1);
});
test("Clear printed 09.11.2026 corrects wrong 2020 and removes only resolved date uncertainty",()=>{
  const doc={issue_date:"09.11.2020"};
  const regions=evidence("09.11.2026");
  const changes=context.apply(doc,regions,context.request(doc,regions),result("09.11.2026"));
  assert.equal(doc.issue_date,"09.11.2026");
  assert.equal(regions[0].visual_clarity,"clear");
  assert.equal(regions[0].transcription,"09.11.2026");
  assert.equal(changes[0].normalized,"2026-11-09");
  assert.equal(changes[0].changed,true);
});
test("Unclear, invalid or unmatched readings never overwrite a date",()=>{
  for(const [date,clarity] of [["09.11.2026","unclear"],["09.11.20?6","clear"],["09.11.2025","not_visible"],["not a date","clear"]]){
    const doc={issue_date:"09.11.2020"},regions=evidence("09.11.2026");
    assert.equal(context.apply(doc,regions,context.request(doc,regions),result(date,clarity)).length,0);
    assert.equal(doc.issue_date,"09.11.2020");
    assert.equal(regions[0].visual_clarity,"slight_uncertainty");
  }
});
test("Independent model reread is bounded, image-grounded, and no unrelated fields are altered",async()=>{
  const source={issue_date:"09.11.2020",grand_total:"367.20"};
  const regions=evidence("09.11.2026");
  let calls=0;
  context.fetch=async(_url,opts)=>{
    calls++;
    const data=JSON.parse(opts.body);
    assert.match(data.contents[0].parts[0].text,/Ignore the proposed value/);
    assert.match(data.contents[0].parts[0].text,/2020 versus 2026/);
    return {ok:true,json:async()=>({candidates:[{content:{parts:[{
      text:JSON.stringify({readings:result("09.11.2026")})
    }]}}]})};
  };
  const changes=await context.run(new Uint8Array([1]),"image/jpeg",source,regions);
  assert.equal(calls,1);assert.equal(changes.length,1);
  assert.equal(source.issue_date,"09.11.2026");assert.equal(source.grand_total,"367.20");
});
test("Extraction persists reconciled dates and auditable corrections, not guessed current year",()=>{
  const i=edge.indexOf("const [dateVisualCorrections,externalChecks]=await Promise.all([");
  const j=edge.indexOf("const warnings=validate(fields,type,regions,profile,crossContext);",i);
  assert.ok(i>0&&j>i);
  assert.match(edge.slice(i,j),/visuallyRecheckDates\(bytes,mime,fields,regions,timing\)/);
  assert.match(edge,/date_visual_corrections:dateVisualCorrections/);
  assert.doesNotMatch(edge.slice(begin,end),/new Date\(\)/);
});


for(const text of ["04/06/2026","04/06/26"])test("Clear matching printed ambiguous slash date "+text+" bypasses the provider but remains ambiguous",async()=>{
  const doc={issue_date:text};
  const regions=[{...evidence(text,"clear")[0],script_type:"printed",alternate_readings:[]}];
  const before=JSON.stringify({doc,regions});
  let calls=0,skips=0;
  context.fetch=async()=>{calls++;throw Error("Should not send a semantic-only check");};
  const result=await context.run(new Uint8Array([1]),"application/pdf",doc,regions,{count(name){if(name==="date_semantic_review_only")skips++;}});
  assert.equal(result.length,0);
  assert.equal(calls,0);
  assert.equal(skips,1);
  assert.equal(JSON.stringify({doc,regions}),before);
  assert.equal(vm.runInNewContext("canonicalDate("+JSON.stringify(text)+").status",context),"ambiguous");
  assert.equal(vm.runInNewContext("canonicalDate("+JSON.stringify(text)+").value",context),null);
});
test("Actual visual uncertainty, invalid dates, unknown scripts, or conflicting evidence still reread",()=>{
  const text="04/06/2026";
  const good={...evidence(text,"clear")[0],script_type:"printed",alternate_readings:[]};
  for(const regions of [
    [{...good,visual_clarity:"slight_uncertainty"}],
    [{...good,transcription:"04/06/2020"}],
    [{...good,alternate_readings:["04/06/2020"]}],
    [{...good,script_type:"handwritten"}],
    [{...good,script_type:"unknown"}],
    [{...good,transcription:null}],
    [good,{...good,page:2,transcription:"04/08/2026"}],
    [good,{...good,page:2,visual_clarity:"ambiguous"}],
    [{...good,alternate_readings:null}]
  ])assert.equal(context.request({issue_date:text},regions).length,1);
  for(const raw of ["00/06/2026","04/00/2026","04/06/2200","31.02.2026","04/06/99","not a date"]){
    assert.equal(context.request({issue_date:raw},[{...good,transcription:raw}]).length,1,raw);
  }
  assert.equal(context.request({issue_date:text},[good,{...good,page:2}]).length,0);
});
test("Semantic-only dates do not suppress independent reads for other fields",()=>{
  const text="04/06/2026";
  const regions=[{...evidence(text,"clear")[0],script_type:"printed",alternate_readings:[]},
    {...evidence("09.11.2026","slight_uncertainty")[0],field_path:"delivery_date"}];
  const requests=context.request({issue_date:text,delivery_date:"09.11.2020"},regions);
  assert.equal(requests.length,1);
  assert.equal(requests[0].field_path,"delivery_date");
});
test("Normalization still flags ambiguity and Jar still requires review",()=>{
  assert.match(edge,/else if\(DATE_FIELDS\.has\(name\)\)add\(name,raw,v=>\{/);
  assert.match(edge,/return contextual\|\|[\s\S]{0,180}\|\|parsed;/);
  assert.match(edge,/issue\(path,result\.status,item\.reason\)/);
  const ramp=fs.readFileSync(path.join(__dirname,"../site/ramp-review.js"),"utf8");
  assert.match(ramp,/normalizationIssue&&entry\.level==="green"/);
  assert.match(ramp,/entry\.level="yellow"/);
});

test("review-time date verification is opt-in, source-bound, at-most-once and never overwrites approved data",()=>{
  assert.match(edge,/form\.get\("review_time_verification"\)==="1"&&!backgroundJobId&&!parentId&&!nestedPrimary/);
  const endpoint=edge.slice(edge.indexOf("async function runReviewVerification("),edge.indexOf("async function extract("));
  assert.match(endpoint,/await sha256\(bytes\)!==source.source_sha256/);
  assert.match(endpoint,/created_by:"eq\."\+principal.user_id/);
  assert.match(endpoint,/resolution=ignore-duplicates,return=representation/);
  assert.match(endpoint,/u\.verified_date===source.extracted_data\[u.field_path\]/);
  assert.doesNotMatch(endpoint,/database\(principal,"PATCH","document_records"/);
  assert.match(edge,/if\(unresolved\)return error\("Review the pending field before approval/);
});
test("same printed date can resolve; different, ambiguous and conflicting results remain manual",()=>{
  const a=edge.indexOf("function reviewWarningRelated("),b=edge.indexOf("async function loadReviewVerification",a);
  const ctx={};vm.runInNewContext(edge.slice(a,b)+"\nthis.verify=reviewVerifiedPaths;",ctx);
  const source={issue_date:"09.11.2026"},plan={date_paths:["issue_date"]};
  const match=[{field_path:"issue_date",verified_date:"09.11.2026"}];
  assert.equal(ctx.verify(source,match,[],{issues:[]},{checks:[]},plan)[0],"issue_date");
  assert.equal(ctx.verify(source,[{...match[0],verified_date:"09.11.2020"}],[],{issues:[]},{checks:[]},plan).length,0);
  assert.equal(ctx.verify(source,match,["Cross-check discrepancy: issue_date"],{issues:[]},{checks:[]},plan).length,0);
  assert.equal(ctx.verify(source,match,[],{issues:[{field_path:"issue_date"}]},{checks:[]},plan).length,0);
});

test("Clear matching space-separated fuel date needs no extra visual model request",()=>{
  const doc={delivery_date:"27 11 26"};
  const regions=[{...evidence("27 11 26","clear")[0],field_path:"delivery_date",script_type:"handwritten",alternate_readings:[]}];
  assert.equal(context.request(doc,regions).length,0);
  assert.equal(vm.runInNewContext('canonicalDate("27 11 26").value',context),"2026-11-27");
});

test("Labeled ambiguous dates avoid redundant rereading but retain semantic review",()=>{
  const date="01-12-2026";const row={...evidence("Date "+date,"clear")[0],field_path:"delivery_date",script_type:"printed",alternate_readings:[]};
  assert.equal(context.request({delivery_date:date},[row]).length,0);
  assert.equal(context.request({delivery_date:date},[{...row,transcription:"Date 02-12-2026"}]).length,1);
  assert.equal(vm.runInNewContext('canonicalDate("01-12-2026").status',context),"ambiguous");
});

test("Clear unambiguous US date bypasses unnecessary visual reread, but uncertain digits do not",()=>{
 const raw="04/15/2026";const row={...evidence(raw,"clear")[0],script_type:"printed",alternate_readings:[]};
 assert.equal(context.request({issue_date:raw},[row]).length,0);
 assert.equal(context.request({issue_date:raw},[{...row,visual_clarity:"slight_uncertainty"}]).length,1);
 assert.equal(vm.runInNewContext('canonicalDate("04/15/2026").value',context),"2026-04-15");
});


test("Independent visual reread resolves OCR uncertainty without guessing day/month order",()=>{
 for(const raw of ["02/12/2026","02-12-2026","02 12 2026"]){
  const doc={issue_date:raw},regions=[{...evidence(raw)[0],script_type:"printed",alternate_readings:[raw.replace("2026","2025")]}];
  const changes=context.apply(doc,regions,context.request(doc,regions),result(raw));
  assert.equal(changes.length,1,raw);
  assert.equal(changes[0].normalized,null);
  assert.equal(regions[0].visual_clarity,"clear");
  assert.equal(regions[0].alternate_readings.length,0);
  assert.equal(doc.issue_date,raw);
 }
 const doc={issue_date:"02/12/2025"},regions=[{...evidence("02/12/2026")[0],script_type:"printed"}];
 const updates=context.apply(doc,regions,context.request(doc,regions),result("02/12/2026"));
 assert.equal(updates[0].changed,true);
 assert.equal(doc.issue_date,"02/12/2026");
 for(const bad of ["00/12/2026","02/00/2026","02/12/2200","02/12/99"]){
  const input={issue_date:"02/12/2026"},rows=evidence(input.issue_date);
  assert.equal(context.apply(input,rows,context.request(input,rows),result(bad)).length,0,bad);
 }
});
