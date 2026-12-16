const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const server=read("supabase/functions/billy-vision/index.ts");
const app=read("site/app.js");
const panel=read("site/performance-diagnostics.js");
const html=read("site/index.html");
const sw=read("site/sw.js");
const nested=read("site/nested-documents.js");

test("Every extraction reports privacy-safe timed phases including classification-only returns",()=>{
  assert.match(server,/function extractionTimer\(authMs=0\)/);
  assert.match(server,/processing_timing:trace/);
  assert.match(server,/server_total_ms:/);
  assert.match(server,/const authenticationMs=.*-authStarted/);
  assert.match(server,/await extract\(req,principal,authenticationMs\)/);
  assert.match(server,/timing\.mark\("file_read_ms",readStarted\)/);
  assert.match(server,/timing\.mark\("classification_ms",classificationStarted\)/);
  assert.match(server,/timing\.mark\("extraction_ai_ms",extractionStarted\)/);
  assert.match(server,/timing\.mark\("db_write_ms",saveStarted\)/);
  assert.match(server,/timing\?\.count\("classifier_calls"\)/);
  assert.match(server,/timing\?\.mark\("nested_geometry_ai_ms",nestedStarted\)/);
  assert.match(server,/timing\?\.count\("date_recheck_calls"\)/);
  assert.match(server,/return timedJson\(\{classification_required:true,classification/);
  assert.match(server,/return timedJson\(\{\s*schema_version:"0\.7"/);
  assert.match(server,/console\.info\("Billy extraction performance",JSON\.stringify\(\{/);
  const logged=server.slice(server.indexOf('console.info("Billy extraction performance"'),server.indexOf('return json({...data,processing_timing:trace}'));
  assert.doesNotMatch(logged,/file\.name|invoice|organization_id|user_id|regions_data|source_sha256/);
  const extract=server.slice(server.indexOf("async function extract("),server.indexOf("\nfunction checkedAbsentPaths"));
  assert.doesNotMatch(extract,/return error\(|return json\(\{classification_required:true|return json\(\{\s*schema_version/);
});

test("Independent date rereading and public entity checks run concurrently without dropping validations",()=>{
  const start=server.indexOf("const [dateVisualCorrections,externalChecks]=await Promise.all([");
  assert.ok(start>0);
  const end=server.indexOf('timing.mark("verification_wall_ms"',start);
  const block=server.slice(start,end);
  assert.match(block,/visuallyRecheckDates\(bytes,mime,fields,regions,timing\)/);
  assert.match(block,/autoVerifyEntities\(fields,regions,identityHints\)/);
  assert.match(block,/timing\.mark\("date_recheck_ms",started\)/);
  assert.match(block,/timing\.mark\("entity_verification_ms",started\)/);
  assert.match(block,/timing\.count\("entity_lookup_calls",result\.attempts\)/);
  assert.match(block,/return \[\];/);
  const validationEnd=server.indexOf('timing.mark("validation_ms"',end);
  assert.ok(validationEnd>end);
  const afterward=server.slice(end,validationEnd);
  assert.match(afterward,/const warnings=validate\(fields,type,regions,profile,crossContext\)/);
  assert.match(afterward,/const \{normalized,audit:semanticAudit\}=semanticNormalizedDocument\(fields,type,profile,regions,translation\?\.source_language,postalContext,semanticContext,semanticCandidates,semanticScope\)/);
  assert.match(server,/date_visual_corrections:dateVisualCorrections/);
  assert.match(server,/external_checks:externalChecks/);
});

test("Frontend captures timings on every response, including manual-classification and error paths",()=>{
  assert.match(app,/const clickedAt=performance\.now\(\)/);
  assert.match(app,/serverTiming = responseBody\?\.processing_timing \|\| null/);
  assert.match(app,/outcome = "classification"/);
  assert.match(app,/outcome = "extracted"/);
  assert.match(app,/state\.lastProcessingTiming = \{/);
  assert.match(app,/window\.BillyPerformance\?\.record\?\.\(\{/);
  assert.match(app,/preflight_ms:/);
  assert.match(app,/request_ms:/);
  assert.match(app,/review_ms:/);
  assert.match(app,/total_ms:/);
  assert.match(html,/performance-diagnostics\.js\?v=1\.1\.0/);
  assert.match(html,/app\.js\?v=0\.9\.14/);
  assert.ok(html.indexOf("performance-diagnostics.js")<html.indexOf("app.js"));
  assert.match(sw,/performance-diagnostics\.js/);
});

test("On-demand dashboard remains invisible without ?perf=1 and stores no document payload",()=>{
  let msg=null;
  const context={
    window:{},location:{search:""},
    console:{info:(...args)=>{msg=args}},
    document:{addEventListener:()=>{throw Error("No DOM listeners should run in normal mode")}},
    URLSearchParams
  };
  vm.runInNewContext(panel,context,{filename:"performance-diagnostics.js"});
  const perf=context.window.BillyPerformance;
  assert.equal(typeof perf?.record,"function");
  perf.record({
    outcome:"extracted",
    client:{total_ms:22000,auth_ms:200,request_ms:21000,parse_ms:15,review_ms:40,preflight_ms:0},
    server:{server_total_ms:19800,stages_ms:{
      authentication_ms:150,file_read_ms:100,classification_ms:5000,
      classifier_ai_ms:4900,extraction_ai_ms:10000,
      verification_wall_ms:3500,date_recheck_ms:3400,entity_verification_ms:1500,
      db_write_ms:300
    },calls:{classifier_calls:1,extraction_calls:1}}
  });
  const list=Array.from(perf.breakdown()).map(x=>({label:x.label,ms:x.ms}));
  assert.equal(perf.latest().outcome,"extracted");
  assert.ok(list.some(x=>x.label==="AI classification"&&x.ms===5000));
  assert.ok(list.some(x=>x.label==="AI extraction"&&x.ms===10000));
  assert.ok(list.some(x=>x.label==="Checks (parallel wall time)"&&x.ms===3500));
  assert.ok(list.some(x=>x.label==="Transfer / gateway overhead"&&x.ms===1200));
  assert.equal(list.some(x=>x.label==="Classifier AI"),false,
    "Classifier AI is a subset of classification and must not be double-counted in the stacked chart");
  assert.ok(msg);
  assert.equal(perf.history().length,1);
  const source=JSON.stringify(perf.latest());
  assert.doesNotMatch(source,/filename|invoice_number|api_key|supplier_name|document_text/);
  assert.doesNotMatch(panel,/localStorage|sessionStorage|fetch\(/);
});

test("Nested processing starts without an artificial 1.45-second pause",()=>{
  assert.doesNotMatch(nested,/transition\?1450:150/);
  assert.match(nested,/setTimeout\(\(\)=>\{/);
  assert.match(nested,/\},150\);/);
  assert.match(html,/nested-documents\.js\?v=1\.6\.0/);
});

test("Interactive priority is opt-in and logs the actual provider tier without assuming success",async()=>{
  const begin=server.indexOf("function parseClassificationResponse(");
  const end=server.indexOf("function manualClassification(",begin);
  assert.ok(begin>=0&&end>begin);
  const requests=[];
  let reported="priority",header="priority",http=200;
  const raw={candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify({
    status:"confident",profile:"handling_invoice",expense_category:"handling",
    multiple_documents_visible:false,documents:[],nested_documents:[],reason:"one paper"
  })}]}}],usageMetadata:{promptTokenCount:200,thoughtsTokenCount:30,candidatesTokenCount:40,totalTokenCount:270,cachedContentTokenCount:10}};
  const ctx={MODEL:"gemini-test",CLASSIFIER_PROMPT:"classify",CLASSIFIER_SCHEMA:{type:"object"},
    PROFILE_NAMES:["handling_invoice","unknown"],CATEGORIES:["handling","unknown"],NON_EXPENSE_PROFILES:[],
    FORCED_CATEGORY:{},documentBoxes:()=>[],nestedBoxes:()=>[],b64:()=>"base64",providerKey:()=>"test-key",
    AbortSignal,console:{warn(){}},fetch:async(_url,options)=>{
      requests.push(JSON.parse(options.body));
      return {ok:http===200,status:http,headers:{get:()=>header},json:async()=>({...raw,usageMetadata:{...raw.usageMetadata,serviceTier:reported}})};
    }};
  vm.runInNewContext(server.slice(begin,end)+"\nthis.timer=extractionTimer;this.classify=classifyDocument;",ctx);
  const standard=ctx.timer();
  reported="standard";header="standard";
  await ctx.classify(new Uint8Array([1]),"application/pdf",false,standard);
  assert.equal(requests[0].serviceTier,undefined);
  assert.equal(standard.snapshot().inference.responses[0].served,"standard");
  const priority=ctx.timer();priority.serviceTier="priority";
  reported="priority";header="priority";
  await ctx.classify(new Uint8Array([1]),"application/pdf",false,priority);
  assert.equal(requests[1].serviceTier,"priority");
  assert.equal(JSON.stringify(requests[1].generationConfig),JSON.stringify(requests[0].generationConfig));
  assert.equal(priority.snapshot().inference.responses[0].requested,"priority");
  assert.equal(priority.snapshot().inference.responses[0].served,"priority");
  assert.equal(priority.snapshot().inference.responses[0].thoughts_tokens,30);
  assert.equal(priority.snapshot().inference.responses[0].cached_tokens,10);
  header="standard";reported="standard";
  await ctx.classify(new Uint8Array([1]),"application/pdf",false,priority);
  assert.equal(priority.snapshot().inference.responses[1].served,"standard");
  header=null;reported=null;
  await ctx.classify(new Uint8Array([1]),"application/pdf",false,priority);
  assert.equal(priority.snapshot().inference.responses[2].served,"unconfirmed");
  header="priority";reported="standard";
  await ctx.classify(new Uint8Array([1]),"application/pdf",false,priority);
  assert.equal(priority.snapshot().inference.responses[3].served,"unconfirmed");
  http=403;
  const before=requests.length;
  await assert.rejects(ctx.classify(new Uint8Array([1]),"application/pdf",false,priority),
    e=>e.priorityRejected===true&&e.message.includes("403"));
  assert.equal(requests.length,before+1);
  assert.equal(priority.snapshot().inference.responses[4].served,"unconfirmed");
  assert.equal(priority.snapshot().inference.responses[4].http_status,403);
});
test("Selector is opt-in, keeps workers on Standard, and preserves quality settings",()=>{
  assert.match(html,/id="simpleInferenceTier" type="checkbox" role="switch"/);
  assert.match(html,/id="engineInferenceTier" type="checkbox" role="switch"/);
  assert.match(app,/inferenceTier: "standard"/);
  assert.match(app,/if\(state\.inferenceTier==="priority"\)form\.append\("inference_tier","priority"\)/);
  assert.match(server,/timing\.serviceTier=backgroundJobId\?"standard":tier==="priority"\?"priority":"standard"/);
  assert.match(server,/maxOutputTokens:16384,thinkingConfig:\{thinkingLevel:"LOW"\}\},\s*store:false,\.\.\.\(timing\.serviceTier==="priority"\?\{serviceTier:"priority"\}:\{\}\)/);
  assert.match(server,/timing\.recordProvider\("extraction",google,response\)/);
  assert.match(server,/inference:timing\.snapshot\(\)\.inference/);
  assert.match(panel,/Requested: /);
  assert.match(panel,/UNCONFIRMED/);
});


test("Hydrogen is the interactive default, allowlisted, isolated from background jobs and audited",()=>{
  assert.match(app,/extractionModel: "hydrogen"/);
  assert.match(app,/if\(state\.extractionModel==="hydrogen"\)form\.append\("extraction_model",state\.extractionModel\)/);
  assert.match(app,/control\.checked\?"priority":"standard"/);
  assert.match(html,/class="billy-tier-toggle"[^>]*>\s*<span>Standard<\/span><input id="simpleInferenceTier" type="checkbox" role="switch"/);
  assert.match(html,/id="simpleExtractionModel"[^>]*>.*<option value="hydrogen" selected>4 Hydrogen/);
  assert.match(server,/if\(selectedModel!==null&&!\["flash","hydrogen"\]\.includes\(selectedModel\)\)/);
  assert.match(server,/const extractionModel=backgroundJobId\?MODEL:selectedModel==="hydrogen"\?"gemini-4-hydrogen":MODEL/);
  assert.match(server,/models\/"\+extractionModel\+":generateContent"/);
  assert.match(server,/model_name:extractionModel,token_usage:usage/);
  assert.match(server,/model:stage==="extraction"\?this\.extractionModel:\(providerModel\|\|MODEL\)/);
  assert.match(server,/extraction_model:this\.extractionModel/);
  const css=read("site/simple.css");
  assert.match(css,/\.billy-tier-toggle input:checked\+\.billy-tier-track::after\{transform:translateX\(20px\)\}/);
});


test("Adaptive classification accepts only explicit simple supported image profiles and preserves full fallback",async()=>{
  const geometryStart=server.indexOf("function validDocumentBox(");
  const end=server.indexOf("function manualClassification(",geometryStart);
  const begin=server.indexOf("function parseClassificationResponse(");
  assert.ok(geometryStart>0&&begin>geometryStart&&end>begin);
  const geometry=server.slice(geometryStart,server.indexOf("// Classifier sees only",geometryStart));
  const valid={status:"confident",profile:"handling_invoice",expense_category:"handling",
    multiple_documents_visible:false,documents:[],nested_documents:[],reason:"Visible airport services"};
  const box={label:"Receipt",x1:80,y1:100,x2:320,y2:450};
  const answer=(data,finishReason="STOP")=>({candidates:[{finishReason,content:{parts:[{text:JSON.stringify(data)}]}}],
    usageMetadata:{serviceTier:"standard",promptTokenCount:200,candidatesTokenCount:40}});
  async function run(first,{mode="adaptive",mime="image/jpeg",force=false,tier="standard",strong=valid}={}){
    const requests=[];
    const context={MODEL:"gemini-3.8-flash",PROFILE_NAMES:["fuel_release","handling_invoice","payment_slip","unknown"],
      CATEGORIES:["fuel","handling","unknown"],NON_EXPENSE_PROFILES:["payment_slip"],
      FORCED_CATEGORY:{fuel_release:"fuel",handling_invoice:"handling"},CLASSIFIER_PROMPT:"classify",CLASSIFIER_SCHEMA:{type:"object"},
      b64:()=>"base64",providerKey:()=>"test-key",AbortSignal:{timeout:ms=>ms},
      console:{warn(){}},clarifyNestedLayout:async()=>({boxes:[],primary_profile:null}),
      fetch:async(url,options)=>{
        const lite=url.includes("gemini-3.5-flash-lite");
        requests.push({url,body:JSON.parse(options.body),timeout:options.signal});
        const data=lite?first:answer(strong);
        if(data instanceof Error)throw data;
        return {ok:!data.http,status:data.http||200,headers:{get:()=>null},json:async()=>data};
      }};
    vm.runInNewContext(geometry+"\n"+server.slice(begin,end)+"\nthis.timer=extractionTimer;this.classify=classifyDocument;",context);
    const t=context.timer();t.classificationMode=mode;t.serviceTier=tier;
    const c=await context.classify(new Uint8Array([1]),mime,force,t);
    return {c,requests,t:t.snapshot(),sawMultiple:t.liteSawMultiple};
  }
  const fast=await run(answer(valid));
  assert.equal(fast.requests.length,1);
  assert.match(fast.requests[0].url,/gemini-3\.5-flash-lite:generateContent/);
  assert.equal(fast.requests[0].timeout,6000);
  assert.equal(fast.requests[0].body.generationConfig.thinkingConfig.thinkingLevel,"MINIMAL");
  assert.equal(fast.c.classifier_model,"gemini-3.5-flash-lite");
  assert.equal(fast.t.calls.classifier_lite_accepted,1);
  assert.equal(fast.t.inference.responses[0].model,"gemini-3.5-flash-lite");
  const fuel={...valid,profile:"fuel_release",expense_category:"fuel",reason:"Single fuel delivery certificate"};
  const fuelFast=await run(answer(fuel),{strong:fuel});
  assert.equal(fuelFast.requests.length,1);
  assert.equal(fuelFast.c.profile,"fuel_release");
  assert.equal(fuelFast.t.calls.classifier_lite_accepted,1);
  const fuelNested=await run(answer({...fuel,multiple_documents_visible:true,nested_documents:[box]}),{strong:{...fuel,multiple_documents_visible:true,nested_documents:[box]}});
  assert.equal(fuelNested.c.multiple_documents_visible,true);
  assert.equal(fuelNested.requests.length,2);
  assert.equal(fuelNested.c.classifier_model,"gemini-3.8-flash");
  for(const first of [
    answer({...valid,status:"ambiguous"}),answer({...valid,expense_category:"unknown"}),
    answer({...valid,profile:"payment_slip",expense_category:"unknown"}),
    answer({...valid,nested_documents:null}),answer({...valid,reason:""}),
    answer(valid,"MAX_TOKENS"),{candidates:[]},{http:429},new Error("timeout")
  ]){
    const fallback=await run(first);
    assert.equal(fallback.requests.length,2);
    assert.match(fallback.requests[1].url,/gemini-3\.8-flash:generateContent/);
    assert.equal(fallback.c.classifier_model,"gemini-3.8-flash");
    assert.equal(fallback.t.calls.classifier_lite_fallback,1);
    assert.equal(fallback.requests[1].body.generationConfig.thinkingConfig.thinkingLevel,"LOW");
  }
  for(const first of [answer({...valid,multiple_documents_visible:true,nested_documents:[box]}),
    answer({...valid,multiple_documents_visible:false,nested_documents:[box]})]){
    const fallback=await run(first);
    assert.equal(fallback.sawMultiple,true);
    assert.equal(fallback.c.multiple_documents_visible,true,"Never discard positive extra-paper evidence");
    assert.equal(fallback.c.nested_documents.length,0,"Never use Lite coordinates");
    assert.equal(fallback.requests.length,2);
  }
  const nested=await run(answer({...valid,multiple_documents_visible:true,nested_documents:[box]}),
    {strong:{...valid,multiple_documents_visible:true,nested_documents:[box]}});
  assert.equal(nested.c.nested_documents.length,1);
  assert.equal(nested.c.classifier_model,"gemini-3.8-flash");
  for(const options of [{mode:"flash"},{mime:"application/pdf"},{force:true},{tier:"priority"}]){
    const bypass=await run(answer(valid),options);
    assert.equal(bypass.requests.length,1);
    assert.match(bypass.requests[0].url,/gemini-3\.8-flash:generateContent/);
    assert.equal(bypass.t.calls.classifier_lite_calls,undefined);
  }
});
test("Adaptive is the interactive default, Standard-only, and never handles attached-child classification",()=>{
  assert.match(app,/classificationMode: "adaptive"/);
  assert.match(app,/state\.classificationMode==="adaptive"&&state\.inferenceTier==="standard"/);
  assert.match(html,/id="simpleClassificationMode"/);
  assert.match(server,/timing\.classificationMode=!backgroundJobId&&!form\.has\("parent_document_id"\)&&timing\.serviceTier==="standard"/);
  assert.match(server,/if\(\(timing\.liteSawMultiple\|\|forceNestedCheck\)&&c\.multiple_documents_visible\)/);
  assert.match(server,/if\(e\?\.priorityRejected\|\|timing\.liteSawMultiple\|\|forceNestedCheck\)throw e/);
});


test("Progress reader handles split SSE frames, unknown stages and legacy JSON",async()=>{
  const a=app.indexOf("const processingStageLabels="),b=app.indexOf("async function scanInvoice()",a);
  const ctx={TextDecoder};vm.runInNewContext(app.slice(a,b)+"\nthis.read=readExtractionResponse;",ctx);
  const encode=new TextEncoder();
  const frames=[
    'data: {"type":"stage","stage":"categorizing"}\n\n',
    'data: {"type":"stage","stage":"unknown"}\n\n',
    'data: {"type":"stage","stage":"extracting"}\n\n',
    'data: {"type":"result","status":200,"body":{"invoice":{"invoice_number":"A"},"processing_timing":{"server_total_ms":123}}}\n\n'
  ].join("");
  const stream=new ReadableStream({start(controller){
    for(let i=0;i<frames.length;i+=7)controller.enqueue(encode.encode(frames.slice(i,i+7)));
    controller.close();
  }});
  const stages=[];
  const result=await ctx.read(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}),stage=>stages.push(stage));
  assert.deepEqual(stages,["Categorizing document…","Extracting information…"]);
  assert.equal(result.ok,true);assert.equal(result.body.invoice.invoice_number,"A");
  const legacy=await ctx.read(new Response('{"detail":"Invalid file"}',{status:400,headers:{"Content-Type":"application/json"}}));
  assert.equal(legacy.ok,false);assert.equal(legacy.status,400);
  const incomplete=new Response('data: {"type":"stage","stage":"saving"}\n\n',{headers:{"Content-Type":"text/event-stream"}});
  await assert.rejects(ctx.read(incomplete),/before a result/);
  assert.match(html,/class="billy-work-status"/);
  assert.match(server,/if\(override===null&&requestedType==="auto"\)onStage\("categorizing"\)/);
  assert.match(app,/if\(streamed\)apiReturned=performance\.now\(\)/);
});
