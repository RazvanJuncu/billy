const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=f=>fs.readFileSync(path.join(__dirname,"..",f),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const app=read("site/app.js");
const pdf=read("site/pdf-separation.js");
test("PDF document map classifies independent page groups and every page's physical overlays",()=>{
  assert.match(edge,/const PDF_PAGE_MAP_SCHEMA/);
  assert.match(edge,/page_overlays:\{type:"array",maxItems:30/);
  assert.match(edge,/inspect EVERY page VISUALLY/);
  assert.match(edge,/physically separate paper overlays the background/);
  assert.match(edge,/return json\(\{groups,overlay_pages:overlays/);
  assert.match(edge,/\/api\/vision\/document-map/);
  const start=edge.indexOf("function validatedPageGroups(");
  const end=edge.indexOf("async function mapPdfDocuments(",start);
  assert.ok(start>0&&end>start);
  const ctx={Number,Math,Set,Array};
  vm.runInNewContext(edge.slice(start,end)+"\nthis.groups=validatedPageGroups;this.overlays=validatedOverlays;",ctx);
  const groups=[
    {first_page:1,last_page:1,title:"Handling sheet",confident:true},
    {first_page:2,last_page:2,title:"Fuel certificate",confident:true}
  ];
  assert.equal(ctx.groups(groups,2).length,2);
  assert.equal(ctx.groups([{first_page:1,last_page:2,title:"Two-page invoice",confident:true}],2).length,1);
  assert.equal(ctx.groups([{first_page:1,last_page:1,title:"Only first",confident:true}],2),null);
  assert.equal(ctx.groups([{first_page:1,last_page:2,title:"Uncertain",confident:false}],2),null);
  assert.deepEqual(Array.from(ctx.overlays([
    {page:1,attached:true,confident:true},
    {page:2,attached:false,confident:true}
  ],2)),[1]);
  assert.equal(ctx.overlays([{page:1,attached:true,confident:true}],2),null);
  assert.equal(ctx.overlays([{page:1,attached:false,confident:false},
    {page:2,attached:false,confident:true}],2),null);
});
test("Cross-document overlap is not created from adjacent rectangles",()=>{
  const start=edge.indexOf("function validDocumentBox(");
  const end=edge.indexOf("// Classifier sees only",start);
  const ctx={Math,Number};
  vm.runInNewContext(edge.slice(start,end)+"\nthis.infer=nestedFromPhysicalBoxes;",ctx);
  const box=(x1,y1,x2,y2)=>({label:"Paper",x1,y1,x2,y2});
  const parent=box(0,0,1000,1000),slip=box(20,40,250,420);
  assert.equal(ctx.infer([parent,slip]).length,1);
  assert.equal(ctx.infer([box(0,0,400,1000),box(500,0,1000,1000)]).length,0);
  assert.equal(ctx.infer([parent]).length,0);
  assert.equal(ctx.infer([parent,box(50,70,1000,980)]).length,0);
});
test("A visual overlay hint retains focused Gemini fallback and never silently ignores the child",()=>{
  assert.match(edge,/async function classifyDocument\(bytes,mime,forceNestedCheck=false,timing=null\)/);
  assert.match(edge,/forceNestedCheck\|\|!classification\.nested_documents\.length/);
  assert.match(edge,/classification\.nested_documents=focused\.boxes/);
  assert.match(edge,/if\(focused\.boxes\.length\)classification\.multiple_documents_visible=true/);
  assert.match(edge,/if\(forceNestedCheck&&!classification\.nested_documents\.length\)/);
  assert.match(edge,/classification\.multiple_documents_visible=true;/);
  assert.match(edge,/form\.get\("layout_overlay_hint"\)==="true"/);
  assert.match(pdf,/form\.set\("layout_overlay_hint","true"\)/);
  assert.match(app,/BillyPdfSeparator\?\.prepare\?\.\(form,currentFile\)/);
});
test("PDF automatically advances after approval and archived nested children, not mere PDF page selection",()=>{
  assert.match(pdf,/\/api\/vision\/document-map/);
  assert.match(pdf,/await renderPage\(output\)/);
  assert.match(pdf,/window\.BillyNested\?\.active\?\.\(\)/);
  assert.match(pdf,/billy:nested-complete/);
  assert.match(pdf,/billy:original-archived/);
  assert.match(pdf,/void advanceAutomatic\(\)/);
  assert.match(read("site/nested-documents.js"),/window\.dispatchEvent\(new CustomEvent\("billy:nested-complete"\)\)/);
  assert.match(read("site/simple.js"),/window\.BillyPdfSeparator\?\.fileLoaded\?\.\(file\)/);
});


function nestedClassifierHarness(classification,focused){
  const start=edge.indexOf("function validDocumentBox(");
  const end=edge.indexOf("function manualClassification(",start);
  assert.ok(start>=0&&end>start);
  const calls=[],counts={};
  const wrap=value=>({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify(value)}]}}]});
  const ctx={
    MODEL:"gemini-test",CLASSIFIER_PROMPT:"classify",CLASSIFIER_SCHEMA:{type:"object"},
    PROFILE_NAMES:["handling_invoice","payment_slip","unknown"],
    CATEGORIES:["handling","unknown"],
    NON_EXPENSE_PROFILES:["payment_slip"],FORCED_CATEGORY:{},b64:()=>"base64",
    providerKey:()=>"test-key",AbortSignal,console:{warn:()=>{}},
    fetch:async(_url,options)=>{
      calls.push(JSON.parse(options.body));
      if(calls.length===1)return {ok:true,json:async()=>wrap(classification)};
      if(calls.length!==2)throw Error("Unexpected extra call");
      if(focused===null)return {ok:false,status:503};
      return {ok:true,json:async()=>wrap(focused)};
    }
  };
  vm.runInNewContext(edge.slice(start,end)+"\nthis.classify=classifyDocument;",ctx);
  const timing={mark(){},count(name){counts[name]=(counts[name]||0)+1;}};
  return {calls,counts,run:(hint=true)=>ctx.classify(new Uint8Array([1]),"image/jpeg",hint,timing)};
}
const parent={label:"Invoice",x1:0,y1:0,x2:1000,y2:1000};
const child={label:"POS",x1:20,y1:40,x2:250,y2:420};
const baseNested={status:"confident",profile:"handling_invoice",expense_category:"handling",
  multiple_documents_visible:true,nested_documents:[child],documents:[parent,child],reason:"Attached paper"};
const focusedNested={primary_profile:"handling_invoice",primary_category:"handling",
  primary_confident:true,attached_papers:[child]};
test("Corroborated PDF overlay reuses explicit geometry in one call and retains separate child box",async()=>{
  for(const first of [baseNested,{...baseNested,documents:[]}]){
    const h=nestedClassifierHarness(first,focusedNested);
    const result=await h.run();
    assert.equal(h.calls.length,1);
    assert.equal(h.counts.nested_geometry_reused,1);
    assert.equal(h.counts.nested_geometry_calls,undefined);
    assert.equal(result.multiple_documents_visible,true);
    assert.equal(result.profile,"handling_invoice");
    assert.equal(JSON.stringify(result.nested_documents),JSON.stringify([child]));
    assert.equal(result.nested_geometry_reusable,undefined);
  }
});
test("Missing, inferred, rejected or contradictory boxes and uncertain primary classification retain focused fallback",async()=>{
  const adjacent={label:"Other paper",x1:700,y1:50,x2:950,y2:300};
  const bad={...child,x2:30};
  const cases=[
    {...baseNested,nested_documents:[]},
    {...baseNested,nested_documents:[child,bad]},
    {...baseNested,nested_documents:[child,child]},
    {...baseNested,nested_documents:[{...parent}]},
    {...baseNested,documents:[parent,child,adjacent]},
    {...baseNested,documents:[adjacent,child]},
    {...baseNested,status:"ambiguous"},
    {...baseNested,expense_category:"unknown"},
    {...baseNested,profile:"payment_slip"},
    {...baseNested,multiple_documents_visible:false,nested_documents:[],documents:[]}
  ];
  for(const first of cases){
    const h=nestedClassifierHarness(first,focusedNested);
    const result=await h.run();
    assert.equal(h.calls.length,2,JSON.stringify(first));
    assert.equal(h.counts.nested_geometry_calls,1);
    assert.equal(h.counts.nested_geometry_reused,undefined);
    assert.equal(result.multiple_documents_visible,true);
  }
});
test("Failed focused check after positive overlay hint never falls through as single paper",async()=>{
  const h=nestedClassifierHarness({...baseNested,multiple_documents_visible:false,nested_documents:[],documents:[]},null);
  const result=await h.run();
  assert.equal(h.calls.length,2);
  assert.equal(result.multiple_documents_visible,true);
  assert.equal(result.nested_documents.length,0);
});
test("No overlay hint preserves existing normal nested classification behaviour",async()=>{
  const h=nestedClassifierHarness(baseNested,focusedNested);
  const result=await h.run(false);
  assert.equal(h.calls.length,1);
  assert.equal(result.nested_documents.length,1);
  const normal=nestedClassifierHarness({...baseNested,multiple_documents_visible:false,nested_documents:[],documents:[]},focusedNested);
  assert.equal((await normal.run(false)).multiple_documents_visible,false);
  assert.equal(normal.calls.length,1);
});
