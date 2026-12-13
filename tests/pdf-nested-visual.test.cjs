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
  assert.match(edge,/async function classifyDocument\(bytes,mime,forceNestedCheck=false,timing=null,foregroundCrop=false\)/);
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
  return {calls,counts,run:(hint=true,foreground=false)=>ctx.classify(new Uint8Array([1]),"image/jpeg",hint,timing,foreground)};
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


test("Single scanned PDF classification consumes the exact rendered JPEG, with native fallback",async()=>{
  const start=edge.indexOf("async function classifyUpload(");
  const end=edge.indexOf("async function extract(req",start);
  assert.ok(start>=0&&end>start);
  class MockFile{
    constructor(name,size,byte){this.name=name;this.size=size;this.byte=byte;}
    async arrayBuffer(){return Uint8Array.of(this.byte).buffer;}
  }
  const original=Uint8Array.of(37),image=new MockFile("page.jpg",200,255);
  const nested={status:"confident",profile:"handling_invoice",expense_category:"handling",
    multiple_documents_visible:true,nested_documents:[child]};
  const ordinary={...nested,multiple_documents_visible:false,nested_documents:[]};
  async function run(rendered,answers,size=100,mime="application/pdf"){
    const calls=[],counts={};
    const ctx={File:MockFile,MAX_BYTES:10*1024*1024,NON_EXPENSE_PROFILES:["payment_slip"],
      mimeOf:(name,bytes)=>name.endsWith(".jpg")&&bytes[0]===255?"image/jpeg":"invalid",
      classifyDocument:async(bytes,mime,hint,timing)=>{
        calls.push({bytes:Array.from(bytes),mime,hint});
        const answer=answers[calls.length-1];
        if(answer instanceof Error)throw answer;
        return answer;
      }};
    vm.runInNewContext(edge.slice(start,end)+"\nthis.run=classifyUpload;",ctx);
    const result=await ctx.run(original,mime,{get:()=>rendered},size,false,
      {count(name){counts[name]=(counts[name]||0)+1;}});
    return {result,calls,counts};
  }
  const reused=await run(image,[nested]);
  assert.equal(reused.result.classificationInput,"rendered_page");
  assert.equal(reused.result.classification,nested);
  assert.deepEqual(reused.calls,[{bytes:[255],mime:"image/jpeg",hint:false}]);
  assert.equal(reused.counts.pdf_rendered_classification,1);
  const regular=await run(image,[ordinary]);
  assert.equal(regular.result.classificationInput,"rendered_page");
  assert.equal(regular.calls.length,1);
  for(const answer of [{...nested,status:"ambiguous"},{...nested,nested_documents:[]},new Error("unavailable")]){
    const fallback=await run(image,[answer,nested]);
    assert.equal(fallback.result.classificationInput,"original");
    assert.equal(fallback.calls.length,2);
    assert.deepEqual(fallback.calls[1],{bytes:[37],mime:"application/pdf",hint:false});
    assert.equal(fallback.counts.pdf_rendered_classification_fallback,1);
  }
  for(const [rendered,size] of [[null,100],[new MockFile("page.jpg",0,255),100],
    [new MockFile("page.jpg",200,255),10*1024*1024],[new MockFile("page.jpg",200,37),100]]){
    const fallback=await run(rendered,[ordinary],size);
    assert.equal(fallback.result.classificationInput,"original");
    assert.equal(fallback.calls.length,1);
    assert.equal(fallback.calls[0].mime,"application/pdf");
  }
  assert.match(edge,/const hash=await sha256\(bytes\)/);
  assert.match(edge,/inline_data:\{mime_type:mime,data:b64\(bytes\)\}/);
});
test("PDF render-first is limited to known single-page image scans, never text PDFs",async()=>{
  class MockFile{
    constructor(parts,name,options){this.name=name;this.type=options.type;this.size=parts.reduce((s,p)=>s+(p.size||0),0);}
    async arrayBuffer(){return new ArrayBuffer(4);}
  }
  async function run(textItems,originalSize=100,renderFails=false){
    let rendered=0,destroyed=0;
    const file=new MockFile([{size:originalSize}],"scan.pdf",{type:"application/pdf"});
    const page={getTextContent:async()=>({items:textItems}),getViewport:()=>({width:800,height:1000}),
      render:()=>{rendered++;return {promise:renderFails?Promise.reject(Error("render failed")):Promise.resolve()};}};
    const win={addEventListener(){},PDFLib:{PDFDocument:{load:async()=>({getPageCount:()=>1})}},
      pdfjsLib:{GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve({numPages:1,getPage:async()=>page}),destroy:async()=>{destroyed++;}})}};
    const ctx={window:win,File:MockFile,document:{createElement:()=>({getContext:()=>({}),toBlob:callback=>callback({size:200})})}};
    const source=pdf.replace('import("https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs")', "Promise.resolve(window.pdfjsLib)");
    vm.runInNewContext(source,ctx);
    assert.equal(await win.BillyPdfSeparator.renderForClassification(file),null);
    assert.equal(await win.BillyPdfSeparator.preflight(file),false);
    const result=await win.BillyPdfSeparator.renderForClassification(file);
    return {result,rendered,destroyed};
  }
  const scan=await run([]);
  assert.equal(scan.result.type,"image/jpeg");
  assert.equal(scan.rendered,1);
  assert.equal(scan.destroyed,1);
  const digital=await run([{str:"Selectable invoice text"}]);
  assert.equal(digital.result,null);
  assert.equal(digital.rendered,0);
  assert.equal(digital.destroyed,1);
  assert.equal((await run([],10*1024*1024)).result,null);
  assert.equal((await run([],100,true)).result,null);
});
test("Client passes the original PDF and identical raster, then starts nested extraction without reclassification",async()=>{
  const start=app.indexOf("const processingStageLabels=");
  const end=app.indexOf("function downloadFile(",start);
  assert.ok(start>=0&&end>start);
  async function run(marker,startWorks=true){
    const file={name:"source.pdf",type:"application/pdf"},image={name:"page.jpg",type:"image/jpeg"};
    const state={file,busy:false,online:true,api:"https://test.invalid"};
    const type={value:"auto",dataset:{}},requests=[],opened=[],nested=[],notices=[];
    class MockForm{
      constructor(){this.values=new Map();}
      append(key,value){this.values.set(key,value);}
      has(key){return this.values.has(key);}
    }
    const classification={status:"confident",profile:"handling_invoice",multiple_documents_visible:true,nested_documents:[child]};
    const ctx={state,$:id=>id==="documentType"?type:{disabled:false},performance:{now:()=>1},
      FormData:MockForm,CustomEvent:class{},setStage(){},updateScanButton(){},showNotification:m=>notices.push(m),
      window:{dispatchEvent(){},BillyPdfSeparator:{preflight:async()=>false,renderForClassification:async()=>image,toImage:async()=>{throw Error("Rendered twice");}},
        BillyNested:{prepare(){},start:async(f,c)=>{nested.push([f,c]);return startWorks;}},
        BillyAccounts:{sessionHeaders:async()=>({})},BillyApp:{openFile:f=>opened.push(f)}},
      fetch:async(_url,options)=>{requests.push(options.body);return {ok:true,status:200,headers:{get:()=>"application/json"},json:async()=>({classification_required:true,
        classification,classification_input:marker})};}};
    vm.runInNewContext(app.slice(start,end)+"\nthis.scan=scanInvoice;",ctx);
    await ctx.scan();
    assert.equal(requests.length,1);
    assert.equal(requests[0].values.get("file"),file);
    assert.equal(requests[0].values.get("classification_image"),image);
    assert.equal(state.busy,false);
    return {file,image,classification,opened,nested,notices};
  }
  const optimized=await run("rendered_page");
  assert.equal(optimized.nested.length,1);
  assert.equal(optimized.nested[0][0],optimized.image);
  assert.equal(optimized.nested[0][1],optimized.classification);
  assert.equal(optimized.opened.length,0);
  for(const marker of [undefined,"original"]){
    const fallback=await run(marker);
    assert.equal(fallback.opened[0],fallback.image);
    assert.equal(fallback.nested.length,0);
  }
  const invalid=await run("rendered_page",false);
  assert.equal(invalid.opened.length,0);
  assert.ok(invalid.notices.some(s=>s.includes("structure could not be verified")));
});


test("Foreground crop classification reads the foreground instead of reclassifying the underlying invoice",async()=>{
  const h=nestedClassifierHarness({...baseNested,profile:"payment_slip",expense_category:"unknown",documents:[],nested_documents:[]},focusedNested);
  const result=await h.run(false,true);
  assert.equal(h.calls.length,1);
  assert.match(h.calls[0].contents[0].parts[0].text,/Classify the foreground paper only/);
  assert.equal(result.profile,"payment_slip");
  assert.equal(h.counts.nested_geometry_calls,undefined);
});
