const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const client=read("site/nested-documents.js"),edge=read("supabase/functions/billy-vision/index.ts");
test("Prefetch is owner-scoped, lease-claimed, and approval remains parent-gated",()=>{
  const prep=edge.slice(edge.indexOf("async function prepareReviewAttachment("),edge.indexOf("async function backgroundJobs("));
  assert.match(prep,/backgroundScope\(principal\)/);
  assert.match(prep,/status:"eq.queued",attempts:"eq."\+job.attempts/);
  assert.match(prep,/lease_token:crypto.randomUUID/);
  assert.match(prep,/processBackgroundJob\(principal,claimed\[0\],true\)/);
  assert.match(edge,/if\(source.parent_document_id\)\{/);
  assert.match(edge,/Approve and archive the parent before reviewing its attachment/);
  assert.match(edge,/backgroundJobId\?\["extracted"\]:\[\]/);
  assert.doesNotMatch(prep,/await approve\(/);
});
test("Parent review starts preparation; archived parent hands off to the saved child in sequence",async()=>{
  const handlers=new Map(),calls=[],opened=[],resumes=[],events=[];
  const file={name:"parent.jpg",size:100,type:"image/jpeg"};
  const emit=(type,detail)=>{for(const handler of handlers.get(type)||[])handler({detail});};
  let status="queued";
  const win={BillyApp:{supportsNestedPrefetch:()=>true,openFile:f=>opened.push(f),
    resumeExtraction:(f,r)=>{resumes.push({f,r});return true;}},
    BillyAccounts:{active:()=>true,sessionHeaders:async()=>({})},BILLY_AUTH_CONFIG:{apiUrl:"https://example.test"},
    BillyNestedTransition:{play:()=>true,reading(){},stop(){}},
    addEventListener:(k,fn)=>handlers.set(k,[...(handlers.get(k)||[]),fn]),
    dispatchEvent:e=>{events.push(e);emit(e.type,e.detail);}};
  const ctx={window:win,Date,encodeURIComponent,
    fetch:async(url,opt)=>{const body=opt.body?JSON.parse(opt.body):null;calls.push({url,body});
      if(body?.action==="prepare_review"){status="ready";return {ok:true,json:async()=>({processed:true})};}
      if(url.includes("parent_id="))return {ok:true,json:async()=>({jobs:[{id:"child",slot:1,status}]})};
      return {ok:true,json:async()=>({status:"ready",result:{extraction_id:"child",parent_document_id:"parent",source_sha256:"hash"}})};},
    URL:{createObjectURL:()=>"blob:crop",revokeObjectURL(){}},
    Image:class{constructor(){return {naturalWidth:1000,naturalHeight:1000,decode:async()=>{}};}},
    File:class{constructor(parts,name,options){this.name=name;this.type=options.type;this.size=200;}},
    document:{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:cb=>cb({size:200})})},
    CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},
    setTimeout:fn=>fn()};
  vm.runInNewContext(client,ctx);
  const n=win.BillyNested;
  await n.start(file,{status:"confident",profile:"handling_invoice",multiple_documents_visible:true,
    nested_documents:[{label:"POS",x1:20,y1:30,x2:300,y2:450}]});
  n.noteBackgroundStaged(file,true,"parent");
  assert.equal(calls.length,0);
  emit("billy:ocr-ready",{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls[0].body.action,"prepare_review");
  assert.equal(opened.length,1);
  emit("billy:document-approved",{approvalId:"parent"});
  assert.equal(opened.length,1);
  emit("billy:original-archived",{recordId:"parent"});
  assert.equal(opened.length,2);
  assert.equal(n.preparedChild(opened[1]),true);
  await n.consumePrepared(opened[1]);
  assert.equal(resumes[0].r.extraction_id,"child");
  assert.equal(calls.filter(c=>c.body?.action==="prepare_review").length,1);
  emit("billy:document-approved",{approvalId:"child"});
  emit("billy:original-archived",{recordId:"child"});
  assert.equal(n.active(),false);
  assert.ok(events.some(e=>e.type==="billy:nested-complete"));
});
