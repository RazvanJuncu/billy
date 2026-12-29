const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const backend=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const block=backend.split("// BEGIN DECEMBER INTAKE")[1].split("// END DECEMBER INTAKE")[0];
const {createIntakeHandler,canReviewIntake,createIntakeWorker}=vm.runInNewContext(
  block+"\n;({createIntakeHandler,canReviewIntake,createIntakeWorker})",
  {File,FormData,Request,Response,Uint8Array,atob,Date,URL});
const mimeSource=backend.match(/^const MIME = new Map\(.*$/m)[0];
const mimeFunction=backend.slice(backend.indexOf("function mimeOf(name,bytes){"),backend.indexOf("function b64(bytes)"));
const mimeOf=vm.runInNewContext(mimeSource+"\n"+mimeFunction+"\n;mimeOf");
test("JPEG aliases are accepted but non-JPEG content is rejected",()=>{
  for(const name of ["receipt.jpg","receipt.jpeg","receipt.jpe","receipt.JPE"]){
    assert.equal(mimeOf(name,Uint8Array.from([255,216,1])),"image/jpeg");
    assert.throws(()=>mimeOf(name,Uint8Array.from([1,2,3])),/contents do not match/);
  }
});
const A={organization_id:"team-a",user_id:"pilot-a",role:"operator"};
const HQ={organization_id:"team-a",user_id:"hq",role:"reviewer"};
const B={organization_id:"team-b",user_id:"pilot-b",role:"operator"};
const ID="12345678-1234-4321-8123-123456789abc";
const req=(id=ID,bytes=[255,216,1],name="receipt.jpg")=>{
  const form=new FormData();form.set("submission_id",id);
  form.set("file",new File([Uint8Array.from(bytes)],name,{type:"image/jpeg"}));
  return new Request("https://billy.internal/intake",{method:"POST",body:form});
};
function fixture(returnInserted=false){
  const rows=new Map(),calls=[];
  const json=(data,status=200)=>Response.json(data,{status});
  const handler=createIntakeHandler({maxBytes:10*1024*1024,json,error:(detail,status)=>json({detail},status),
    safeFileName:s=>s,mimeOf,
    sha256:b=>crypto.createHash("sha256").update(b).digest("hex"),b64:b=>Buffer.from(b).toString("base64"),
    database:async(p,method,table,q,body,prefer)=>{
      calls.push({p,method,table,q,prefer});
      if(method==="POST"){if(rows.has(body.id))return [];const saved={...body,status:"queued",created_at:"2026-12-08"};rows.set(body.id,saved);return returnInserted?[Object.fromEntries(q.select.split(",").map(k=>[k,saved[k]]))]:[];}
      return [...rows.values()].filter(r=>Object.entries(q).every(([k,v])=>v.startsWith("eq.")?String(r[k])===v.slice(3):v.startsWith("neq.")?String(r[k])!==v.slice(4):v==="is.null"?r[k]==null:true))
        .map(r=>Object.fromEntries(q.select.split(",").map(k=>[k,r[k]])));
    }});
  return {handler,rows,calls};
}
test("accepts only after exact source is persisted, without extraction",async()=>{
  const {handler,rows,calls}=fixture();const res=await handler(req(),A);
  assert.equal(res.status,202);const {intake_timing,...ack}=await res.json();assert.deepEqual(ack,{accepted:true,submission_id:ID,status:"queued"});assert.equal(intake_timing.source_bytes,3);assert.ok(intake_timing.handler_total_ms>=0);
  assert.equal(rows.get(ID).source_b64,"/9gB");assert.equal(rows.get(ID).created_by,A.user_id);
  assert.equal(calls[1].prefer,"resolution=ignore-duplicates,return=representation");
  assert.equal(calls[2].method,"GET");assert.ok(!calls[2].q.select.includes("source_b64"));
});
test("intake preserves original .jpe filename and JPEG bytes",async()=>{
  const {handler,rows}=fixture();
  assert.equal((await handler(req(ID,[255,216,1],"receipt.jpe"),A)).status,202);
  assert.equal(rows.get(ID).filename,"receipt.jpe");
  assert.equal(rows.get(ID).source_mime,"image/jpeg");
  assert.equal(rows.get(ID).source_b64,"/9gB");
});
test("retry does not duplicate or overwrite, including across tenants",async()=>{
  const {handler,rows}=fixture();
  assert.equal((await handler(req(),A)).status,202);
  assert.equal((await handler(req(),A)).status,202);
  assert.equal((await handler(req(ID,[255,216,2]),A)).status,409);
  assert.equal((await handler(req(),B)).status,409);
  assert.equal(rows.size,1);assert.equal(rows.get(ID).source_b64,"/9gB");
});
test("Same uploader cannot accidentally upload identical bytes under a new ID",async()=>{
  const {handler,rows}=fixture();
  assert.equal((await handler(req(),A)).status,202);
  const next="22345678-1234-4321-8123-123456789abc";
  const response=await handler(req(next),A);
  assert.equal(response.status,409);
  assert.match((await response.json()).detail,/already uploaded/);
  assert.equal(rows.size,1);
  assert.equal((await handler(req(next,[255,216,2]),A)).status,202);
});
test("HQ sees tenant queue; operator sees only own; never returns original bytes",async()=>{
  const {handler}=fixture();await handler(req(),A);
  await handler(req("22345678-1234-4321-8123-123456789abc"),{...A,user_id:"pilot-c"});
  await handler(req("32345678-1234-4321-8123-123456789abc"),B);
  const get=()=>new Request("https://billy.internal/intake");
  const hq=await (await handler(get(),HQ)).json(),pilot=await (await handler(get(),A)).json();
  assert.equal(hq.jobs.length,2);assert.equal(hq.can_review,true);assert.equal(pilot.jobs.length,1);assert.equal(pilot.can_review,false);
  assert.ok(hq.jobs.every(j=>!Object.hasOwn(j,"source_b64")));
  assert.equal(canReviewIntake({...HQ,role:"owner"}),true);
  assert.equal(canReviewIntake(A),false);
});
test("bad input and unauthorised membership never persist data",async()=>{
  const {handler,rows}=fixture();
  assert.equal((await handler(req("bad"),A)).status,400);
  assert.equal((await handler(req(ID,[1,2]),A)).status,400);
  assert.equal((await handler(req(),{...A,role:"visitor"})).status,403);
  assert.equal(rows.size,0);
});
test("database failure is not acknowledged as accepted",async()=>{
  const handler=createIntakeHandler({maxBytes:1024,json:Response.json,error:(detail,status)=>Response.json({detail},{status}),
    safeFileName:s=>s,mimeOf:()=>"image/jpeg",sha256:async()=>"a".repeat(64),b64:()=>"abc",
    database:async()=>{throw Error("unavailable");}});
  await assert.rejects(handler(req(),A),/unavailable/);
});

function workerFixture(options={}){
  const bytes=Buffer.from([255,216,1]),hash=crypto.createHash("sha256").update(bytes).digest("hex");
  const job={id:ID,organization_id:A.organization_id,created_by:A.user_id,filename:"receipt.jpg",source_mime:"image/jpeg",
    source_bytes:bytes.length,source_sha256:hash,source_b64:bytes.toString("base64"),lease_token:"lease",attempts:1,...options.job};
  const calls=[],updates=[],json=data=>Response.json(data);
  const worker=createIntakeWorker({json,mimeOf:()=>job.source_mime,
    sha256:b=>crypto.createHash("sha256").update(b).digest("hex"),
    database:async(p,method,table,q,body)=>{
      if(table==="organization_memberships")return options.members||[{role:"operator"}];
      if(table==="document_records")return options.existing?[options.existing]:[];
      assert.equal(table,"billy_intake_jobs");assert.equal(method,"PATCH");
      assert.equal(q.lease_token,"eq.lease");assert.equal(q.organization_id,"eq.team-a");assert.equal(q.created_by,"eq.pilot-a");
      updates.push(body);return options.stale?[]:[{id:ID}];
    },extract:async(...args)=>{
      const form=await args[0].formData();
      calls.push({args,form});
      if(options.fail)throw Error("unavailable");
      return Response.json(options.result||{extraction_id:ID,source_sha256:hash});
    }});
  return {job,calls,updates,run:()=>worker(A,job)};
}
test("root job uses existing Hydrogen/adaptive pipeline and stable identity, without approval",async()=>{
  const f=workerFixture();await f.run();
  assert.equal(f.calls.length,1);const {form,args}=f.calls[0];
  assert.equal(form.get("extraction_model"),"hydrogen");assert.equal(form.get("classification_mode"),"adaptive");
  assert.equal(form.get("review_time_verification"),null);assert.equal(form.get("parent_document_id"),null);
  assert.equal(args[3],null);assert.equal(args[6],ID);assert.equal(f.updates[0].status,"ready");
  assert.ok(!Object.hasOwn(f.updates[0],"source_b64"));
});
test("interrupted worker recovers persisted extraction without AI duplication",async()=>{
  const f=workerFixture();const recovered=workerFixture({existing:{id:ID,state:"extracted",source_sha256:f.job.source_sha256,
    parent_document_id:null,review_metadata:{intake_submission_id:ID}}});
  await recovered.run();assert.equal(recovered.calls.length,0);assert.equal(recovered.updates[0].status,"ready");
  const collision=workerFixture({existing:{id:ID,state:"extracted",source_sha256:f.job.source_sha256}});
  await collision.run();assert.equal(collision.calls.length,0);assert.equal(collision.updates[0].status,"failed");
});
test("ambiguous photos and PDFs remain in HQ attention with original retained",async()=>{
  const f=workerFixture({result:{classification_required:true,classification:{multiple_documents_visible:true}}});
  await f.run();assert.equal(f.updates[0].status,"needs_type");assert.match(f.updates[0].attention_reason,/boundaries/);
  const pdf=workerFixture({job:{filename:"scan.pdf",source_mime:"application/pdf"}});
  await pdf.run();assert.equal(pdf.calls.length,0);assert.equal(pdf.updates[0].status,"needs_type");
  assert.ok(!Object.hasOwn(pdf.updates[0],"source_b64"));
});
test("worker retries transient failures and bounds attempts, rejects broken original and revoked uploader",async()=>{
  const first=workerFixture({fail:true});await first.run();assert.equal(first.updates[0].status,"queued");
  const last=workerFixture({fail:true,job:{attempts:3}});await last.run();assert.equal(last.updates[0].status,"failed");
  const corrupt=workerFixture({job:{source_bytes:5}});await corrupt.run();assert.equal(corrupt.calls.length,0);assert.equal(corrupt.updates[0].status,"failed");
  const revoked=workerFixture({members:[]});await revoked.run();assert.equal(revoked.calls.length,0);assert.equal(revoked.updates[0].status,"failed");
});
test("stale worker lease cannot complete the job",async()=>{
  const f=workerFixture({stale:true});const result=await (await f.run()).json();assert.equal(result.updated,false);
});

test("HQ review access is tenant-scoped and binds extraction to exact intake source",async()=>{
  const block=backend.split("// BEGIN DECEMBER INTAKE")[1].split("// END DECEMBER INTAKE")[0];
  const create=vm.runInNewContext(block+"\n;createIntakeReviewAccess",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const job={id:ID,organization_id:A.organization_id,created_by:A.user_id,status:"ready",source_sha256:"a".repeat(64)};
  const record={id:ID,organization_id:A.organization_id,created_by:A.user_id,state:"extracted",source_sha256:job.source_sha256,review_metadata:{intake_submission_id:ID}};
  const calls=[];
  const access=create({database:async(p,m,table,q)=>{calls.push(q);return [table==="billy_intake_jobs"?job:record];}});
  assert.equal(await access(A,ID),null);assert.equal(calls.length,0);
  assert.equal((await access(HQ,ID)).record.id,ID);assert.equal(calls[0].organization_id,"eq.team-a");assert.equal(calls[1].created_by,"eq.pilot-a");
  calls.length=0;
  assert.equal((await access(HQ,ID,{includeSource:false})).record.id,ID);
  assert.ok(!calls[0].select.includes("source_b64"));
  assert.equal(calls[0].status,"eq.ready");
  job.status="done";record.state="approved";record.original_storage_key="private/original.pdf";
  assert.equal(await access(HQ,ID),null);
  assert.equal((await access(HQ,ID,{includeSource:false,allowDone:true})).record.id,ID);
  record.original_storage_key=null;
  assert.equal(await access(HQ,ID,{includeSource:false,allowDone:true}),null);
  job.status="ready";record.state="extracted";
  assert.equal(await access({...HQ,organization_id:B.organization_id},ID),null);
  record.source_sha256="b".repeat(64);assert.equal(await access(HQ,ID),null);
  record.source_sha256=job.source_sha256;record.review_metadata={};assert.equal(await access(HQ,ID),null);
});
test("HQ UI resumes saved extraction, never triggers scanning; root approvals preserve uploader identity",()=>{
  const site=p=>fs.readFileSync(path.join(__dirname,"../site",p),"utf8");
  assert.match(site("hq-pending.js"),/resumeExtraction/);
  assert.doesNotMatch(site("hq-pending.js"),/\/api\/vision\/extract|scanButton/);
  assert.match(backend,/approved_by:principal.user_id/);
  assert.match(backend,/intakeAccess\?intakeAccess.job.created_by:principal.user_id/);
  assert.match(backend,/if\(intakeAccess\)return await archiveStagedIntake/);
});

test("Ramp intake uses a confirmed upload response, not an AI call or classification screen",()=>{
  const read=p=>fs.readFileSync(path.join(__dirname,"../site",p),"utf8");
  const ramp=read("ramp-intake.js"),flow=read("simple.js"),quick=read("quickscan.js");
  assert.match(ramp,/\/api\/vision\/intake/);
  assert.doesNotMatch(ramp,/\/api\/vision\/extract|scanButton|resumeExtraction/);
  assert.match(ramp,/response.status!==202\|\|result.accepted!==true\|\|result.submission_id!==item.id/);
  assert.match(ramp,/body.set\("submission_id",item.id\)/);
  assert.match(flow,/BillyRampIntake\?\.capture/);
  assert.match(quick,/intakeMode\(\)===false/);
});

test("Ramp upload retries the exact same UUID and only unlocks navigation after server acknowledgement",async()=>{
  const script=fs.readFileSync(path.join(__dirname,"../site/ramp-intake.js"),"utf8");
  const elements=new Map(),events={},screens=[],requests=[];
  const get=id=>{if(!elements.has(id))elements.set(id,{hidden:false,textContent:"",dataset:{},addEventListener(name,fn){this[name]=fn;}});return elements.get(id);};
  let accepted=0,mode=true,fail=true;
  const window={BillyAccounts:{active:()=>true,organizationId:()=>A.organization_id,userId:()=>A.user_id,sessionHeaders:async()=>({})},
    BillyApp:{intakeMode:()=>mode,visionStatus:()=>({})},BillySimple:{showScreen:name=>screens.push(name)},
    BILLY_AUTH_CONFIG:{apiUrl:"https://example.test"},addEventListener:(name,fn)=>{events[name]=fn;},confirm:()=>true};
  const context={window,document:{getElementById:get,documentElement:{dataset:{}}},crypto:{randomUUID:()=>ID},FormData,AbortSignal,
    fetch:async(url,options)=>{requests.push({url,id:options.body.get("submission_id"),file:options.body.get("file")});
      return Response.json(fail?{detail:"temporary failure"}:{accepted:true,submission_id:ID},{status:fail?503:202});}};
  vm.runInNewContext(script,context);
  const file=new File([Uint8Array.from([255,216,1])],"receipt.jpg",{type:"image/jpeg"});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  assert.equal(window.BillyRampIntake.capture(file,{accepted:()=>accepted++}),true);
  assert.equal(window.BillyRampIntake.blocksNavigation(),true);
  await flush();assert.equal(get("intakeTitle").textContent,"Upload not confirmed.");assert.equal(accepted,0);
  assert.equal(get("intakeFilename").hidden,false);
  assert.equal(window.BillyRampIntake.blocksNavigation(),true);assert.equal(get("intakeRetry").hidden,false);
  fail=false;get("intakeRetry").click();await flush();
  assert.equal(requests.length,2);assert.equal(requests[0].id,requests[1].id);
  assert.equal(requests[0].file.size,requests[1].file.size);
  assert.equal(get("intakeTitle").textContent,"Document uploaded.");assert.equal(accepted,1);
  assert.equal(get("intakeFilename").hidden,true);assert.equal(get("intakeMessage").textContent,"Ready for background processing.");
  assert.equal(window.BillyRampIntake.blocksNavigation(),false);
  assert.equal(get("intakeAnother").hidden,false);get("intakeHome").click();assert.equal(screens.at(-1),"home");
  mode=false;assert.equal(window.BillyRampIntake.capture(file),false);assert.equal(requests.length,2);
});

test("PDF preflight keeps single documents intact and atomically stages complete groups",async()=>{
  const create=vm.runInNewContext(block+"\n;createIntakePdfPreflight",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const bytes=Uint8Array.from([37,80,68,70,45]),job={id:ID,filename:"batch.pdf",lease_token:"lease"};
  let count=1,map={automatic:true,groups:[{first_page:1,last_page:2},{first_page:3,last_page:4}],overlay_pages:[]},calls=[];
  const preflight=create({loadPdf:async()=>({getPageCount:()=>count,slice:async()=>bytes,scanJpeg:async()=>bytes}),
    mapPdf:async()=>Response.json(map),sha256:async()=>"a".repeat(64),b64:()=>"pdf",maxBytes:100,
    database:async(...args)=>{calls.push(args);return args[1]==="PATCH"?[{id:ID}]:true;}});
  assert.equal((await preflight(A,job,bytes)).kind,"single");
  count=4;assert.equal((await preflight(A,job,bytes)).kind,"split");assert.equal(calls.length,1);
  assert.equal(calls[0][2],"rpc/billy_split_intake_pdf");assert.equal(calls[0][4].p_children.length,2);
  assert.equal(calls[0][4].p_lease,"lease");
  map.overlay_pages=[2];assert.equal((await preflight(A,job,bytes)).kind,"attention");assert.equal(calls.length,1);
  count=2;map={automatic:true,groups:[{first_page:1,last_page:1},{first_page:2,last_page:2}],overlay_pages:[1]};
  assert.equal((await preflight(A,job,bytes)).kind,"split");
  assert.equal(calls.length,3);assert.equal(calls[1][1],"PATCH");
  assert.equal(calls[1][4].classification.pdf_layout.overlay_pages[0],1);
  assert.equal(calls[2][2],"rpc/billy_split_intake_pdf");
  count=4;map={automatic:true,groups:[{first_page:1,last_page:2}],overlay_pages:[]};
  assert.equal((await preflight(A,job,bytes)).kind,"attention");
  map.groups=[{first_page:1,last_page:4}];assert.equal((await preflight(A,job,bytes)).kind,"single");
});

test("reviewed PDF partition skips the paid map and transient failures remain bounded",async()=>{
  const create=vm.runInNewContext(block+"\n;createIntakePdfPreflight",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const bytes=Uint8Array.from([37,80,68,70,45]),hash="a".repeat(64),job={id:ID,filename:"batch.pdf",source_sha256:hash,lease_token:"lease",attempts:1};
  let mapped=0,status=429,calls=[];
  const preflight=create({loadPdf:async()=>({getPageCount:()=>2,slice:async()=>bytes,scanJpeg:async()=>bytes}),
    mapPdf:async()=>{mapped++;return new Response(null,{status});},
    sha256:async()=>hash,b64:()=>"pdf",maxBytes:100,database:async(...args)=>{calls.push(args);return true;}});
  await assert.rejects(preflight(A,job,bytes),e=>e.httpStatus===429);
  assert.equal((await preflight(A,{...job,attempts:3},bytes)).kind,"attention");
  status=422;
  assert.equal((await preflight(A,job,bytes)).kind,"attention");
  const manual={confirmed:true,source_sha256:hash,page_count:2,groups:[{first_page:1,last_page:2}]};
  const reviewed={...job,classification:{pdf_manual_grouping:manual}};
  const before=mapped;
  assert.equal((await preflight(A,reviewed,bytes)).kind,"single");
  assert.equal(mapped,before);assert.equal(calls.length,0);
  assert.equal((await preflight(A,{...reviewed,classification:{pdf_manual_grouping:{...manual,groups:[{first_page:2,last_page:2}]}}},bytes)).kind,"attention");
  assert.equal(mapped,before);
  assert.equal((await preflight(A,{...reviewed,classification:{pdf_manual_grouping:{...manual,groups:[{first_page:1,last_page:1},{first_page:2,last_page:2}]}}},bytes)).kind,"split");
  assert.equal(mapped,before);assert.equal(calls[0][2],"rpc/billy_split_intake_pdf");
  assert.equal((await preflight(A,{...reviewed,classification:{pdf_manual_grouping:{...manual,source_sha256:"bad"}}},bytes)).kind,"attention");
  assert.equal(mapped,before+1);
  assert.equal((await preflight(A,{...reviewed,classification:{pdf_manual_grouping:manual,pdf_layout:{overlay_pages:[1]}}},bytes)).kind,"attention");
  assert.equal(mapped,before+2);
});

test("confident nested photos stage exact derived children before parent extraction",async()=>{
  const create=vm.runInNewContext(block+"\n;createIntakeNestedPlanner",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const box={x1:100,y1:100,x2:400,y2:500},classification={status:"confident",profile:"handling_invoice",expense_category:"handling",multiple_documents_visible:true,nested_documents:[box]};
  const bytes=Uint8Array.from([255,216,1]),calls=[];
  let pages=1,raster=bytes;
  const stage=create({boxesFor:x=>x,validateProfile:(profile,expense_category)=>({profile,expense_category}),
    cropImage:async(src,mime)=>{assert.equal(mime,"image/jpeg");assert.equal(src,bytes);return [bytes];},sha256:async()=>"a".repeat(64),b64:()=>"jpg",maxBytes:100,
    loadPdf:async()=>({getPageCount:()=>pages,scanJpeg:async()=>raster}),
    database:async(...args)=>{calls.push(args);return true;}});
  const job={id:ID,filename:"receipt.jpg",source_mime:"image/jpeg",lease_token:"lease"};
  assert.equal((await stage(A,job,bytes,classification)).updated,true);
  assert.equal(calls[0][2],"rpc/billy_stage_intake_nested");
  assert.equal(calls[0][4].p_children.length,1);assert.equal(calls[0][4].p_profile,"handling_invoice");
  assert.equal(await stage(A,{...job,nested_parent_id:ID},bytes,classification),null);
  assert.equal((await stage(A,{...job,source_mime:"application/pdf",batch_id:ID},bytes,classification)).updated,true);
  pages=2;assert.equal(await stage(A,{...job,source_mime:"application/pdf"},bytes,classification),null);
  pages=1;raster=null;assert.equal(await stage(A,{...job,source_mime:"application/pdf"},bytes,classification),null);
  assert.equal(await stage(A,job,bytes,{...classification,status:"uncertain"}),null);
  assert.equal(calls.length,2);
});

test("rollout is fail-closed and owner-only testing does not change crew accounts",async()=>{
  const {createIntakeRollout,intakeAllowed}=vm.runInNewContext(block+"\n;({createIntakeRollout,intakeAllowed})",{});
  const owner={role:"owner"},reviewer={role:"reviewer"},operator={role:"operator"};
  const mode=createIntakeRollout({database:async()=>[{mode:"owners"}]});
  assert.equal(await mode(owner),"owners");
  assert.equal(intakeAllowed("owners",owner),true);
  assert.equal(intakeAllowed("owners",reviewer),false);
  assert.equal(intakeAllowed("owners",operator),false);
  assert.equal(intakeAllowed("off",owner),false);
  assert.equal(intakeAllowed("all",operator),true);
  assert.equal(await createIntakeRollout({database:async()=>{throw Error("missing");}})(owner),"off");
});

test("HQ pending count includes queued and running documents and excludes completed batches",()=>{
  const script=fs.readFileSync(path.join(__dirname,"../site/hq-pending.js"),"utf8");
  const source=script.slice(script.indexOf("  function queueSummary("),script.indexOf("  function render(jobs,more)"));
  const summarize=vm.runInNewContext(source+"\n;queueSummary",{});
  const result=summarize(["queued","running","ready","failed","done","split"].map(status=>({status})));
  assert.equal(result.active.length,4);assert.equal(result.working,2);
  assert.equal(result.review,1);assert.equal(result.attention,1);
});

test("HQ intake and old background attachments share one overflow strip without archive duplicates",()=>{
  const script=fs.readFileSync(path.join(__dirname,"../site/background-intelligence.js"),"utf8");
  const source=script.slice(script.indexOf("  function mergeBubbleJobs("),script.indexOf("  const activeJobs="));
  const merge=vm.runInNewContext(source+"\n;mergeBubbleJobs",{});
  const result=merge([{id:"a",status:"running",kind:"upload"},{id:"x",status:"running",kind:"upload"}],
    [{id:"b",status:"queued"}],[{id:"a",status:"ready"},{id:"c",status:"failed"},{id:"d",status:"done"}]);
  assert.equal(result.length,4);assert.equal(result[0].key,"intake:a");
  assert.equal(result.filter(j=>j.id==="a").length,1);assert.equal(result.some(j=>j.id==="d"),false);
  assert.equal(result.some(j=>j.key==="job:b"),true);assert.equal(result.some(j=>j.id==="x"),true);
  const hq=fs.readFileSync(path.join(__dirname,"../site/hq-pending.js"),"utf8");
  assert.match(hq,/panel\.replaceChildren\(\);panel\.hidden=true;\n    publish/);
  assert.match(hq,/snapshotScope===currentScope\(\)/);
  assert.match(script,/window\.BillyHQ\?\.openBubble/);
});

test("Cloudflare and legacy Pages origins are exact, concurrent-safe allowlist entries",async()=>{
  const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
  const start=edge.indexOf("const ALLOWED_ORIGINS ="),end=edge.indexOf("Deno.serve(req=>withAllowedOrigin",start);
  const wrap=vm.runInNewContext('const ORIGIN="https://razvanjuncu.github.io";\n'+edge.slice(start,end)+"\n;withAllowedOrigin",{Response,Headers});
  let calls=0;
  const handler=async()=>{calls++;return new Response("result",{headers:{"Access-Control-Allow-Origin":"https://razvanjuncu.github.io","Vary":"Accept","Cache-Control":"no-store"}});};
  const hosts=["https://billy-dpi.pages.dev","https://razvanjuncu.github.io"];
  const results=await Promise.all(hosts.map(origin=>wrap(new Request("https://example.test",{headers:{Origin:origin}}),handler)));
  for(let i=0;i<results.length;i++){assert.equal(results[i].headers.get("Access-Control-Allow-Origin"),hosts[i]);assert.equal(results[i].headers.get("Vary"),"Accept, Origin");assert.equal(await results[i].text(),"result");}
  const bad=await wrap(new Request("https://example.test",{headers:{Origin:"https://billy-dpi.pages.dev.evil.test"}}),handler);
  assert.equal(bad.status,403);assert.equal(bad.headers.get("Access-Control-Allow-Origin"),null);assert.equal(calls,2);
  const cron=await wrap(new Request("https://example.test"),handler);
  assert.equal(cron.status,200);assert.equal(cron.headers.get("Access-Control-Allow-Origin"),null);
  const preflight=await wrap(new Request("https://example.test",{method:"OPTIONS",headers:{Origin:hosts[0]}}),async()=>new Response(null,{status:204,headers:{"Access-Control-Allow-Methods":"GET, POST, OPTIONS"}}));
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get("Access-Control-Allow-Origin"),hosts[0]);
});

test("Independent photo batches separate every nonoverlapping paper and refuse unsafe geometry",async()=>{
  const geometry=backend.slice(backend.indexOf("function validDocumentBox("),backend.indexOf("function documentBoxes("));
  const ctx=vm.runInNewContext(geometry+"\n"+block+"\n;({createIntakePhotoPlanner,photoSplitBoxes,validDocumentBox})",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const boxes=[{label:"payment_slip",x1:70,y1:300,x2:450,y2:650},{label:"taxi_receipt",x1:520,y1:180,x2:860,y2:830}];
  const classified={status:"confident",multiple_documents_visible:true,documents:boxes,nested_documents:[]};
  const calls=[];const bytes=Uint8Array.from([255,216,1]);
  const stage=ctx.createIntakePhotoPlanner({validateBox:ctx.validDocumentBox,cropImage:async(_b,_m,rects)=>rects.map((_,i)=>Uint8Array.from([255,216,i+2])),
    sha256:async b=>String(b[2]).repeat(64),b64:()=>"jpg",maxBytes:100,database:async(...args)=>{calls.push(args);return true;}});
  const job={id:ID,filename:"photo.jpg",source_mime:"image/jpeg",lease_token:"lease"};
  assert.equal((await stage(A,job,bytes,classified)).updated,true);
  assert.equal(calls[0][2],"rpc/billy_split_intake_photo");
  assert.equal(calls[0][4].p_children.length,2);
  assert.equal(calls[0][4].p_boxes[0].x1,58);
  assert.equal(await stage(A,job,bytes,{...classified,documents:[boxes[0],{...boxes[1],x1:400}]}),null);
  assert.equal(await stage(A,{...job,batch_id:ID},bytes,classified),null);
  assert.equal(await stage(A,job,bytes,{...classified,status:"uncertain"}),null);
  assert.equal((await stage(A,job,bytes,{...classified,status:"uncertain"},true)).updated,true);
  assert.equal(calls[1][4].p_lease,null);
});

test("Close independent papers never acquire intersecting padded crops",()=>{
  const geometry=backend.slice(backend.indexOf("function validDocumentBox("),backend.indexOf("function documentBoxes("));
  const split=vm.runInNewContext(geometry+"\n"+block+"\n;input=>photoSplitBoxes(input,validDocumentBox)",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const result=split([{x1:10,y1:100,x2:400,y2:800},{x1:419,y1:100,x2:900,y2:800}]);
  assert.ok(result[0].x2<=result[1].x1);
});
test("Tiny classifier edge overlaps are snapped to a nonintersecting seam without splitting real overlays",()=>{
  const geometry=backend.slice(backend.indexOf("function validDocumentBox("),backend.indexOf("function documentBoxes("));
  const split=vm.runInNewContext(geometry+"\n"+block+"\n;input=>photoSplitBoxes(input,validDocumentBox)",{File,FormData,Request,Response,Uint8Array,atob,Date});
  const original=[{label:"crew_expense_receipt",x1:11,y1:1,x2:580,y2:1000},{label:"payment_slip",x1:579,y1:188,x2:990,y2:788}];
  const saved=JSON.stringify(original);
  const result=split(original);
  assert.equal(result[0].x2,580);
  assert.equal(result[1].x1,580);
  assert.equal(JSON.stringify(original),saved);
  assert.equal(result[0].label,"crew_expense_receipt");
  assert.equal(result[1].label,"payment_slip");
  const reversed=split([...original].reverse());
  assert.equal(reversed[0].x1,reversed[1].x2);
  const vertical=split([{x1:30,y1:10,x2:900,y2:501},{x1:100,y1:498,x2:800,y2:990}]);
  assert.equal(vertical[0].y2,vertical[1].y1);
  // A second classifier pass moved the two edges by only a few units.
  const jitter=split([{...original[0],x2:583},{...original[1],x1:578}]);
  assert.ok(jitter);
  assert.equal(jitter[0].x2,581);
  assert.equal(jitter[1].x1,581);
  // Absolute image-scale limit and independent small-paper relative limit.
  const wide=[{x1:0,y1:0,x2:505,y2:950},{x1:495,y1:20,x2:1000,y2:930}];
  assert.ok(split(wide));
  assert.equal(split([wide[0],{...wide[1],x1:494}]),null);
  const narrow=[{x1:0,y1:0,x2:500,y2:950},{x1:496,y1:20,x2:696,y2:930}];
  assert.ok(split(narrow));
  assert.equal(split([narrow[0],{...narrow[1],x2:695}]),null);
  assert.ok(split([{x1:30,y1:0,x2:900,y2:505},{x1:100,y1:495,x2:800,y2:1000}]));
  assert.equal(split([{x1:30,y1:0,x2:900,y2:505},{x1:100,y1:494,x2:800,y2:1000}]),null);
  assert.equal(split([original[0],{...original[1],x1:569}]),null);
  assert.equal(split([{x1:0,y1:0,x2:900,y2:900},{x1:899,y1:899,x2:1000,y2:1000}]),null);
  assert.equal(split([{x1:0,y1:0,x2:900,y2:900},{x1:200,y1:200,x2:800,y2:800}]),null);
  // Minimum paper extent must survive either rounding of a half-unit seam.
  const minimum=[{x1:0,y1:0,x2:80,y2:900},{x1:79,y1:10,x2:200,y2:800}];
  assert.equal(split(minimum),null);
  assert.equal(split([...minimum].reverse()),null);
  assert.equal(split([{x1:0,y1:0,x2:121,y2:900},{x1:120,y1:10,x2:200,y2:800}]),null);
  assert.equal(split([{x1:0,y1:0,x2:900,y2:80},{x1:10,y1:79,x2:800,y2:200}]),null);
  assert.ok(split([{x1:0,y1:0,x2:81,y2:900},{x1:80,y1:10,x2:200,y2:800}]));
  assert.ok(split([{x1:0,y1:0,x2:80,y2:900},{x1:80,y1:10,x2:200,y2:800}]));
  const three=split([{x1:0,y1:10,x2:333,y2:900},{x1:332,y1:10,x2:666,y2:900},{x1:665,y1:10,x2:999,y2:900}]);
  assert.equal(three.length,3);
  assert.ok(three[0].x2<=three[1].x1&&three[1].x2<=three[2].x1);
});
test("Separated photos use stronger classification and conflict with the original box label stops automatic extraction",()=>{
  assert.match(backend,/form\.set\("classification_mode",job\.batch_id\?"flash":"adaptive"\)/);
  assert.match(backend,/photoHint&&PROFILE_NAMES\.includes\(photoHint\)&&photoHint!==classification\.profile/);
  assert.match(backend,/classification=\{\.\.\.classification,status:"ambiguous",reason:"Separated paper classification differs/);
  assert.match(backend,/PHYSICAL FORM takes precedence over merchant business/);
});


test("Same-photo preview proposes only corroborated payment evidence and never approves it",()=>{
  const preview=vm.runInNewContext(block+"\n;intakeGroupPreview",{});
  const rec=(profile,amount,date,doc={})=>({state:"extracted",extracted_data:doc,
    review_metadata:{classification:{profile},normalization:{extracted:{values:{grand_total:amount,currency:"EUR",issue_date:date}}}}});
  const parent=rec("handling_invoice",100,"2027-04-03");
  const child=rec("payment_slip",100,"2027-04-03",{transaction_type:"DEBIT",card_last4:"1234"});
  assert.equal(preview(parent,child).candidate,"proposed");
  assert.equal(preview(parent,child).payment.transaction_status,null);
  assert.equal(preview(parent,rec("payment_slip",99,"2027-04-03")).candidate,"conflict");
  assert.equal(preview(parent,rec("payment_slip",100,null)).candidate,"needs_review");
  assert.equal(preview(parent,rec("payment_slip",100,"2027-04-03",{transaction_status:"declined"})).candidate,"conflict");
  assert.equal(preview(parent,rec("payment_slip",100,"2027-04-03",{transaction_type:"CREDIT"})).candidate,"conflict");
  assert.equal(preview(parent,rec("generic_document",100,"2027-04-03")).candidate,"not_applicable");
  assert.equal(preview(parent,null).payment,null);
  assert.equal(child.state,"extracted");
});
test("Intake child claims allow extracted parents without broadening approval or tenant scope",()=>{
  const sql=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261213121500_extract_nested_intake_before_approval.sql"),"utf8");
  assert.match(sql,/p\.status='ready'/);
  assert.match(sql,/d\.state in \('extracted','approved'\)/);
  assert.match(sql,/d\.source_sha256=p\.source_sha256/);
  assert.match(sql,/p\.organization_id=j\.organization_id and p\.created_by=j\.created_by/);
  assert.match(sql,/grant execute on function public\.billy_claim_intake\(\) to service_role/);
  assert.ok(backend.includes('...(intakeSubmissionId?["extracted"]:[])'));
  assert.ok(backend.includes('if(!parents[0]?.original_storage_key)return error("Approve and archive the parent'));
  assert.ok(backend.includes('if(group&&!group.ready)return error("Finish processing'));
});


test("A verified cropped overlay can target its foreground without suppressing independent paper boundaries",()=>{
  const start=backend.indexOf("function nestedCropClassification(");
  const end=backend.indexOf("function manualClassification(",start);
  assert.ok(start>=0&&end>start);
  const target=vm.runInNewContext(backend.slice(start,end)+"\n;nestedCropClassification",{PROFILE_NAMES:["payment_slip","handling_invoice","unknown"]});
  const c={status:"confident",profile:"payment_slip",multiple_documents_visible:true,documents:[],nested_documents:[]};
  const resolved=target(c,"payment_slip");
  assert.equal(resolved.multiple_documents_visible,false);
  assert.equal(resolved.original_multiple_documents_visible,true);
  assert.equal(resolved.nested_crop_background_visible,true);
  assert.equal(c.multiple_documents_visible,true);
  for(const [input,hint] of [[c,null],[c,"handling_invoice"],[{...c,status:"ambiguous"},"payment_slip"],[{...c,documents:[{}]},"payment_slip"],[{...c,nested_documents:[{}]},"payment_slip"],[{...c,documents:undefined},"payment_slip"]]){
    assert.equal(target(input,hint),input);
  }
  assert.ok(backend.includes('intakeSubmissionId&&parentId?form.get("nested_child_hint"):null'));
  assert.ok(backend.includes("Extract ONLY the foreground"));
});


test("Reprocessing a staged parent preserves its existing exclusion geometry, identity and audit",async()=>{
  const {createIntakeWorker:make}=vm.runInNewContext(block+"\n;({createIntakeWorker})",
    {File,FormData,Request,Response,Uint8Array,atob,Date,PROFILE_NAMES:["handling_invoice"]});
  const bytes=Buffer.from([255,216,1]),hash=crypto.createHash("sha256").update(bytes).digest("hex");
  const box={x1:10,y1:10,x2:100,y2:100,label:"payment_slip"};
  const job={id:ID,organization_id:A.organization_id,created_by:A.user_id,filename:"photo.jpg",source_mime:"image/jpeg",
    source_bytes:bytes.length,source_sha256:hash,source_b64:bytes.toString("base64"),lease_token:"lease",attempts:1,nested_boxes:[box]};
  const record={id:ID,state:"extracted",source_sha256:hash,document_type:"invoice",parent_document_id:null,
    extracted_data:{grand_total:"12.34"},review_metadata:{intake_submission_id:ID,reprocess_request:ID,classification:{profile:"handling_invoice",expense_category:"handling"}}};
  const calls=[];
  const worker=make({json:Response.json,mimeOf:()=>"image/jpeg",sha256:()=>hash,
    database:async(p,method,table,q,body)=>{
      if(table==="organization_memberships")return [{role:"operator"}];
      if(table==="document_records"&&method==="GET")return [record];
      if(table==="document_cross_check_audit"&&method==="GET")return [{evidence:[],report:{}}];
      calls.push({method,table,q,body});return [{id:ID}];
    },extract:async(req,p,a,b,c,d,id,capture)=>{
      const form=await req.formData();
      assert.equal(id,ID);
      assert.equal(form.get("nested_primary"),"true");
      assert.deepEqual(JSON.parse(form.get("nested_exclude")),[box]);
      return capture({id,source_sha256:hash,document_type:"invoice",organization_id:A.organization_id,created_by:A.user_id,parent_document_id:null,
        extracted_data:{grand_total:"12.34"},review_metadata:record.review_metadata},[],{});
    }});
  await worker(A,job);
  const patches=calls.filter(c=>c.table==="document_records"&&c.method==="PATCH");
  assert.equal(patches.length,2);
  assert.equal(patches[0].body.review_metadata.reprocess_history[0].previous.extracted_data.grand_total,"12.34");
  assert.equal(patches[1].body.review_metadata.reprocess_request,undefined);
  assert.equal(calls.at(-1).body.status,"ready");
});
test("Group reprocessing is service-only, scoped, atomic and blocks concurrent approvals",()=>{
  const sql=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261213122500_requeue_intake_family.sql"),"utf8");
  assert.match(sql,/for update/);
  assert.match(sql,/doc.state<>'extracted'/);
  assert.match(sql,/member.organization_id<>p_org or member.created_by<>p_creator/);
  assert.match(sql,/revoke all on function public\.billy_requeue_intake_family\(uuid,uuid,uuid\) from public,anon,authenticated/);
  assert.match(sql,/where id=any\(family_ids\)/);
  assert.ok(backend.includes('"review_metadata->>reprocess_request":"is.null"'));
  assert.ok(backend.includes("Classify the foreground paper only"));
  assert.ok(backend.includes("Foreground crop classification disagrees"));
});

test("Attached payment date is suggested only with matching paid parent and clear compatible receipt date",()=>{
 const preview=vm.runInNewContext(block+"\n;intakeGroupPreview",{
   dateEvidenceClear:(r,k,v)=>r.some(x=>x.field_path===k&&x.transcription===v&&x.visual_clarity==="clear"),
   cardPaymentMethod:v=>v==="card",
   canonicalDate:v=>({status:/^2027-0[34]-0[34]$/.test(v)?"ok":"invalid"})});
 const p={id:"parent",state:"extracted",extracted_data:{transaction_status:"PAID",payment_method:"card"},review_metadata:{classification:{profile:"handling_invoice"},normalization:{extracted:{values:{grand_total:100,currency:"EUR",issue_date:"2027-04-03"}}}}};
 const c={id:"child",parent_document_id:"parent",state:"extracted",extracted_data:{issue_date:"03/04/27"},regions_data:[{field_path:"issue_date",transcription:"03/04/27",visual_clarity:"clear"}],review_metadata:{classification:{profile:"payment_slip"},normalization:{extracted:{values:{grand_total:100,currency:"EUR"}}}}};
 assert.equal(preview(p,c).payment.suggested_date,"2027-04-03");
 assert.equal(preview(p,c).candidate,"needs_review");
 assert.equal(preview(p,{...c,parent_document_id:"other"}).payment.suggested_date,undefined);
 assert.equal(preview(p,{...c,regions_data:[]}).payment.suggested_date,undefined);
 assert.equal(preview({...p,extracted_data:{transaction_status:"declined",payment_method:"card"}},c).payment.suggested_date,undefined);
});

test("Attached date suggestions do not substitute the issue date for an unresolved explicit payment date",()=>{
 const preview=vm.runInNewContext(block+"\n;intakeGroupPreview",{
   dateEvidenceClear:(r,k,v)=>r.some(x=>x.field_path===k&&x.transcription===v&&x.visual_clarity==="clear"),
   cardPaymentMethod:v=>v==="card",
   canonicalDate:v=>({status:/^2027-0[34]-0[34]$/.test(v)?"ok":"invalid"})});
 const clear=(field_path,transcription)=>({field_path,transcription,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
 const p={id:"parent",state:"extracted",extracted_data:{transaction_status:"PAID",payment_method:"card",payment_date:"03/04/27",supplier_name:"Airport Chambery Aix"},regions_data:[clear("supplier_name","Airport Chambery Aix")],review_metadata:{classification:{profile:"handling_invoice"},normalization:{extracted:{values:{grand_total:100,currency:"EUR",issue_date:"2027-04-03"}}}}};
 const c={id:"child",parent_document_id:"parent",state:"extracted",extracted_data:{issue_date:"03/04/27",merchant_city:"Chambery Aix"},regions_data:[clear("issue_date","03/04/27"),clear("merchant_city","73CHAMBERY AIX")],review_metadata:{classification:{profile:"payment_slip"},normalization:{extracted:{values:{grand_total:100,currency:"EUR"}}}}};
 assert.equal(preview(p,c).payment.suggested_date,undefined);
 p.review_metadata.normalization.extracted.values.payment_date="2027-04-03";
 assert.equal(preview(p,c).payment.suggested_date,"2027-04-03");
 assert.equal(preview(p,c).payment.merchant_corroboration.status,"supporting_token_overlap");
 assert.equal(preview(p,{...c,regions_data:[clear("issue_date","03/04/27")]}).payment.merchant_corroboration.status,"not_established");
 assert.equal(preview(p,c).candidate,"needs_review");
});


test("An attached successful POS receipt with matching merchant and amount can suggest the parent's date without requiring a paid mark on the parent",()=>{
 const preview=vm.runInNewContext(block+"\n;intakeGroupPreview",{
  dateEvidenceClear:(r,k,v)=>r.some(x=>x.field_path===k&&x.transcription===v&&x.visual_clarity==="clear"),
  cardPaymentMethod:v=>v==="Visa Debit",
  canonicalDate:v=>({status:/^2026-(?:02-12|12-02)$/.test(v)?"ok":"invalid"})});
 const clear=(field_path,transcription)=>({field_path,transcription,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
 const p={id:"parent",state:"extracted",extracted_data:{supplier_name:"Example Handling Services",merchant_city:"Otopeni",outstanding_balance:"1691.07"},regions_data:[clear("supplier_name","Example Handling Services"),clear("merchant_city","Otopeni")],review_metadata:{classification:{profile:"handling_invoice"},normalization:{extracted:{values:{grand_total:1691.07,currency:"EUR",issue_date:"2026-12-02"}}}}};
 const c={id:"child",parent_document_id:"parent",state:"extracted",extracted_data:{supplier_name:"Example Handling SA",merchant_city:"Otopeni",issue_date:"02/12/2026",transaction_status:"Tranzactie Aprobata",payment_method:"Visa Debit"},regions_data:[clear("supplier_name","Example Handling SA"),clear("merchant_city","Otopeni"),clear("issue_date","02/12/2026"),clear("transaction_status","Tranzactie Aprobata")],review_metadata:{classification:{profile:"payment_slip"},normalization:{extracted:{values:{grand_total:1691.07,currency:"EUR"}}}}};
 assert.equal(preview(p,c).payment.suggested_date,"2026-12-02");
 assert.equal(preview(p,c).candidate,"needs_review");
 assert.equal(preview(p,{...c,regions_data:c.regions_data.filter(r=>r.field_path!=="transaction_status")}).payment.suggested_date,undefined);
 assert.equal(preview(p,{...c,regions_data:c.regions_data.filter(r=>!["supplier_name","merchant_city"].includes(r.field_path))}).payment.suggested_date,undefined);
 assert.equal(preview(p,{...c,extracted_data:{...c.extracted_data,transaction_type:"REFUND"}}).payment.suggested_date,undefined);
 assert.equal(p.extracted_data.outstanding_balance,"1691.07");
});


test("Opening a pending document automatically refreshes deterministic shadow intelligence without modifying stored values",()=>{
  let calls=0;
  const snapshot=vm.runInNewContext(block+"\n;pendingIntelligenceSnapshot",{
    hierarchicalFinancialShadow:(doc,type,profile)=>{
      calls++;
      assert.equal(doc.grand_total,"120.00");
      assert.equal(type,"invoice");
      assert.equal(profile,"handling_invoice");
      return {version:"2.0-alpha.1",mode:"shadow",status:"consistent_candidate",checks:[{status:"consistent"}],limitations:["source_layout_required"],legacy_candidates:["invoice_line_net_sum"]};
    }
  });
  const record={state:"extracted",document_type:"invoice",extracted_data:{grand_total:"120.00"},
    validation_warnings:["Legacy warning"],review_metadata:{classification:{profile:"handling_invoice"}}};
  const before=JSON.stringify(record),old={hierarchical_shadow:{version:"1.0"}};
  const result=snapshot(record,old);
  assert.equal(result.refreshed,true);
  assert.equal(result.previous_version,"1.0");
  assert.equal(result.version,"2.0-alpha.1");
  assert.equal(result.mode,"shadow");
  assert.equal(result.status,"consistent_candidate");
  assert.equal(JSON.stringify(record),before);
  assert.equal(old.hierarchical_shadow.version,"1.0");
  assert.equal(snapshot(record,{hierarchical_shadow:{version:"2.0-alpha.1"}}).refreshed,false);
  assert.equal(calls,2,"A same-version report is not trusted as a source-bound cache");
  assert.equal(snapshot({...record,state:"approved"},old),null);
  assert.equal(snapshot({...record,review_metadata:{...record.review_metadata,reprocess_request:"pending"}},old),null);
  assert.equal(snapshot({...record,review_metadata:{...record.review_metadata,reprocess_audit_pending:true}},old),null);
  assert.equal(calls,2);
});
test("Pending intelligence refresh uses a stored structured graph only when eligible",()=>{
  const legacy={version:"legacy",status:"not_applicable",checks:[],limitations:[],legacy_candidates:[]};
  const graph={groups:[{label:"Printed subtotal"}]};
  const regions=[{field_path:"grand_total"}];
  const structured={version:"structured",status:"consistent_candidate",checks:[{status:"consistent"}],limitations:[],legacy_candidates:["invoice_line_gross_sum"]};
  let calls=0;
  const snapshot=vm.runInNewContext(block+"\n;pendingIntelligenceSnapshot",{
    hierarchicalFinancialShadow:()=>legacy,
    structuredFinancialShadow:(doc,type,profile,input,evidence)=>{
      calls++;
      assert.equal(doc.grand_total,"120.00");
      assert.equal(type,"invoice");
      assert.equal(profile,"handling_invoice");
      assert.equal(input,graph);
      assert.equal(evidence,regions);
      return structured;
    }
  });
  const record={state:"extracted",document_type:"invoice",extracted_data:{grand_total:"120.00"},regions_data:regions,
    review_metadata:{classification:{profile:"handling_invoice"},financial_structure:graph}};
  const before=JSON.stringify(record);
  assert.equal(snapshot(record,null).version,"structured");
  assert.equal(calls,1);
  assert.equal(snapshot({...record,review_metadata:{classification:{profile:"handling_invoice"}}},null).version,"legacy");
  assert.equal(calls,1);
  assert.equal(JSON.stringify(record),before);
});
test("Pending intelligence refresh fails safely and does not change legacy review decisions",()=>{
  const snapshot=vm.runInNewContext(block+"\n;pendingIntelligenceSnapshot",{
    hierarchicalFinancialShadow:()=>{throw Error("synthetic unavailable");}
  });
  assert.equal(snapshot({state:"extracted",extracted_data:{}},null).status,"unavailable");
  const detail=backend.slice(backend.indexOf("async function intakeReviewDetail("),backend.indexOf("async function intakeAttention("));
  assert.match(detail,/const intelligence_snapshot=pendingIntelligenceSnapshot\(record,crossAudit.report\)/);
  assert.match(detail,/let effectiveWarnings=record.validation_warnings/);
  assert.match(detail,/effectiveWarnings=applyHierarchicalWarning\(effectiveWarnings,decision\)/);
  assert.match(detail,/validation_warnings:effectiveWarnings/);
  assert.match(detail,/confidence_promotions:promotionPaths\(crossAudit.report,record.document_type\)/);
  assert.doesNotMatch(detail,/database\([^)]*"PATCH","document_records"/);
  assert.doesNotMatch(detail,/visuallyRecheckDates|providerKey|generateContent/);
  const approve=backend.slice(backend.indexOf("async function approve(req"),backend.indexOf("const reviewMetadata=",backend.indexOf("async function approve(req")));
  assert.match(approve,/const warnings=validate\(checked,data.document_type,approvalRegions,/);
  assert.match(approve,/const \{normalized:approvedNormalized,audit:approvedSemanticAudit\}=semanticNormalizedDocument\(checked,data\.document_type,/);
});


test("Only a full-page unrotated JPEG scan may supply PDF overlay coordinates",()=>{
  const parse=vm.runInNewContext(block+"\n;fullPageJpegName",{});
  const scanned="q Q q 0 0 1905 2786 re W n /Perceptual ri q 1905 0 0 2786 0 0 cm /Im1 Do Q\nQ";
  assert.equal(parse(scanned,1905,2786),"Im1");
  for(const raw of [scanned+" BT (more text) Tj ET",scanned.replace("1905 0 0 2786","1905 0 0 2000"),scanned.replace("/Im1 Do","/Im1 Do /Im2 Do"),scanned.replace("0 0 cm","10 0 cm"),scanned.replace("1905 0 0 2786","0 1905 -2786 0")])
    assert.equal(parse(raw,1905,2786),null);
  assert.equal(parse(scanned,1000,2000),null);
});

test("Fresh durable upload acknowledgement uses insert result; retry still verifies scoped stored identity",async()=>{
 const {handler,calls}=fixture(true);
 const first=await handler(req(),A);assert.equal(first.status,202);assert.equal(calls.length,2);
 assert.ok(!(await first.json()).intake_timing.retry_lookup_ms);
 assert.equal((await handler(req(),A)).status,202);assert.equal(calls.length,5);
 assert.equal((await handler(req(),B)).status,409);
});
test("A printed non-final airport estimate disclaimer is not a payable invoice",()=>{
 const a=backend.indexOf("function explicitNonFinalEstimate("),b=backend.indexOf("function validatedPageGroups(",a);
 const check=vm.runInNewContext(backend.slice(a,b)+"\n;explicitNonFinalEstimate");
 const raw="This estimate cannot be considered as a final invoice.";
 const rows=[{field_path:"fiscal_disclaimer",script_type:"printed",visual_clarity:"clear",alternate_readings:[],transcription:raw}];
 assert.equal(check(raw,rows),true);assert.equal(check(raw,[]),false);
 assert.equal(check("Invoice is payable",rows),false);
 assert.equal(check(raw,[{...rows[0],visual_clarity:"ambiguous"}]),false);
});


test("Related airport estimates require explicit disclaimer, consistent scope and exact unique charge reconciliation",()=>{
 const a=backend.indexOf("function explicitNonFinalEstimate("),b=backend.indexOf("function validatedPageGroups(",a);
 const c=block.indexOf("function supportingEstimateCandidate("),d=block.indexOf("async function intakeSupportingEstimates(",c);
 const start=block.indexOf("function familyDateSuggestion(");
 const dateStart=backend.indexOf("function canonicalDate("),dateEnd=backend.indexOf("\nfunction ",dateStart+1);
 const evidenceStart=backend.indexOf("function dateEvidenceClear("),evidenceEnd=backend.indexOf("\nfunction ",evidenceStart+1);
 const match=vm.runInNewContext(backend.slice(a,b)+backend.slice(dateStart,dateEnd)+"\n"+backend.slice(evidenceStart,evidenceEnd)+"\n"+block.slice(start,d)+"\n;supportingEstimateCandidate");
 const raw="This estimate cannot be considered as a final invoice.";
 const values={currency:"EUR",airport_icao:"LFMN",aircraft_registration:"YR-DDN",issue_date:"2026-12-02"};
 const row=(index,value)=>({index,values:{net_amount:{value,currency:"EUR"}}});
 const record=(id,profile,doc,extra,items)=>({id,state:"extracted",extracted_data:doc,regions_data:[],review_metadata:{classification:{profile},normalization:{extracted:{values:{...values,...extra},line_items:items}}}});
 const inv=record("invoice","handling_invoice",{lines:[{description:"Airport fees AG"},{description:"Basic handling"}]},{grand_total:588.49},[row(0,178.69),row(1,279)]);
 const est=record("estimate","generic_document",{fiscal_disclaimer:raw,service_reference:"D437267F"},{grand_total:178.69},[71.55,50.84,5.64,43.04,5.72,1.90].map((x,i)=>row(i,x)));
 est.regions_data=[{field_path:"fiscal_disclaimer",script_type:"printed",visual_clarity:"clear",alternate_readings:[],transcription:raw}];
 assert.equal(match(inv,est).status,"proposed");assert.equal(match(inv,est).line_index,0);
 assert.equal(match(inv,{...est,regions_data:[]}),null);
 const n=est.review_metadata.normalization.extracted;
 n.values.aircraft_registration="YR-WNT";assert.equal(match(inv,est).status,"needs_review");
 n.values.aircraft_registration="YR-DDN";n.values.grand_total=179;assert.equal(match(inv,est).status,"needs_review");
 n.values.grand_total=178.69;n.line_items[0].values.net_amount.value=70;assert.equal(match(inv,est).status,"needs_review");
 n.line_items[0].values.net_amount.value=71.55;
 const clear=(field_path,transcription)=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
 inv.extracted_data.service_date="02 Dec 2026";inv.regions_data=[clear("service_date","02 Dec 2026")];
 inv.review_metadata.normalization.extracted.values.service_date="2026-12-02";
 delete n.values.issue_date;
 est.extracted_data.service_date="02/12/2026";est.extracted_data.issue_date="02/12/2026";
 n.fields={service_date:{status:"ambiguous",raw:"02/12/2026"},issue_date:{status:"ambiguous",raw:"02/12/2026"}};
 est.regions_data.push(clear("service_date","02/12/2026"),clear("issue_date","02/12/2026"));
 const suggested=match(inv,est);
 assert.equal(suggested.status,"needs_review");assert.equal(suggested.date_suggestions.service_date,"2026-12-02");
 assert.equal(suggested.date_suggestions.issue_date,"2026-12-02");
 assert.equal(n.values.service_date,undefined);assert.equal(n.fields.service_date.status,"ambiguous");
 n.fields.service_date.raw="03/12/2026";assert.equal(match(inv,est).date_suggestions,undefined);
 n.fields.service_date.raw="02/12/2026";
 const prior=est.regions_data;est.regions_data=prior.map(r=>r.field_path==="service_date"?{...r,date_layout:{invalid:true}}:r);
 assert.equal(match(inv,est).date_suggestions,undefined);est.regions_data=prior;
 n.values.service_date="2026-02-12";assert.equal(match(inv,est).date_suggestions,undefined);
 assert.equal(match(inv,est).status,"needs_review");delete n.values.service_date;
 n.line_items[0].values.net_amount.value=70;assert.equal(match(inv,est).date_suggestions,undefined);
});

test("Family normalization resolves only independently corroborated dates, without changing OCR",()=>{
 const names=["canonicalCurrency","canonicalNumber","equivalentRegressionMoney","canonicalDate","dateEvidenceClear","explicitNonFinalEstimate","cardPaymentMethod","attachedPaymentDateSuggestion","attachedMerchantCorroboration","intakeGroupPreview","familyDateSuggestion","familyDateProof","paymentFamilyDateProofs","estimateFamilyDateProofs","applyFamilyDateProofs","familyEffectiveDocument","supportingEstimateCandidate"];
 const source=backend.match(/^const ISO_CURRENCIES=.*$/m)[0]+"\n"+names.map(name=>{
   const a=backend.indexOf("function "+name+"("),b=backend.indexOf("\nfunction ",a+1),c=backend.indexOf("\nasync function ",a+1);
   return backend.slice(a,Math.min(...[b,c].filter(x=>x>=0)));
 }).join("\n");
 const fn=vm.runInNewContext(source+"\n;({intakeGroupPreview,paymentFamilyDateProofs,estimateFamilyDateProofs,supportingEstimateCandidate,applyFamilyDateProofs,familyEffectiveDocument})",{structuredClone});
 const day="2026-12-02",raw="02/12/2026",short="02/12/26";
 const clear=(field_path,transcription)=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
 const amb=value=>({status:"ambiguous",raw:value,value:null});
 const issue=field_path=>({field_path,code:"ambiguous"});
 const row=(index,value)=>({index,values:{net_amount:{value,currency:"EUR"}}});
 const record=(id,profile,doc,values,fields={},issues=[],lines=[])=>({id,state:"extracted",extracted_data:doc,
   regions_data:Object.entries(doc).filter(([,v])=>typeof v==="string").map(([k,v])=>clear(k,v)),
   review_metadata:{classification:{profile},normalization:{extracted:{values,fields,issues,line_items:lines,status:issues.length?"needs_review":"ready"}}}});
 const context={currency:"EUR",airport_icao:"LFMN",aircraft_registration:"YR-DDN"};
 const inv=record("invoice","handling_invoice",{...context,supplier_name:"Example Aviation",merchant_city:"Nice",payment_date:raw,service_date:"02 Dec 2026",payment_evidence:"Paid on "+raw+" by credit card for 588.49 EUR",payment_method:"credit card",payment_amount:"588.49",grand_total:"588.49",transaction_status:"PAID",lines:[{description:"Airport Fees AG"}]},
   {...context,service_date:day,payment_date:day,grand_total:588.49,payment_amount:588.49},{},[],[row(0,178.69)]);
 const pos=record("receipt","payment_slip",{supplier_name:"Example Aviation",merchant_city:"Nice",issue_date:short,payment_date:short,payment_method:"CARTE BANCAIRE",transaction_type:"DEBIT",grand_total:"588,49",payment_amount:"588,49",currency:"EUR"},
   {currency:"EUR",grand_total:588.49,payment_amount:588.49},{issue_date:amb(short),payment_date:amb(short)},[issue("issue_date"),issue("payment_date")]);
 pos.parent_document_id=inv.id;
 const payment=()=>fn.paymentFamilyDateProofs(inv,pos,fn.intakeGroupPreview(inv,pos));
 let proofs=payment();assert.equal(proofs.length,2);
 let resolved=fn.applyFamilyDateProofs(pos,proofs);
 assert.equal(resolved.normalized.status,"ready");assert.equal(resolved.normalized.values.payment_date,day);
 assert.equal(resolved.normalized.fields.payment_date.raw,short);assert.equal(pos.extracted_data.payment_date,short);
 assert.equal(pos.review_metadata.normalization.extracted.fields.payment_date.status,"ambiguous");
 assert.equal(fn.familyEffectiveDocument(pos,resolved).payment_date,day);
 pos.extracted_data.transaction_type="REFUND";assert.equal(payment().length,0);pos.extracted_data.transaction_type="DEBIT";
 const originalRegions=pos.regions_data;pos.regions_data=originalRegions.filter(r=>r.field_path!=="merchant_city"&&r.field_path!=="supplier_name");assert.equal(payment().length,0);pos.regions_data=originalRegions;
 const prior=inv.regions_data;inv.regions_data=prior.filter(r=>r.field_path!=="service_date");assert.equal(payment().length,0);inv.regions_data=prior;
 const estimate=record("estimate","generic_document",{...context,grand_total:"178.69",issue_date:raw,service_date:raw,fiscal_disclaimer:"This estimate cannot be considered as a final invoice.",service_reference:"REF"},
   {...context,grand_total:178.69},{issue_date:amb(raw),service_date:amb(raw)},[issue("issue_date"),issue("service_date")],[71.55,50.84,5.64,43.04,5.72,1.90].map((x,i)=>row(i,x)));
 const candidate=()=>fn.supportingEstimateCandidate(inv,estimate);
 proofs=fn.estimateFamilyDateProofs(inv,estimate,candidate());assert.equal(proofs.length,2);
 resolved=fn.applyFamilyDateProofs(estimate,proofs);assert.equal(resolved.normalized.status,"ready");assert.equal(resolved.normalized.values.issue_date,day);
 estimate.review_metadata.normalization.extracted.issues.push({field_path:"issue_date",code:"reprocess_regression"});
 proofs=fn.estimateFamilyDateProofs(inv,estimate,candidate());assert.equal(proofs.length,1);
 resolved=fn.applyFamilyDateProofs(estimate,proofs);assert.equal(resolved.normalized.status,"needs_review");assert.equal(resolved.normalized.fields.issue_date.status,"ambiguous");
 estimate.review_metadata.normalization.extracted.values.aircraft_registration="YR-WNT";
 assert.equal(fn.estimateFamilyDateProofs(inv,estimate,candidate()).length,0);
});

test("Linked estimate operations distinguish printed clocks, timezones and weight definitions",()=>{
 const start=backend.indexOf("// Billy Normalization Engine 1.0"),end=backend.indexOf("function validate(doc,type",start);
 const helpers=block.slice(block.indexOf("function familyMovementObservation("),block.indexOf("async function intakeSupportingEstimates("));
 const fn=vm.runInNewContext(backend.slice(start,end)+"\n"+helpers+"\n;familyOperationalChecks");
 const day="2026-12-02",r=(d)=>({state:"extracted",extracted_data:d,regions_data:[],review_metadata:{normalization:{extracted:{values:{service_date:day}}}}});
 const invoice=r({arrival_datetime:"02 Dec 2026 10:02z",departure_datetime:"02 Dec 2026 11:10z",aircraft_type:"C56X",arrival_flight_number:"ABC101",departure_flight_number:"ABC102",aircraft_mtow:"9000 kg"});
 const estimate=r({aircraft_type:"C56X",aircraft_reported_weight:"8.5 t",notes:["Arrival at 02/12/2026 10:06 Departure at 02/12/2026 11:10","Airl./user: ABC OPERATOR"]});
 const checks=fn(invoice,estimate,{status:"proposed"});
 const a=checks.find(c=>c.id==="family_arrival_clock");assert.equal(a.difference_minutes,4);assert.equal(a.status,"advisory");assert.match(a.message,/Time zones are not independently aligned/);
 assert.equal(checks.find(c=>c.id==="family_departure_clock").difference_minutes,0);
 const weight=checks.find(c=>c.id==="family_weight_mtow_reported");assert.equal(weight.difference_kg,500);assert.match(weight.message,/different definitions/);
 assert.equal(fn(invoice,estimate,{status:"needs_review"}).length,0);
 const absent=r({...invoice.extracted_data,aircraft_mtow:null});assert.equal(fn(absent,estimate,{status:"proposed"}).find(c=>c.id==="family_weight_missing_comparator").status,"inconclusive");
});
test("Card directory lookup is organization scoped and declines ambiguous matches",async()=>{
 const a=block.indexOf("async function intakeCardDirectoryMatch("),b=block.indexOf("async function intakeReviewDetail(",a);
 const calls=[];let rows=[{last4:"1234",holder_label:"Example"}];
 const lookup=vm.runInNewContext(block.slice(a,b)+"\n;intakeCardDirectoryMatch",{canReviewIntake:p=>p.role==="reviewer",database:async(...args)=>{calls.push(args);return rows;}});
 const p={role:"reviewer",organization_id:"org-A"};
 assert.equal(await lookup(p,{card_last4:"1234",card_source_verified:false}),null);assert.equal(calls.length,0);
 assert.equal((await lookup(p,{card_last4:"1234",card_source_verified:true})).holder_label,"Example");assert.equal(calls[0][3].organization_id,"eq.org-A");
 rows=[{last4:"1234",holder_label:"Example"},{last4:"1234",holder_label:"Other"}];
 assert.equal(await lookup(p,{card_last4:"1234",card_source_verified:true}),null);
 assert.equal(await lookup({...p,role:"operator"},{card_last4:"1234",card_source_verified:true}),null);
});

test("Review evidence reads overlap and approved intake recovery skips intelligence checks",()=>{
 const detail=block.slice(block.indexOf("async function intakeReviewDetail("),block.indexOf("async function intakeAttention("));
 assert.ok(detail.indexOf('if(record.state==="approved")return json')<detail.indexOf("const [crossAudit,related_group,supporting_estimates,operational_shadow]=await Promise.all"));
 assert.match(detail,/loadCrossCheckAudit\(principal,id\),\s*intakeGroupContext\(principal,job,record\),\s*intakeSupportingEstimates\(principal,job,record\)\.catch/);
 assert.match(backend,/intakeReviewAccess\(principal,data.extraction_id,\{includeSource:false\}\)/);
 assert.match(backend,/intakeReviewAccess\(principal,id,\{includeSource:false,allowDone:true\}\)/);
 assert.match(backend,/const \[familyResolution,reviewAudit,sourceCrossAudit\]=await Promise.all/);
 assert.match(backend,/code:"already_approved"/);
});
test("Batched child lookup still rejects mismatched source identity",async()=>{
 const a=block.indexOf("async function intakeGroupContext("),b=block.indexOf("\n// Advisory only:",a);
 const id="58c18ec4-953f-42cf-8369-67ae6a4fd888",child="65f47300-81cd-4f5c-847a-8c28277d1037";
 const job={id,organization_id:"org",created_by:"u",status:"ready",source_sha256:"a"};
 const parent={id,state:"extracted",source_sha256:"a",review_metadata:{intake_submission_id:id}};
 const entry={id:child,status:"ready",nested_slot:1,source_sha256:"b",nested_parent_id:id};
 const row={id:child,state:"extracted",source_sha256:"b",parent_document_id:id,review_metadata:{intake_submission_id:child}};
 const calls=[];
 const fn=vm.runInNewContext(block.slice(a,b)+"\n;intakeGroupContext",{INTAKE_TABLE:"billy_intake_jobs",INTAKE_UUID:/^[0-9a-f-]{36}$/,database:async(p,m,table,q)=>{calls.push(q);return table==="billy_intake_jobs"?[entry]:[row]},intakeGroupPreview:(p,c)=>({payment:c?{profile:"payment_slip"}:null,candidate:"not_applicable"}),cardEvidenceStatus:()=>"needs_operator_review"});
 assert.equal((await fn({},job,parent)).ready,true);
 assert.equal(calls.length,2);assert.equal(calls[1].organization_id,"eq.org");assert.equal(calls[1].created_by,"eq.u");
 row.source_sha256="wrong";assert.equal((await fn({},job,parent)).ready,false);
 row.source_sha256="b";row.parent_document_id="wrong";assert.equal((await fn({},job,parent)).ready,false);
});


test("Approval family evidence compares JSONB content, not object key insertion order",()=>{
 const helper=backend.slice(backend.indexOf("function sameApprovalEvidence("),backend.indexOf("function approvedFieldProvenance("));
 const same=vm.runInNewContext(helper+"\n;sameApprovalEvidence");
 const persisted=[{quantity:null,vat_rate:"0.00",net_amount:"71.55",unit_price:null,vat_amount:null,description:"LANDING",gross_amount:null},
 {quantity:null,vat_rate:"0.00",net_amount:"50.84",unit_price:null,vat_amount:null,description:"PASSENGERS",gross_amount:null}];
 const submitted=persisted.map(r=>({description:r.description,quantity:r.quantity,unit_price:r.unit_price,net_amount:r.net_amount,gross_amount:r.gross_amount,vat_rate:r.vat_rate,vat_amount:r.vat_amount}));
 assert.notEqual(JSON.stringify(persisted),JSON.stringify(submitted));
 assert.equal(same(persisted,submitted),true);
 assert.equal(same(persisted,[...submitted].reverse()),false);
 assert.equal(same(persisted,submitted.slice(1)),false);
 assert.equal(same(persisted,[{...submitted[0],net_amount:"71.56"},submitted[1]]),false);
 assert.equal(same(persisted,[{...submitted[0],vat_rate:"20"},submitted[1]]),false);
 assert.equal(same("EUR","USD"),false);
 assert.equal(same(null,"0"),false);
 assert.match(backend,/const changed=context\.some\(k=>!sameApprovalEvidence\(checked\[k\],source\.extracted_data\?\.\[k\]\)\)/);
 assert.match(backend,/if\(changed\|\|otherDate\|\|\(checked\[path\]!==proof\.raw&&checked\[path\]!==proof\.value\)\)/);
});

test("Staged archive verifies exact source and safely resumes interrupted storage/DB operations",async()=>{
  const source=backend.slice(backend.indexOf("async function archiveStagedIntake("),backend.indexOf("async function uploadOriginal("));
  const bytes=Uint8Array.from([255,216,1]),hash=crypto.createHash("sha256").update(bytes).digest("hex");
  const key="team-a/"+ID+"/original.jpg";
  function fixture({approved=true,corrupt=false,existing=null,patchFails=false,committed=false,denied=false}={}){
    const job={id:ID,created_by:A.user_id,status:"ready",filename:"receipt.jpg",source_bytes:3,source_mime:"image/jpeg",source_sha256:hash,source_b64:corrupt?"AAAA":"/9gB"};
    const record={state:approved?"approved":"extracted",source_sha256:hash};
    let stored=existing,done=0,posts=0,patches=0;
    const run=vm.runInNewContext(source+"\n;archiveStagedIntake",{
      intakeReviewAccess:async()=>denied?null:{job,record},
      error:(detail,status)=>Response.json({detail},{status}),json:data=>Response.json(data),
      ORIGINAL_MIME_EXT:{"image/jpeg":"jpg"},MAX_BYTES:1024,Uint8Array,atob,mimeOf,AbortSignal,Date,
      sha256:async b=>crypto.createHash("sha256").update(b).digest("hex"),
      storageAddress:(p,k)=>{assert.equal(k,key);return "https://private/"+k;},serviceHeaders:()=>({}),
      fetch:async(url,opts)=>{if(opts.method==="POST"){posts++;if(stored)return new Response(null,{status:409});stored=opts.body;return new Response(null,{status:200});}assert.equal(opts.method,"GET");return stored?new Response(stored):new Response(null,{status:404});},
      database:async(p,m,t,q,data)=>{patches++;assert.equal(q.state,"eq.approved");assert.equal(q.source_sha256,"eq."+hash);assert.equal(q.created_by,"eq."+A.user_id);assert.equal(q.organization_id,"eq.team-a");assert.equal(q.original_storage_key,"is.null");if(!patchFails||committed)Object.assign(record,data);if(patchFails)throw Error("uncertain commit");return [{id:ID}];},
      finishIntakeArchive:async(p,j)=>{assert.equal(record.original_storage_key,key);done++;j.status="done";j.source_b64=null;}
    });
    return {run:()=>run(HQ,ID),state:()=>({done,posts,patches,stored,job,record})};
  }
  const fresh=fixture();assert.equal((await fresh.run()).status,200);assert.equal(fresh.state().done,1);
  assert.equal((await fresh.run()).status,200);assert.equal(fresh.state().posts,1);assert.equal(fresh.state().done,1);
  const retry=fixture({existing:bytes});assert.equal((await retry.run()).status,200);assert.equal(retry.state().done,1);
  const wrong=fixture({existing:Uint8Array.from([255,216,2])});assert.equal((await wrong.run()).status,409);assert.equal(wrong.state().patches,0);
  const bad=fixture({corrupt:true});assert.equal((await bad.run()).status,409);assert.equal(bad.state().posts,0);
  const unapproved=fixture({approved:false});assert.equal((await unapproved.run()).status,409);assert.equal(unapproved.state().posts,0);
  const denied=fixture({denied:true});assert.equal((await denied.run()).status,404);assert.equal(denied.state().posts,0);
  const uncertain=fixture({patchFails:true});assert.equal((await uncertain.run()).status,503);assert.equal(uncertain.state().done,0);assert.ok(uncertain.state().stored);assert.ok(uncertain.state().job.source_b64);
  const committed=fixture({patchFails:true,committed:true});assert.equal((await committed.run()).status,200);assert.equal(committed.state().done,1);
});
test("Approved intake archive pending is not counted as awaiting review",()=>{
  const script=fs.readFileSync(path.join(__dirname,"../site/hq-pending.js"),"utf8");
  const source=script.slice(script.indexOf("  function queueSummary("),script.indexOf("  function render(jobs,more)"));
  const summarize=vm.runInNewContext(source+"\n;queueSummary",{});
  const result=summarize([{status:"ready"},{status:"ready",archive_pending:true}]);
  assert.equal(result.active.length,2);assert.equal(result.review,1);assert.equal(result.archive,1);
  assert.match(script,/&staged=1/);
  assert.match(backend,/original_archive:originalArchive/);
});

test("approved supporting estimate uses unique persisted proof and revalidated anchor",()=>{
 const a=backend.slice(backend.indexOf("function approvedEstimateAnchor("),backend.indexOf("async function listRecords("));
 const {approvedEstimateAnchor:anchor,approvedEstimateDisplayParent:parent}=vm.runInNewContext(a+"\n;({approvedEstimateAnchor,approvedEstimateDisplayParent})",{UUID_FORMAT:/^[a-f0-9-]{36}$/,supportingEstimateCandidate:(i,e)=>({status:i.valid?"proposed":"needs_review"})});
 const id="58c18ec4-953f-42cf-8369-67ae6a4fd888",estimate="5b5ae5f7-6008-423b-99e4-2d2748ea3e21";
 const r={id:estimate,state:"approved",created_by:"u",reviewed_data:{service_date:"2026-12-02"},review_metadata:{classification:{profile:"generic_document"},family_date_resolution:[{rule:"supporting_estimate_service_date",field_path:"service_date",value:"2026-12-02",anchor_id:id}]}};
 const i={id,state:"approved",created_by:"u",valid:true};
 assert.equal(anchor(r),id);assert.equal(parent(r,i),id);assert.equal(parent(r,{...i,valid:false}),null);
 assert.equal(parent(r,{...i,created_by:"other"}),null);
 assert.equal(anchor({...r,reviewed_data:{service_date:"2026-12-03"}}),null);
 assert.equal(anchor({...r,state:"extracted"}),null);
 assert.match(backend,/supporting_parent_id:supportParent/);
});
test("idle archive recovery uses current HQ membership and does not reapprove",async()=>{
 const src=backend.slice(backend.indexOf("async function recoverApprovedIntakeArchive("),backend.indexOf("async function archiveStagedIntake("));
 const id="58c18ec4-953f-42cf-8369-67ae6a4fd888",org="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",user="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
 const row={id,organization_id:org,approved_by:user,created_by:"u",source_sha256:"hash"};
 let role="operator",calls=0;
 const fn=vm.runInNewContext(src+"\n;recoverApprovedIntakeArchive",{UUID_FORMAT:/^[a-f0-9-]{36}$/,database:async(p,m,t,q)=>t==="document_records"?[row]:[{role}],intakeEnabled:async()=>true,intakeReviewAccess:async()=>({job:{created_by:"u",source_sha256:"hash"}}),archiveStagedIntake:async(p,i)=>{calls++;assert.equal(p.organization_id,org);assert.equal(i,id);return {ok:true}},json:x=>x});
 assert.equal((await fn({})).processed,false);assert.equal(calls,0);
 role="reviewer";assert.equal((await fn({})).archive_recovered,true);assert.equal(calls,1);
});


test("PDF overlay reprocessing verifies the retained raster and exact child crop identities",async()=>{
  const verify=vm.runInNewContext(block+"\n;verifyPdfReprocessFamily",{});
  const bytes=Uint8Array.from([255,216,1,2]),hash=crypto.createHash("sha256").update(bytes).digest("hex");
  const job={id:"parent",organization_id:"org",created_by:"creator",nested_boxes:[{x1:0,x2:200,y1:0,y2:300,label:"payment_slip"}]};
  const child={nested_parent_id:job.id,organization_id:job.organization_id,created_by:job.created_by,nested_slot:1,source_mime:"image/jpeg",source_bytes:bytes.byteLength,source_sha256:hash,status:"queued"};
  const pdf={getPageCount:()=>1,scanJpeg:async()=>bytes};
  const crop=async(raster,mime,boxes)=>{assert.equal(mime,"image/jpeg");assert.equal(boxes.length,1);return [raster];};
  const digest=async b=>crypto.createHash("sha256").update(b).digest("hex");
  const boxesFor=boxes=>boxes;
  assert.equal(await verify(pdf,job,[child],crop,digest,boxesFor),true);
  assert.equal(await verify({...pdf,getPageCount:()=>2},job,[child],crop,digest,boxesFor),false);
  assert.equal(await verify({...pdf,scanJpeg:async()=>null},job,[child],crop,digest,boxesFor),false);
  assert.equal(await verify(pdf,job,[],crop,digest,boxesFor),false);
  assert.equal(await verify(pdf,job,[{...child,source_sha256:"changed"}],crop,digest,boxesFor),false);
  assert.equal(await verify(pdf,job,[{...child,organization_id:"other"}],crop,digest,boxesFor),false);
  assert.equal(await verify(pdf,job,[{...child,status:"done"}],crop,digest,boxesFor),false);
  assert.equal(await verify(pdf,{...job,batch_id:"batch"},[child],crop,digest,boxesFor),false);
});
test("Verified PDF family requeue remains scoped and service-only",()=>{
  const sql=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261214160000_verified_pdf_family_reprocessing.sql"),"utf8");
  assert.match(sql,/member.id=p_root and member.source_mime='application\/pdf'/);
  assert.match(sql,/doc.state<>'extracted'/);
  assert.match(sql,/Family has financial links/);
  assert.match(sql,/revoke all on function public\.billy_requeue_intake_family\(uuid,uuid,uuid\) from public,anon,authenticated/);
  assert.match(backend,/eligibleSource=await verifyPdfReprocessFamily/);
});


test("Receipt payment context preserves printed totals and requires corroboration for gratuity",()=>{
 const names=["canonicalCurrency","printedAmountCurrency","canonicalNumber","dateEvidenceClear","receiptMinor","receiptTaxContext","cardPaymentMethod","financialTransactionStatus","attachedMerchantCorroboration","receiptGratuityOffer","receiptPhotoPaymentPreview"];
 const source=backend.match(/^const ISO_CURRENCIES=.*$/m)[0]+"\n"+names.map(name=>{
   const a=backend.indexOf("function "+name+"("),b=backend.indexOf("\nfunction ",a+1),c=backend.indexOf("\nasync function ",a+1);
   assert.ok(a>=0,name);
   return backend.slice(a,Math.min(...[b,c].filter(x=>x>=0)));
 }).join("\n");
 const {receiptPhotoPaymentPreview:preview,receiptTaxContext:tax}=vm.runInNewContext(source+"\n;({receiptPhotoPaymentPreview,receiptTaxContext})");
 const clear=(field_path,transcription)=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
 const day="2026-12-03";
 const record=(id,profile,doc,values)=>({id,state:"extracted",extracted_data:doc,
   regions_data:Object.entries(doc).filter(([,v])=>typeof v==="string").map(([k,v])=>clear(k,v)),
   review_metadata:{classification:{profile},normalization:{extracted:{values}}}});
 const billDoc={supplier_name:"Example Restaurant",currency:"RON",grand_total:"563,00",subtotal:"563,00",vat_total:"61,38",
   vat_summary_treatment:"TVA inclus",gratuity_offer:"Bacșiș 10% 56,30 RON",lines:[{gross_amount:"300,00"},{gross_amount:"263,00"}]};
 const posDoc={supplier_name:"Example Restaurant",currency:"RON",grand_total:"619,30",payment_amount:"619,30",
   payment_method:"card",transaction_status:"APPROVED",payment_date:"03.12.2026",merchant_city:"București"};
 const bill=record("bill","crew_expense_receipt",billDoc,{currency:"RON",grand_total:563});
 bill.regions_data.push(...billDoc.lines.map((l,i)=>clear("lines["+i+"].gross_amount",l.gross_amount)));
 const pos=record("pos","payment_slip",posDoc,{currency:"RON",grand_total:619.30,payment_date:day});
 const before=JSON.stringify([bill,pos]);
 let p=preview(bill,pos);
 assert.equal(p.status,"proposed");assert.equal(p.document_total_minor,56300);assert.equal(p.payment_total_minor,61930);
 assert.equal(p.gratuity.status,"printed_option_matches");assert.equal(p.gratuity.amount_minor,5630);assert.equal(p.gratuity.rate_percent,10);
 assert.equal(p.context_suggestions.length,2);
 assert.ok(p.context_suggestions.every(h=>h.source_id===pos.id));
 assert.equal(p.context_suggestions.find(h=>h.field_path==="payment_date").value,day);
 assert.equal(p.context_suggestions.find(h=>h.field_path==="merchant_city").value,"București");
 assert.equal(tax(billDoc,bill.regions_data).net_base_minor,50162);
 assert.equal(tax(billDoc,bill.regions_data).reported_vat_minor,6138);
 assert.equal(JSON.stringify([bill,pos]),before);
 const mutate=(r,changes,values={})=>record(r.id,r.review_metadata.classification.profile,{...r.extracted_data,...changes},
   {...r.review_metadata.normalization.extracted.values,...values});
 p=preview(mutate(bill,{gratuity_offer:""}),pos);
 assert.equal(p.status,"needs_review");assert.equal(p.gratuity.status,"unverified_difference");assert.equal(p.context_suggestions.length,0);
 p=preview(mutate(bill,{gratuity_offer:"Bacșiș 10% 55,30 RON"}),pos);
 assert.equal(p.status,"needs_review");
 p=preview(mutate(bill,{gratuity_offer:"Bacșiș 10% 56,30 EUR"}),pos);
 assert.equal(p.status,"needs_review");
 p=preview(bill,mutate(pos,{transaction_status:"DECLINED"}));assert.equal(p.status,"conflict");assert.equal(p.context_suggestions.length,0);
 p=preview(bill,mutate(pos,{transaction_type:"REFUND"}));assert.equal(p.status,"conflict");
 p=preview(bill,mutate(pos,{transaction_status:"DEBIT"}));assert.equal(p.status,"needs_review");
 assert.equal(preview(bill,mutate(pos,{currency:"EUR"},{currency:"EUR"})),null);
 p=preview(mutate(bill,{issue_date:"04.12.2026"},{issue_date:"2026-12-04"}),pos);assert.equal(p.status,"conflict");
 p=preview(bill,mutate(pos,{supplier_name:"Unrelated Merchant"}));assert.equal(p.status,"needs_review");assert.equal(p.context_suggestions.length,0);
 p=preview(bill,{...pos,regions_data:pos.regions_data.filter(r=>r.field_path!=="grand_total")});assert.equal(p.status,"needs_review");
 p=preview(bill,mutate(pos,{grand_total:"563,00",payment_amount:"563,00"},{grand_total:563}));assert.equal(p.status,"proposed");assert.equal(p.gratuity,null);
 p=preview(bill,mutate(pos,{grand_total:"500,00",payment_amount:"500,00"},{grand_total:500}));assert.equal(p.status,"conflict");
 assert.equal(preview(bill,{...pos,parent_document_id:"bill"}),null);
 assert.equal(tax(billDoc,bill.regions_data.filter(r=>r.field_path!=="vat_summary_treatment")).status,"needs_review");
 assert.equal(tax(billDoc,bill.regions_data.filter(r=>r.field_path!=="vat_summary_treatment")).net_base_minor,null);
 assert.equal(tax({...billDoc,lines:[{gross_amount:"562,99"}]},bill.regions_data),null);
 assert.equal(tax({...billDoc,vat_total:"61,38 EUR"},bill.regions_data),null);
});

test("Standalone multi-page reprocess requires a fresh complete single-document map and no overlays",async()=>{
  const verify=vm.runInNewContext(block+"\n;verifyStandalonePdfReprocess",{File,FormData,Request,Response});
  const pdf={getPageCount:()=>4},job={filename:"053.pdf",batch_id:null,nested_parent_id:null,nested_boxes:null,page_from:null,page_to:null};
  const existing={review_metadata:{classification:{status:"confident",multiple_documents_visible:false,documents:[],nested_documents:[]}}};
  const bytes=Uint8Array.from([37,80,68,70]);
  let called=0;
  const valid={automatic:true,groups:[{first_page:1,last_page:4}],overlay_pages:[]};
  const map=async req=>{called++;const form=await req.formData();assert.equal(form.get("page_count"),"4");assert.equal(form.get("file").name,"053.pdf");return Response.json(valid);};
  assert.equal(await verify(pdf,job,existing,bytes,map),true);
  assert.equal(called,1);
  assert.equal(await verify({...pdf,getPageCount:()=>1},job,existing,bytes,map),true);
  assert.equal(called,1);
  for(const invalid of [{...valid,automatic:false},{...valid,groups:[{first_page:1,last_page:2},{first_page:3,last_page:4}]},{...valid,overlay_pages:[2]},{...valid,groups:[{first_page:1,last_page:3}]},{...valid,overlay_pages:undefined}]){
    assert.equal(await verify(pdf,job,existing,bytes,async()=>Response.json(invalid)),false);
  }
  assert.equal(await verify(pdf,job,existing,bytes,async()=>new Response(null,{status:503})),false);
  for(const bad of [{batch_id:"batch"},{nested_parent_id:"parent"},{nested_boxes:[]},{page_from:1}]){
    assert.equal(await verify(pdf,{...job,...bad},existing,bytes,map),false);
  }
  assert.equal(await verify(pdf,job,{review_metadata:{classification:{status:"uncertain",multiple_documents_visible:false}}},bytes,map),false);
  assert.equal(await verify(pdf,job,{review_metadata:{classification:{status:"confident",multiple_documents_visible:true}}},bytes,map),false);
  assert.equal(called,1);
});

test("Intake listing covers hundreds of jobs, preserves scope, and chunks archive checks",async()=>{
  const ready=Array.from({length:270},(_,i)=>({id:i.toString(16).padStart(8,"0")+"-aaaa-4aaa-8aaa-aaaaaaaaaaaa",status:"ready",organization_id:A.organization_id,created_by:A.user_id,source_sha256:"a".repeat(64),nested_parent_id:null}));
  const calls=[];
  const handler=createIntakeHandler({maxBytes:1024,json:(data,status=200)=>Response.json(data,{status}),error:(detail,status)=>Response.json({detail},{status}),
    database:async(p,method,table,q)=>{
      calls.push({p,method,table,q});
      assert.equal(method,"GET");assert.equal(q.organization_id,"eq."+A.organization_id);
      if(table==="document_records"){
        assert.ok(q.id.split(",").length<=100);
        return [];
      }
      assert.equal(table,"billy_intake_jobs");assert.ok(!q.select.includes("source_b64"));
      assert.equal(q.order,"created_at.asc,id.asc");
      if(p.role==="operator")assert.equal(q.created_by,"eq."+A.user_id);
      return ready.slice(Number(q.offset),Number(q.offset)+Number(q.limit));
    }});
  const first=await (await handler(new Request("https://billy.internal/intake"),HQ)).json();
  assert.equal(first.jobs.length,250);assert.equal(first.has_more,true);assert.equal(first.next_offset,250);
  const last=await (await handler(new Request("https://billy.internal/intake?offset=250"),HQ)).json();
  assert.equal(last.jobs.length,20);assert.equal(last.has_more,false);assert.equal(last.next_offset,null);
  assert.equal(new Set([...first.jobs,...last.jobs].map(j=>j.id)).size,270);
  assert.equal((await handler(new Request("https://billy.internal/intake?offset=-1"),HQ)).status,400);
  const pilot=await (await handler(new Request("https://billy.internal/intake"),A)).json();
  assert.equal(pilot.can_review,false);assert.equal(calls.filter(c=>c.table==="document_records").length,4);
});
test("HQ queue consumes pages, deduplicates jobs, and never claims a truncated response is complete",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"../site/hq-pending.js"),"utf8");
  const load=vm.runInNewContext(source.slice(source.indexOf("  async function loadQueue("),source.indexOf("  const el="))+"\n;loadQueue",{Map});
  const calls=[],jobs=Array.from({length:154},(_,i)=>({id:String(i),status:i<140?"ready":i===140?"queued":"needs_type"}));
  const loaded=await load(async q=>{calls.push(q);return q?{can_review:true,jobs:jobs.slice(99),has_more:false}:{can_review:true,jobs:jobs.slice(0,100),has_more:true,next_offset:100};},()=>true);
  assert.equal(loaded.jobs.length,154);assert.equal(loaded.complete,true);assert.deepEqual(calls,["","?offset=100"]);
  const partial=await load(async()=>({can_review:true,jobs:jobs.slice(0,100),has_more:true}),()=>true);
  assert.equal(partial.complete,false);assert.equal(partial.jobs.length,100);
  assert.equal(await load(async()=>({can_review:true,jobs,has_more:false}),()=>false),null);
});
