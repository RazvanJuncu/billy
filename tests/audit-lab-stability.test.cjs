const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const code=fs.readFileSync(require("node:path").join(__dirname,"../site/audit-lab.js"),"utf8");
class El{
 constructor(tag){this.tagName=tag;this.children=[];this.listeners={};this._text="";this.value="";this.open=false;this.disabled=false;this.hidden=false;this.style={};}
 set textContent(v){this._text=String(v);this.children=[];}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join("");}
 append(...n){this.children.push(...n);if(this.tagName==="select"&&!this.value)this.value=n[0]?.value||"";}
 replaceChildren(...n){this.children=n;this._text="";}
 setAttribute(){}
 addEventListener(n,f){this.listeners[n]=f;}
 querySelector(tag){return this.all().find(n=>n.tagName===tag)||null;}
 all(){return [this,...this.children.flatMap(n=>n.all())];}
 showModal(){this.open=true;}
 close(){this.open=false;this.listeners.close?.();}
 click(){if(!this.disabled)this.listeners.click?.({preventDefault(){}});}
}
const settle=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
function app(storage=new Map()){
 const body=new El("body"),head=new El("head"),launch=new El("button"),events={},docEvents={},timers=new Map(),calls=[];
 const state={online:true,connecting:false,role:"owner",org:"org",user:"user",active:true,allowed:true,fail:false,attention:[{root_id:"root",job_id:"job",evidence:{filename:"private.pdf",reason:"needs type"}}]};
 let timerId=0;
 const window={BillyAccounts:{active:()=>state.active,role:()=>state.role,organizationId:()=>state.org,userId:()=>state.user,sessionHeaders:async()=>({})},
 BillyApp:{supportsHQReview:()=>state.online&&state.allowed,visionStatus:()=>({online:state.online,connecting:state.connecting})},BILLY_AUTH_CONFIG:{apiUrl:"https://example.test"},addEventListener:(n,f)=>events[n]=f,confirm:()=>{throw Error("unexpected confirmation");}};
 const document={body,head,createElement:t=>new El(t),getElementById:id=>id==="billyAuditLabLaunch"?launch:null,addEventListener:(n,f)=>docEvents[n]=f};
 const fetch=async(url,opt)=>{
 const a=JSON.parse(opt.body);calls.push(a.action);assert.ok(["status","report","finance_report"].includes(a.action),"never mutate on restore");
 if(state.fail)throw Error("network");
 if(url.endsWith("mode=control"))return Response.json({state:"active",batch_id:"batch",cutoff:a.cutoff,sources:1,records:1,expected_records:1,bulk_enabled:true});
 if(a.action==="report")return Response.json({engineering:{counts:{},matches:[],issues:[]},verification_history:[]});
 if(a.action==="finance_report")return Response.json({state:"finance_report",mode:"read_only",generated_at:"now",reconciliation:{month:"2026-12",registry:{completed:1},inventory_counts:{},source_records:1,source_families:[],source_family_counts:{},role_counts:{},financial_counts:{},operation_summary:{},dimensions:{},reference_expense_money:[],payment_evidence_money:[],statement_money:[],approved_ledger:{unpriced_ids:[],dated_month:[],undated:[],outside_month:[]},issues:[],rows:[],unmapped_billy_records:[]}});
 return Response.json({state:"configured",counts:{staged:1},token_limit:1500000,attention:state.attention,items:[]});
 };
 vm.runInNewContext(code,{window,document,fetch,Response,AbortController,AbortSignal,URLSearchParams,location:{search:""},sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setInterval:(f,ms)=>{timers.set(++timerId,{f,ms});return timerId;},clearInterval:id=>timers.delete(id),setTimeout,clearTimeout,console});
 const dialog=body.querySelector("dialog"),button=name=>dialog.all().find(n=>n.tagName==="button"&&n.textContent===name),attention=()=>dialog.all().find(n=>n.tagName==="details"&&n.children[0]?.textContent.startsWith("View "));
 return {launch,dialog,button,attention,state,events,timers,calls,storage,refresh:()=>[...timers.values()].find(x=>x.ms===1500).f()};
}
test("temporary reconnect retains the dialog and existing disclosure; actual role/account loss clears",async()=>{
 const x=app();x.launch.click();await settle();assert.ok(x.dialog.open);
 const original=x.attention();original.open=true;x.refresh();assert.equal(x.attention(),original);
 x.state.online=false;x.state.connecting=true;x.events["billy:engine-updated"]();
 assert.ok(x.dialog.open);assert.ok(x.attention().open);assert.ok(x.button("Refresh financial reconciliation").disabled);
 x.state.online=true;x.state.connecting=false;x.events["billy:engine-updated"]();await settle();
 assert.ok(x.dialog.open);assert.equal(x.attention(),original);assert.equal(x.button("Refresh financial reconciliation").disabled,false);
 x.state.attention=[...x.state.attention,{root_id:"new",job_id:"new"}];x.button("Refresh batch status").click();await settle();assert.ok(x.attention().open);
 x.state.role="operator";x.refresh();assert.equal(x.dialog.open,false);assert.equal(x.attention(),undefined);assert.ok(x.launch.hidden);
});
test("reload restores open state and read-only reports, never bridge or paid transfer authorization",async()=>{
 const x=app();x.launch.click();await settle();x.button("Refresh financial reconciliation").click();await settle();
 x.button("Refresh engineering audit").click();await settle();assert.ok(x.dialog.textContent.includes("Read-only snapshot"));
 const p=JSON.parse(x.storage.get("billy-audit-ui/1:org:user"));assert.deepEqual(Object.keys(p).sort(),["cutoff","engineering","finance","open"]);
 assert.equal(p.finance,true);assert.equal(p.engineering,true);
 const y=app(x.storage);await settle();assert.ok(y.dialog.open);assert.ok(y.dialog.textContent.includes("Read-only snapshot"));assert.ok(y.calls.includes("report"));assert.ok(y.button("Run / resume bulk pipeline").disabled);
 y.state.fail=true;y.button("Refresh financial reconciliation").click();await settle();assert.ok(y.dialog.textContent.includes("Read-only snapshot"));assert.ok(y.dialog.textContent.includes("previous report retained"));
 y.button("Close").click();assert.equal(y.dialog.open,false);const z=app(x.storage);await settle();assert.equal(z.dialog.open,false);
});
test("pagehide and bfcache pageshow restore timers without starting migration",async()=>{
 const x=app();x.launch.click();await settle();x.events.pagehide();assert.equal(x.timers.size,0);
 x.events.pageshow({persisted:true});await settle();assert.equal(x.timers.size,2);assert.ok(x.dialog.open);
});

test("local discovery import is display-only and cleared on account change",async()=>{
 const x=app();x.launch.click();await settle();
 const file=x.dialog.all().find(n=>n.tagName==="input"&&n.type==="file");
 const d={schema:"billy-audit-discovery/1",mode:"read_only_discovery",month:"2026-12",records:[{record:{id:"undated",document_date:null,status:"pending"},reasons:["undated_or_invalid_date"],metadata_state:"not_compared",source:{state:"historical_only"}}]};
 file.files=[{size:JSON.stringify(d).length,text:async()=>JSON.stringify(d)}];
 const before=x.calls.length;await file.listeners.change();await settle();
 assert.ok(x.dialog.textContent.includes("Inventory Discovery · 2026-12"));assert.ok(x.dialog.textContent.includes("historical_only"));
 assert.equal(x.calls.length,before);assert.ok(x.button("Run / resume bulk pipeline").disabled);
 x.state.org="other";x.refresh();assert.ok(!x.dialog.textContent.includes("Inventory Discovery · 2026-12"));
});
