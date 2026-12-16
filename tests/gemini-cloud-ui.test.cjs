const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { File } = require("node:buffer");
const { webcrypto } = require("node:crypto");

const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const code = read("supabase/functions/billy-vision/index.ts");
const auth = read("site/accounts.js"), config = read("site/account-config.js");
const app = read("site/app.js"), review = read("site/vision-review.js");
const flow = read("site/simple.js");
const ORG = "22222222-2222-4222-8222-222222222222";
const UID = "11111111-1111-4111-8111-111111111111";
const authHeaders = {
  "Authorization": "Bearer " + "X".repeat(40),
  "X-Billy-Organization": ORG,
  "apikey": "sb_publishable_synthetic",
};
const doc = {
  supplier_name:"TEST SUPPLIER", supplier_tax_id:null,
  customer_name:null,invoice_number:"INV-42",issue_date:"2026-11-07",
  due_date:null,currency:"RON",subtotal:"100.00",vat_total:"19.00",
  grand_total:"119.00",lines:[],notes:[]
};
const regions = [{
  field_path:"invoice_number",page:1,box_2d:[100,100,130,500],
  transcription:"INV-42",visual_clarity:"clear",script_type:"printed",
  alternate_readings:[],visual_reason:null
}];

function mockBackend(opts={}) {
  const stored=new Map(), calls=[], examples=[...(opts.preloadedExamples||[])], googlePrompts=[], completenessPrompts=[], financialLinks=[];
  let handler;
  const googleResponse=()=>new Response(JSON.stringify({
    candidates:[{content:{parts:[{text:JSON.stringify({...opts.fuelDoc||doc,regions:opts.regions||regions,document_language:opts.language||"en",english_translations:opts.englishTranslations||[],document_context:opts.semanticContext,semantic_interpretations:opts.semanticCandidates})}]}}],
    usageMetadata:{promptTokenCount:1000,candidatesTokenCount:120,totalTokenCount:1120}
  }),{status:200,headers:{"Content-Type":"application/json"}});
  const mockFetch=async (input, init={})=>{
    const url=new URL(String(input));calls.push({url:url.href,method:init.method||"GET"});
    if(url.pathname.endsWith("/auth/v1/user"))
      return new Response(JSON.stringify({id:UID,email_confirmed_at:"2026-01-01T00:00:00Z"}),{status:200});
    if(url.pathname.endsWith("/organization_memberships"))
      return new Response(JSON.stringify(opts.noMembership?[]:[{role:"owner"}]),{status:200});
    if(url.hostname==="generativelanguage.googleapis.com"){
      const body=JSON.parse(init.body);
      const prompt=body.contents[0].parts[0].text||"";
      if(prompt.startsWith("INDEPENDENT MISSING FIELD AUDIT")){
        calls[calls.length-1].purpose="completeness";
        completenessPrompts.push(prompt);
        return new Response(JSON.stringify({candidates:[{content:{parts:[{
          text:JSON.stringify({readings:opts.completenessReadings||[]})
        }]}}]}),{status:200,headers:{"Content-Type":"application/json"}});
      }
      googlePrompts.push(prompt);
      if(prompt.includes("SECOND independent visual inspection")){
        const assessments=opts.issueAssessments||[];
        return new Response(JSON.stringify({candidates:[{content:{parts:[{
          text:JSON.stringify({assessments})
        }]}}]}),{status:200,headers:{"Content-Type":"application/json"}});
      }
      if(prompt.includes("Independently check whether the supplied field values")){
        const checks=opts.recheckChecks||[
          {field_path:"supplier_name",status:"match",reason:"Visible"},
          {field_path:"invoice_number",status:"match",reason:"Visible"},
          {field_path:"issue_date",status:"match",reason:"Visible"},
          {field_path:"currency",status:"match",reason:"Visible"},
          {field_path:"subtotal",status:"match",reason:"Visible"},
          {field_path:"vat_total",status:"match",reason:"Visible"},
          {field_path:"grand_total",status:"match",reason:"Visible"}
        ];
        return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({checks})}]}}]}),{
          status:200,headers:{"Content-Type":"application/json"}
        });
      }
      return googleResponse();
    }
    if(url.pathname.endsWith("/billy_intelligence_examples")){
      if(init.method==="POST"){
        if(opts.memorySaveFails)return new Response("Unavailable",{status:503});
        const rows=JSON.parse(init.body);
        examples.push(...rows);
        return new Response(JSON.stringify(rows),{status:201});
      }
      if(opts.memoryReadFails)return new Response("Unavailable",{status:503});
      const org=url.searchParams.get("organization_id")?.replace(/^eq\./,"");
      const type=url.searchParams.get("document_type")?.replace(/^eq\./,"");
      const issue=url.searchParams.get("issue_key")?.replace(/^eq\./,"");
      const rows=examples.filter(row=>row.organization_id===org&&
        (!type||row.document_type===type)&&(!issue||row.issue_key===issue));
      return new Response(JSON.stringify(rows.reverse()),{status:200});
    }
    // Empty vendor dictionary in synthetic test team; real alias writes are
    // exercised separately by vendor-alias-memory tests.
    if(url.pathname.endsWith("/billy_vendors")||
       url.pathname.endsWith("/billy_vendor_aliases"))
      return new Response("[]",{status:200});
    if(url.pathname.endsWith("/billy_financial_allocations"))
      return new Response("[]",{status:200});
    if(url.pathname.endsWith("/billy_financial_links")){
      if(init.method==="POST"){
        const item={...JSON.parse(init.body),
          id:"33333333-3333-4333-8333-"+String(financialLinks.length+1).padStart(12,"0"),
          created_at:"2026-11-14T00:00:00Z"};
        financialLinks.push(item);
        return new Response(JSON.stringify([item]),{status:201});
      }
      if(init.method==="PATCH"){
        const link=financialLinks.find(x=>x.id===url.searchParams.get("id")?.slice(3)&&x.state==="active");
        if(!link)return new Response("[]",{status:200});
        Object.assign(link,JSON.parse(init.body));
        return new Response(JSON.stringify([{id:link.id}]),{status:200});
      }
      let rows=[...financialLinks];
      if(url.searchParams.get("state"))rows=rows.filter(x=>x.state===url.searchParams.get("state").slice(3));
      if(url.searchParams.get("id"))rows=rows.filter(x=>x.id===url.searchParams.get("id").slice(3));
      if(url.searchParams.get("payment_document_id"))
        rows=rows.filter(x=>x.payment_document_id===url.searchParams.get("payment_document_id").slice(3));
      const or=url.searchParams.get("or");
      if(or){
        const match=or.match(/^\(expense_document_id\.eq\.([^,]+),payment_document_id\.eq\.([^\)]+)\)$/);
        if(match)rows=rows.filter(x=>x.expense_document_id===match[1]||x.payment_document_id===match[2]);
      }
      return new Response(JSON.stringify(rows),{status:200});
    }
    if(url.pathname.endsWith("/document_records")){
      if(init.method==="DELETE"){
        const id=url.searchParams.get("id")?.replace(/^eq\./,"");
        const org=url.searchParams.get("organization_id")?.replace(/^eq\./,"");
        const creator=url.searchParams.get("created_by")?.replace(/^eq\./,"");
        const record=stored.get(id);
        if(!record||record.organization_id!==org||record.created_by!==creator)
          return new Response("[]",{status:200});
        stored.delete(id);
        for(let i=examples.length-1;i>=0;i--)
          if(examples[i].source_record_id===id)examples.splice(i,1);
        return new Response(JSON.stringify([{id}]),{status:200});
      }
      if(init.method==="POST"){
        const entry=JSON.parse(init.body);
        stored.set(entry.id,entry);
        return new Response(JSON.stringify([entry]),{status:201});
      }
      if(init.method==="PATCH"){
        const id=url.searchParams.get("id").replace(/^eq\./,"");
        const existing=stored.get(id);
        if(!existing||existing.state!=="extracted")return new Response("[]",{status:200});
        Object.assign(existing,JSON.parse(init.body));
        return new Response(JSON.stringify([{id}]),{status:200});
      }
      const filters=["id","organization_id","created_by","source_sha256","document_type","state","parent_document_id"];
      let list=[...stored.values()].filter(item=>filters.every(field=>{
        const expected=url.searchParams.get(field);
        if(!expected)return true;
        if(expected==="is.null")return item[field]==null;
        if(expected.startsWith("in.(")&&expected.endsWith(")"))
          return expected.slice(4,-1).split(",").includes(item[field]);
        return expected==="eq."+item[field];
      }));
      if(url.searchParams.get("order")==="created_at.desc")list=list.reverse();
      const offset=Number(url.searchParams.get("offset")||0);
      const limit=Number(url.searchParams.get("limit")||list.length);
      return new Response(JSON.stringify(list.slice(offset,offset+limit)),{status:200});
    }
    throw Error("Unexpected endpoint in test: "+url.href);
  };
  const sandbox={
    // Freeze only explicitly time-dependent fixtures, not the live implementation.
    ...(opts.now?{Date:class extends Date{
      constructor(...args){super(...(args.length?args:[opts.now]));}
      static now(){return new Date(opts.now).getTime();}
    }}:{}),
    Deno:{env:{get:key=>({
      SUPABASE_URL:"https://synthetic.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY:"super_secret_server_only",
      GEMINI_API_KEY:opts.missingKey?"":"synthetic_google_secret"
    }[key]||"")},serve:fn=>{handler=fn;}},
    fetch:mockFetch,Response,File,URL,URLSearchParams,FormData,Headers,
    AbortSignal,Uint8Array,crypto:webcrypto,btoa,console,TextEncoder,TextDecoder,ReadableStream
  };
  vm.runInNewContext(read("supabase/functions/billy-vision/airport-intelligence.js")+code.replace('import "./airport-intelligence.js";',""),sandbox,{filename:"billy-vision/index.ts"});
  assert.equal(typeof handler,"function");
  const call=(route,method="GET",extra={})=>new Request(
    "https://synthetic.supabase.co/functions/v1/billy-vision"+route,
    {method,headers:authHeaders,...extra}
  );
  return {handler,call,stored,calls,examples,googlePrompts,completenessPrompts,financialLinks};
}

test("Authenticated Financial P0 links one approved nested POS and allows audited unlink request",async()=>{
  const {handler,call,stored,financialLinks}=mockBackend({now:"2026-11-15T12:00:00Z"});
  const parentId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const childId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const parentDoc={...doc,supplier_name:"Bacau Airport",grand_total:"367.20",
    currency:"EUR",issue_date:"2026-11-09",invoice_number:"B-10"};
  const parent={
    id:parentId,organization_id:ORG,created_by:UID,
    state:"approved",document_type:"invoice",parent_document_id:null,
    original_storage_key:"private/test-parent/original.jpg",
    reviewed_data:parentDoc,
    review_metadata:{classification:{profile:"handling_invoice",expense_category:"handling"},
      normalization:{approved:{values:{grand_total:367.2,currency:"EUR",issue_date:"2026-11-09"},fields:{}}}},
    source_sha256:"a".repeat(64)
  };
  const child={
    id:childId,organization_id:ORG,created_by:UID,
    state:"extracted",document_type:"invoice",parent_document_id:parentId,
    relationship_type:"attached_document",extracted_data:{...parentDoc,supplier_name:"Bacau Airport"},
    review_metadata:{classification:{profile:"payment_slip",expense_category:"unknown"}},
    regions_data:[],source_sha256:"b".repeat(64)
  };
  stored.set(parentId,parent);stored.set(childId,child);
  const approve=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:childId,document_type:"invoice",confirmed:true,
      document:{...child.extracted_data,card_last4:"••••2212",
        transaction_status:null,lines:[],notes:[]}})
  }));
  assert.equal(approve.status,200,await approve.text());
  const saved=stored.get(childId);
  assert.equal(saved.reviewed_data.card_last4,"2212");
  assert.equal(financialLinks.length,1);
  assert.equal(financialLinks[0].payment_result,"unverified");
  assert.equal(financialLinks[0].amount_minor,36720);
  const summary=await handler(call("/api/vision/financial"));
  assert.equal(summary.status,200);
  const data=await summary.json();
  assert.equal(data.counts.linked,1);
  assert.equal(data.trend.end_date,"2026-11-15");
  assert.equal(data.trend.groups.find(x=>x.currency==="EUR").total_minor,36720,
    "Approved POS is not a second expense");
  const detail=await handler(call("/api/vision/financial?record_id="+parentId));
  assert.equal(detail.status,200);
  assert.equal((await detail.json()).links[0].related.card_last4,"2212");
  const unauthorized=await handler(new Request(
    "https://synthetic.supabase.co/functions/v1/billy-vision/api/vision/financial",
    {headers:{"X-Billy-Organization":ORG}}));
  assert.equal(unauthorized.status,401);
  const unlink=await handler(call("/api/vision/financial-unlink","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({link_id:financialLinks[0].id})
  }));
  assert.equal(unlink.status,200,await unlink.text());
  assert.equal(financialLinks[0].state,"revoked");
  const empty=await handler(call("/api/vision/financial?record_id="+parentId));
  assert.equal(empty.status,200);
  const suggested=await empty.json();
  assert.equal(suggested.links.length,0);
  assert.equal(suggested.suggested_link.payment_document_id,childId);
  const relink=await handler(call("/api/vision/financial-link","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({expense_document_id:parentId,payment_document_id:childId})
  }));
  assert.equal(relink.status,200,await relink.text());
  assert.equal(financialLinks.filter(x=>x.state==="active").length,1);
});
test("Gemini is server-side; PWA uses Supabase HTTPS and public key only",()=>{
  assert.match(config,/apiUrl: "https:\/\/ookafdnvavohfopxfxpf\.supabase\.co\/functions\/v1\/billy-vision"/);
  assert.match(auth,/"apikey":config\.publishableKey/);
  assert.match(app,/\/api\/vision\/health/);
  assert.match(app,/\/api\/vision\/extract/);
  assert.match(review,/\/api\/vision\/approve/);
  assert.match(flow,/\/api\/vision\/records/);
  assert.doesNotMatch(config,/GEMINI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|sb_secret_/);
  assert.match(code,/GEMINI_API_KEY/);
  assert.doesNotMatch(code,/handwriting_inference|second_opinion\(/);
});

test("Vision health recognizes both public and function-local Supabase paths",async()=>{
  const {handler}=mockBackend();
  const paths=[
    "/api/vision/health",
    "/billy-vision/api/vision/health",
    "/functions/v1/billy-vision/api/vision/health"
  ];
  for(const pathname of paths){
    const response=await handler(new Request("https://synthetic.supabase.co"+pathname,{headers:authHeaders}));
    assert.equal(response.status,200,pathname);
    assert.equal((await response.json()).status,"online");
  }
  const missing=await handler(new Request("https://synthetic.supabase.co/billy-vision/api/vision/unknown",{headers:authHeaders}));
  assert.equal(missing.status,404);
});

test("Cloud health reports missing Gemini secret without exposing it",async()=>{
  const {handler,call}=mockBackend({missingKey:true});
  const r=await handler(call("/api/vision/health"));
  assert.equal(r.status,200);
  const data=await r.json();
  assert.equal(data.configured,false);
  assert.equal(data.excel_write_enabled,false);
  assert.equal(data.handwriting.enabled,false);
  assert.equal(JSON.stringify(data).includes("super_secret_server_only"),false);
});

test("Valid signed-in team member can extract, review, approve and list a document",async()=>{
  const {handler,call,stored}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,5,6,7,8])],"test.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extracted=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(extracted.status,200);
  const result=await extracted.json();
  assert.equal(result.invoice.invoice_number,"INV-42");
  assert.equal(result.regions.length,1);
  assert.equal(Object.hasOwn(result,"handwriting_second_opinion"),false);
  assert.equal(result.confidence,null);
  assert.equal(stored.size,1);
  const record=stored.get(result.extraction_id);
  assert.equal(record.source_sha256.length,64);
  assert.equal(record.extracted_data.invoice_number,"INV-42");
  assert.equal(record.reviewed_data,undefined);
  assert.equal(Object.hasOwn(record,"original_file"),false);
  const approval=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({
      extraction_id:result.extraction_id,document_type:"invoice",
      confirmed:true,document:{...result.invoice,invoice_number:"INV-43"}
    })
  }));
  assert.equal(approval.status,200);
  const approved=await approval.json();
  assert.equal(approved.correction_count,1);
  assert.equal(approved.posted_to_excel,false);
  assert.equal(stored.get(result.extraction_id).reviewed_data.invoice_number,"INV-43");
  const list=await handler(call("/api/vision/records"));
  assert.equal(list.status,200);
  assert.equal((await list.json()).records.length,1);
  const repeat=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({
      extraction_id:result.extraction_id,document_type:"invoice",
      confirmed:true,document:result.invoice
    })
  }));
  assert.equal(repeat.status,409);
});

test("Member verification is mandatory, even when a browser sends an organization ID",async()=>{
  const {handler,call}=mockBackend({noMembership:true});
  const response=await handler(call("/api/vision/health"));
  assert.equal(response.status,401);
});

test("Untrusted origins cannot call Gemini",async()=>{
  const {handler,call}=mockBackend();
  const response=await handler(call("/api/vision/health","GET",{
    headers:{...authHeaders,Origin:"https://evil.example"}
  }));
  assert.equal(response.status,403);
});

test("Fuel Release meter arithmetic is independent of OCR certainty and preserves the raw label",async()=>{
  const fuelDoc={
    release_number:"29097",supplier_name:"THE PENNSYLVANIA STATE UNIVERSITY",
    operator_name:"NET JETS",airport:"KUNV",aircraft_registration:"N776QS",
    flight_number:null,delivery_date:"04-03-24",fuel_type:"JET A",
    requested_quantity:null,delivered_quantity:"1417",quantity_unit:"GAL",
    truck_identifier:null,fueler_name:null,receiver_name:null,
    meter_start:"4301809",meter_finish:"4303226",
    handwritten_entries:[{
      label:"AIRCRAFT TYPE",transcription:"NET JETS",legibility:"clear",
      interpreted_as:"operator_name"
    }],notes:["Meter readings faint in the source."]
  };
  const fuelRegions=[{
    field_path:"meter_start",page:1,box_2d:[200,100,230,300],
    transcription:"4301809",visual_clarity:"slight_uncertainty",script_type:"printed",
    alternate_readings:[],visual_reason:"Faint dot-matrix digits"
  }];
  const {handler,call,stored}=mockBackend({fuelDoc,regions:fuelRegions});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,5,6])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const extraction=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(extraction.status,200);
  const prediction=await extraction.json();
  assert.equal(prediction.fuel_release.meter_start,"4301809");
  assert.equal(prediction.fuel_release.meter_finish,"4303226");
  assert.deepEqual(JSON.parse(JSON.stringify(prediction.fuel_release.handwritten_entries[0])),{
    label:"AIRCRAFT TYPE",transcription:"NET JETS",legibility:"clear",
    interpreted_as:"operator_name"
  });
  assert.ok(!prediction.validation_warnings.some(w=>w.includes("Meter arithmetic matches")));
  assert.ok(prediction.validation_warnings.some(w=>w.includes("Needs verification: meter_start")));
  const source=stored.get(prediction.extraction_id);
  assert.equal(source.extracted_data.meter_finish,"4303226");
  const unresolvedDate=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:prediction.extraction_id,document_type:"fuel_release",document:prediction.fuel_release,confirmed:true})
  }));
  assert.equal(unresolvedDate.status,409,"An ambiguous fuel date must not pass approval");
  assert.match((await unresolvedDate.json()).detail,/YYYY-MM-DD/);
  assert.equal(source.state,"extracted");
  const reviewed={...prediction.fuel_release,meter_finish:"4303225",delivery_date:"2024-04-03"};
  const approval=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:prediction.extraction_id,document_type:"fuel_release",document:reviewed,confirmed:true,manual_confirmations:["aircraft_registration"]})
  }));
  assert.equal(approval.status,200);
  assert.ok((await approval.json()).validation_warnings.some(w=>w.includes("Meter mismatch")));
  assert.equal(source.extracted_data.meter_finish,"4303226");
  assert.equal(source.reviewed_data.meter_finish,"4303225");
  assert.equal(source.extracted_data.delivery_date,"04-03-24");
  assert.equal(source.review_metadata.normalization.approved.values.delivery_date,"2024-04-03");
  const records=await handler(call("/api/vision/records"));
  const record=(await records.json()).records[0];
  assert.equal(record.extracted_data.meter_finish,"4303226");
  assert.equal(record.reviewed_data.meter_finish,"4303225");
  assert.ok(!record.original_validation_warnings.some(w=>w.includes("Meter arithmetic matches")));
});

test("Meter mismatch, suspicious digits, and unclear regions are flagged",()=>{
  // Execute helper functions in the real Edge Function code, not a second JS implementation.
  const sandbox={Deno:{serve:()=>{}},Response,URL,console};
  vm.runInNewContext(read("supabase/functions/billy-vision/airport-intelligence.js")+code.replace('import "./airport-intelligence.js";',""),sandbox);
  const valid=()=>({
    release_number:"",supplier_name:"",operator_name:"",airport:"",aircraft_registration:"N776QS",
    flight_number:null,delivery_date:"04-13-24",fuel_type:"JET A",
    requested_quantity:null,delivered_quantity:"1416",quantity_unit:"GAL",
    truck_identifier:null,fueler_name:null,receiver_name:null,meter_start:"4301809",meter_finish:"4303226",
    handwritten_entries:[],notes:[]
  });
  const one=valid();
  assert.ok(vm.runInNewContext("validate",sandbox)(one,"fuel_release",[])
    .some(w=>w.includes("Meter mismatch")));
  one.meter_start="43O1809";
  assert.ok(vm.runInNewContext("validate",sandbox)(one,"fuel_release",[])
    .some(w=>w.includes("invalid or ambiguous digits")));
});

test("Recheck compares reviewed values against the exact original file without overwriting source",async()=>{
  const {handler,call,stored,calls}=mockBackend({recheckChecks:[
    {field_path:"supplier_name",status:"match",reason:"Visible"},
    {field_path:"invoice_number",status:"mismatch",reason:"Image clearly says INV-42"},
    {field_path:"grand_total",status:"unclear",reason:"Faint printed digits"}
  ]});
  const bytes=new Uint8Array([255,216,5,6,7,8]);
  const form=new FormData();
  form.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extracted=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(extracted.status,200);
  const data=await extracted.json();
  const amended={...data.invoice,invoice_number:"INV-43"};
  const check=new FormData();
  check.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  check.append("document_type","invoice");
  check.append("extraction_id",data.extraction_id);
  check.append("reviewed_document",JSON.stringify(amended));
  const response=await handler(call("/api/vision/recheck","POST",{body:check}));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.checks.find(x=>x.field_path==="invoice_number").status,"mismatch");
  assert.equal(result.checks.find(x=>x.field_path==="grand_total").status,"unclear");
  assert.equal(result.approval_unlocked,false);
  assert.ok(result.unverified_count>=2);
  assert.ok(result.checks.every(x=>x.status!=="match"||x.field_path!=="grand_total"));
  assert.equal(stored.get(data.extraction_id).extracted_data.invoice_number,"INV-42");
  assert.equal(stored.get(data.extraction_id).reviewed_data,undefined);
  assert.equal(calls.filter(x=>x.url.includes("generativelanguage.googleapis.com")&&x.purpose!=="completeness").length,2);
  const tampered=new FormData();
  tampered.append("file",new File([new Uint8Array([255,216,9])],"doc.jpg",{type:"image/jpeg"}));
  tampered.append("document_type","invoice");
  tampered.append("extraction_id",data.extraction_id);
  tampered.append("reviewed_document",JSON.stringify(amended));
  const rejected=await handler(call("/api/vision/recheck","POST",{body:tampered}));
  assert.equal(rejected.status,409);
});

test("Recheck treats omitted AI field checks as unclear, never green",async()=>{
  const {handler,call}=mockBackend({recheckChecks:[]});
  const bytes=new Uint8Array([255,216,5,6,7,8]);
  const form=new FormData();
  form.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extracted=await handler(call("/api/vision/extract","POST",{body:form}));
  const prediction=await extracted.json();
  const check=new FormData();
  check.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  check.append("document_type","invoice");
  check.append("extraction_id",prediction.extraction_id);
  check.append("reviewed_document",JSON.stringify(prediction.invoice));
  const response=await handler(call("/api/vision/recheck","POST",{body:check}));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.ok(result.checked_count>0);
  assert.equal(result.checked_count,result.unverified_count);
  assert.ok(result.checks.every(x=>x.status==="unclear"));
});

test("Not-on-document fields stay empty, are skipped during recheck, and persist as operator metadata",async()=>{
  const {handler,call,stored,calls}=mockBackend({recheckChecks:[
    {field_path:"supplier_name",status:"match",reason:"Visible on invoice"},
    {field_path:"invoice_number",status:"match",reason:"Visible on invoice"}
  ]});
  const bytes=new Uint8Array([255,216,5,6,7,8]);
  const initial=new FormData();
  initial.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  initial.append("document_type","invoice");
  const extraction=await handler(call("/api/vision/extract","POST",{body:initial}));
  assert.equal(extraction.status,200);
  const data=await extraction.json();
  const doc={...data.invoice,grand_total:null};
  const absent=["grand_total"];
  const form=new FormData();
  form.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  form.append("extraction_id",data.extraction_id);
  form.append("reviewed_document",JSON.stringify(doc));
  form.append("not_on_document",JSON.stringify(absent));
  const response=await handler(call("/api/vision/recheck","POST",{body:form}));
  assert.equal(response.status,200);
  const checked=await response.json();
  assert.deepEqual(Array.from(checked.skipped_not_on_document),absent);
  assert.ok(!checked.checks.some(c=>c.field_path==="grand_total"));
  // Recheck must not silently repopulate the value or change the original extraction.
  assert.equal(stored.get(data.extraction_id).extracted_data.grand_total,"119.00");
  const approval=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:data.extraction_id,document_type:"invoice",document:doc,confirmed:true,not_on_document:absent})
  }));
  assert.equal(approval.status,200);
  const saved=stored.get(data.extraction_id);
  assert.equal(saved.reviewed_data.grand_total,null);
  assert.deepEqual(Array.from(saved.review_metadata.not_on_document),absent);
  assert.equal(saved.review_metadata.origin,"operator_confirmation");
  const history=await handler(call("/api/vision/records"));
  assert.equal(history.status,200);
  const record=(await history.json()).records[0];
  assert.deepEqual(Array.from(record.review_metadata.not_on_document),absent);
  assert.equal(calls.filter(c=>c.url.includes("generativelanguage.googleapis.com")&&c.purpose!=="completeness").length,2);
});

test("The backend rejects attempts to mark populated or unknown fields absent",async()=>{
  const {handler,call}=mockBackend();
  const bytes=new Uint8Array([255,216,5,6,7,8]);
  const initial=new FormData();
  initial.append("file",new File([bytes],"doc.jpg",{type:"image/jpeg"}));
  initial.append("document_type","invoice");
  const extraction=await handler(call("/api/vision/extract","POST",{body:initial}));
  assert.equal(extraction.status,200);
  const data=await extraction.json();
  for(const absent of [["grand_total"],["not_a_real_field"]]){
    const approval=await handler(call("/api/vision/approve","POST",{
      headers:{...authHeaders,"Content-Type":"application/json"},
      body:JSON.stringify({extraction_id:data.extraction_id,document_type:"invoice",
        document:data.invoice,confirmed:true,not_on_document:absent})
    }));
    assert.equal(approval.status,400);
  }
});


test("Cloud review never retrieves or trains on historical documents",async()=>{
  const {handler,call,calls,stored}=mockBackend();
  const f=new FormData();
  f.append("file",new File([new Uint8Array([255,216,7])],"unique.jpg",{type:"image/jpeg"}));
  f.append("document_type","invoice");
  const e=await handler(call("/api/vision/extract","POST",{body:f}));
  assert.equal(e.status,200);
  const parsed=await e.json();
  assert.equal(Object.hasOwn(parsed,"intelligence"),false);
  assert.equal(Object.hasOwn(parsed,"intelligence_audit"),false);
  const a=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,
      document_type:"invoice",document:parsed.invoice,confirmed:true,
      manual_confirmations:["grand_total"]})
  }));
  assert.equal(a.status,200);
  assert.equal(Object.hasOwn(await a.json(),"intelligence"),false);
  assert.deepEqual(Array.from(stored.get(parsed.extraction_id).review_metadata.manual_confirmations),["grand_total"]);
  assert.equal(calls.filter(c=>c.url.includes("billy_intelligence_examples")).length,0);
  assert.equal((await handler(call("/api/vision/intelligence-audit"))).status,404);
});

test("Creator can delete one cloud document without training-data side effects",async()=>{
  const {handler,call,stored,examples}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,7])],"file.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extracted=await handler(call("/api/vision/extract","POST",{body:form}));
  const data=await extracted.json();
  assert.equal(extracted.status,200);
  assert.equal(stored.has(data.extraction_id),true);
  examples.push({
    source_record_id:data.extraction_id,organization_id:ORG,document_type:"invoice",
    original_text:"OLD",corrected_text:"NEW",field_path:"supplier_name"
  });
  const deleted=await handler(call("/api/vision/delete","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({record_id:data.extraction_id})
  }));
  assert.equal(deleted.status,200);
  const json=await deleted.json();
  assert.equal(json.deleted,true);
  assert.equal(json.record_id,data.extraction_id);

  assert.equal(stored.has(data.extraction_id),false);
  assert.equal(examples.length,0);
  const history=await handler(call("/api/vision/records"));
  const records=(await history.json()).records;
  assert.equal(records.length,0);
  const again=await handler(call("/api/vision/delete","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({record_id:data.extraction_id})
  }));
  assert.equal(again.status,404);
});

test("Cloud deletion rejects other creators, malformed IDs and unauthenticated callers",async()=>{
  const {handler,call,stored}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,7])],"file.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extracted=await handler(call("/api/vision/extract","POST",{body:form}));
  const id=(await extracted.json()).extraction_id;
  stored.get(id).created_by="99999999-9999-4999-8999-999999999999";
  const request=record_id=>call("/api/vision/delete","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({record_id})
  });
  const notOwner=await handler(request(id));
  assert.equal(notOwner.status,404);
  assert.equal(stored.has(id),true);
  const malformed=await handler(request("../../records"));
  assert.equal(malformed.status,400);
  assert.equal(stored.has(id),true);
  const untrusted=await handler(call("/api/vision/delete","POST",{
    headers:{"Content-Type":"application/json","X-Billy-Organization":ORG,"apikey":"public"},
    body:JSON.stringify({record_id:id})
  }));
  assert.equal(untrusted.status,401);
  assert.equal(stored.has(id),true);
  const wrongMethod=await handler(call("/api/vision/delete","GET"));
  assert.equal(wrongMethod.status,405);
  assert.equal(stored.has(id),true);
});

test("List records supports paging through older documents for deletion",async()=>{
  const {handler,call,stored}=mockBackend();
  for(let i=0;i<53;i++){
    const id=String(i).padStart(8,"0")+"-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    stored.set(id,{
      id,created_by:UID,organization_id:ORG,state:"extracted",document_type:"invoice",
      extracted_data:doc,regions_data:[],review_metadata:{},validation_warnings:[]
    });
  }
  const page1=await handler(call("/api/vision/records"));
  assert.equal(page1.status,200);
  const first=await page1.json();
  assert.equal(first.records.length,50);
  assert.equal(first.has_more,true);
  assert.equal(first.next_offset,50);
  const page2=await handler(call("/api/vision/records?offset=50"));
  assert.equal(page2.status,200);
  const older=await page2.json();
  assert.equal(older.records.length,3);
  assert.equal(older.has_more,false);
  assert.equal(older.next_offset,null);
  assert.equal((await handler(call("/api/vision/records?offset=-1"))).status,400);
});

test("Handwritten feedback remains operator audit metadata only",async()=>{
  const {handler,call,stored,calls}=mockBackend();
  const f=new FormData();
  f.append("file",new File([new Uint8Array([255,216,3])],"note.jpg",{type:"image/jpeg"}));
  f.append("document_type","invoice");
  const scanned=await handler(call("/api/vision/extract","POST",{body:f}));
  const data=await scanned.json();
  const approved=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:data.extraction_id,document_type:"invoice",
      document:data.invoice,confirmed:true,manual_confirmations:["grand_total"]})
  }));
  assert.equal(approved.status,200);
  assert.equal(stored.get(data.extraction_id).review_metadata.manual_confirmations[0],"grand_total");
  assert.equal(calls.filter(c=>c.url.includes("billy_intelligence_examples")).length,0);
});

test("Spanish invoices show English descriptions while preserving source text and all monetary identifiers",async()=>{
  const source={...doc,
    supplier_name:"AEROPUERTO SERVICIOS S.L.",invoice_number:"FAC-2026-04",
    issue_date:"08/11/2026",currency:"EUR",subtotal:"150.00",vat_total:"0.00",grand_total:"150.00",
    lines:[{description:"Mantenimiento del motor",quantity:"1",unit_price:"150.00",
      net_amount:"150.00",vat_rate:"0",vat_amount:"0"}],
    notes:["Servicio completado"]
  };
  const translations=[
    {field_path:"lines[0].description",source_text:"Mantenimiento del motor",english_text:"Engine maintenance"},
    {field_path:"notes[0]",source_text:"Servicio completado",english_text:"Service completed"}
  ];
  const {handler,call,stored,googlePrompts}=mockBackend({
    fuelDoc:source,language:"es",englishTranslations:translations
  });
  const file=()=>{const form=new FormData();
    form.append("file",new File([new Uint8Array([255,216,42])],"factura.jpg",{type:"image/jpeg"}));
    form.append("document_type","invoice");return form;};
  const response=await handler(call("/api/vision/extract","POST",{body:file()}));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.translation.source_language,"es");
  assert.equal(result.translation.target_language,"en");
  assert.equal(result.translation.status,"translated");
  assert.equal(result.translation.translations.length,2);
  assert.equal(result.invoice.lines[0].description,"Engine maintenance");
  assert.equal(result.invoice.notes[0],"Service completed");
  assert.equal(result.invoice.invoice_number,"FAC-2026-04");
  assert.equal(result.invoice.supplier_name,"AEROPUERTO SERVICIOS S.L.");
  assert.equal(result.invoice.grand_total,"150.00");
  assert.equal(result.invoice.issue_date,"08/11/2026");
  assert.equal(stored.get(result.extraction_id).translation_metadata.translations[0].source_text,
    "Mantenimiento del motor");
  assert.equal(stored.get(result.extraction_id).extracted_data.lines[0].description,"Engine maintenance");

  const recheck=new FormData();
  recheck.append("file",new File([new Uint8Array([255,216,42])],"factura.jpg",{type:"image/jpeg"}));
  recheck.append("extraction_id",result.extraction_id);
  recheck.append("document_type","invoice");
  recheck.append("reviewed_document",JSON.stringify(result.invoice));
  recheck.append("not_on_document","[]");
  const check=await handler(call("/api/vision/recheck","POST",{body:recheck}));
  assert.equal(check.status,200);
  const prompt=googlePrompts.at(-1);
  assert.match(prompt,/source_text/);
  assert.match(prompt,/Mantenimiento del motor/);
  assert.match(prompt,/Engine maintenance/);
  assert.match(prompt,/English translations are not supposed to be literal character matches/);
});

test("Fuel Releases retain raw handwritten labels and text, adding English meaning separately",async()=>{
  const fuelDoc={
    release_number:"A-101",supplier_name:"EMPRESA DE COMBUSTIBLE",
    operator_name:null,airport:"MADRID BARAJAS",aircraft_registration:"EC-ABC",
    flight_number:null,delivery_date:"08/11/2026",fuel_type:"JET A-1",
    requested_quantity:null,delivered_quantity:"50",quantity_unit:"L",
    truck_identifier:null,fueler_name:null,receiver_name:null,meter_start:null,meter_finish:null,
    handwritten_entries:[{label:"TIPO DE AERONAVE",transcription:"AVIONETA LIGERA",
      legibility:"clear",interpreted_as:null}],notes:[]
  };
  const {handler,call,stored}=mockBackend({fuelDoc,language:"es",englishTranslations:[
    {field_path:"handwritten_entries[0].label",
      source_text:"TIPO DE AERONAVE",english_text:"Aircraft type"},
    {field_path:"handwritten_entries[0].transcription",
      source_text:"AVIONETA LIGERA",english_text:"Light aircraft"}
  ]});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,50])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  const entry=parsed.fuel_release.handwritten_entries[0];
  assert.equal(entry.label,"TIPO DE AERONAVE");
  assert.equal(entry.transcription,"AVIONETA LIGERA");
  assert.equal(entry.english_label,"Aircraft type");
  assert.equal(entry.english_translation,"Light aircraft");
  assert.equal(parsed.fuel_release.aircraft_registration,"EC-ABC");
  assert.equal(parsed.fuel_release.delivered_quantity,"50");
  assert.equal(parsed.fuel_release.fuel_type,"JET A-1");
  assert.equal(parsed.translation.translations.length,2);
  const approved=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",
      document:{...parsed.fuel_release,delivery_date:"2026-11-08"},confirmed:true,manual_confirmations:["aircraft_registration"]})
  }));
  assert.equal(approved.status,200);
  assert.equal(stored.get(parsed.extraction_id).extracted_data.delivery_date,"08/11/2026");
  assert.equal(stored.get(parsed.extraction_id).review_metadata.normalization.approved.values.delivery_date,"2026-11-08");
  assert.equal(stored.get(parsed.extraction_id).reviewed_data.handwritten_entries[0].english_translation,
    "Light aircraft");
});

test("Translation guard ignores invented paths, mismatched source text, and altered numeric tokens",async()=>{
  const source={...doc,lines:[{description:"Reparacion del motor 2",quantity:"1",
    unit_price:"100.00",net_amount:"100.00",vat_rate:"19",vat_amount:"19"}],
    notes:[]};
  const {handler,call}=mockBackend({fuelDoc:source,language:"es",englishTranslations:[
    {field_path:"supplier_name",source_text:"TEST SUPPLIER",english_text:"NOT THE SUPPLIER"},
    {field_path:"lines[0].description",source_text:"Other text",english_text:"Engine repair 2"},
    {field_path:"lines[0].description",source_text:"Reparacion del motor 2",english_text:"Engine repair 999"}
  ]});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,77])],"bad.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  assert.equal(parsed.invoice.supplier_name,"TEST SUPPLIER");
  assert.equal(parsed.invoice.lines[0].description,"Reparacion del motor 2");
  assert.equal(parsed.translation.status,"not_applied");
  assert.equal(parsed.translation.translations.length,0);
});

test("No duplicate-document or training workflow exists in cloud extraction",()=>{
  assert.doesNotMatch(code,/approvedIdenticalSource|lookupIssueMemory|billy_intelligence_examples|intelligence_audit/);
  assert.doesNotMatch(review,/intelligence_opt_in|handwriting\/examples|Submit & Learn/);
  assert.doesNotMatch(flow,/simpleInspectLearning|renderLearningAudit/);
  assert.match(code,/sha256\(bytes\)/); // Integrity check for a same-request recheck only.
});

test("Confidence Engine audit is value-free, versioned and approval-scoped",async()=>{
  const {handler,call,stored}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,9,9])],"audit.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extraction=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(extraction.status,200);
  const doc=await extraction.json();
  const audit={version:"1.0",field_reviews:[
    {field_path:"invoice_number",initial_level:"yellow",initial_signal:"competing_reading",
      final_level:"blue",action:"confirmed",document_text:"DO NOT SAVE"},
    {field_path:"grand_total",initial_level:"green",initial_signal:"no_flag",
      final_level:"green",action:"unreviewed"}
  ]};
  const approved=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:doc.extraction_id,document_type:"invoice",
      document:doc.invoice,confirmed:true,confidence_engine:audit})
  }));
  assert.equal(approved.status,200);
  const metadata=stored.get(doc.extraction_id).review_metadata;
  assert.equal(metadata.confidence_engine.version,"1.0");
  assert.equal(metadata.confidence_engine.source,"client_observed");
  assert.equal(metadata.confidence_engine.field_reviews.length,2);
  assert.equal(metadata.confidence_engine.field_reviews[0].document_text,undefined);
  assert.equal(JSON.stringify(metadata).includes("DO NOT SAVE"),false);
  assert.equal(Object.hasOwn(stored.get(doc.extraction_id),"training_images"),false);
});

test("Malformed confidence audit is ignored, not trusted or used to gate approval",async()=>{
  const {handler,call,stored}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,8,8])],"audit-bad.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const extraction=await handler(call("/api/vision/extract","POST",{body:form}));
  const doc=await extraction.json();
  const approved=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({
      extraction_id:doc.extraction_id,document_type:"invoice",
      document:doc.invoice,confirmed:true,
      confidence_engine:{version:"1.0",field_reviews:[
        {field_path:"__proto__",initial_level:"green",initial_signal:"no_flag",
          final_level:"green",action:"confirmed"}
      ]}
    })
  }));
  assert.equal(approved.status,200);
  assert.equal(Object.hasOwn(stored.get(doc.extraction_id).review_metadata,"confidence_engine"),false);
});


test("Fuel fleet identity automatically resolves DDH to DDN with E55P corroboration, no operator or extra AI call",async()=>{
  const fuelDoc={release_number:"0118658",supplier_name:"EUROSPEED",operator_name:"MY JET",
    airport:"BBU",aircraft_registration:"YR-DDH",flight_number:"YRDDH",delivery_date:"25/11/26",
    fuel_type:"Jet A1",requested_quantity:null,delivered_quantity:"1508",quantity_unit:"litres",
    truck_identifier:"SV08",fueler_name:null,receiver_name:null,meter_start:"87803870",meter_finish:"87805378",
    handwritten_entries:[{label:"Tip avion / Aircraft Type",transcription:"E55P",legibility:"clear",interpreted_as:null}],notes:[]};
  const regions=[{field_path:"aircraft_registration",page:1,box_2d:[363,429,383,535],
    transcription:"YR-DDH",visual_clarity:"slight_uncertainty",script_type:"handwritten",
    alternate_readings:["YR-DDN"],visual_reason:"Last letter handwritten"}];
  const {handler,call,stored}=mockBackend({fuelDoc,regions});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,50])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  assert.equal(parsed.fuel_release.aircraft_registration,"YR-DDN");
  assert.equal(parsed.fuel_release.flight_number,null);
  assert.equal(parsed.fleet_assessment.status,"corrected");
  assert.equal(parsed.fleet_assessment.original,"YR-DDH");
  assert.equal(parsed.normalized_data.values.aircraft_registration,"YR-DDN");
  assert.equal(parsed.regions[0].transcription,"YR-DDH");
  assert.ok(!parsed.validation_warnings.some(w=>w.includes("aircraft_registration")));
  assert.ok(parsed.semantic_corrections.some(c=>c.field_path==="aircraft_registration"&&c.original==="YR-DDH"));
  const approval=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",
      document:parsed.fuel_release,confirmed:true,manual_confirmations:[]})
  }));
  assert.equal(approval.status,200);
  const saved=stored.get(parsed.extraction_id);
  assert.equal(saved.reviewed_data.aircraft_registration,"YR-DDN");
  assert.equal(saved.review_metadata.fleet_assessment.original,"YR-DDH");
  assert.equal(saved.review_metadata.approved_fleet_assessment.operator_verified,false);
});


test("Interactive streaming delivers real ordered extraction stages and the original result, without duplicate primary inference",async()=>{
  const {handler,call,stored,googlePrompts}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,5,6])],"invoice.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const response=await handler(call("/api/vision/extract","POST",{body:form,headers:{...authHeaders,Accept:"text/event-stream"}}));
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type"),/text\/event-stream/);
  const events=(await response.text()).trim().split("\n\n").map(frame=>JSON.parse(frame.slice(6)));
  assert.deepEqual(events.filter(e=>e.type==="stage").map(e=>e.stage),["preparing","extracting","checking","saving"]);
  const final=events.at(-1);
  assert.equal(final.type,"result");
  assert.equal(final.status,200);
  assert.equal(final.body.invoice.invoice_number,"INV-42");
  assert.ok(final.body.processing_timing);
  assert.equal(stored.size,1);
  assert.equal(googlePrompts.length,1);
});
test("Streaming validation error carries its actual status without extracting or saving",async()=>{
  const {handler,call,stored,googlePrompts}=mockBackend();
  const form=new FormData();form.append("document_type","invoice");
  const response=await handler(call("/api/vision/extract","POST",{body:form,headers:{...authHeaders,Accept:"text/event-stream"}}));
  const events=(await response.text()).trim().split("\n\n").map(frame=>JSON.parse(frame.slice(6)));
  assert.equal(events.at(-1).status,400);
  assert.equal(events.at(-1).body.detail,"Missing document.");
  assert.equal(stored.size,0);
  assert.equal(googlePrompts.length,0);
});


test("Slow multipart upload must finish before the progress response opens",async()=>{
  const {handler,call,stored,googlePrompts}=mockBackend();
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,5,6])],"slow.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const encoded=call("/api/vision/extract","POST",{body:form});
  const body=new Uint8Array(await encoded.arrayBuffer());
  let upload;
  const stream=new ReadableStream({start(controller){
    upload=controller;controller.enqueue(body.slice(0,Math.floor(body.length/2)));
  }});
  const req=call("/api/vision/extract","POST",{body:stream,duplex:"half",
    headers:{...authHeaders,"Content-Type":encoded.headers.get("content-type"),Accept:"text/event-stream"}});
  let readCount=0,notifyRead;
  const reading=new Promise(resolve=>{notifyRead=resolve;});
  const originalRead=req.formData.bind(req);
  req.formData=()=>{readCount++;notifyRead();return originalRead();};
  let responded=false;
  const pending=handler(req).then(response=>{responded=true;return response;});
  await reading;
  try{
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(responded,false,"Do not open response while multipart bytes are outstanding");
    assert.equal(googlePrompts.length,0);
    assert.equal(stored.size,0);
  }finally{
    upload.enqueue(body.slice(Math.floor(body.length/2)));upload.close();
  }
  const response=await pending;
  assert.match(response.headers.get("content-type"),/text\/event-stream/);
  const events=(await response.text()).trim().split("\n\n").map(frame=>JSON.parse(frame.slice(6)));
  assert.deepEqual(events.filter(e=>e.type==="stage").map(e=>e.stage),["preparing","extracting","checking","saving"]);
  assert.equal(events.at(-1).status,200);
  assert.equal(events.at(-1).body.invoice.invoice_number,"INV-42");
  assert.ok(Number.isFinite(events.at(-1).body.processing_timing.stages_ms.file_read_ms));
  assert.equal(readCount,1);
  assert.equal(googlePrompts.length,1);
  assert.equal(stored.size,1);
});

test("Truncated multipart upload returns plain JSON error before opening SSE or invoking the AI",async()=>{
  const {handler,call,stored,googlePrompts}=mockBackend();
  const req=call("/api/vision/extract","POST",{body:"--billy\r\nContent-Disposition: form-data; name=\"file\"; filename=\"scan.jpg\"\r\n\r\npartial",headers:{...authHeaders,"Content-Type":"multipart/form-data; boundary=billy",Accept:"text/event-stream"}});
  const response=await handler(req);
  assert.equal(response.status,400);
  assert.match(response.headers.get("content-type"),/application\/json/);
  const result=await response.json();
  assert.match(result.detail,/upload was incomplete or invalid/i);
  assert.equal(result.processing_timing.calls.extraction_calls,undefined);
  assert.equal(googlePrompts.length,0);
  assert.equal(stored.size,0);
});

test("Oversized declared multipart upload is refused before body parsing or streaming",async()=>{
  const {handler,call,stored,googlePrompts}=mockBackend();
  const req=call("/api/vision/extract","POST",{body:"",headers:{...authHeaders,"Content-Type":"multipart/form-data; boundary=billy","Content-Length":String(12*1024*1024),Accept:"text/event-stream"}});
  req.formData=()=>{throw Error("Oversized upload must not be parsed");};
  const response=await handler(req);
  assert.equal(response.status,413);
  assert.match(response.headers.get("content-type"),/application\/json/);
  assert.equal(googlePrompts.length,0);
  assert.equal(stored.size,0);
});


test("Fuel Release 2.0 automatically resolves corroborated unit and revalidates proof on approval",async()=>{
  // Synthetic certificate with explicit compatible measurement conditions.
  // This is NOT a claim about the temperature basis of the real Eurospeed scan.
  const fuelDoc={release_number:"TEST-FUEL-2",supplier_name:"EUROSPEED",operator_name:"MY JET",
    airport:"BBU",aircraft_registration:"YR-DDN",flight_number:null,delivery_date:"25 11 26",
    fuel_type:"Jet A1",requested_quantity:null,delivered_quantity:"1508",quantity_unit:"L",
    truck_identifier:null,fueler_name:null,receiver_name:null,meter_start:"87803870",meter_finish:"87805378",
    fuel_density:"0.813 kg/L",density_temperature:"15 °C",fuel_temperature:"5 °C",
    delivered_volume_temperature:"15 °C",reported_quantity:"1226",reported_quantity_unit:"L",
    reported_quantity_temperature:"15 °C",aircraft_type:"E55P",batch_number:"26-R7.246",
    departure_airport:"BBU",destination:"MILANO",fuel_quantity_words:"o mie cinci sute opt litri",
    handwritten_entries:[{label:"Mass at 15°C",transcription:"1226 L",interpreted_as:"reported_quantity",legibility:"clear"},
      {label:"Tip avion / Aircraft Type",transcription:"E55P",interpreted_as:"aircraft_type",legibility:"clear"}],notes:[]};
  const paths=["delivered_quantity","quantity_unit","fuel_density","delivered_volume_temperature","density_temperature","reported_quantity","reported_quantity_temperature","fuel_quantity_words","aircraft_registration","delivery_date"];
  const regions=paths.map((field_path,i)=>({field_path,page:1,box_2d:[i*30,10,i*30+20,50],
    transcription:fuelDoc[field_path],visual_clarity:"clear",script_type:"handwritten",alternate_readings:[],visual_reason:null}));
  regions.push({field_path:"reported_quantity_unit",page:1,box_2d:[330,10,350,50],
    transcription:"L",visual_clarity:"slight_uncertainty",script_type:"handwritten",alternate_readings:["kg"],visual_reason:"Unit glyph unclear"});
  const {handler,call,stored,googlePrompts}=mockBackend({fuelDoc,regions});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,51])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  assert.equal(parsed.fuel_release.reported_quantity_unit,"kg");
  assert.equal(parsed.fuel_release.handwritten_entries[0].transcription,"1226 L");
  assert.equal(parsed.regions.find(r=>r.field_path==="reported_quantity_unit").transcription,"L");
  assert.equal(parsed.normalized_data.fuel.reported_mass_kg,1226);
  assert.equal(parsed.normalized_data.fuel.written_quantity,1508);
  assert.equal(parsed.normalized_data.issues.length,0);
  assert.equal(parsed.semantic_corrections.find(c=>c.reason==="fuel_unit_corroboration").original,"L");
  assert.equal(parsed.validation_warnings.some(w=>w.includes("reported_quantity_unit")),false);
  assert.equal(googlePrompts.length,1);
  const submit=document=>handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",document,confirmed:true,manual_confirmations:[]})
  }));
  const stale=await submit({...parsed.fuel_release,density_temperature:"5 °C"});
  assert.equal(stale.status,409);
  assert.match((await stale.json()).detail,/Fuel unit corroboration changed/);
  assert.equal(stored.get(parsed.extraction_id).state,"extracted");
  const approved=await submit(parsed.fuel_release);
  assert.equal(approved.status,200);
  const saved=stored.get(parsed.extraction_id);
  assert.equal(saved.reviewed_data.reported_quantity_unit,"kg");
  assert.equal(saved.review_metadata.extraction_profile_version,"2.1");
  assert.equal(saved.review_metadata.normalization.approved.fuel.reported_mass_kg,1226);
  assert.equal(googlePrompts.length,1);
});


test("Fuel Release 2.0 preserves unitless density without blocking approval and suppresses duplicate flight noise",async()=>{
  const fuelDoc={release_number:"TEST-FUEL-REVIEW",supplier_name:"EUROSPEED",operator_name:"MY JET",
    airport:"BBU",aircraft_registration:"YR-DDN",flight_number:"YRDDN",delivery_date:"25 11 26",
    fuel_type:"Jet A1",delivered_quantity:"1508",quantity_unit:"Litres",meter_start:"87803870",meter_finish:"87805378",
    fuel_density:"0,813",delivered_volume_temperature:"5° C",reported_quantity:"1226",reported_quantity_unit:"kg",
    reported_quantity_temperature:"15° C",aircraft_type:"E55P",fuel_quantity_words:"o mie cinci sute opt",
    handwritten_entries:[],notes:[]};
  const paths=["aircraft_registration","aircraft_type","delivery_date","delivered_quantity","fuel_density","reported_quantity","reported_quantity_unit","fuel_quantity_words"];
  const regions=paths.map((field_path,i)=>({field_path,page:1,box_2d:[i*30,10,i*30+20,50],
    transcription:fuelDoc[field_path],visual_clarity:"clear",script_type:"handwritten",alternate_readings:[]}));
  regions.push({field_path:"flight_number",page:1,box_2d:[300,10,320,50],transcription:"YRDDN",
    visual_clarity:"slight_uncertainty",script_type:"handwritten",alternate_readings:["YR-DDN"]});
  const {handler,call,stored,googlePrompts}=mockBackend({fuelDoc,regions});
  const form=new FormData();form.append("file",new File([new Uint8Array([255,216,52])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  assert.equal(parsed.fuel_release.flight_number,null);
  assert.equal(parsed.fleet_assessment.observed_type,"E55P");
  assert.equal(parsed.validation_warnings.some(w=>w.includes("flight_number")),false);
  assert.equal(parsed.normalized_data.status,"ready");
  assert.equal(parsed.normalized_data.fuel.density_reading,.813);
  assert.equal(parsed.normalized_data.fuel.density_kg_per_litre,null);
  assert.equal(parsed.normalized_data.fuel.kilograms,null);
  assert.equal(parsed.normalized_data.issues.find(i=>i.field_path==="fuel_density").requires_review,false);
  const approved=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",document:parsed.fuel_release,confirmed:true,manual_confirmations:[]})
  }));
  assert.equal(approved.status,200);
  const saved=stored.get(parsed.extraction_id);
  assert.equal(saved.reviewed_data.fuel_density,"0,813");
  assert.equal(saved.review_metadata.normalization.approved.fuel.calculated_mass_kg,null);
  assert.equal(saved.review_metadata.approved_fleet_assessment.observed_type,"E55P");
  assert.equal(saved.validation_warnings.some(w=>w.includes("flight_number")),false);
  assert.equal(googlePrompts.length,1);
});


test("Confidence arbitration accepts an existing slightly uncertain kg reading without inventing a density unit or physical conversion",async()=>{
  const fuelDoc={release_number:"TEST-ARBITRATION",supplier_name:"EUROSPEED",operator_name:"MY JET",
    airport:"BBU",aircraft_registration:"YR-DDN",flight_number:null,delivery_date:"25 11 26",
    fuel_type:"Jet A1",delivered_quantity:"1508",quantity_unit:"Litres",meter_start:"87803870",meter_finish:"87805378",
    fuel_density:"0,813",delivered_volume_temperature:"5° C",reported_quantity:"1226",reported_quantity_unit:"kg",
    reported_quantity_temperature:"15° C",aircraft_type:"E55P",fuel_quantity_words:"o mie cinci sute opt",
    handwritten_entries:[],notes:[]};
  const paths=["aircraft_registration","aircraft_type","delivery_date","delivered_quantity","fuel_density","reported_quantity","reported_quantity_unit","fuel_quantity_words","meter_start","meter_finish"];
  const regions=paths.map((field_path,i)=>({field_path,page:1,box_2d:[i*30,10,i*30+20,50],
    transcription:field_path==="reported_quantity"?"1226.":fuelDoc[field_path],visual_clarity:field_path==="reported_quantity_unit"?"slight_uncertainty":"clear",
    script_type:"handwritten",alternate_readings:[]}));
  const {handler,call,stored,googlePrompts}=mockBackend({fuelDoc,regions});
  const form=new FormData();form.append("file",new File([new Uint8Array([255,216,53])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  const decision=parsed.confidence_arbitration.decisions[0];
  assert.equal(decision.field_path,"reported_quantity_unit");
  assert.equal(decision.signal,"unit_reading_corroboration");
  assert.equal(decision.physical_conversion_certified,false);
  assert.equal(decision.density_unit_explicit,false);
  assert.equal(parsed.fuel_release.reported_quantity_unit,"kg");
  assert.equal(parsed.fuel_release.fuel_density,"0,813");
  assert.equal(parsed.normalized_data.fuel.kilograms,null);
  assert.equal(parsed.normalized_data.fuel.density_kg_per_litre,null);
  assert.equal(parsed.validation_warnings.some(w=>w.includes("reported_quantity_unit")),false);
  assert.equal(parsed.regions.find(r=>r.field_path==="reported_quantity_unit").visual_clarity,"slight_uncertainty");
  const approve=document=>handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",document,confirmed:true,manual_confirmations:[]})
  }));
  const stale=await approve({...parsed.fuel_release,meter_finish:"87805379"});
  assert.equal(stale.status,409);
  assert.match((await stale.json()).detail,/Confidence corroboration changed/);
  const accepted=await approve(parsed.fuel_release);
  assert.equal(accepted.status,200);
  const saved=stored.get(parsed.extraction_id);
  assert.equal(saved.review_metadata.approved_confidence_arbitration.decisions[0].value,"kg");
  assert.equal(saved.review_metadata.normalization.approved.fuel.calculated_mass_kg,null);
  assert.equal(googlePrompts.length,1);
});


test("Latest Eurospeed-style upload recovers clear fields and terminal integer punctuation without certifying competing units",async()=>{
  const fuelDoc={release_number:"TEST-RECOVERY",supplier_name:"EUROSPEED",operator_name:"MY JET",
    airport:"BBU",aircraft_registration:"YR-DDN",flight_number:"YRDDN",delivery_date:"25/11/26",
    fuel_type:"Jet A1",delivered_quantity:"1508",quantity_unit:"Litres",meter_start:"87803870",meter_finish:"87805378",
    fuel_density:"0,813",delivered_volume_temperature:"5°C",reported_quantity:"1226.",reported_quantity_unit:"kg",
    reported_quantity_temperature:"15°C",aircraft_type:"E55P",fuel_quantity_words:"omie cinci sute opt",
    fuel_temperature:null,receiver_name:null,fueler_name:null,
    handwritten_entries:[
      {label:"Livrat la temperatura de / Delivered at Temperature",transcription:"5°",legibility:"clear",interpreted_as:"delivered_volume_temperature"},
      {label:"Cantitate la 15°C / Quantity at 15°C",transcription:"1226. kg",legibility:"uncertain",interpreted_as:"reported_quantity"},
      {label:"Signature Pilot / Airline Representative",transcription:"MEL",legibility:"clear",interpreted_as:null},
      {label:"Certificăm că produsele sus-menționate...",transcription:"CRĂCIUN CLAUDIU",legibility:"clear",interpreted_as:null}
    ],notes:[]};
  const paths=["aircraft_registration","aircraft_type","delivery_date","delivered_quantity","fuel_density","reported_quantity","reported_quantity_unit","fuel_quantity_words","meter_start","meter_finish","delivered_volume_temperature"];
  const regions=paths.map((field_path,i)=>({field_path,page:1,box_2d:[i*30,10,i*30+20,50],
    transcription:field_path==="delivered_volume_temperature"?"5°":fuelDoc[field_path],
    visual_clarity:field_path==="reported_quantity_unit"?"slight_uncertainty":"clear",
    script_type:"handwritten",alternate_readings:field_path==="reported_quantity_unit"?["l"]:[]}));
  const {handler,call,stored,googlePrompts}=mockBackend({fuelDoc,regions});
  const form=new FormData();form.append("file",new File([new Uint8Array([255,216,54])],"fuel.jpg",{type:"image/jpeg"}));
  form.append("document_type","fuel_release");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const parsed=await response.json();
  assert.equal(parsed.fuel_release.reported_quantity,"1226");
  assert.equal(parsed.fuel_release.receiver_name,"MEL");
  assert.equal(parsed.fuel_release.fuel_temperature,"5°C");
  assert.equal(parsed.fuel_release.fueler_name,null,"A generic certification paragraph does not identify a fueler");
  assert.equal(parsed.fuel_release.handwritten_entries[1].transcription,"1226. kg");
  assert.equal(parsed.regions.find(r=>r.field_path==="reported_quantity").transcription,"1226.");
  assert.equal(parsed.normalized_data.fuel.reported_quantity,1226);
  assert.equal(parsed.normalized_data.fuel.calculated_mass_kg,null);
  assert.equal(parsed.normalized_data.issues.some(i=>i.field_path==="reported_quantity"),false);
  assert.equal(parsed.semantic_corrections.find(c=>c.reason==="terminal_integer_punctuation").original,"1226.");
  assert.equal(parsed.semantic_corrections.filter(c=>c.reason==="structured_handwriting_recovery").length,2);
  assert.equal(parsed.confidence_arbitration.decisions.length,0);
  assert.ok(parsed.validation_warnings.some(w=>w.includes("reported_quantity_unit")));
  const approve=(document,manual_confirmations=["reported_quantity_unit"])=>handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:parsed.extraction_id,document_type:"fuel_release",document,confirmed:true,manual_confirmations})
  }));
  const stale=await approve({...parsed.fuel_release,receiver_name:"OTHER"});
  assert.equal(stale.status,409);
  assert.match((await stale.json()).detail,/Recovered source reading changed/);
  const approved=await approve(parsed.fuel_release);
  assert.equal(approved.status,200);
  const saved=stored.get(parsed.extraction_id);
  assert.equal(saved.reviewed_data.reported_quantity,"1226");
  assert.equal(saved.reviewed_data.receiver_name,"MEL");
  assert.equal(saved.review_metadata.normalization.approved.fuel.reported_mass_kg,1226);
  assert.equal(googlePrompts.length,1);
});

test("Missing-field audit is one bounded request, persists source evidence, and requires operator confirmation",async()=>{
  const {handler,call,stored,completenessPrompts}=mockBackend({completenessReadings:[{
    field_path:"due_date",value:"2026-12-10",transcription:"Due date 2026-12-10",role:"labelled",
    page:1,box_2d:[200,100,230,500],script_type:"printed"
  }]});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,77])],"synthetic.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(completenessPrompts.length,1);
  assert.equal(result.invoice.due_date,"2026-12-10");
  assert.ok(result.validation_warnings.some(w=>w.includes("due_date")));
  const saved=stored.get(result.extraction_id);
  assert.equal(saved.review_metadata.completeness_audit.recovered[0].field_path,"due_date");
  assert.ok(saved.regions_data.some(r=>r.field_path==="due_date"&&r.visual_clarity==="slight_uncertainty"));
  const approval=await handler(call("/api/vision/approve","POST",{
    headers:{...authHeaders,"Content-Type":"application/json"},
    body:JSON.stringify({extraction_id:result.extraction_id,document_type:"invoice",document:result.invoice,confirmed:true,manual_confirmations:[]})
  }));
  assert.equal(approval.status,409);
  assert.equal(completenessPrompts.length,1);
});

test("Extraction stores semantic context as private shadow evidence without changing approval inputs",async()=>{
  const semanticContext={issuer_country:"RO",country_basis:"inferred",date_order:"DMY",decimal_separator:",",thousands_separator:".",evidence_paths:[]};
  const semanticCandidates=[{field_path:"issue_date",kind:"date",raw:"2026-11-07",value:"2026-11-07",format:"YMD",unit:null}];
  const region={field_path:"issue_date",page:1,box_2d:[100,100,130,500],transcription:"2026-11-07",visual_clarity:"clear",script_type:"printed",alternate_readings:[]};
  const {handler,call,stored,googlePrompts}=mockBackend({semanticContext,semanticCandidates,regions:[region]});
  const form=new FormData();
  form.append("file",new File([new Uint8Array([255,216,5,6])],"receipt.jpg",{type:"image/jpeg"}));
  form.append("document_type","invoice");
  const response=await handler(call("/api/vision/extract","POST",{body:form}));
  assert.equal(response.status,200);
  const prediction=await response.json(),record=stored.get(prediction.extraction_id);
  assert.equal(record.review_metadata.semantic_shadow.mode,"hybrid");
  assert.equal(record.review_metadata.semantic_shadow.candidates[0].status,"agree");
  assert.equal(record.extracted_data.issue_date,"2026-11-07");
  assert.equal(record.extracted_data.document_context,undefined);
  assert.equal(prediction.invoice.semantic_interpretations,undefined);
  assert.ok(googlePrompts.some(p=>p.includes("semantic_interpretations SEPARATELY")));
});

test("Semantic response grammar avoids provider-side bounded arrays and enum expansion",()=>{
  const schema=code.slice(code.indexOf("const SEMANTIC_CONTEXT_SCHEMA="),code.indexOf("const SEMANTIC_PROMPT="));
  assert.doesNotMatch(schema,/maxItems|enum:/);
  assert.match(schema,/issuer_country/);
  assert.match(schema,/field_path/);
  assert.match(code,/\.slice\(0,24\)/);
  assert.match(code,/\.slice\(0,8\)/);
  assert.match(code,/schema_complexity/);
});
