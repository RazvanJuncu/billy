const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const crop=read("site/quickverify-crop.js");
const ramp=read("site/ramp-review.js");
const html=read("site/index.html");
const css=read("site/ramp-review.css");
const sw=read("site/sw.js");

test("QuickVerify source crops remain local, bounded, and multi-page capable",()=>{
  const window={};
  vm.runInNewContext(crop,{window,console});
  const {cropBounds,validRegion}=window.BillyQuickVerifyCrop;
  const region={page:2,box_2d:[250,700,300,815]};
  assert.equal(validRegion(region),true);
  assert.equal(validRegion({page:1,box_2d:[900,800,700,1000]}),false);
  assert.equal(validRegion({page:31,box_2d:[100,200,300,400]}),false);
  const b=cropBounds(region,2000,3000);
  assert.ok(b.sx>=0&&b.sy>=0);
  assert.ok(b.sw>0&&b.sh>0);
  assert.ok(b.sx+b.sw<=2000&&b.sy+b.sh<=3000);
  assert.ok(b.sw<2000&&b.sh<3000); // Tight evidence crop, not a full-page screenshot.
  const edge=cropBounds({page:1,box_2d:[0,0,25,20]},1200,1800);
  assert.ok(edge.sx>=0&&edge.sy>=0);
  assert.equal(cropBounds({page:1,box_2d:[5,5,3,8]},900,1500),null);
  assert.match(crop,/sourceOnPage\(region\.page\)/);
  assert.match(crop,/URL\.createObjectURL\(file\)/);
  assert.match(crop,/URL\.revokeObjectURL\(sourceUrl\)/);
  assert.match(crop,/isEvalSupported:false,enableScripting:false/);
  assert.match(crop,/loadingTask\.destroy\(\)/);
  assert.match(crop,/if\(disposed\|\|current!==ticket\)return/);
  assert.doesNotMatch(crop,/fetch\(|XMLHttpRequest|sendBeacon/);
  assert.match(html,/quickverify-crop\.js\?v=1\.1\.2/);
  assert.ok(html.indexOf("quickverify-crop.js")<html.indexOf("ramp-review.js"));
  assert.match(sw,/"\.\/quickverify-crop\.js"/);
  assert.match(sw,/quickverify-crop\\\.js/);
});

function fakeDocument(){
  let focused=null;
  function make(tag){
    const el={
      tagName:tag.toUpperCase(),className:"",children:[],parentNode:null,
      hidden:false,disabled:false,value:"",textContent:"",dataset:{},attrs:{},style:{},
      listeners:new Map(),classList:{toggle(){}},
      append(...children){for(const child of children)this.appendChild(child);},
      appendChild(child){
        if(child.parentNode){
          const old=child.parentNode.children;
          const i=old.indexOf(child);
          if(i>=0)old.splice(i,1);
        }
        this.children.push(child);child.parentNode=this;return child;
      },
      replaceChildren(...children){
        for(const child of this.children)child.parentNode=null;
        this.children=[];
        this.append(...children);
      },
      get firstChild(){return this.children[0]||null;},
      get childElementCount(){return this.children.length;},
      contains(candidate){return this===candidate||this.children.some(child=>child.contains(candidate));},
      setAttribute(name,value){this.attrs[name]=String(value);},
      addEventListener(type,cb){
        if(!this.listeners.has(type))this.listeners.set(type,[]);
        this.listeners.get(type).push(cb);
      },
      dispatchEvent(event){
        event.target=event.target||this;
        for(const cb of this.listeners.get(event.type)||[])cb(event);
        if(event.bubbles&&this.parentNode)this.parentNode.dispatchEvent(event);
        return true;
      },
      click(){if(!this.disabled)this.dispatchEvent({type:"click",target:this,bubbles:false});},
      focus(){focused=this;},
      scrollIntoView(){},
      querySelectorAll(selector){
        const all=[];
        function walk(node){
          for(const child of node.children){
            if(selector==="[data-evidence-path]"&&child.dataset.evidencePath)all.push(child);
            else if(selector.startsWith(".")&&child.className.split(/\s+/).includes(selector.slice(1)))all.push(child);
            walk(child);
          }
        }
        walk(this);return all;
      },
      querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    };
    return el;
  }
  const root=make("main");
  return {document:{createElement:make,getElementById:id=>id==="formattedOutput"?root:null},root,make,
    focus:()=>focused};
}
function simulate(options={}){
  const dom=fakeDocument(),cropped=[],disposals=[];
  if(options.desktopGeometry){
    dom.root.closest=()=>({getBoundingClientRect:()=>options.desktopGeometry.bounds});
    const make=dom.document.createElement;
    dom.document.createElement=tag=>{
      const el=make(tag);
      el.getBoundingClientRect=()=>options.desktopGeometry.rail;
      return el;
    };
  }
  const copied={
    supplier_name:"Supplier Ltd",supplier_tax_id:null,customer_name:null,
    invoice_number:"INV-42",issue_date:null,due_date:null,currency:"USD",
    subtotal:null,vat_total:null,grand_total:"119.00",lines:[],notes:[]
  };
  if(options.attachedPayment)Object.assign(copied,{card_last4:"1234",issue_date:"02/12/2026",payment_date:"02/12/2026",transaction_time:"09:47:40",authorization_code:"123456",currency:"EUR"});
  if(options.missing)copied[options.missing]=null;
  if(options.lid)Object.assign(copied,{aircraft_registration:null,flight_number:null});
  if(options.operational)Object.assign(copied,{aircraft_registration:"YR-TST",flight_number:null,airport_icao:null,service_date:"2026-01-02",...options.operationalSource});
  if(options.reviewPlan)copied.issue_date="09.11.2026";
  const rawRegion=(path,clarity)=>({
    field_path:path,visual_clarity:clarity,page:1,box_2d:[100,200,150,390],
    alternate_readings:[],visual_reason:"Faint ink"
  });
  let sourceDraft=structuredClone(copied);
  function renderOriginal(){
    dom.root.replaceChildren();
    const container=dom.make("section");
    container.className="legacy-review";
    const approve=dom.make("button");approve.className="review-approve";
    container.append(approve);
    if(options.originalViewer){
      const visual=dom.make("section");visual.className="review-visual";
      for(const cls of ["review-visual-heading","review-evidence-pages","review-preview-scroll","review-preview-status","review-evidence-editor","review-evidence-legend","review-risk-legend","review-region-list"]){
        const node=dom.make("div");node.className=cls;visual.append(node);
      }
      container.append(visual);
    }
    for(const key of Object.keys(copied)){
      const input=dom.make("input");
      input.dataset.evidencePath=key;
      input.value=sourceDraft[key]||"";
      input.addEventListener("input",()=>{sourceDraft[key]=input.value||null;});
      container.append(input);
    }
    dom.root.append(container);
  }
  const window={
    BillyReview:{render:renderOriginal,setReviewDraftField(path,value){if(!Object.hasOwn(sourceDraft,path))return false;sourceDraft[path]=value;return true;}},
    BillyQuickVerifyCrop:{
      validRegion:item=>item?.page===1&&Array.isArray(item?.box_2d),
      create:()=>({
        show(region,slot){
          cropped.push(region?.field_path||null);
          slot.replaceChildren(dom.make("canvas"));
        },
        cancel(){cropped.push("cancelled");},
        dispose(){disposals.push("disposed");}
      })
    },
    ...(options.desktopGeometry?{innerWidth:1440,innerHeight:900}:{}),
    addEventListener(type,cb){if(options.desktopGeometry)options.desktopGeometry.listeners[type]=cb;},dispatchEvent(){}
  };
  class Event{
    constructor(type,opts={}){this.type=type;this.bubbles=!!opts.bubbles;}
  }
  class FormData {set(){}}
  vm.runInNewContext(ramp,{window,document:dom.document,structuredClone,Event,console,AbortController,FormData,fetch:options.fetch});
  const result={
    document_type:"invoice",invoice:copied,
    regions:[rawRegion("invoice_number","ambiguous"),rawRegion("grand_total","slight_uncertainty")],
    validation_warnings:[],translation:null,
    ...(options.reviewPlan?{review_verification:{date_paths:["issue_date"],entity_paths:[]},extraction_id:"test"}:{})
  };
  if(options.operational)Object.assign(result,{hq_intake:true,extraction_id:"test",classification:{profile:"handling_invoice",expense_category:"handling"},
    operational_shadow:{mode:"assisted",version:"0.3",status:"strong_candidate",prefill:true,proposal_token:"test-token",candidates:[
      {scope:"turnaround",selectable:true,context:{aircraft_registration:"YR-TST",flight_number:"TST101",flight_numbers:["TST101"],mission_numbers:["M1"],airport_icao:"LOWW",route:[]}},
      {scope:"leg",selectable:true,context:{aircraft_registration:"YR-TST",flight_number:"TST102",flight_numbers:["TST102"],mission_numbers:["M2"],airport_icao:"LOWW",route:[]}}
    ]}});
  if(options.attachedPayment){
    Object.assign(result,{hq_intake:true,extraction_id:"receipt",parent_document_id:"invoice",classification:{profile:"payment_slip",expense_category:"handling"},
      normalized_data:{issues:[{field_path:"issue_date"},{field_path:"payment_date"}]},
      related_group:{parent_approved:true,ready:true,children:[{id:"receipt",candidate:options.conflict?"conflict":"needs_review",payment:{profile:"payment_slip",card_last4:"1234",amount:119,currency:"EUR",issue_date:null},invoice:{issue_date:"2026-12-02",registration:"YR-ABC",flight:"TEST123"}}]}});
  }
  if(options.reviewPlan){result.regions.push(rawRegion("issue_date","slight_uncertainty"));result.validation_warnings.push("Needs verification: issue_date is awaiting independent review-time verification; confirm the source if needed.");}
  window.BillyReview.render(result,"https://example.supabase.co/functions/v1/billy-vision",
    async()=>({}),{name:"scan.jpg",type:"image/jpeg"});
  const find=cls=>dom.root.querySelector("."+cls);
  const segment=path=>dom.root.querySelectorAll(".ramp-segment")
    .find(x=>x.dataset.fieldPath===path);
  return {window,dom,find,segment,cropped,disposals,sourceDraft,result};
}

test("Correct confirms original reading and opens the next unresolved field automatically",()=>{
  const {window,find,segment,cropped,dom}=simulate();
  assert.equal(find("ramp-field-detail").hidden,true);
  assert.equal(window.BillyReview.canApprove(),false);
  segment("invoice_number").click();
  assert.equal(find("ramp-field-title").textContent,"Invoice number");
  assert.equal(find("ramp-current-value").textContent,"INV-42");
  assert.equal(find("ramp-field-input").hidden,true);
  assert.equal(find("ramp-confirm").textContent,"Correct");
  assert.equal(find("ramp-edit").textContent,"Edit");
  assert.equal(cropped[0],"invoice_number");
  assert.equal(find("ramp-source-crop").children[0].tagName,"CANVAS");
  find("ramp-confirm").click();
  assert.equal(find("ramp-field-title").textContent,"Grand total");
  assert.equal(find("ramp-current-value").textContent,"119.00");
  assert.equal(cropped[1],"grand_total");
  assert.equal(segment("invoice_number").className.includes("ramp-blue"),true);
  assert.deepEqual([...window.BillyReview.rampAudit().manual_confirmations],["invoice_number"]);
  assert.equal(window.BillyReview.canApprove(),false);
  // The last confirmation enables approval without an AI recheck.
  find("ramp-confirm").click();
  assert.equal(find("ramp-field-detail").hidden,true);
  assert.equal(find("ramp-feedback").textContent,"Ready for approval");
  assert.equal(find("ramp-primary").hidden,false);
  assert.equal(dom.focus().textContent,"Approve & continue");
  assert.equal(segment("grand_total").className.includes("ramp-blue"),true);
  assert.equal(window.BillyReview.canApprove(),true);
});

test("Edit opens only on demand, saves the corrected field, then goes to next item",()=>{
  const {window,find,segment,sourceDraft}=simulate();
  segment("invoice_number").click();
  find("ramp-edit").click();
  assert.equal(find("ramp-field-input").hidden,false);
  assert.equal(find("ramp-current-value").hidden,true);
  assert.equal(find("ramp-confirm").textContent,"Save correction");
  find("ramp-field-input").value="INV-49";
  find("ramp-confirm").click();
  assert.equal(sourceDraft.invoice_number,"INV-49");
  assert.equal(find("ramp-field-title").textContent,"Grand total");
  assert.equal(segment("invoice_number").className.includes("ramp-blue"),true);
  assert.equal(window.BillyReview.rampAudit().final_approval_gate,"not_passed");
});

test("Missing values cannot be confirmed blindly; absence is retained as human review",()=>{
  const {window,find,segment,dom}=simulate();
  segment("grand_total").click();
  find("ramp-inspect-original").click();
  assert.equal(find("ramp-evidence").hidden,false);
  find("ramp-close").click();
  assert.equal(find("ramp-field-detail").hidden,true);
  segment("invoice_number").click();
  find("ramp-not-present").click();
  assert.deepEqual([...window.BillyReview.rampAudit().not_on_document],["invoice_number"]);
  assert.equal(segment("invoice_number").className.includes("ramp-blue"),true);
  assert.equal(find("ramp-field-title").textContent,"Grand total");
  assert.equal(window.BillyReview.canApprove(),false);
  assert.notEqual(dom.focus().textContent,"Approve & continue");
});

test("New document disposes the previous cropper; source fallback stays available",()=>{
  const {window,find,result,cropped,disposals}=simulate();
  const fallback={...result,regions:[]};
  window.BillyReview.render(fallback,"https://example.supabase.co/functions/v1/billy-vision",
    async()=>({}),{name:"another.jpg",type:"image/jpeg"});
  assert.equal(disposals.length,1);
  const segment=window.BillyReview.rampAudit();
  assert.equal(segment.manual_confirmations.length,0);
  assert.ok(cropped.length===0||cropped.every(x=>typeof x==="string"));
  assert.match(css,/\.ramp-source-crop\{/);
  assert.match(css,/\.ramp-current-value\{/);
  assert.match(css,/\.ramp-minor-actions\{/);
  assert.match(css,/\.ramp-field-detail \.ramp-detail-actions\{display:flex;flex-direction:row/);
});

test("QuickVerify draws a real bounded image crop and revokes the temporary file URL",async()=>{
  const drawCalls=[],revoked=[],slots=[],window={};
  let sourceDecoded=0;
  const document={
    createElement(tag){
      const n={
        tagName:tag.toUpperCase(),children:[],attrs:{},
        setAttribute(key,value){this.attrs[key]=value;},
        replaceChildren(...children){this.children=children;},
        append(child){this.children.push(child);}
      };
      if(tag==="canvas"){
        n.getContext=()=>({drawImage(...args){drawCalls.push(args);}});
      }
      return n;
    }
  };
  class Image{
    constructor(){this.naturalWidth=2000;this.naturalHeight=3000;}
    set src(value){this.url=value;}
    decode(){sourceDecoded++;return Promise.resolve();}
  }
  const URL={
    createObjectURL(){return "blob:quickverify-source";},
    revokeObjectURL(value){revoked.push(value);}
  };
  vm.runInNewContext(crop,{window,document,Image,URL,console});
  const viewer=window.BillyQuickVerifyCrop.create({type:"image/jpeg",name:"document.jpg"});
  const slot={children:[],replaceChildren(...children){this.children=children;slots.push(children);},append(...parts){this.children.push(...parts);}};
  await viewer.show({page:1,box_2d:[260,400,325,515]},slot);
  assert.equal(sourceDecoded,1);
  assert.equal(slot.children[0].tagName,"CANVAS");
  assert.equal(slot.children[0].attrs.role,"img");
  assert.match(slot.children[0].attrs["aria-label"],/AI-estimated location/);
  assert.equal(drawCalls.length,1);
  const args=drawCalls[0];
  assert.ok(args[1]>0&&args[2]>0&&args[3]>0&&args[4]>0);
  assert.ok(args[1]+args[3]<=2000);
  assert.ok(args[2]+args[4]<=3000);
  assert.ok(slot.children[0].width<=960&&slot.children[0].height<=420);
  await viewer.show({page:1,box_2d:[300,300,360,450]},slot);
  assert.equal(sourceDecoded,1); // Same file decoded just once.
  assert.equal(drawCalls.length,2);
  viewer.dispose();
  assert.deepEqual(revoked,["blob:quickverify-source"]);
  assert.ok(slots.length>=2);
});

test("Missing evidence doesn't invent an image, and stale crop results are ignored",async()=>{
  let resolveDecode;
  const window={};
  const document={
    createElement(tag){
      const n={
        tagName:tag.toUpperCase(),children:[],textContent:"",
        replaceChildren(...parts){this.children=parts;},
        setAttribute(){},
      };
      if(tag==="canvas")n.getContext=()=>({drawImage(){}});
      return n;
    }
  };
  class Image{
    constructor(){this.naturalWidth=1200;this.naturalHeight=1800;}
    set src(value){}
    decode(){return new Promise(resolve=>{resolveDecode=resolve;});}
  }
  const URL={createObjectURL:()=>"blob:stale",revokeObjectURL(){}};
  vm.runInNewContext(crop,{window,document,Image,URL,console});
  const viewer=window.BillyQuickVerifyCrop.create({type:"image/jpeg",name:"source.jpg"});
  const slot={children:[],replaceChildren(...parts){this.children=parts;},append(...parts){this.children.push(...parts);}};
  await viewer.show(null,slot);
  assert.match(slot.children[0].textContent,/Source crop unavailable/);
  const pending=viewer.show({page:1,box_2d:[200,200,250,300]},slot);
  viewer.cancel();
  resolveDecode();
  await pending;
  // Cancel must not allow a delayed crop to overwrite the current UI.
  assert.equal(slot.children[0].tagName,"P");
  assert.match(slot.children[0].textContent,/Preparing source crop/);
  viewer.dispose();
});

test("Missing field is a minimal two-choice decision, without fake source crops or giant placeholder",()=>{
  const {window,find,segment,cropped,sourceDraft}=simulate({missing:"grand_total"});
  segment("grand_total").click();
  assert.match(find("ramp-field-detail").className,/ramp-missing/);
  assert.equal(find("ramp-field-title").textContent,"Grand total · Missing");
  assert.equal(find("ramp-confirm").textContent,"Enter value");
  assert.equal(find("ramp-confirm").disabled,false);
  assert.equal(find("ramp-edit").textContent,"Not on document");
  assert.equal(find("ramp-source-crop").hidden,true);
  assert.equal(find("ramp-source-crop").children.length,0);
  assert.equal(find("ramp-source-caption").hidden,true);
  assert.equal(find("ramp-current-value").hidden,true);
  assert.equal(find("ramp-value-caption").hidden,true);
  assert.equal(find("ramp-reason").hidden,true);
  assert.equal(find("ramp-not-present").hidden,true);
  assert.equal(find("ramp-inspect-original").textContent,"View document");
  assert.ok(!cropped.includes("grand_total"));
  find("ramp-confirm").click();
  assert.equal(find("ramp-field-input").hidden,false);
  assert.equal(find("ramp-confirm").textContent,"Save value");
  assert.equal(find("ramp-edit").textContent,"Cancel edit");
  find("ramp-field-input").value="200.00";
  find("ramp-confirm").click();
  assert.equal(sourceDraft.grand_total,"200.00");
  assert.equal(segment("grand_total").className.includes("ramp-blue"),true);
  assert.equal(find("ramp-field-title").textContent,"Invoice number");
  assert.equal(window.BillyReview.canApprove(),false);
});

test("Missing field Not on document skips editing and continues to next highlighted field",()=>{
  const {window,find,segment,sourceDraft}=simulate({missing:"invoice_number"});
  segment("invoice_number").click();
  assert.equal(find("ramp-edit").textContent,"Not on document");
  find("ramp-edit").click();
  assert.equal(sourceDraft.invoice_number,null);
  assert.deepEqual([...window.BillyReview.rampAudit().not_on_document],["invoice_number"]);
  assert.equal(segment("invoice_number").className.includes("ramp-blue"),true);
  assert.equal(find("ramp-field-title").textContent,"Grand total");
  assert.equal(window.BillyReview.canApprove(),false);
});

test("Returning to a regular field restores the full QuickVerify controls and source crop",()=>{
  const {find,segment,cropped}=simulate({missing:"grand_total"});
  segment("grand_total").click();
  assert.equal(find("ramp-source-crop").hidden,true);
  segment("invoice_number").click();
  assert.equal(find("ramp-field-detail").className,"ramp-field-detail");
  assert.equal(find("ramp-source-crop").hidden,false);
  assert.equal(find("ramp-reason").hidden,false);
  assert.equal(find("ramp-confirm").textContent,"Correct");
  assert.equal(find("ramp-edit").textContent,"Edit");
  assert.equal(find("ramp-not-present").hidden,false);
  assert.equal(find("ramp-inspect-original").textContent,"View full document");
  assert.ok(cropped.includes("invoice_number"));
  assert.match(css,/\.ramp-source-crop\[hidden\]/);
  assert.match(css,/\.ramp-field-detail\.ramp-missing/);
});

test("Confidence v1 logs initial risk and final operator action without document text",()=>{
  const {window,find,segment}=simulate();
  const initial=window.BillyReview.rampAudit().confidence_engine;
  assert.equal(initial.version,"1.0");
  const invoice=initial.field_reviews.find(x=>x.field_path==="invoice_number");
  assert.equal(invoice.initial_level,"red");
  assert.equal(invoice.initial_signal,"source_ambiguous");
  assert.equal(invoice.action,"unreviewed");
  segment("invoice_number").click();
  find("ramp-confirm").click();
  const after=window.BillyReview.rampAudit().confidence_engine;
  const confirmed=after.field_reviews.find(x=>x.field_path==="invoice_number");
  assert.equal(confirmed.initial_level,"red");
  assert.equal(confirmed.final_level,"blue");
  assert.equal(confirmed.action,"confirmed");
  assert.equal(JSON.stringify(after).includes("INV-42"),false);
  assert.equal(JSON.stringify(after).includes("119.00"),false);
});

test("Deferred matching date clears an untouched flag while human review can proceed",async()=>{
  let respond;
  const pending=new Promise(resolve=>{respond=resolve;});
  const h=simulate({reviewPlan:true,fetch:()=>pending});
  assert.match(h.segment("issue_date").className,/ramp-pending/);
  assert.equal(h.find("ramp-verification-progress").hidden,false);
  assert.match(h.segment("invoice_number").className,/ramp-red/);
  // A separate unresolved field remains fully operable during the request.
  h.segment("invoice_number").click();h.find("ramp-confirm").click();
  assert.match(h.segment("invoice_number").className,/ramp-blue/);
  respond({ok:true,json:async()=>({status:"complete",confirmed_paths:["issue_date"],date_suggestions:[],external_checks:{checks:[]}})});
  await new Promise(resolve=>setImmediate(resolve));
  // The flow may automatically focus the next unresolved date. In that case
  // it deliberately preserves the human's active editor rather than repaint it.
  if(h.find("ramp-field-title").textContent.startsWith("Issue date"))assert.match(h.segment("issue_date").className,/ramp-yellow/);
  else assert.match(h.segment("issue_date").className,/ramp-green/);
  assert.equal(h.sourceDraft.issue_date,"09.11.2026");
});
test("A late conflicting reread never overwrites an operator-confirmed date",async()=>{
  let respond;
  const pending=new Promise(resolve=>{respond=resolve;});
  const h=simulate({reviewPlan:true,fetch:()=>pending});
  h.segment("issue_date").click();h.find("ramp-confirm").click();
  assert.match(h.segment("issue_date").className,/ramp-blue/);
  respond({ok:true,json:async()=>({status:"complete",confirmed_paths:[],date_suggestions:[{field_path:"issue_date",verified_date:"09.11.2020"}],external_checks:{checks:[]}})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(h.segment("issue_date").className,/ramp-blue/);
  assert.equal(h.sourceDraft.issue_date,"09.11.2026");
});
test("Matching reread automatically clears an unopened date without a second UI interaction",async()=>{
  const h=simulate({reviewPlan:true,fetch:async()=>({ok:true,json:async()=>({status:"complete",confirmed_paths:["issue_date"],date_suggestions:[],external_checks:{checks:[]}})})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(h.segment("issue_date").className,/ramp-green/);
  assert.equal(h.sourceDraft.issue_date,"09.11.2026");
});

test("Deferred failure restores the original risk and hides the indeterminate progress line",async()=>{
  const h=simulate({reviewPlan:true,fetch:async()=>({ok:false,json:async()=>({status:"unavailable"})})});
  assert.match(h.segment("issue_date").className,/ramp-pending/);
  assert.equal(h.find("ramp-verification-progress").hidden,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(h.segment("issue_date").className,/ramp-yellow/);
  assert.equal(h.find("ramp-verification-progress").hidden,true);
});


test("Attachment header follows the current receipt draft rather than the stale extraction snapshot",()=>{
  const {find,segment,sourceDraft,result,window}=simulate({attachedPayment:true});
  assert.match(find("ramp-attachment-context").textContent,/Card •••• 1234/);
  assert.equal(find("ramp-attachment-status").textContent,"Payment date needs confirmation");
  segment("card_last4").click();
  find("ramp-edit").click();
  find("ramp-field-input").value="5678";
  find("ramp-confirm").click();
  assert.equal(sourceDraft.card_last4,"5678");
  assert.match(find("ramp-attachment-context").textContent,/Card •••• 5678/);
  assert.equal(result.invoice.card_last4,"1234");
  assert.equal(result.related_group.children[0].payment.card_last4,"1234");
  for(const path of ["issue_date","payment_date"]){
    segment(path).click();
    find("ramp-edit").click();
    find("ramp-field-input").value="2026-12-02";
    find("ramp-confirm").click();
  }
  assert.equal(sourceDraft.issue_date,"2026-12-02");
  assert.equal(sourceDraft.payment_date,"2026-12-02");
  assert.equal(find("ramp-attachment-status").textContent,"Date confirmed · pending approval");
  assert.ok(window.BillyReview.rampAudit().manual_confirmations.includes("card_last4"));
});
test("Editing a receipt does not turn a server payment conflict into a confirmed match",()=>{
  const {find,segment}=simulate({attachedPayment:true,conflict:true});
  segment("card_last4").click();
  find("ramp-edit").click();
  find("ramp-field-input").value="5678";
  find("ramp-confirm").click();
  assert.equal(find("ramp-attachment-status").textContent,"Payment conflict · edits pending approval");
});

test("Original drawer starts collapsed, toggles without resetting the active Jar editor",()=>{
  const {window,find,segment,sourceDraft}=simulate();
  const handle=find("ramp-source-handle"),evidence=find("ramp-evidence");
  assert.equal(evidence.hidden,true);
  assert.equal(handle.attrs["aria-expanded"],"false");
  assert.ok(find("ramp-review-workspace").contains(handle));
  assert.ok(!find("ramp-field-detail").contains(handle));
  assert.equal(find("ramp-field-detail").hidden,true);
  segment("invoice_number").click();
  assert.equal(find("ramp-field-detail").hidden,false);
  find("ramp-edit").click();
  find("ramp-field-input").value="INV-88";
  handle.click();
  assert.equal(evidence.hidden,false);
  assert.equal(handle.attrs["aria-expanded"],"true");
  assert.equal(find("ramp-field-input").value,"INV-88");
  handle.click();
  assert.equal(evidence.hidden,true);
  assert.equal(find("ramp-field-input").value,"INV-88");
  find("ramp-confirm").click();
  assert.equal(sourceDraft.invoice_number,"INV-88");
  assert.deepEqual([...window.BillyReview.rampAudit().manual_confirmations],["invoice_number"]);
});
test("Original drawer supports horizontal drag and suppresses duplicate click",()=>{
  const {find,segment}=simulate();
  const handle=find("ramp-source-handle"),evidence=find("ramp-evidence");
  segment("invoice_number").click();
  const pointer=(type,x,y=10)=>handle.dispatchEvent({type,pointerId:1,button:0,clientX:x,clientY:y,preventDefault(){}});
  pointer("pointerdown",20);pointer("pointerup",90);
  assert.equal(evidence.hidden,false);
  handle.dispatchEvent({type:"click",detail:1});
  assert.equal(evidence.hidden,false);
  pointer("pointerdown",90);pointer("pointerup",20);
  assert.equal(evidence.hidden,true);
  handle.dispatchEvent({type:"click",detail:1});
  assert.equal(evidence.hidden,true);
  pointer("pointerdown",20);pointer("pointerup",22);
  handle.click();
  assert.equal(evidence.hidden,false);
});

test("Original drawer uses a clean viewer, preserves evidence and toggles zoom and highlights",()=>{
  const {find,dom,segment}=simulate({originalViewer:true});
  segment("invoice_number").click();
  const handle=find("ramp-source-handle"),visual=find("review-visual");
  assert.equal(visual.dataset.viewer,"compact");
  assert.equal(visual.dataset.highlights,"false");
  assert.equal(visual.dataset.zoom,"fit");
  assert.equal(find("ramp-viewer-diagnostics").tagName,"DETAILS");
  assert.ok(find("ramp-viewer-diagnostics").contains(find("review-region-list")));
  assert.equal(find("ramp-viewer-diagnostics").open,false);
  for(const cls of ["review-visual-heading","review-evidence-legend","review-risk-legend","ramp-viewer-note"])
    assert.equal(find(cls),null,cls+" must not duplicate the Jar disclaimer");
  assert.ok(find("ramp-viewer-toolbar").contains(find("review-evidence-pages")));
  assert.ok(visual.contains(find("review-evidence-editor")));
  handle.click();
  const [zoom,highlights]=dom.root.querySelectorAll(".ramp-viewer-control");
  highlights.click();
  assert.equal(visual.dataset.highlights,"true");
  assert.equal(highlights.attrs["aria-pressed"],"true");
  zoom.click();
  assert.equal(visual.dataset.zoom,"enlarged");
  assert.equal(zoom.textContent,"150%");
  handle.click();handle.click();
  assert.equal(visual.dataset.highlights,"true");
  zoom.click();highlights.click();
  assert.equal(visual.dataset.zoom,"fit");
  assert.equal(visual.dataset.highlights,"false");
});

test("Original control is available without a selected field and stays open when field closes",()=>{
  const {find,segment}=simulate();
  const detail=find("ramp-field-detail"),handle=find("ramp-source-handle"),evidence=find("ramp-evidence");
  assert.equal(detail.hidden,true);
  assert.ok(!detail.contains(handle));
  assert.equal(handle.children.length,1);
  handle.click();
  assert.equal(evidence.hidden,false);
  segment("invoice_number").click();
  assert.equal(detail.hidden,false);
  find("ramp-close").click();
  assert.equal(detail.hidden,true);
  assert.equal(evidence.hidden,false);
  assert.equal(handle.attrs["aria-expanded"],"true");
  handle.click();
  assert.equal(evidence.hidden,true);
});

test("Desktop original arrow keeps one viewport anchor through split, field selection and resize",()=>{
  const geometry={bounds:{top:100,bottom:400,left:250},rail:{width:520,right:630},listeners:{}};
  const {find,segment}=simulate({desktopGeometry:geometry});
  const handle=find("ramp-source-handle");
  const check=(left)=>{
    assert.equal(handle.dataset.gutter,"true");
    assert.equal(handle.dataset.inView,"true");
    assert.equal(handle.style.left,left+"px");
    assert.equal(handle.style.top,undefined,"vertical anchor is exclusively viewport CSS");
  };
  check(220);
  geometry.bounds={top:100,bottom:850,left:30};
  handle.click();check(640);
  segment("invoice_number").click();
  geometry.bounds={top:100,bottom:780,left:30};
  geometry.listeners.resize();check(640);
  find("ramp-close").click();
  geometry.listeners.scroll();check(640);
  geometry.bounds={top:100,bottom:350,left:250};
  handle.click();check(220);
});

test("Jar Lid always contains four icon fields, and a missing date is stored as operational context only",()=>{
  const {window,find,sourceDraft,segment}=simulate({lid:true});
  const lid=find("ramp-lid");
  assert.deepEqual(lid.children.map(x=>x.dataset.lidField),["aircraft_registration","flight_number","document_date","grand_total"]);
  assert.ok(lid.children[2].className.includes("ramp-yellow"));
  assert.equal(segment("issue_date"),undefined);
  const input=find("ramp-field-input");
  lid.children[2].click();
  assert.equal(input.type,"date");
  input.value="2026-02-30";find("ramp-confirm").click();
  assert.equal(window.BillyReview.rampAudit().organization_document_date,undefined);
  input.value="2026-12-08";find("ramp-confirm").click();
  assert.equal(window.BillyReview.rampAudit().organization_document_date,"2026-12-08");
  assert.equal(sourceDraft.issue_date,null);
  assert.ok(find("ramp-lid").children[2].className.includes("ramp-lid-neutral"));
  assert.equal(find("ramp-lid").children[2].children[1].textContent,"2026-12-08");
  assert.ok(!window.BillyReview.rampAudit().manual_confirmations.includes("document_date"));
});
test("Jar Lid edits missing aircraft in the same approval draft without inventing an AI extraction",()=>{
  const {window,find,sourceDraft,result}=simulate({lid:true});
  find("ramp-lid").children[0].click();
  find("ramp-confirm").click();
  find("ramp-field-input").value="YR-DSR";
  find("ramp-confirm").click();
  assert.equal(sourceDraft.aircraft_registration,"YR-DSR");
  assert.equal(result.invoice.aircraft_registration,null);
  assert.ok(window.BillyReview.rampAudit().manual_confirmations.includes("aircraft_registration"));
  assert.ok(find("ramp-lid").children[0].className.includes("ramp-lid-neutral"));
});
test("Jar Lid uses the same reviewed grand total and never maintains a second amount",()=>{
  const {find,sourceDraft}=simulate({lid:true});
  find("ramp-lid").children[3].click();
  find("ramp-edit").click();find("ramp-field-input").value="42.00";
  find("ramp-confirm").click();
  assert.equal(sourceDraft.grand_total,"42.00");
  assert.equal(find("ramp-lid").children[3].children[1].textContent,"42.00 USD");
  assert.ok(find("ramp-lid").children[3].className.includes("ramp-lid-neutral"));
});

function assistButton(dom,label){return dom.root.querySelectorAll(".ramp-assist-button").find(x=>x.textContent===label);}
function lidField(dom,path){return dom.root.querySelectorAll(".ramp-lid-field").find(x=>x.dataset.lidField===path);}
test("Registry flight and airport render in normal tiles and editors, acceptance preserves source draft",()=>{
  const {window,find,segment,dom,sourceDraft}=simulate({operational:true});
  assert.equal(lidField(dom,"flight_number").children[1].textContent,"TST101");
  assert.match(lidField(dom,"flight_number").className,/registry-suggested/);
  assert.equal(window.BillyReview.rampAudit().operational_decision,null);
  lidField(dom,"flight_number").click();
  assert.equal(find("ramp-current-value").textContent,"TST101");
  assert.equal(find("ramp-field-input").value,"TST101");
  assert.match(find("ramp-value-caption").textContent,/REGISTRY/);
  find("ramp-confirm").click();
  assert.match(lidField(dom,"flight_number").className,/registry-confirmed/);
  assert.equal(window.BillyReview.rampAudit().operational_decision.candidate_index,0);
  lidField(dom,"flight_number").click();
  assert.equal(find("ramp-current-value").textContent,"TST101");
  assert.match(find("ramp-value-caption").textContent,/CONFIRMED/);
  segment("airport_icao").click();
  assert.equal(find("ramp-current-value").textContent,"LOWW");
  assert.equal(sourceDraft.flight_number,null);assert.equal(sourceDraft.airport_icao,null);
  assert.equal(window.BillyReview.rampAudit().manual_confirmations.length,0);
});
test("Clear and alternative correction replace only the operational overlay",()=>{
  const {window,dom,sourceDraft}=simulate({operational:true});
  assistButton(dom,"Accept suggestion").click();
  assistButton(dom,"Clear selection").click();
  assert.equal(lidField(dom,"flight_number").children[1].textContent,"—");
  assert.equal(window.BillyReview.rampAudit().operational_decision,null);
  assistButton(dom,"Correct").click();
  const select=dom.root.querySelector(".ramp-assist-select");select.value="1";select.dispatchEvent({type:"change"});
  assistButton(dom,"Confirm correction").click();
  assert.equal(lidField(dom,"flight_number").children[1].textContent,"TST102");
  assert.equal(window.BillyReview.rampAudit().operational_decision.action,"correct");
  assert.equal(sourceDraft.flight_number,null);
});
test("Changing genuine source evidence invalidates the accepted proposal and removes inferred values",()=>{
  const {window,dom,find,sourceDraft}=simulate({operational:true});
  assistButton(dom,"Accept suggestion").click();
  lidField(dom,"aircraft_registration").click();
  find("ramp-edit").click();find("ramp-field-input").value="YR-NEW";find("ramp-confirm").click();
  assert.equal(sourceDraft.aircraft_registration,"YR-NEW");
  assert.equal(window.BillyReview.rampAudit().operational_decision,null);
  assert.equal(lidField(dom,"flight_number").children[1].textContent,"—");
  assert.match(find("ramp-assist-status").textContent,/evidence changed/);
});
test("Reject removes overlay and never submits source fields",async()=>{
  let requests=[];
  const {window,dom,sourceDraft,find}=simulate({operational:true,fetch:async(url,params)=>{requests.push([url,JSON.parse(params.body)]);return {ok:true,json:async()=>({saved:true})};}});
  assistButton(dom,"Accept suggestion").click();
  assert.equal(requests.length,0);
  assistButton(dom,"Reject").click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);assert.match(requests[0][0],/flight-assist-reject$/);
  assert.equal(sourceDraft.flight_number,null);
  assert.equal(window.BillyReview.rampAudit().operational_decision,null);
  assert.equal(lidField(dom,"flight_number").children[1].textContent,"—");
  assert.match(find("ramp-assist-status").textContent,/rejected/);
});
test("Source readings take precedence over a registry overlay",()=>{
  const {dom,sourceDraft}=simulate({operational:true,operationalSource:{flight_number:"TST101",airport_icao:"LOWW"}});
  assistButton(dom,"Accept suggestion").click();
  assert.doesNotMatch(lidField(dom,"flight_number").className,/registry/);
  assert.equal(sourceDraft.flight_number,"TST101");assert.equal(sourceDraft.airport_icao,"LOWW");
});
