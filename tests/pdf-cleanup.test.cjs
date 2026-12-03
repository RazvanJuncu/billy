const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
test("PDF.js 6 cleanup uses loading task, not removed proxy destroy",()=>{
  for(const p of ["site/vision-regions.js","site/quickverify-crop.js","site/pdf-separation.js"]){
    const src=read(p);
    assert.doesNotMatch(src,/\bpdf\.destroy\(/);
    assert.match(src,/pdfjs-dist@6\.5\.438/);
    assert.match(src,/(?:loadingTask|loading)\.destroy\(\)/);
  }
});
test("PDF separation survives cleanup rejection without losing a successful rasterization",async()=>{
  const src=read("site/pdf-separation.js");
  const a=src.indexOf("  async function renderPage("),b=src.indexOf("  async function renderForClassification(",a);
  let destroyed=0,rendered=0;
  const proxy={numPages:1,getPage:async()=>({getViewport:()=>({width:200,height:200}),render:()=>({promise:Promise.resolve().then(()=>rendered++)})})};
  const loading={promise:Promise.resolve(proxy),destroy:async()=>{destroyed++;throw Error("cleanup rejected")}};
  const ctx={pdfRenderer:async()=>({getDocument:()=>loading}),Uint8Array,Math,File:class{constructor(parts,name,options){this.name=name;this.type=options.type;}},document:{createElement:()=>({getContext:()=>({}),toBlob:cb=>cb({size:100})})}};
  vm.runInNewContext(src.slice(a,b)+"\nthis.run=renderPage;",ctx);
  const output=await ctx.run({name:"test.pdf",arrayBuffer:async()=>new ArrayBuffer(8)});
  assert.equal(output.name,"test-page.jpg");assert.equal(rendered,1);assert.equal(destroyed,1);
});
test("Failed review retry reuses extraction before making another inference request",()=>{
  const src=read("site/app.js");
  const start=src.indexOf("async function scanInvoice()");
  const retry=src.slice(start,src.indexOf("const clickedAt=",start));
  assert.match(retry,/state\.failedReviewFile===state\.file&&state\.result\?\.extraction_id/);
  assert.match(retry,/renderResult\(\)/);
  assert.doesNotMatch(retry,/fetch\(/);
  assert.match(src,/catch\(error\)\{state\.failedReviewFile=currentFile;throw error;\}/);
});
