const test=require("node:test"),assert=require("node:assert/strict");
const bridge=require("../tools/jetread-audit-bridge.user.js");
const H="a".repeat(64),now="2026-12-31T12:00:00.000Z";
const row=(id,over={})=>({id,document_date:"2026-12-10",status:"reviewed",...over});
const scan=(rows,baseline=null,previous=null)=>bridge.discoveryReport(rows,"2026-12","2026-12-29",baseline,previous,now);
test("discovery includes all undated and unreviewed records, and recent timestamps across date scopes",()=>{
 const d=scan([row("dated"),row("undated",{document_date:null}),row("old",{document_date:"2026-11-02",uploaded_at:"2026-12-30T12:00:00Z"}),row("pending",{document_date:"2026-11-02",status:"pending"}),row("excluded",{document_date:"2026-11-01"}),row("bad",{document_date:"2026-12-99",updated_at:"2026-12-30T12:00:00"})]);
 assert.equal(d.all_count,6);assert.equal(d.dated_month_count,1);assert.equal(d.undated_count,2);assert.equal(d.recent_count,1);assert.equal(d.unreviewed_count,1);
 assert.deepEqual(d.records.map(x=>x.record.id),["dated","undated","old","pending","bad"]);
 assert.deepEqual(d.field_coverage.uploaded_at,{present:1,valid:1,recent:1});
 assert.deepEqual(d.field_coverage.updated_at,{present:1,valid:0,recent:0});
 assert.equal(d.schema,"billy-audit-discovery/1");
 assert.notEqual(d.schema,"billy-audit-bridge/1");
});
test("timestamp evidence requires timezone and valid calendar date, does not assume missing fields",()=>{
 assert.equal(bridge.timestamp("2026-12-30T23:59:00+02:00"),"2026-12-30T21:59:00.000Z");
 assert.equal(bridge.timestamp("2026-02-31T00:00:00Z"),null);
 assert.equal(bridge.timestamp("2026-12-30"),null);
 assert.equal(scan([row("a")]).field_coverage.uploaded_at.present,0);
});
test("historical hashes are explicitly unverified and only eligible candidates are rehashed",()=>{
 const a=row("same"),b=row("changed"),baseline={schema:"billy-audit-bridge/1",month:"2026-12",records:[a,b].map(record=>({record,source:{state:"retrieved",sha256:H,bytes:100,mime:"image/jpeg"}}))};
 const d=scan([a,{...b,vendor:"changed"},row("new"),row("undated",{document_date:null})],baseline);
 assert.equal(d.records[0].source.state,"historical_only");
 assert.equal(d.records[1].metadata_state,"changed");
 assert.deepEqual(bridge.discoveryHashCandidates(d).map(x=>x.record.id),["changed","new","undated"]);
 assert.equal(d.records[2].metadata_state,"absent_from_month_baseline");
});
test("successive discovery separates new IDs, missing IDs and changed metadata",()=>{
 const old=scan([row("a"),row("removed")]);
 const next=scan([row("a",{vendor:"edited"}),row("new",{document_date:"2026-11-03"})],null,old);
 assert.equal(next.records[0].metadata_state,"changed");
 assert.equal(next.records[1].metadata_state,"new_inventory_id");
 assert.deepEqual(next.absent_previous_ids,["removed"]);
 assert.equal(next.records[1].reasons.includes("new_inventory_id"),true);
});
test("discovery whitelist never exports raw extra fields and rejects duplicate or malformed IDs",()=>{
 const d=scan([row("a",{access_token:"secret",unexpected_private_field:"secret",uploaded_at:"2026-12-30T12:00:00Z"})]);
 assert.equal(JSON.stringify(d).includes("secret"),false);
 assert.throws(()=>scan([row("a"),row("a")]),/repeated/);
 assert.throws(()=>scan([row("../bad")]),/invalid/i);
});

test("targeted hashing selects only explicit exact IDs, preserving order and deduplicating",async()=>{
 const d=scan([row("first"),row("second",{document_date:null}),row("third",{created_at:"2026-12-30T12:00:00Z"})]);
 const selection=bridge.selectDiscoveryTargets(d,"third, second; third\nsecond");
 assert.equal(selection.selected,2);assert.equal(selection.alreadyVerified,0);
 const requested=[];
 const result=await bridge.hashDiscoveryRows(selection.candidates,new AbortController().signal,()=>{},async id=>{
  requested.push(id);return {state:"retrieved",sha256:H,bytes:100,mime:"image/jpeg"};
 },async()=>{});
 assert.deepEqual(requested,["third","second"]);
 assert.deepEqual(result,{attempted:2,verified:2,failed:0});
 assert.equal(d.records[0].source.state,"not_checked");
 assert.equal(d.records[1].source.state,"verified_discovery");
 assert.equal(d.records[2].source.state,"verified_discovery");
 const resumed=bridge.selectDiscoveryTargets(d,"third, first");
 assert.equal(resumed.alreadyVerified,1);
 assert.deepEqual(resumed.candidates.map(x=>x.record.id),["first"]);
});
test("target validation fails closed for empty, malformed, unknown or excessive input",()=>{
 const d=scan([row("a"),row("b"),row("excluded",{document_date:"2026-11-01"})]);
 for(const value of ["","a, unknown","a, ../unsafe","a, excluded"])assert.throws(()=>bridge.selectDiscoveryTargets(d,value));
 const many=scan(Array.from({length:51},(_,i)=>row("id"+i)));
 assert.throws(()=>bridge.selectDiscoveryTargets(many,many.records.map(x=>x.record.id).join(",")),/50 unique/);
 assert.throws(()=>bridge.selectDiscoveryTargets({schema:"billy-audit-bridge/1",records:d.records},"a"),/Discover inventory/);
});
test("explicit selection may freshly verify an unchanged historical hash without retrieving unselected sources",async()=>{
 const a=row("unchanged"),baseline={schema:"billy-audit-bridge/1",month:"2026-12",records:[{record:a,source:{state:"retrieved",sha256:H,bytes:100,mime:"image/jpeg"}}]};
 const d=scan([a,row("unselected")],baseline);
 assert.equal(bridge.discoveryHashCandidates(d).some(x=>x.record.id==="unchanged"),false);
 const s=bridge.selectDiscoveryTargets(d,"unchanged");
 assert.equal(s.candidates[0].source.state,"historical_only");
 const calls=[];
 await bridge.hashDiscoveryRows(s.candidates,new AbortController().signal,()=>{},async id=>{
  calls.push(id);return {state:"retrieved",sha256:"b".repeat(64),bytes:100,mime:"image/jpeg"};
 },async()=>{});
 assert.deepEqual(calls,["unchanged"]);
 assert.equal(d.records[0].source.sha256,"b".repeat(64));
 assert.equal(d.records[0].source.state,"verified_discovery");
 assert.equal(baseline.records[0].source.sha256,H);
 assert.equal(d.records[1].source.state,"not_checked");
});
test("selected hashing pauses without reading subsequent IDs and retries only selected incomplete rows",async()=>{
 const d=scan([row("a"),row("b"),row("c")]),controller=new AbortController(),calls=[];
 const read=async id=>{calls.push(id);return {state:"retrieved",sha256:H,bytes:100,mime:"image/jpeg"}};
 await bridge.hashDiscoveryRows(bridge.selectDiscoveryTargets(d,"a b").candidates,controller.signal,()=>{},read,async()=>controller.abort());
 assert.deepEqual(calls,["a"]);
 assert.equal(d.records[1].source.state,"not_checked");
 await bridge.hashDiscoveryRows(bridge.selectDiscoveryTargets(d,"a b").candidates,new AbortController().signal,()=>{},read,async()=>{});
 assert.deepEqual(calls,["a","b"]);
 assert.equal(d.records[2].source.state,"not_checked");
});
test("Bridge UI fetches only the explicitly selected photo and exports discovery-only evidence",async()=>{
 const fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
 const script=fs.readFileSync(require("node:path").join(__dirname,"../tools/jetread-audit-bridge.user.js"),"utf8");
 class El{
  constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.style={};this.value="";this.textContent="";this.disabled=false;}
  append(...nodes){this.children.push(...nodes);}
  attachShadow(){const node=new El("shadow");this.append(node);return node;}
  addEventListener(event,handler){this.handlers[event]=handler;}
  setAttribute(name,value){this[name]=value;}
  click(){if(!this.disabled)this.handlers.click?.();}
  all(){return [this,...this.children.flatMap(x=>x.all())];}
 }
 const body=new El("body"),win={};win.top=win;win.self=win;
 const calls=[];let exported;
 const raw=[row("a",{document_date:null}),row("b",{document_date:null}),row("c",{document_date:null})];
 const bytes=Buffer.from("%PDF-test-targeted");
 vm.runInNewContext(script,{window:win,location:{origin:"https://myjet.jetread.io"},
  document:{body,createElement:tag=>new El(tag)},sessionStorage:{getItem:()=>null,removeItem:()=>{}},
  GM_listValues:()=>[],GM_getValue:()=>null,GM_setValue:()=>{throw Error("unexpected bridge write");},GM_deleteValue:()=>{throw Error("unexpected bridge delete");},
  setInterval:()=>0,setTimeout:(fn)=>{fn();return 0;},AbortController,AbortSignal,DOMException,Response,Blob,TextDecoder,TextEncoder,Uint8Array,
  crypto:{subtle:{digest:async(_algorithm,content)=>crypto.createHash("sha256").update(content).digest()}},
  URL:{createObjectURL:blob=>{exported=blob;return "blob:test";},revokeObjectURL:()=>{}},
  fetch:async(url,opts)=>{
   assert.equal(opts.method,"GET");assert.equal(opts.credentials,"same-origin");
   calls.push(url);
   if(url.endsWith("/api/documents?hints=1"))return Response.json(raw);
   if(url.endsWith("/api/documents/b/photo"))return new Response(bytes,{headers:{"content-type":"application/pdf"}});
   throw Error("unexpected source request "+url);
  },console});
 const find=label=>body.all().find(x=>x.textContent===label&&x.tagName==="button");
 const target=body.all().find(x=>x["aria-label"]==="Target source IDs");
 const since=body.all().find(x=>x["aria-label"]==="Recent timestamp since (UTC)");
 since.value="2020-01-01";
 const settle=async(predicate)=>{for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setImmediate(r));assert.ok(predicate(),"UI did not settle");};
 find("Discover inventory").click();
 await settle(()=>!find("Save discovery report").disabled);
 target.value="a, unknown";target.handlers.input();find("Hash selected IDs").click();
 assert.equal(calls.length,1,"invalid mixed selection must not start any photo GET");
 target.value="b";target.handlers.input();find("Hash selected IDs").click();
 await settle(()=>!find("Save discovery report").disabled);
 assert.deepEqual(calls,["https://myjet.jetread.io/api/documents?hints=1","https://myjet.jetread.io/api/documents/b/photo"]);
 find("Save discovery report").click();
 const result=JSON.parse(await exported.text());
 assert.equal(result.schema,"billy-audit-discovery/1");
 assert.equal(result.records.find(x=>x.record.id==="b").source.sha256,crypto.createHash("sha256").update(bytes).digest("hex"));
 assert.equal(result.records.find(x=>x.record.id==="a").source.state,"not_checked");
 assert.equal(result.records.find(x=>x.record.id==="c").source.state,"not_checked");
 const evidence=body.all().find(x=>x["aria-label"]==="Evidence source IDs and hashes");
 evidence.value="b "+result.records.find(x=>x.record.id==="b").source.sha256;evidence.handlers.input();
 find("Export selected source images (ZIP)").click();
 await settle(()=>!find("Save discovery report").disabled);
 assert.equal(calls.length,3);assert.ok(calls[2].endsWith("/b/photo"));
 assert.equal(exported.type,"application/zip");
 assert.equal(Buffer.from(await exported.arrayBuffer()).readUInt32LE(0),0x04034b50);
});
test("pinned evidence validates the entire selection before retrieving exact bytes",async()=>{
 const crypto=require("node:crypto"),bytes=Buffer.from("%PDF-test-evidence"),hash=crypto.createHash("sha256").update(bytes).digest("hex");
 const d=scan([row("first"),row("second"),row("third")]);
 const target=bridge.selectEvidenceTargets(d,"second "+hash+"\nsecond "+hash);
 assert.deepEqual(target,[{id:"second",sha256:hash}]);
 for(const input of ["first "+hash+"\nunknown "+hash,"first "+hash+"\nfirst "+H,"first","../first "+hash])
  assert.throws(()=>bridge.selectEvidenceTargets(d,input));
 const calls=[],read=async id=>{calls.push(id);return {info:{state:"retrieved",sha256:hash,bytes:bytes.length,mime:"application/pdf"},bytes}};
 const files=await bridge.collectEvidence(target,new AbortController().signal,()=>{},read,async()=>{});
 assert.deepEqual(calls,["second"]);assert.equal(files[0].name,"second.pdf");
 assert.equal(d.records[1].source.state,"not_checked","export never changes the discovery or migration fingerprint");
 const archive=Buffer.from(await bridge.evidenceZip(files,"2026-12").arrayBuffer());
 assert.equal(archive.readUInt32LE(0),0x04034b50);
 const n=archive.readUInt16LE(26),size=archive.readUInt32LE(18);
 assert.equal(archive.subarray(30,30+n).toString(),"second.pdf");
 assert.deepEqual(archive.subarray(30+n,30+n+size),bytes);
 const end=archive.length-22;assert.equal(archive.readUInt32LE(end),0x06054b50);assert.equal(archive.readUInt16LE(end+10),2);
 assert.equal(archive.readUInt32LE(archive.readUInt32LE(end+16)),0x02014b50);
 await assert.rejects(bridge.collectEvidence([{id:"first",sha256:H},{id:"third",sha256:hash}],new AbortController().signal,()=>{},read,async()=>{}),/Source changed/);
 assert.equal(calls.at(-1),"first");
 d.records[0].source={state:"verified_discovery",sha256:hash,bytes:bytes.length,mime:"application/pdf"};
 assert.throws(()=>bridge.selectEvidenceTargets(d,"first "+H),/differs/);
});
test("evidence export stops on pause without continuing or accumulating an archive",async()=>{
 const d=scan([row("a"),row("b")]),bytes=Buffer.from("%PDF-evidence"),c=new AbortController(),calls=[];
 const targets=bridge.selectEvidenceTargets(d,"a "+H+"\nb "+H);
 await assert.rejects(bridge.collectEvidence(targets,c.signal,()=>{},async id=>{
  calls.push(id);return {info:{state:"retrieved",sha256:H,bytes:bytes.length,mime:"application/pdf"},bytes};
 },async()=>c.abort()),/paused/);
 assert.deepEqual(calls,["a"]);
});
