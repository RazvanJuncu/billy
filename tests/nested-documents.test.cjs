const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const client=read("site/nested-documents.js");

test("Nested classifier distinguishes a small attached paper from a whole parent",()=>{
  assert.match(edge,/nested_documents:\{type:"array",maxItems:3/);
  assert.match(edge,/PRIMARY and put only the attached smaller papers in nested_documents/);
  assert.match(edge,/nested_documents:\(\(\)=>\{const direct=nestedBoxes\(data\.nested_documents,data\.multiple_documents_visible\)/);
  const start=edge.indexOf("function validDocumentBox(");
  const end=edge.indexOf("// Classifier sees only",start);
  const ctx={Math,Number};
  vm.runInNewContext(edge.slice(start,end)+"\nthis.nested=nestedBoxes;",ctx);
  const box=(x1,y1,x2,y2)=>({label:"POS",x1,y1,x2,y2});
  assert.equal(ctx.nested([box(20,80,320,450)],true).length,1);
  assert.equal(ctx.nested([box(0,0,1000,1000)],true).length,0);
  assert.equal(ctx.nested([box(20,80,320,450)],false).length,0);
  assert.equal(ctx.nested([box(20,80,320,450),box(20,80,320,450)],true).length,1);
});
test("Child records are linked only after ownership-approved parent verification",()=>{
  assert.match(edge,/const parentId=form\.get\("parent_document_id"\)/);
  assert.match(edge,/parents\[0\]\.state!=="approved"/);
  assert.match(edge,/parents\[0\]\.parent_document_id/);
  assert.match(edge,/created_by:"eq\."\+principal\.user_id/);
  assert.match(edge,/parent_document_id:parentId\|\|null,relationship_type:parentId\?"attached_document":null/);
  assert.match(edge,/nested_exclude/);
  assert.match(edge,/nestedPrimary\?" IMPORTANT: A separate document/);
  assert.match(edge,/Delete attached documents before deleting their parent/);
  const sql=read("supabase/migrations/202611121630_nested_documents.sql");
  assert.match(sql,/parent_document_id uuid references public\.document_records\(id\) on delete restrict/);
  assert.match(sql,/check \(parent_document_id is null or parent_document_id <> id\)/);
  assert.match(sql,/relationship_type='attached_document'/);
});
test("One full photo produces sequential reviews, waiting for original archive",async()=>{
  const handlers=new Map(),opened=[],dispatch=(name,detail)=>{
    (handlers.get(name)||[]).forEach(fn=>fn({detail}));
  };
  class MockFile{constructor(parts,name,opts){this.parts=parts;this.name=name;this.type=opts?.type;this.size=parts.reduce((a,p)=>a+(p.size||5),0);}}
  const file={name:"handling.jpg",type:"image/jpeg",size:100};
  const image={naturalWidth:1000,naturalHeight:1000,decode:async()=>{}};
  const fakeCanvas={width:0,height:0,getContext:()=>({drawImage:()=>{}}),toBlob:callback=>callback({size:2048})};
  const context={
    window:{
      addEventListener:(name,fn)=>handlers.set(name,[...(handlers.get(name)||[]),fn]),
      dispatchEvent:event=>dispatch(event.type,event.detail),
      BillyApp:{openFile:f=>opened.push(f)}
    },
    URL:{createObjectURL:()=>"blob:1",revokeObjectURL:()=>{}},
    Image:class{constructor(){return image;}},
    File:MockFile,document:{createElement:()=>fakeCanvas},
    setTimeout:fn=>fn(),Math,JSON,Number,
    CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},
  };
  vm.runInNewContext(client,context);
  const nested=context.window.BillyNested;
  const classification={status:"confident",profile:"handling_invoice",expense_category:"handling",multiple_documents_visible:true,
    nested_documents:[{label:"POS",x1:0,y1:0,x2:310,y2:450}]};
  assert.equal(await nested.start(file,classification),true);
  assert.equal(opened.length,1);
  assert.equal(opened[0],file,"parent must use untouched full photo");
  const firstForm={values:new Map(),set(k,v){this.values.set(k,v)}};
  nested.prepare(firstForm,file);
  assert.equal(firstForm.values.get("nested_primary"),"true");
  assert.equal(firstForm.values.get("profile_override"),"handling_invoice");
  assert.equal(JSON.parse(firstForm.values.get("nested_exclude")).length,1);
  dispatch("billy:document-approved",{approvalId:"parent-id"});
  assert.equal(opened.length,1,"never advance before parent original is archived");
  dispatch("billy:original-archived",{recordId:"parent-id"});
  assert.equal(opened.length,2);
  assert.match(opened[1].name,/nested-1\.jpg$/);
  const secondForm={values:new Map(),set(k,v){this.values.set(k,v)}};
  nested.prepare(secondForm,opened[1]);
  assert.equal(secondForm.values.get("parent_document_id"),"parent-id");
  assert.equal(secondForm.values.has("nested_primary"),false);
  dispatch("billy:document-approved",{approvalId:"child-id"});
  assert.equal(nested.active(),true);
  dispatch("billy:original-archived",{recordId:"child-id"});
  assert.equal(nested.active(),false);
});
test("Nest status and archived hierarchy remain visible without box selection",()=>{
  const app=read("site/app.js"),simple=read("site/simple.js"),preview=read("site/document-preview.js"),
    html=read("site/index.html"),storage=read("site/original-archive.js");
  assert.match(app,/window\.BillyNested\?\.prepare\(form,currentFile\)/);
  assert.match(app,/await window\.BillyNested\.start\(currentFile,responseBody\.classification\)/);
  assert.doesNotMatch(app,/BillyMultiDocs\.open/);
  assert.match(simple,/window\.BillyNested\?\.decorateTitle\(next,\$\("simpleFlowTitle"\)\)/);
  assert.match(simple,/window\.addEventListener\("billy:process-complete"/);
  assert.match(simple,/window\.BillyNested\?\.finishHandoff\?\.\(\)/);
  assert.match(simple,/record\.nested_children=family\.filter/);
    const index=read("site/documents-index.js");
  assert.match(index,/billy-family-header/);
  assert.match(index,/billy-family-members/);
  assert.match(preview,/Attached documents/);
  assert.match(storage,/billy:original-archived/);
  assert.match(html,/nested-documents\.js\?v=1\.6\.0/);
  assert.doesNotMatch(html,/multi-documents\.js\?v=/);
});


test("Nested prefetch stages exact crops, preserves sequential handoff, and falls back on old servers",async()=>{
  async function run(supports,staged,size=100){
    const handlers=new Map(),opened=[],events=[],app={supportsNestedPrefetch:()=>supports,openFile:f=>opened.push(f)};
    const emit=(type,detail)=>{for(const handler of handlers.get(type)||[])handler({detail});};
    class MockFile{constructor(parts,name,options){this.name=name;this.type=options.type;this.size=parts.reduce((s,p)=>s+p.size,0);}}
    const file={name:"parent.jpg",size,type:"image/jpeg"};
    const ctx={window:{BillyApp:app,addEventListener:(key,handler)=>handlers.set(key,[...(handlers.get(key)||[]),handler]),
      dispatchEvent:e=>{events.push(e);emit(e.type,e.detail);}},
      URL:{createObjectURL:()=>"blob:crop",revokeObjectURL(){}},
      Image:class{constructor(){return {naturalWidth:1000,naturalHeight:1000,decode:async()=>{}};}},
      File:MockFile,document:{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:callback=>callback({size:200})})},
      CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},
      setTimeout:fn=>fn()};
    vm.runInNewContext(client,ctx);
    const nested=ctx.window.BillyNested;
    assert.equal(await nested.start(file,{status:"confident",profile:"handling_invoice",
      expense_category:"handling",multiple_documents_visible:true,
      nested_documents:[{label:"POS",x1:20,y1:30,x2:300,y2:450}]}),true);
    const files=[],form={set(){},append:(key,value)=>files.push({key,value})};
    nested.prepare(form,file);
    nested.noteBackgroundStaged(file,staged,"parent");
    emit("billy:document-approved",{approvalId:"parent"});
    assert.equal(opened.length,1,"no child handoff before parent archive");
    emit("billy:original-archived",{recordId:"parent"});
    return {files,events,opened,active:nested.active()};
  }
  const queued=await run(true,true);
  assert.equal(queued.files.length,1);
  assert.equal(queued.files[0].key,"background_child");
  assert.equal(queued.files[0].value.type,"image/jpeg");
  assert.equal(queued.opened.length,2,"prepared child remains in the same scan");
  assert.equal(queued.active,true);
  assert.ok(!queued.events.some(e=>e.type==="billy:background-staged"));
  assert.ok(!queued.events.some(e=>e.type==="billy:nested-complete"));
  for(const [supports,staged,size] of [[false,false,100],[true,false,100],[true,false,10*1024*1024]]){
    const fallback=await run(supports,staged,size);
    assert.equal(fallback.opened.length,2);
    assert.equal(fallback.active,true);
  }
});
test("Background worker is scoped, leased and never calls approval",()=>{
  const sql=read("supabase/migrations/20261203141816_billy_background_attachment_queue.sql");
  assert.match(sql,/enable row level security/i);
  assert.match(sql,/revoke all on public\.billy_background_jobs from public, anon, authenticated/i);
  assert.match(sql,/for update of j skip locked/i);
  assert.match(sql,/p\.state='approved' and p\.original_storage_key is not null/i);
  assert.match(sql,/unique\(parent_id,slot\)/i);
  const worker=edge.slice(edge.indexOf("async function backgroundWorker("),edge.indexOf("async function backgroundJobs("));
  assert.match(worker,/billy_background_worker_auth/);
  assert.match(worker,/organization_memberships/);
  assert.match(worker,/await sha256\(bytes\)!==job\.source_sha256/);
  assert.match(worker,/form\.set\("parent_document_id",job\.parent_id\)/);
  assert.match(worker,/owner,0,job\.id\)/);
  assert.match(worker,/result\.classification_required/);
  assert.doesNotMatch(worker,/await approve\(|reviewed_data:|state:"approved"/);
  assert.match(edge,/lease_token:"eq\."\+job\.lease_token/);
  assert.match(edge,/backgroundJobId\|\|extractId\(\)/);
  const stage=edge.slice(edge.indexOf("async function stageBackgroundAttachments("),edge.indexOf("async function finishBackgroundJob("));
  assert.match(stage,/await sha256\(bytes\)/);
  assert.match(stage,/source_b64:b64\(bytes\)/);
  assert.match(edge,/await stageBackgroundAttachments\(principal,id,backgroundChildren\)/);
  assert.match(edge,/await completeBackgroundAttachment\(principal,id\)/);
});
test("Resuming a queued attachment uses its exact saved extraction, not another AI call",()=>{
  const app=read("site/app.js"),simple=read("site/simple.js"),background=read("site/background-intelligence.js");
  const resume=app.slice(app.indexOf("function resumeExtraction("),app.indexOf("/* Public local-only UI actions"));
  assert.match(resume,/selectFile\(file,true\)/);
  assert.match(resume,/state\.result=result/);
  assert.match(resume,/renderResult\(\)/);
  assert.match(resume,/billy:ocr-ready/);
  assert.doesNotMatch(resume,/scanInvoice\(|fetch\(/);
  const record= simple.slice(simple.indexOf("function recordFile("),simple.indexOf("function recordFile(")+4500);
  assert.match(record,/if\(resumedBackground\)\{[\s\S]*?sessionFiles\.splice[\s\S]*?pendingAutoProcess=false;[\s\S]*?return;/);
  assert.match(simple,/if\(resumedBackground\|\|resumedHQ\)\{pendingAutoProcess=false;return;\}/);
  assert.match(background,/resumeExtraction\?\.\(file,data\.result\)/);
  assert.match(background,/BillyOriginals\?\.save\(job\.id,file\)/);
  assert.doesNotMatch(background,/localStorage|sessionStorage/);
});


test("Worker claims only authorized jobs, preserves child linkage and retries safely",async()=>{
  const start=edge.indexOf('const BACKGROUND_JOBS="billy_background_jobs"');
  const end=edge.indexOf("async function backgroundJobs(",start);
  assert.ok(start>0&&end>start);
  const token="a".repeat(72),job={id:"child-id",parent_id:"parent-id",organization_id:"org-id",
    created_by:"user-id",lease_token:"lease-id",source_b64:"YQ==",source_sha256:"source-hash",attempts:1};
  async function run({authorized=true,member=true,existing=null,result={extraction_id:job.id},attempts=1,badHash=false}={}){
    const changes=[],calls=[],extracts=[];
    class Form{constructor(){this.values=new Map();}set(k,v){this.values.set(k,v);}}
    const ctx={
      TextEncoder,atob,Uint8Array,FormData:Form,File:class{constructor(parts,name,options){this.parts=parts;this.name=name;this.type=options.type;}},
      Request:class{constructor(url,options){this.options=options;}},
      FORCED_CATEGORY:{},supabaseEnv:()=>({secret:"server-only",url:"https://test.invalid"}),
      sha256:async bytes=>bytes.length===72?"token-hash":badHash?"wrong":"source-hash",
      database:async(principal,method,table,query,body)=>{
        calls.push({method,table,query,principal});
        if(table==="billy_background_worker_auth")return authorized?[{}]:[];
        if(table==="rpc/billy_claim_attachment")return [{...job,attempts}];
        if(table==="organization_memberships")return member?[{role:"operator"}]:[];
        if(table==="document_records")return existing?[existing]:[];
        if(table==="billy_background_jobs"&&method==="PATCH"){changes.push({query,body});return [{id:job.id}];}
        throw Error("unexpected query");
      },
      extract:async(req,owner,auth,id)=>{extracts.push({req,owner,id});return {ok:result!==null,json:async()=>result};},
      error:(message,status)=>({message,status}),json:data=>data
    };
    vm.runInNewContext(edge.slice(start,end)+"\nthis.run=backgroundWorker;",ctx);
    const response=await ctx.run({headers:{get:()=>token}});
    return {changes,calls,extracts,response};
  }
  const success=await run();
  assert.equal(success.changes[0].body.status,"ready");
  assert.equal(success.changes[0].query.lease_token,"eq."+job.lease_token);
  assert.equal(success.extracts[0].id,job.id);
  assert.equal(success.extracts[0].req.options.body.values.get("parent_document_id"),job.parent_id);
  assert.equal(success.extracts[0].owner.organization_id,job.organization_id);
  assert.equal(success.extracts[0].owner.user_id,job.created_by);
  const uncertain=await run({result:{classification_required:true}});
  assert.equal(uncertain.changes[0].body.status,"needs_type");
  const failed=await run({result:null,attempts:3});
  assert.equal(failed.changes[0].body.status,"failed");
  assert.equal((await run({result:null})).changes[0].body.status,"queued");
  const duplicate=await run({existing:{state:"extracted"}});
  assert.equal(duplicate.extracts.length,0);
  assert.equal(duplicate.changes[0].body.status,"ready");
  const revoked=await run({member:false});
  assert.equal(revoked.extracts.length,0);
  assert.equal(revoked.changes[0].body.status,"failed");
  const invalid=await run({badHash:true});
  assert.equal(invalid.extracts.length,0);
  assert.equal(invalid.changes[0].body.status,"queued");
  const unauthorized=await run({authorized:false});
  assert.equal(unauthorized.response.status,401);
  assert.equal(unauthorized.calls.length,1);
});

test("Resumed HQ and attachment scans cannot initiate a new primary inference",()=>{
  const vm=require("node:vm");
  const simple=read("site/simple.js");
  const start=simple.indexOf("function startAutomaticProcessing()");
  const end=simple.indexOf("function showManualClassification(",start);
  const processingStart=simple.indexOf("function maybeStartProcessing()");
  const processingEnd=simple.indexOf("\n  function ",simple.indexOf("function startProcessing()")+10);
  assert.ok(start>0&&end>start&&processingStart>0&&processingEnd>processingStart);
  let clicks=0;
  const nodes={scanButton:{click(){clicks++;}},simpleRunProcess:{disabled:false}};
  const ctx={resumedBackground:true,resumedHQ:false,pendingAutoProcess:true,
    activeFile:{},selectedDocumentType:()=>"invoice",body:{dataset:{billyScreen:"process"}},
    window:{BillyApp:{isOnline:()=>true,isBusy:()=>false}},$:id=>nodes[id],
    reviewAvailable:true,reviewedType:"invoice",reviewedProfile:{},showScreen:()=>{throw Error("resumed document changed screen");}};
  vm.runInNewContext(simple.slice(start,end)+"\n"+simple.slice(processingStart,processingEnd),ctx);
  for(const [background,hq] of [[true,false],[false,true]]){
    ctx.resumedBackground=background;ctx.resumedHQ=hq;
    for(const action of ["startAutomaticProcessing","chooseManualProfile","maybeStartProcessing","startProcessing"]){
      ctx.pendingAutoProcess=true;
      ctx[action]();
      assert.equal(ctx.pendingAutoProcess,false,action);
      assert.equal(clicks,0,action);
    }
  }
  ctx.resumedBackground=false;ctx.resumedHQ=false;
  ctx.startProcessing();
  assert.equal(clicks,1,"New local documents can still be processed");
});
