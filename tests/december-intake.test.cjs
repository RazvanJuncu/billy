const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {createIntakeHandler,canReviewIntake}=require("../supabase/functions/billy-vision/intake.js");
const A={organization_id:"team-a",user_id:"pilot-a",role:"operator"};
const HQ={organization_id:"team-a",user_id:"hq",role:"reviewer"};
const B={organization_id:"team-b",user_id:"pilot-b",role:"operator"};
const ID="12345678-1234-4321-8123-123456789abc";
const req=(id=ID,bytes=[255,216,1],name="receipt.jpg")=>{
  const form=new FormData();form.set("submission_id",id);
  form.set("file",new File([Uint8Array.from(bytes)],name,{type:"image/jpeg"}));
  return new Request("https://billy.internal/intake",{method:"POST",body:form});
};
function fixture(){
  const rows=new Map(),calls=[];
  const json=(data,status=200)=>Response.json(data,{status});
  const handler=createIntakeHandler({maxBytes:10*1024*1024,json,error:(detail,status)=>json({detail},status),
    safeFileName:s=>s,mimeOf:(name,b)=>{if(!name.endsWith(".jpg")||b[0]!==255||b[1]!==216)throw Error("Bad file");return "image/jpeg";},
    sha256:b=>crypto.createHash("sha256").update(b).digest("hex"),b64:b=>Buffer.from(b).toString("base64"),
    database:async(p,method,table,q,body,prefer)=>{
      calls.push({p,method,table,q,prefer});
      if(method==="POST"){if(!rows.has(body.id))rows.set(body.id,{...body,status:"queued",created_at:"2026-12-08"});return [];}
      return [...rows.values()].filter(r=>Object.entries(q).every(([k,v])=>!v.startsWith("eq.")||String(r[k])===v.slice(3)))
        .map(r=>Object.fromEntries(q.select.split(",").map(k=>[k,r[k]])));
    }});
  return {handler,rows,calls};
}
test("accepts only after exact source is persisted, without extraction",async()=>{
  const {handler,rows,calls}=fixture();const res=await handler(req(),A);
  assert.equal(res.status,202);assert.deepEqual(await res.json(),{accepted:true,submission_id:ID,status:"queued"});
  assert.equal(rows.get(ID).source_b64,"/9gB");assert.equal(rows.get(ID).created_by,A.user_id);
  assert.equal(calls[0].prefer,"resolution=ignore-duplicates,return=representation");
  assert.equal(calls[1].method,"GET");assert.ok(!calls[1].q.select.includes("source_b64"));
});
test("retry does not duplicate or overwrite, including across tenants",async()=>{
  const {handler,rows}=fixture();
  assert.equal((await handler(req(),A)).status,202);
  assert.equal((await handler(req(),A)).status,202);
  assert.equal((await handler(req(ID,[255,216,2]),A)).status,409);
  assert.equal((await handler(req(),B)).status,409);
  assert.equal(rows.size,1);assert.equal(rows.get(ID).source_b64,"/9gB");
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
