const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const read=path=>fs.readFileSync(require("node:path").join(__dirname,"..",path),"utf8");
const simple=read("site/simple.js");
const accounts=read("site/accounts.js");
const css=read("site/simple.css");
const backend=read("supabase/functions/billy-vision/index.ts");

test("Archive deletion uses explicit selection, confirmation and unchanged server safeguards",()=>{
  const index=read("site/documents-index.js");
  assert.doesNotMatch(simple,/makeDeleteButton/);
  assert.match(index,/window\.confirm\(message\)/);
  assert.match(index,/const chosen=selectionCandidates\(\)/);
  assert.match(index,/await node\.__billyDeleteAction\.run\(\)/);
  assert.ok(simple.includes('fetch(api+"/api/vision/delete"'));
  assert.match(simple,/record\.created_by===window\.BillyAccounts\?\.userId\?\.\(\)/);
  assert.match(simple,/ownsRecord&&!protectedIntake/);
  assert.match(accounts,/userId:\(\)=>user\?\.id\|\|null/);
  assert.match(backend,/async function deleteRecord\(req,principal\)/);
  assert.match(backend,/created_by:"eq\."\+principal\.user_id/);
});

function mount(opts={}){
  const elements=new Map(),handlers=new Map();
  const make=(id="")=>{
    const callbacks=new Map();
    const node={
      id,children:[],dataset:{},value:"",textContent:"",hidden:false,disabled:false,
      classList:{toggle:()=>false,add:()=>{},remove:()=>{}},
      addEventListener(event,fn){callbacks.set(event,fn);},
      dispatchEvent(event){callbacks.get(event.type)?.(event);return true;},
      click(){return callbacks.get("click")?.({preventDefault(){}});},
      append(...children){this.children.push(...children);},
      appendChild(child){this.children.push(child);return child;},
      replaceChildren(...children){this.children=[...children];},
      setAttribute(){},getAttribute(){return null},
      querySelector(){return null},
      querySelectorAll(){return []}
    };
    return node;
  };
  const element=id=>{if(!elements.has(id))elements.set(id,make(id));return elements.get(id)};
  const doc={
    body:{dataset:{},classList:{toggle:()=>false,add:()=>{},remove:()=>{}}},
    documentElement:{dataset:{}},
    getElementById:element,
    querySelectorAll:()=>[],
    createElement:tag=>make(tag)
  };
  const confirmations=opts.confirmations||[];
  const calls=[],recordList=opts.records||[];
  const win={
    confirm:()=>confirmations.shift()??true,
    BillyApp:{isOnline:()=>true,visionStatus:()=>({online:true}),openFile:()=>calls.push("reopened")},
    BillyAccounts:{
      active:()=>Boolean(opts.cloud),
      userId:()=>opts.userId||null,
      sessionHeaders:async()=>({Authorization:"Bearer token",apikey:"public"}),
      firstName:()=>"",
    },
    BILLY_AUTH_CONFIG:{apiUrl:"https://synthetic.supabase.co/functions/v1/billy-vision"},
    addEventListener:(event,fn)=>handlers.set(event,fn),
  };
  if(opts.index)win.BillyDocumentsIndex=opts.index;
  const fetch=async(url,config={})=>{
    calls.push({url,method:config.method||"GET"});
    if(url.includes("/api/vision/records")){
      const offset=Number(new URL(url).searchParams.get("offset")||"0");
      if(opts.failOffset===offset)return {ok:false};
      const page=recordList.slice(offset,offset+50);
      const hasMore=offset+50<recordList.length;
      return {ok:true,json:async()=>({records:page,has_more:hasMore,next_offset:hasMore?offset+50:null})};
    }
    if(url.endsWith("/api/vision/delete")){
      const id=JSON.parse(config.body).record_id;
      const i=recordList.findIndex(r=>r.id===id);
      if(i>=0)recordList.splice(i,1);
      return {ok:true,json:async()=>({deleted:true})};
    }
    throw Error("Unexpected fetch "+url);
  };
  const sandbox={window:win,document:doc,Event,console,Math,fetch,Date,Blob,URL,setTimeout};
  vm.runInNewContext(simple,sandbox);
  return {element,doc,win,calls,emit:(event,detail)=>handlers.get(event)?.({detail})};
}

test("Session action is stored on the row, not rendered as a permanent X",async()=>{
  const app=mount();
  const file={name:"scratch-fuel-ticket.jpg"};
  app.emit("billy:document-loaded",{file});
  app.win.BillySimple.showScreen("uploaded");
  const row=app.element("simpleDocumentsList").children[0];
  assert.equal(row.className,"simple-document-row");
  assert.equal(row.children.length,1);
  assert.equal(row.__billyDeleteAction.kind,"session");
  await row.__billyDeleteAction.run();
  assert.equal(app.win.BillySimple.getState().sessionFiles,0);
  assert.ok(!app.calls.some(c=>typeof c==="object"&&c.method==="POST"));
});
test("Only creator-owned non-intake records have cloud deletion actions",async()=>{
  const creator="11111111-1111-4111-8111-111111111111";
  const record=(id,created_by,review_metadata={})=>({id,created_by,review_metadata,document_type:"invoice",state:"extracted",created_at:"2026-11-07T12:00:00Z"});
  const records=[record("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",creator),
    record("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","other"),
    record("cccccccc-cccc-4ccc-8ccc-cccccccccccc",creator,{intake_submission_id:"protected"})];
  const app=mount({cloud:true,userId:creator,records});
  app.win.BillySimple.showScreen("uploaded");
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  const rows=app.element("simpleDocumentsList").children.filter(el=>el.className==="simple-document-row");
  assert.equal(rows.length,3);
  assert.ok(rows.every(r=>r.children.length===1));
  assert.equal(rows.filter(r=>r.__billyDeleteAction).length,1);
  assert.equal(rows[2].__billySelectionBlocked,"Protected HQ intake record");
  await rows[0].__billyDeleteAction.run();
  assert.equal(records.length,2);
  assert.ok(app.calls.some(c=>typeof c==="object"&&c.method==="POST"&&c.url.endsWith("/api/vision/delete")));
});

test("Cloud history appends older pages without replacing the newest 50",async()=>{
  const userId="11111111-1111-4111-8111-111111111111";
  const records=Array.from({length:55},(_,i)=>({
    id:String(i).padStart(8,"0")+"-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    created_by:userId,document_type:"invoice",state:"extracted",
    created_at:new Date(Date.UTC(2026,10,7,0,i)).toISOString()
  }));
  const app=mount({cloud:true,userId,records});
  app.win.BillySimple.showScreen("uploaded");
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  let navigation=app.element("simpleDocumentsList").children.find(el=>
    el.className==="simple-documents-pagination");
  assert.ok(navigation);
  assert.equal(navigation.children[0].textContent,"Load older records");
  navigation.children[0].click();
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  navigation=app.element("simpleDocumentsList").children.find(el=>
    el.className==="simple-documents-pagination");
  assert.equal(navigation,undefined);
  assert.equal(app.element("simpleDocumentsList").children.filter(c=>
    c.className==="simple-document-row").length,55);
});

test("Archive automatically loads all 209 records and reports partial until the last page",async()=>{
  const records=Array.from({length:209},(_,i)=>({id:String(i),state:i<69?"approved":"extracted",created_at:"2026-12-29T12:00:00Z",created_by:"test"}));
  const loaded=new Map(),statuses=[];
  const index={
    start(){loaded.clear();},label(record){return record.id;},tag(row,record){row.record=record;},
    end(list,append,status){for(const row of list.children)if(row.record)loaded.set(row.record.id,row.record);statuses.push(status);},
    setArchiveStatus(status){statuses.push(status);}
  };
  const app=mount({cloud:true,userId:"test",records,index});
  app.win.BillySimple.showScreen("uploaded");
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(loaded.size,209);
  assert.deepEqual(statuses,["partial","partial","partial","partial","complete"]);
  assert.deepEqual(app.calls.filter(c=>c.url?.includes("/api/vision/records")).map(c=>Number(new URL(c.url).searchParams.get("offset"))),[0,50,100,150,200]);
  assert.ok(app.calls.every(c=>c.method==="GET"));
  const broken=mount({cloud:true,userId:"test",records,index,failOffset:100});
  statuses.length=0;broken.win.BillySimple.showScreen("uploaded");
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(loaded.size,100);assert.equal(statuses.at(-1),"partial");
  assert.match(broken.element("simpleDocumentsIntro").textContent,/Older records could not be loaded/);
});
