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
  assert.match(index,/billy-doc-nested-connector/);
  assert.match(preview,/Attached documents/);
  assert.match(storage,/billy:original-archived/);
  assert.match(html,/nested-documents\.js\?v=1\.5\.0/);
  assert.doesNotMatch(html,/multi-documents\.js\?v=/);
});


test("Background staging retains exact crops, releases only after archive, and falls back on old servers",async()=>{
  async function run(supports,staged,size=100){
    const handlers=new Map(),opened=[],events=[],app={supportsBackgroundAttachments:()=>supports,openFile:f=>opened.push(f)};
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
    nested.noteBackgroundStaged(file,staged);
    emit("billy:document-approved",{approvalId:"parent"});
    assert.equal(opened.length,1,"no child handoff before parent archive");
    emit("billy:original-archived",{recordId:"parent"});
    return {files,events,opened,active:nested.active()};
  }
  const queued=await run(true,true);
  assert.equal(queued.files.length,1);
  assert.equal(queued.files[0].key,"background_child");
  assert.equal(queued.files[0].value.type,"image/jpeg");
  assert.equal(queued.opened.length,1,"durably staged children do not block operator");
  assert.equal(queued.active,false);
  assert.ok(queued.events.some(e=>e.type==="billy:background-staged"&&e.detail.count===1));
  assert.ok(queued.events.some(e=>e.type==="billy:nested-complete"));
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
  assert.match(simple,/if\(resumedBackground\)\{pendingAutoProcess=false;return;\}/);
  assert.match(background,/resumeExtraction\?\.\(file,data\.result\)/);
  assert.match(background,/BillyOriginals\?\.save\(job\.id,file\)/);
  assert.doesNotMatch(background,/localStorage|sessionStorage/);
});
