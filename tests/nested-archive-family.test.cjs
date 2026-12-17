const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const index=read("site/documents-index.js");
const simple=read("site/simple.js");
const backend=read("supabase/functions/billy-vision/index.ts");
const transition=read("site/nested-transition.js");
const css=read("site/simple.css");
const ctx={window:{},Math,Map,Set,Date};
vm.runInNewContext(index,ctx);
const group=ctx.window.BillyDocumentsIndex.groupFamilies;
const node=(id,parent,metadata)=>({
  __billyRecordId:id,__billyParentId:parent,
  __billyDocument:{title:"Payment Slip",aircraft:"Unassigned",airport:"Unassigned",
    vendor:"Unassigned",service:"Unassigned",date:0,...metadata}
});
test("Parent and child become one family regardless of order, without duplicate standalone receipt",()=>{
  const parent=node("p1",null,{title:"Handling Invoice",airport:"LRBS",vendor:"Handler",service:"Handling",aircraft:"YR-DDN"});
  const slip=node("c1","p1",{title:"Payment Slip",airport:"Unassigned",vendor:"Bank",service:"Other"});
  const result=Array.from(group([slip,parent]));
  assert.equal(result.length,1);
  assert.equal(result[0].root,parent);
  assert.equal(result[0].children.length,1);
  assert.equal(result[0].children[0],slip);
  assert.equal(result[0].root.__billyDocument.airport,"LRBS");
  assert.equal(result[0].root.__billyDocument.vendor,"Handler");
  assert.equal(result[0].root.__billyDocument.service,"Handling");
  assert.equal(result[0].root.__billyDocument.aircraft,"YR-DDN");
  assert.match(index,/Category is defined by the parent, never by its payment evidence/);
  assert.match(index,/groupFamilies\(state\.records\)/);
  assert.match(index,/nodes\.some\(node=>/);
  assert.match(index,/family\.root\.__billyDocument\[groupKey\]/);
});
test("Reopening archive never duplicates a payment slip after stale and fresh rows overlap",()=>{
  const oldParent=node("parent",null,{title:"Handling Invoice"});
  const oldChild=node("slip","parent",{title:"Payment Slip"});
  const freshParent=node("parent",null,{title:"Handling Invoice"});
  const freshChild=node("slip","parent",{title:"Payment Slip"});
  const units=Array.from(group([oldParent,oldChild,freshParent,freshChild]));
  assert.equal(units.length,1);
  assert.equal(units[0].root,freshParent);
  assert.equal(units[0].children.length,1);
  assert.equal(units[0].children[0],freshChild);
  assert.ok(index.includes("state.records=[];"));
  assert.ok(index.includes("state.navigation=null;"));
  assert.ok(simple.includes("const renderVersion=++uploadedRenderVersion;"));
  assert.ok(simple.includes('renderVersion!==uploadedRenderVersion||body.dataset.billyScreen!=="uploaded"'));
});
test("Unrelated documents remain separate; a missing parent cannot appear as independent invoice",()=>{
  const unrelated=node("p2",null,{title:"Fuel Release"});
  const missing=node("c2","not-in-page",{title:"Payment Slip"});
  const units=Array.from(group([unrelated,missing]));
  assert.equal(units.length,2);
  assert.equal(units.find(u=>u.root===missing).missingParent,true);
  const summary=ctx.window.BillyDocumentsIndex.familySummary(units.find(u=>u.root===missing));
  assert.equal(summary.title,"Related document · parent unavailable");
  assert.equal(summary.subtitle,"1 related document");
  assert.match(index,/billy-family-header/);
});
test("Backend supplies only referenced parents when paginated child appears without parent",()=>{
  assert.match(backend,/const missing=\[\.\.\.new Set\(page\.flatMap\(record=>\[record\.parent_document_id,approvedEstimateAnchor\(record\)\]\)/);
  assert.ok(backend.includes('id:"in.("+missing.join(",")+")"'));
  assert.match(backend,/organization_id:"eq\."\+principal\.organization_id/);
  assert.match(backend,/parent_records:parents\.map\(visible\)/);
  assert.match(simple,/const extra=Array\.isArray\(result\.parent_records\)/);
  assert.match(simple,/record\.nested_parent=byId\.get\(record\.parent_document_id\)/);
});
test("Nested family shell matches standalone archive rows and preserves receipt semantics",()=>{
  assert.match(index,/Receipt:\[/);
  assert.match(index,/serviceIcon\(icon\)/);
  assert.match(index,/billy-doc-family-children/);
  assert.match(index,/billy-family-header/);
  assert.match(index,/billy-family-members/);
  assert.match(css,/\.billy-doc-family\{[^}]*background:#191b1d/);
  assert.match(css,/#simpleUploaded \.billy-doc-family\{[^}]*background:#191b1d!important/);
  assert.match(css,/body\[data-billy-screen="uploaded"\] \.simple-document-item\{[^}]*background:#191b1d!important/);
  assert.match(css,/#simpleUploaded \.billy-doc-family-parent,[\s\S]*?#simpleUploaded \.billy-doc-family \.simple-document-item:focus-visible\{\s*background:transparent!important/);
  assert.doesNotMatch(css,/#simpleUploaded \.billy-doc-family\{[^}]*background:#242629/);
  assert.doesNotMatch(css,/#simpleUploaded \.billy-doc-family \.simple-document-item:hover\{[^}]*background:#303337/);
  assert.match(css,/\.billy-doc-family-children\{/);
  assert.match(css,/\.billy-doc-nested-connector::after/);
  assert.match(read("site/document-preview.js"),/openParent\.addEventListener\("click",\(\)=>open\(parent\)\)/);
});
test("Nested archive and previews use one color, one line and borderless links",()=>{
  const preview=read("site/document-preview.js");
  assert.match(css,/#simpleUploaded \.billy-doc-family \.simple-document-item:hover/);
  assert.match(css,/#simpleUploaded \.billy-doc-nested-connector::after\{content:none!important/);
  assert.match(css,/\.billy-preview-nested-open::before\{[\s\S]*?content:none!important/);
  assert.match(css,/\.billy-preview-nested-open\{[\s\S]*?border:0!important/);
  assert.match(preview,/node\("h3","","Parent document"\)/);
  assert.match(preview,/node\("h3","","Attached documents"\)/);
  assert.doesNotMatch(preview,/"↳ Attached to "/);
  assert.match(preview,/documentLabel\(parent\)/);
});
test("After original archive, the approved mitosis replaces the old handoff UI",()=>{
  const html=read("site/index.html");
  const mitosis=read("site/nested-mitosis.js");
  assert.match(transition,/Preparing nested document/);
  assert.match(transition,/BillyMitosis\.mount\(visual,\{loop:true,duration:2800\}\)/);
  assert.match(transition,/motion\?\.destroy\?\.\(\)/);
  assert.doesNotMatch(transition,/Reading nested document|billy-nested-transition-parent|billy-nested-transition-path|billy-nested-transition-child/);
  assert.match(css,/\.billy-nested-transition-stage\{/);
  assert.match(css,/\.billy-nested-transition-visual \.billy-mitosis\{/);
  assert.doesNotMatch(css,/@keyframes billy-child-emerge|@keyframes billy-parent-exit|@keyframes billy-nested-path/);
  assert.match(mitosis,/window\.BillyMitosis=\{mount,geometryAt\}/);
  const flow=read("site/nested-documents.js");
  assert.match(flow,/window\.BillyNestedTransition\?\.play\?\.\(label\)/);
  assert.match(flow,/},150\)/);
  assert.match(flow,/window\.BillyNestedTransition\?\.reading\?\.\(\)/);
  assert.match(html,/nested-mitosis\.js\?v=0\.3\.0/);
  assert.match(html,/nested-mitosis\.css\?v=0\.3\.0/);
  assert.match(html,/nested-transition\.js\?v=1\.3\.0/);
  assert.match(read("site/sw.js"),/nested-mitosis\.js/);
  assert.match(read("site/sw.js"),/nested-mitosis\.css/);
});

test("Piggy marker only decorates duplicate root families and links to their original",()=>{
  const html=read("site/index.html");
  const preview=read("site/document-preview.js");
  assert.match(index,/function decorateDuplicate\(card,root\)/);
  assert.match(index,/!record\?\.is_duplicate\|\|!record\.duplicate_of\|\|record\.parent_document_id/);
  assert.match(index,/return decorateDuplicate\(root,root\)/);
  assert.match(index,/return decorateDuplicate\(shell,root\)/);
  assert.match(index,/piggy\.src="\.\/piggybank-mark\.svg"/);
  assert.match(index,/billy-duplicate-speech","Duplicate"/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-hint\{/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech::after\{/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech\{[^}]*border:0!important;[\s\S]*?background:var\(--billy-duplicate-tone\)/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-piggy\{[^}]*filter:grayscale\(1\) brightness\(\.413\)/);
  assert.doesNotMatch(css,/\.billy-duplicate-speech\{[^}]*#b88469/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-hint\{[\s\S]*?gap:10px/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech\{[^}]*color:#121416/);
  assert.match(css,/--billy-duplicate-tone:#656565/);
  assert.match(css,/pointer-events:none/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-wrap\{/);
  assert.match(html,/documents-index\.js\?v=2\.3\.11-flight-number-groups/);
  assert.match(html,/document-preview\.js\?v=1\.5\.11-document-date/);
  assert.match(preview,/Duplicate document/);
  assert.match(preview,/Open original/);
  assert.match(preview,/record\.duplicate_original_state==="approved"/);
  assert.match(preview,/assistant-source\?record_id=/);
  assert.match(read("site/sw.js"),/billydpi-orbit-v\d+-[a-z0-9-]+/);
});


test("Archive rows use full width without persistent delete buttons",()=>{
  assert.match(simple,/row\.append\(button\)/);
  assert.doesNotMatch(simple,/makeDeleteButton/);
  assert.match(index,/billy-selection-check/);
  assert.match(css,/\.billy-family-header\{[^}]*width:100%/);
  assert.match(css,/\.billy-selection-check\[hidden\]/);
  assert.match(simple,/record_id:record\.id/);
});

test("Duplicate speech sits above Piggy with a discreet tail",()=>{
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech\{[^}]*transform:translateY\(-13px\)/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech::after\{[^}]*left:-5px;bottom:1px;[^}]*width:13px;height:8px/);
  assert.match(css,/#simpleUploaded \.billy-duplicate-speech::after\{[^}]*clip-path:polygon\(100% 0,100% 75%,0 100%\)/);
  assert.match(css,/@media\(max-width:1250px\)\{[\s\S]*?#simpleUploaded \.billy-duplicate-speech\{[^}]*transform:translateY\(-6px\)/);
});


test("Financially linked payment evidence is displayed under its expense without changing stored physical parent",()=>{
  assert.match(index,/node\.__billyParentId=record\.parent_document_id\|\|record\.financial_parent_id\|\|null/);
  const expense=node("expense",null,{title:"Taxi receipt",service:"Taxi"});
  const payment=node("payment","expense",{title:"Payment slip"});
  const families=Array.from(group([payment,expense]));
  assert.equal(families.length,1);
  assert.equal(families[0].root,expense);
  assert.equal(families[0].children[0],payment);
  assert.match(backend,/financial_parent_id:financialParents\.get\(record\.id\)/);
  assert.match(backend,/state:"eq.active",or:"\(expense_document_id\.in\./);
  assert.match(backend,/p\?\.state!=="approved"\|\|e\?\.state!=="approved"/);
});

test("All families use a neutral non-record group header, with equal member rows",()=>{
  const api=ctx.window.BillyDocumentsIndex;
  const root=node("ticket-a",null,{title:"SBB · Airport · Town",service:"Public Transport"});
  root.__billyRecord={shared_payment_group:{expense_count:2,amount_minor:6800,currency:"CHF"}};
  const b=node("ticket-b","ticket-a"),p=node("pos","ticket-a");
  const shared=api.familySummary({root,children:[b,p],missingParent:false});
  assert.equal(shared.subtitle,"2 tickets · 1 shared payment");
  assert.equal(shared.amount,undefined);
  const plain=api.familySummary({root:{...root,__billyRecord:{}},children:[p],missingParent:false});
  assert.equal(plain.subtitle,"2 related documents");
  assert.equal(plain.amount,undefined);
  assert.match(index,/const members=\[root,\.\.\.children\]/);
  assert.match(index,/nested\.hidden=!open/);
  assert.match(css,/\.billy-family-members\[hidden\]\{display:none!important/);
  assert.match(index,/header\.addEventListener\("click",\(\)=>setExpanded\(nested\.hidden\)\)/);
});

test("Group headers have no exceptional totals or destructive selection actions",()=>{
  assert.doesNotMatch(index,/billy-family-total/);
  assert.match(css,/\.billy-family-header\{[^}]*width:100%/);
  assert.doesNotMatch(index,/header\.append\(.*simple-document-delete/);
  assert.match(index,/const chosen=selectionCandidates\(\)/);
});


test("Archive labels only confirmed unmatched approved payment slips",()=>{
  const awaiting=ctx.window.BillyDocumentsIndex.awaitingInvoice;
  const slip={state:"approved",payment_matching_state:"unmatched",review_metadata:{classification:{profile:"payment_slip"}}};
  assert.equal(awaiting(slip),true);
  for(const record of [{...slip,state:"extracted"},{...slip,payment_matching_state:undefined},{...slip,parent_document_id:"p"},{...slip,financial_parent_id:"p"},{...slip,financial_group_parent_id:"p"},{...slip,is_duplicate:true},{...slip,review_metadata:{classification:{profile:"handling_invoice"}}}])assert.equal(awaiting(record),false);
  assert.match(index,/const collection=collectionLabel\(record\)/);
  assert.match(index,/billy-doc-payment-warning",collection/);
  assert.match(backend,/if\(ids&&links\.length<501\)/);
  assert.match(backend,/checkedPaymentIds\.has\(record\.id\)&&!activePaymentIds\.has\(record\.id\)/);
  assert.match(backend,/payment_matching_state:"unmatched"/);
});

test("Archive displays explicit collection state on documents and family roots, not inferred requests",()=>{
  const label=ctx.window.BillyDocumentsIndex.collectionLabel;
  const release={state:"approved",invoice_collection_state:"unassessed",fiscal_assessment:{role:"delivery_evidence"}};
  assert.equal(label(release),"Awaiting invoice");
  assert.equal(label({...release,invoice_collection_state:"to_request"}),"Invoice to request");
  assert.equal(label({...release,invoice_collection_state:"requested"}),"Invoice requested");
  assert.equal(label({...release,invoice_collection_state:"received"}),"");
  assert.equal(label({...release,invoice_collection_state:undefined}),"");
  assert.equal(label({...release,is_duplicate:true}),"");
  assert.equal(label({...release,fiscal_assessment:{role:"unverified"}}),"");
  assert.equal(label({...release,fiscal_assessment:{role:"unverified",needs_verification:true}}),"Invoice verification needed");
  assert.equal(label({...release,fiscal_assessment:{role:"non_final"}}),"Awaiting invoice");
  assert.equal(label({...release,invoice_collection_state:"not_required",fiscal_assessment:{role:"unverified",needs_verification:true}}),"");
  assert.match(index,/collectionLabel\(root\.__billyRecord\)/);
});
