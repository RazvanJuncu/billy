const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const html=read("site/index.html");
const css=read("site/ramp-review.css");
const ramp=read("site/ramp-review.js");
const review=read("site/vision-review.js");
const backend=read("supabase/functions/billy-vision/index.ts");
const sw=read("site/sw.js");
test("Ramp UI scripts and reverse verifier are valid JavaScript",()=>{
  assert.doesNotThrow(()=>new vm.Script(ramp,{filename:"ramp-review.js"}));
  assert.doesNotThrow(()=>new vm.Script(read("supabase/functions/billy-vision/airport-intelligence.js")+backend.replace('import "./airport-intelligence.js";',""),{filename:"billy-vision/index.ts"}));
  assert.match(html,/ramp-review\.css\?v=/);
  assert.match(html,/ramp-review\.js\?v=/);
  assert.ok(html.indexOf("vision-review.js")<html.indexOf("ramp-review.js"));
  assert.ok(html.indexOf("ramp-review.js")<html.indexOf("app.js"));
  assert.match(sw,/"\.\/ramp-review\.js"/);
  assert.match(sw,/"\.\/ramp-review\.css"/);
});
test("Segmented color indicators are unlabeled visually yet accessible to screen readers",()=>{
  assert.match(ramp,/ramp-jar/);
  assert.match(ramp,/ramp-segment ramp-/);
  assert.match(ramp,/setAttribute\("aria-label",labelFor\(/);
  assert.match(ramp,/create\("span","ramp-segment-number"/);
  assert.match(css,/\.ramp-green\{background:#57b885/);
  assert.match(css,/\.ramp-yellow\{background:#ebc66a/);
  assert.match(css,/\.ramp-red\{background:#e67872/);
  assert.match(ramp,/No value extracted\. Verify the source/);
});
test("Only selected fields open for confirmation and original evidence is initially hidden",()=>{
  assert.match(ramp,/advanced\.hidden=true/);
  assert.match(ramp,/evidence\.hidden=true/);
  assert.match(ramp,/ramp-field-detail/);
  assert.match(ramp,/detail\.hidden=true/);
  assert.match(ramp,/fieldConfirm\.addEventListener\("click"/);
  assert.match(ramp,/fieldInput\.focus/);
  assert.match(ramp,/Show original document and colored regions/);
  assert.match(ramp,/evidence\.hidden=!sourceOpen/);
  assert.match(ramp,/setSourceOpen\(!sourceOpen\)/);
});
test("Operator review never calls Gemini again to verify human corrections",()=>{
  assert.doesNotMatch(ramp,/\/api\/vision\/recheck|Recheck with AI|recheckWithAI|checkedRevision/);
  assert.match(ramp,/const readyToApprove=\(\)=>!busy&&!operationalSaving&&allResolved\(\)/);
  assert.match(ramp,/state\.set\(path,\{level:"blue",reason:changed\?/);
  assert.match(ramp,/const finish=create\("button","ramp-primary","Approve & continue"\)/);
  assert.match(ramp,/ai_recheck_count:0/);
  assert.match(backend,/verification_policy:"operator_final_no_ai_recheck"/);
  assert.match(backend,/function approvedFieldProvenance\(/);
  assert.match(backend,/const warnings=validate\(checked,data\.document_type,approvalRegions/);
});
test("Approve and upload remain gated; no ramp UI writes to company Excel",()=>{
  assert.match(review,/BillyReview\?\.canApprove/);
  assert.match(ramp,/window\.BillyReview\.canApprove=readyToApprove/);
  assert.match(ramp,/readyToApprove\(\)/);
  assert.match(ramp,/oldButton\.click\(\)/);
  assert.match(ramp,/rampAudit/);
  assert.match(review,/ramp_review:window\.BillyReview\?\.rampAudit/);
  assert.match(css,/\.ramp-primary\[hidden\]\{display:none!important\}/);
  assert.doesNotMatch(ramp,/\/api\/vision\/approve|excel\.com|xlsx/i);
});

test("Absent-field button clears the value, skips AI lookup and retains human audit",()=>{
  assert.match(ramp,/create\("button","ramp-not-present","Not on document"\)/);
  assert.match(ramp,/fieldNotPresent\.addEventListener\("click"/);
  assert.match(ramp,/saveValue\(path,null\)/);
  assert.match(ramp,/notOnDocument\.add\(path\)/);
  assert.match(ramp,/notOnDocument\.delete\(path\)/);
  assert.match(ramp,/notOnDocument\.has\(field_path\)/);
  assert.match(ramp,/not_on_document:\[\.\.\.notOnDocument\]/);
  assert.match(ramp,/finish\.hidden=!readyToApprove\(\)/);
  assert.match(css,/\.ramp-not-present\{/);
  assert.match(review,/not_on_document:window\.BillyReview\?\.rampAudit/);
  assert.match(backend,/function checkedAbsentPaths\(/);
  assert.match(backend,/skipped_not_on_document:absentPaths/);
  assert.match(backend,/not_on_document:absentPaths/);
});

test("Operator verification turns the field blue and retains evidence provenance",()=>{
  assert.match(css,/\.ramp-blue\{background:#72aff4!important\}/);
  assert.match(ramp,/state\.set\(path,\{level:"blue",reason:"Operator confirmed absent/);
  assert.match(ramp,/state\.set\(path,\{level:"blue",reason:changed\?/);
  assert.match(ramp,/humanReviewed\.add\(path\)/);
  assert.match(ramp,/const readyToApprove=\(\)=>!busy&&!operationalSaving&&allResolved\(\)/);
  assert.match(ramp,/entry\.level==="green"\|\|entry\.level==="blue"/);
  assert.match(backend,/source:userActed\?"operator_verified":"ai_extracted"/);
  assert.match(backend,/field_provenance:provenance/);
  assert.doesNotMatch(ramp,/recheck\.focus\(\)|recheck\.hidden/);
});
test("Gemini-only review does not run a second browser OCR model",()=>{
  assert.doesNotMatch(html,/desktop-trocr/i);
  assert.doesNotMatch(ramp,/TrOCR|BillyDesktopTrOCR|compareLocalOCR|showLocalReading|handwriting_disagreement/);
  assert.doesNotMatch(backend,/billy_intelligence_examples|lookupIssueMemory|approvedIdenticalSource/);
  assert.match(ramp,/state=new Map\(paths.map/);
});
test("A missing fuel unit must not mark known meter readings as critical",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testClassify=classification;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const context={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,context);
  const classify=context.window.__testClassify;
  assert.equal(typeof classify,"function");
  const doc={meter_start:"71058",meter_finish:"71072",delivered_quantity:"14",
    quantity_unit:null,aircraft_registration:"1719P",fueler_name:"EB"};
  const clear=field_path=>({field_path,visual_clarity:"clear",alternate_readings:[]});
  const unitWarning=["Fuel quantity unit missing or unreadable."];
  assert.equal(classify("meter_start",doc,"fuel_release",[clear("meter_start")],unitWarning).level,"green");
  assert.equal(classify("meter_finish",doc,"fuel_release",[clear("meter_finish")],unitWarning).level,"green");
  assert.equal(classify("delivered_quantity",doc,"fuel_release",[clear("delivered_quantity")],unitWarning).level,"green");
  const absent=classify("quantity_unit",doc,"fuel_release",[],unitWarning);
  assert.equal(absent.level,"yellow");
  assert.match(absent.reason,/Not on document/);
  const meterWarnings=[...unitWarning,"Meter arithmetic matches (14), but verify both original meter readings visually. Arithmetic is not proof of OCR accuracy."];
  assert.equal(classify("meter_start",doc,"fuel_release",[clear("meter_start")],meterWarnings).level,"green");
  assert.notEqual(classify("meter_start",doc,"fuel_release",[clear("meter_start")],meterWarnings).level,"red");
});

test("Competing readings override Gemini's own visually clear classification",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testClassify=classification;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,ctx);
  const classify=ctx.window.__testClassify;
  const doc={aircraft_registration:"1719P",meter_start:"71058",release_number:"M 04569",
    fueler_name:"EB"};
  const region=(field_path,alternates,visual_clarity="clear")=>
    ({field_path,visual_clarity,alternate_readings:alternates});
  assert.equal(classify("aircraft_registration",doc,"fuel_release",[
    region("aircraft_registration",["17191"])
  ],[]).level,"yellow");
  assert.equal(classify("meter_start",doc,"fuel_release",[
    region("meter_start",["71053"])
  ],[]).level,"yellow");
  // A number printed with an optional one-letter prefix is not a competing digit reading.
  assert.equal(classify("release_number",doc,"fuel_release",[
    region("release_number",["04569"])
  ],[]).level,"green");
  assert.equal(classify("fueler_name",doc,"fuel_release",[
    region("fueler_name",["EO","EF"],"ambiguous")
  ],[]).level,"red");
});


test("Human checks remain audit metadata; no training consent or document memory",()=>{
  assert.match(ramp,/manual_confirmations:\[\.\.\.humanReviewed\]/);
  assert.match(ramp,/ambiguity_acknowledgements:\[\]/);
  assert.match(backend,/manual_confirmations:confirmationClaims/);
  assert.doesNotMatch(backend,/intelligence_opt_in|billy_intelligence_examples/);
});

test("Only Gemini source evidence and business rules classify fields",()=>{
  assert.match(ramp,/function classification\(path,doc,type,regions,warnings/);
  assert.match(ramp,/alternate_readings/);
  assert.match(ramp,/Meter mismatch/);
  assert.doesNotMatch(ramp,/compareLocalOCR|TrOCR read:|localStatus/);
});

test("Confidence Engine v1 ignores positive meter equality but retains real risks",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testClassify=classification;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,ctx);
  const classify=ctx.window.__testClassify;
  const doc={meter_start:"71058",meter_finish:"71072",delivered_quantity:"14",
    quantity_unit:"L",aircraft_registration:"1719P",fueler_name:"EB"};
  const region=(field_path,visual_clarity="clear",alternate_readings=[])=>
    ({field_path,visual_clarity,alternate_readings,visual_reason:"Original evidence"});
  const consistent=["Meter arithmetic matches (14), but verify both original meter readings visually. Arithmetic is not proof of OCR accuracy."];
  for(const field of ["meter_start","meter_finish","delivered_quantity"]){
    const result=classify(field,doc,"fuel_release",[region(field)],consistent);
    assert.equal(result.level,"green");
    assert.equal(result.signal,"no_flag");
  }
  assert.equal(classify("meter_start",doc,"fuel_release",
    [region("meter_start","slight_uncertainty")],consistent).level,"yellow");
  assert.equal(classify("meter_start",doc,"fuel_release",[],consistent).level,"yellow");
  assert.equal(classify("meter_start",doc,"fuel_release",
    [region("meter_start","clear",["71053"])],consistent).signal,"competing_reading");
  assert.equal(classify("meter_start",doc,"fuel_release",
    [region("meter_start","clear")],
    ["Meter mismatch: finish minus start is 14 but delivered quantity is 15."]).level,"red");
  assert.equal(classify("delivered_quantity",{...doc,delivered_quantity:null},"fuel_release",
    [],consistent).level,"red");
  assert.equal(classify("meter_start",{...doc,meter_start:"12.5"},"fuel_release",
    [region("meter_start","clear",["125"])],[]).level,"yellow");
  assert.match(ramp,/initialState=new Map/);
  assert.match(ramp,/confidence_engine:\{/);
  assert.match(ramp,/ai_assessment_not_a_calibrated_confidence:true/);
});

test("Machine translation alone never turns an otherwise valid field yellow",()=>{
  assert.doesNotMatch(ramp,/translation_needs_review/);
  assert.match(ramp,/originalSourceText\?\?value/);
  assert.match(ramp,/translated\?\.source_text/);
  assert.match(ramp,/translatedPaths\.get\(path\)/);
  assert.match(ramp,/pair\.source_text/);
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testClassify=classification;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,ctx);
  const classify=ctx.window.__testClassify;
  const doc={lines:[{description:"Travel fare"}]};
  const clear=[{field_path:"lines[0].description",visual_clarity:"clear",
    alternate_readings:[],visual_reason:"Printed words are clear"}];
  assert.equal(classify("lines[0].description",doc,"invoice",clear,[],"taxi_receipt","Tarif de călătorie").level,"green");
  const genuineAlternative=[{...clear[0],alternate_readings:["Tarif de călătorie redus"]}];
  assert.equal(classify("lines[0].description",doc,"invoice",genuineAlternative,[],"taxi_receipt","Tarif de călătorie").level,"yellow");
  const unreadable=[{...clear[0],visual_clarity:"ambiguous"}];
  assert.equal(classify("lines[0].description",doc,"invoice",unreadable,[],"taxi_receipt","Tarif de călătorie").level,"red");
});

test("External entity double-check is autonomous, evidence-only, and confined to public labels",()=>{
  const backend=read("supabase/functions/billy-vision/index.ts");
  const start=backend.indexOf("const PUBLIC_ENTITY_FIELDS=");
  const end=backend.indexOf("function safeFileName(name)",start);
  assert.ok(start>=0&&end>start);
  const section=backend.slice(start,end);
  assert.match(section,/tools:\[\{google_search:\{\}\}\]/);
  assert.match(section,/MAX_AUTO_ENTITY_LOOKUPS=2/);
  assert.match(section,/observed_text/);
  assert.doesNotMatch(section,/inline_data|base64Document/);
  assert.doesNotMatch(backend,/api\/vision\/verify-entity/);
  const persistence=backend.slice(backend.indexOf("const recordPayload={"),backend.indexOf("if(reprocessCapture){",backend.indexOf("const recordPayload={")));
  assert.match(persistence,/review_metadata:\{classification,extraction_profile_version:/);
  assert.match(persistence,/external_checks:externalChecks/);
  assert.match(persistence,/card_intelligence:\{version:"1\.1",last4_status:cardEvidenceStatus\(fields,regions\)\}/);
  assert.match(persistence,/normalization:\{version:NORMALIZATION_VERSION,extracted:normalized,\.\.\.\(postalContext\?\{postal_date_context:postalContext\}:\{\}\)\}/);
  assert.match(backend,/const result=await autoVerifyEntities\(fields,regions,identityHints\)/);
  assert.match(ramp,/result\.external_checks\?\.checks/);
  assert.match(ramp,/external_identity_needs_confirmation/);
  assert.match(ramp,/entry\.level="yellow"/);
  assert.match(ramp,/Entity identity needs double-check/);
  assert.match(ramp,/Possible public match/);
  assert.match(ramp,/widget\.setAttribute\("sandbox"/);
  assert.doesNotMatch(ramp,/doubleCheck\.addEventListener/);
  assert.doesNotMatch(ramp,/saveValue\(path,\s*publicCheck\.suggested_name/);
});


test("Mathematical promotion is silent, yellow-only, and reversible after an edit",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__promote=applyMathematicalPromotion;window.__invalidate=invalidateMathematicalPromotions;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};vm.runInNewContext(injected,ctx);
  const p=ctx.window.__promote,restore=ctx.window.__invalidate;
  const yellow={level:"yellow",signal:"source_slight_uncertainty",reason:"Original uncertainty"};
  assert.equal(p(yellow,true,null,null).level,"green");
  assert.equal(p({...yellow,level:"red"},true,null,null).level,"red");
  assert.equal(p(yellow,true,{code:"ambiguous"},null).level,"yellow");
  assert.equal(p(yellow,false,null,null).level,"yellow");
  assert.equal(p({...yellow,signal:"competing_reading"},true,null,null).level,"yellow");
  const state=new Map([["vat_total",p(yellow,true,null,null)],["subtotal",{level:"blue"}]]);
  restore(state,new Map([["vat_total",yellow]]));
  assert.equal(state.get("vat_total").level,"yellow");
  assert.equal(state.get("subtotal").level,"blue");
  assert.match(ramp,/invalidateMathematicalPromotions\(state,originalDecisions\)/);
});

test("review-time verification never overwrites human input and does not gate manual approval",()=>{
  assert.match(ramp,/void verifyWhileReviewing\(\)/);
  assert.match(ramp,/touched\.has\(p\)\|\|humanReviewed\.has\(p\)\|\|documentEdited\|\|selected===p/);
  assert.match(ramp,/reviewActive=false;controller\?\.abort\(\)/);
  assert.match(ramp,/approvalStarted\|\|!root\.contains\(compact\)/);
  assert.match(ramp,/const readyToApprove=\(\)=>!busy&&!operationalSaving&&allResolved\(\)/);
  assert.match(ramp,/verifiedDuringReview\.clear\(\)/);
});


test("Fuel review isolates exact warning paths and accepts nonblocking reference context",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testClassify=classification;\n  window.__warningTargets=warningTargetsField;\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,ctx);
  const classify=ctx.window.__testClassify;
  const doc={quantity_unit:"Litres",reported_quantity:"1226",reported_quantity_unit:"kg",reported_quantity_temperature:"15° C",fuel_density:"0,813"};
  const regions=[{field_path:"reported_quantity",visual_clarity:"clear",alternate_readings:[]},
    {field_path:"fuel_density",visual_clarity:"clear",alternate_readings:[]},
    {field_path:"reported_quantity_unit",visual_clarity:"slight_uncertainty",alternate_readings:[]}];
  const warnings=["Needs verification: reported_quantity_unit has slight uncertainty source evidence (Cursive abbreviation)."];
  for(const path of ["quantity_unit","reported_quantity","reported_quantity_temperature","fuel_density"])
    assert.equal(classify(path,doc,"fuel_release",regions,warnings).level,"green",path);
  assert.equal(classify("reported_quantity_unit",doc,"fuel_release",regions,warnings).level,"yellow");
  assert.equal(classify("reported_quantity_temperature",doc,"fuel_release",[{field_path:"reported_quantity_temperature",visual_clarity:"ambiguous",alternate_readings:[]}],[]).level,"red");
  assert.equal(classify("fuel_density",doc,"fuel_release",[],[]).level,"yellow");
  assert.equal(ctx.window.__warningTargets("Cross-check discrepancy: reported_quantity_unit, fuel_density — fuel volume density mass; verify the original.","reported_quantity"),false);
  assert.equal(ctx.window.__warningTargets("Cross-check discrepancy: reported_quantity_unit, fuel_density — fuel volume density mass; verify the original.","fuel_density"),true);
  assert.equal(ctx.window.__warningTargets("Needs verification: lines[0].quantity has slight uncertainty source evidence.","lines[0].quantity"),true);
  assert.equal(ctx.window.__warningTargets("Needs verification: lines[10].quantity has slight uncertainty source evidence.","lines[0].quantity"),false);
  assert.match(ramp,/normalizedData\.issues\.filter\(issue=>issue\.requires_review!==false\)/);
});

test("Date editor supports explicit typed dates and optional native calendar, and guards existing date removal",()=>{
  assert.match(ramp,/fieldInput.type=native\?"date":"text"/);
  assert.match(ramp,/dateEditorMode\(true,isoDate\(raw\)/);
  assert.match(ramp,/Select a valid calendar date before confirming/);
  assert.match(ramp,/Only mark it absent if no date actually appears/);
  assert.match(ramp,/same_day_fuel_date_order/);
  assert.match(backend,/fuelSameDayDate\(fields.delivery_date,regions,scanDay\)/);
  assert.match(backend,/fuelSameDayDate\(dayProof.original,source.regions_data\|\|\[\],dayProof.reference_day\)/);
});

test("Payment slip review includes extracted details without forcing an optional reference",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testPayment={fieldsFor,classification};\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const context={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,context);
  const {fieldsFor,classification}=context.window.__testPayment;
  const doc={supplier_name:"Example",issue_date:"03/04/26",currency:"EUR",grand_total:"8.20",payment_method:"CARD",card_brand:"Visa",card_last4:"1234",transaction_time:"09:03:11",authorization_code:"001234",merchant_city:"Example City",merchant_postcode:"12345",transaction_reference:null,lines:[]};
  const paths=fieldsFor(doc,"invoice","payment_slip");
  assert.equal(paths.length,11);
  for(const key of ["transaction_time","authorization_code","merchant_city","merchant_postcode"])assert.ok(paths.includes(key),key);
  assert.ok(!paths.includes("transaction_reference"));
  assert.ok(!paths.includes("transaction_status"));
  const debit={...doc,transaction_type:"DÉBIT"};
  assert.ok(fieldsFor(debit,"invoice","payment_slip").includes("transaction_type"));
  assert.equal(classification("transaction_type",debit,"invoice",[],[],"payment_slip").level,"green");
  assert.doesNotMatch(review,/\["invoice_number","Transaction reference"\]/);
});

test("Independent completeness audit handles expense and fuel profiles without overwriting values or trusting unlabelled identifiers",()=>{
  const schema=backend.slice(backend.indexOf("const BASE_INVOICE_FIELDS"),backend.indexOf("const MIME"));
  const regions=backend.slice(backend.indexOf("const editPath ="),backend.indexOf("function parseAmount"));
  const helpers=backend.slice(backend.indexOf("const COMPLETENESS_PROFILE_FIELDS"),backend.indexOf("async function recheckMissingFields"));
  const audit={};
  const fiscalHelpers=backend.slice(backend.indexOf("function fiscalNoteValue("),backend.indexOf("function italianDomesticVatChecksum("));
  vm.runInNewContext(schema+"\n"+regions+"\n"+fiscalHelpers+"\n"+helpers+"\nthis.targets=completenessTargets;this.merge=mergeCompletenessReadings;",audit);
  const doc={supplier_name:"Example",grand_total:"8.20",currency:"EUR",issue_date:"03/04/26",authorization_code:"654321"};
  const evidence=[];
  const row={field_path:"transaction_reference",value:"021 003 000921",transcription:"021 003 000921",role:"context_candidate",page:1,box_2d:[100,100,150,300],script_type:"printed"};
  const targets=audit.targets(doc,"invoice","payment_slip");
  assert.ok(targets.includes("transaction_reference"));
  assert.equal(audit.merge(doc,evidence,"invoice","payment_slip",targets,[row]).length,0);
  assert.equal(doc.transaction_reference,undefined);
  assert.equal(audit.merge(doc,evidence,"invoice","payment_slip",targets,[{...row,role:"labelled",transcription:"Transaction ref: "+row.value}]).length,1);
  assert.equal(doc.transaction_reference,row.value);
  assert.equal(evidence[0].visual_clarity,"slight_uncertainty");
  assert.equal(audit.merge(doc,evidence,"invoice","payment_slip",targets,[{...row,value:"777 888 999",transcription:"777 888 999"}]).length,0);
  assert.equal(audit.merge({},[],"invoice","payment_slip",["transaction_reference"],[{...row,value:"4111 1111 1111 1111",transcription:"4111 1111 1111 1111"}]).length,0);
  assert.equal(audit.merge({},[],"invoice","payment_slip",["transaction_reference"],[{...row,value:"021 003 000921",transcription:"No AUTO: 021 003 000921"}]).length,0);
  assert.equal(audit.merge({},[],"invoice","generic_invoice",["invoice_number"],[{...row,field_path:"invoice_number"}]).length,0);
  assert.equal(audit.merge({},[],"invoice","payment_slip",["transaction_reference"],[{...row,box_2d:[0,0,0,0]}]).length,0);
  assert.ok(audit.targets({supplier_name:"Example"},"invoice","handling_invoice").includes("invoice_number"));
  const receipt={issue_date:"02/12/2026",notes:["Document heading: BON FISCAL","Fiscal heading visibility: clear"]};
  assert.ok(!audit.targets(receipt,"invoice","crew_expense_receipt").includes("service_date"));
  assert.ok(audit.targets({...receipt,notes:[]},"invoice","crew_expense_receipt").includes("service_date"));
  assert.ok(audit.targets({supplier_name:"Example"},"fuel_release","fuel_release").includes("delivery_date"));
  const fuel={supplier_tax_id:"RO 13069275",airport:"BBU"};
  const fuelTargets=["fuel_service_operator_tax_id","delivery_document_issuer_tax_id","delivery_station_code"];
  const recovery=(field_path,value,transcription)=>({...row,field_path,value,transcription,role:"labelled"});
  assert.equal(audit.merge(fuel,[],"fuel_release","fuel_release",fuelTargets,[
    recovery(fuelTargets[0],"RO 13069275","CUI/CIF: RO 13069275"),
    recovery(fuelTargets[1],"RO 13069275","RO 13069275"),
    recovery(fuelTargets[2],"BBU","Airport: BBU")
  ]).length,0);
  assert.equal(audit.merge(fuel,[],"fuel_release","fuel_release",fuelTargets,[
    recovery(fuelTargets[0],"RO 12345678","Into-plane service operator VAT: RO 12345678"),
    recovery(fuelTargets[2],"LHR2","Station code: LHR2")
  ]).length,2);
  assert.equal(fuel.fuel_service_operator_tax_id,"RO 12345678");
  assert.equal(fuel.delivery_station_code,"LHR2");
});
test("Calendar confirmation uses the normalized suggestion only for the unchanged source reading",()=>{
  const a=ramp.indexOf("    const isFuelDate=path");
  const b=ramp.indexOf("    const dateEditorMode=",a);
  const doc={issue_date:"03/04/26"};
  const context={type:"invoice",profile:"payment_slip",doc,valueAt:(d,p)=>d[p],
    normalizationIssues:[{field_path:"issue_date"}],
    normalizedData:{fields:{issue_date:{raw:"03/04/26",suggested_value:"2026-04-03"}}}};
  vm.runInNewContext(ramp.slice(a,b)+"\nthis.suggestion=suggestedCalendarDate;this.entry=calendarEntry;",context);
  assert.equal(context.suggestion("issue_date"),"2026-04-03");
  doc.issue_date="04/04/26";
  assert.equal(context.suggestion("issue_date"),"");
  assert.equal(context.entry("02.12.2026"),"2026-12-02");
  assert.equal(context.entry("2.12.2026"),"2026-12-02");
  assert.equal(context.entry("2026-12-02"),"2026-12-02");
  assert.equal(context.entry("2024-02-29"),"2024-02-29");
  for(const invalid of ["02/12/2026","31.02.2026","2026-02-29","2026-13-01","02.12.26",""])assert.equal(context.entry(invalid),"",invalid);
  assert.match(ramp,/const entered=editMode\?fieldInput\.value\.trim\(\):suggestedCalendarDate\(path\)/);
  assert.match(ramp,/const value=editMode&&isCalendarDate\(path\)\?calendarEntry\(entered\):entered/);
  assert.match(ramp,/if\(fieldInput.type==="date"\)dateEditorMode\(false,""\)/);
});

test("Accounting category can be reviewed without changing the extraction profile",()=>{
  const a=backend.indexOf("function reviewedCategoryMetadata(");
  const b=backend.indexOf("async function approve(",a);
  const ctx={};
  const categories=backend.match(/const CATEGORIES = \[[^\n]+\];/)[0];
  vm.runInNewContext(categories+"\n"+backend.slice(a,b)+"\nthis.review=reviewedCategoryMetadata;",ctx);
  const source={document_type:"invoice",review_metadata:{classification:{profile:"payment_slip",expense_category:"hotel"}}};
  const result=ctx.review(source,"city_tax");
  assert.equal(result.classification.profile,"payment_slip");
  assert.equal(result.classification.expense_category,"city_tax");
  assert.equal(result.category_review.suggested_category,"hotel");
  assert.equal(source.review_metadata.classification.expense_category,"hotel");
  assert.equal(ctx.review(source,"unknown").classification.expense_category,"unknown");
  assert.throws(()=>ctx.review(source,"not_a_category"));
  assert.throws(()=>ctx.review({...source,document_type:"fuel_release"},"city_tax"));
  assert.match(ramp,/profile==="payment_slip"\?"":suggestedCategory/);
  assert.match(ramp,/!categoryAllowed\|\|!!reviewedCategory/);
  assert.match(review,/reviewed_category:window\.BillyReview/);
});


test("Attached payment reviews keep a compact relationship summary and no independent expense category",()=>{
  const a=ramp.indexOf("    if(group){"),b=ramp.indexOf("    if(externalChecks.length)",a);
  assert.ok(a>=0&&b>a);
  const group=ramp.slice(a,b);
  assert.match(group,/ramp-attachment-header/);
  assert.match(group,/ramp-attachment-meta/);
  assert.match(group,/Payment date needs confirmation/);
  assert.doesNotMatch(group,/ramp-heading|p\.authorization_code|p\.transaction_reference|p\.vendor/);
  assert.match(ramp,/const attachedPayment=profile==="payment_slip"&&!!result\.parent_document_id/);
  assert.match(ramp,/const categoryAllowed=[^;]+&&!attachedPayment/);
  assert.match(ramp,/readyToApprove=\(\)=>!busy&&!operationalSaving&&allResolved\(\)&&!groupBlocked/);
  assert.match(ramp,/Approve and archive the parent first/);
});

test("Attachment and category surfaces use fills instead of decorative outlines",()=>{
  for(const name of ["ramp-attachment-row","ramp-category-row","ramp-category-select"]){
    const rule=css.match(new RegExp("\\."+name+"\\{([^}]+)\\}"));
    assert.ok(rule,name);
    assert.match(rule[1],/border:0(?:;|$)/);
  }
  assert.match(css,/\.ramp-category-select:focus-visible\{outline:/);
});

test("Source-only printed labels are audit evidence, never mandatory fuel readings",()=>{
  const injected=ramp.replace("  function mount(result,endpoint,getHeaders,sourceFile){",
    "  window.__testSourcePolicy={fieldsFor,classification,sourceMetadataOnly,sourceMetadataWarning};\n  function mount(result,endpoint,getHeaders,sourceFile){");
  const ctx={window:{BillyReview:{render:()=>{}}}};
  vm.runInNewContext(injected,ctx);
  const {fieldsFor,classification,sourceMetadataOnly,sourceMetadataWarning}=ctx.window.__testSourcePolicy;
  const doc={delivered_volume_basis:"Menge Abg. Temp.",delivered_quantity:"2005",quantity_unit:"L",reported_quantity:"2024",reported_quantity_temperature:"15 C",fuel_temperature:"4.9 C"};
  const paths=fieldsFor(doc,"fuel_release","fuel_release");
  assert.ok(!paths.includes("delivered_volume_basis"));
  for(const key of ["delivered_quantity","quantity_unit","reported_quantity","reported_quantity_temperature","fuel_temperature","airport"])assert.ok(paths.includes(key),key);
  for(const quality of ["slight uncertainty","ambiguous","unreadable","unassessed"]){
    const warning="Needs verification: delivered_volume_basis has "+quality+" source evidence (Obscured label).";
    assert.equal(sourceMetadataWarning("fuel_release","delivered_volume_basis",warning),true);
    assert.equal(sourceMetadataWarning("fuel_release","delivered_quantity",warning),false);
  }
  assert.equal(sourceMetadataOnly("fuel_release","meter_identifier"),false);
  assert.equal(sourceMetadataOnly("fuel_release","reported_quantity_unit"),false);
  assert.equal(sourceMetadataWarning("fuel_release","delivered_volume_basis","Cross-check discrepancy: delivered_volume_basis — conflicting volume semantics."),false);
  assert.equal(classification("delivered_quantity",doc,"fuel_release",[{field_path:"delivered_quantity",visual_clarity:"ambiguous",alternate_readings:[]}],[]).level,"red");
  assert.equal(classification("reported_quantity_temperature",doc,"fuel_release",[{field_path:"reported_quantity_temperature",visual_clarity:"slight_uncertainty",alternate_readings:[]}],[]).level,"yellow");
  assert.match(review,/Source transcription uncertain · not required for approval/);
});


test("Both consecutive POS date confirmations update the submitted draft even without a hidden form control",()=>{
  // Exercise the real click handler, real compact save path, and real
  // approval-draft setter. Only DOM controls/next-field navigation are stubbed.
  const source={issue_date:"02/12/2026",payment_date:"02/12/2026",grand_total:"1691.07",lines:[]};
  const vctx={window:{},document:{querySelector:()=>null}};
  const reviewSource=review.replace("window.BillyReview={render,",
    "window.__draftTest={load:(value)=>{draft=value;documentType='invoice';approved=false;},read:()=>draft,fields:()=>paymentEvidenceFields};\nwindow.BillyReview={render,");
  vm.runInNewContext(reviewSource,vctx);
  const api=vctx.window.BillyReview;
  vctx.window.__draftTest.load({...source});
  assert.ok(vctx.window.__draftTest.fields().some(([key])=>key==="payment_date"));
  const doc={...source},humanReviewed=new Set(),state=new Map([
    ["issue_date",{level:"yellow"}],["payment_date",{level:"yellow"}]
  ]);
  const input={value:"2026-12-02",type:"date",focus(){}},firstHidden={value:source.issue_date};
  const reason={hidden:true,textContent:""},advanced=[];
  const ctx={window:{BillyReview:api},doc,type:"invoice",profile:"payment_slip",
    normalizationIssues:[{field_path:"issue_date"},{field_path:"payment_date"}],normalizedData:{fields:{}},
    valueAt:(d,p)=>d[p],substantive:v=>v!==null&&v!==undefined&&String(v).trim()!=="",
    selected:"issue_date",editMode:true,fieldInput:input,reason,feedback:{},inferred:()=>null,
    fleetAssessment:null,humanReviewed,state,localInput:p=>p==="issue_date"?firstHidden:null,
    markChanged:(p,v)=>{doc[p]=v;humanReviewed.delete(p);},nextAttention:p=>{advanced.push(p);},
    fieldConfirm:{addEventListener:(event,fn)=>{ctx.confirm=fn;}},
    setEditMode:()=>{throw Error("unexpected edit reset");},dateEditorMode:()=>{throw Error("unexpected date fallback");}};
  const dateStart=ramp.indexOf("    const isFuelDate=path");
  const dateEnd=ramp.indexOf("    const dateEditorMode=",dateStart);
  const saveStart=ramp.indexOf("    const saveValue=");
  const saveEnd=ramp.indexOf("    const syncFromEvidence=",saveStart);
  const confirmStart=ramp.indexOf('    fieldConfirm.addEventListener("click",');
  const confirmEnd=ramp.indexOf('    finish.addEventListener("click",',confirmStart);
  vm.runInNewContext(ramp.slice(dateStart,dateEnd)+ramp.slice(saveStart,saveEnd)+ramp.slice(confirmStart,confirmEnd),ctx);
  ctx.confirm();
  assert.equal(firstHidden.value,"2026-12-02");
  assert.equal(state.get("issue_date").level,"blue");
  ctx.selected="payment_date";input.value="2026-12-02";
  ctx.confirm();
  assert.equal(state.get("payment_date").level,"blue");
  assert.deepEqual([...humanReviewed],["issue_date","payment_date"]);
  assert.deepEqual(advanced,["issue_date","payment_date"]);
  assert.equal(vctx.window.__draftTest.read().issue_date,"2026-12-02");
  assert.equal(vctx.window.__draftTest.read().payment_date,"2026-12-02");
  assert.equal(vctx.window.__draftTest.read().grand_total,"1691.07");
  assert.equal(api.setReviewDraftField("__proto__","bad"),false);
  assert.equal(api.setReviewDraftField("lines[9].description","bad"),false);
  // Failure must not falsely confirm the field or advance review.
  ctx.selected="payment_date";input.value="2026-12-03";
  ctx.window.BillyReview={setReviewDraftField:()=>false};
  humanReviewed.delete("payment_date");state.set("payment_date",{level:"yellow"});
  ctx.confirm();
  assert.equal(state.get("payment_date").level,"yellow");
  assert.equal(advanced.length,2);
  assert.match(reason.textContent,/Unable to save/);
});

 test("HQ relationship summaries expose suggested family dates without resolving them",()=>{
  assert.match(ramp,/Confirm payment date · /);
  assert.match(ramp,/p\.suggested_date/);
  assert.match(ramp,/estimate\.date_suggestions\.service_date\|\|estimate\.date_suggestions\.issue_date/);
  assert.match(ramp,/before reconciliation; not a separate expense/);
 });

test("Operational summaries preserve uncertainty and keep full explanations collapsed",()=>{
 const start=ramp.indexOf("  function operationalCheckSummary("),end=ramp.indexOf("  const invoiceFields=",start);
 const summarize=vm.runInNewContext(ramp.slice(start,end)+"\n;operationalCheckSummary");
 const a={clock:"09:51",zone:"UTC",localized:true},b={clock:"09:55",zone:null,localized:false};
 const arrival=summarize({id:"family_arrival_clock",invoice:a,estimate:b,difference_minutes:4,status:"advisory"});
 assert.equal(arrival.value,"09:51 / 09:55 · Δ4 min");assert.equal(arrival.tone,"attention");
 const departure=summarize({id:"family_departure_clock",invoice:a,estimate:{...b,clock:a.clock},difference_minutes:0});
 assert.equal(departure.tone,"neutral");assert.match(departure.value,/Same clock/);
 assert.equal(summarize({id:"family_weight_missing_comparator"}).value,"Insufficient data");
 assert.equal(summarize({id:"unknown_check"}),null);
 assert.match(ramp,/create\("details","ramp-operational-details"\)/);
 assert.match(ramp,/explanations.append\(create\("p","",check.message\)\)/);
 assert.doesNotMatch(ramp,/row.append\(create\("p","ramp-attachment-context",check.message\)\)/);
 assert.match(css,/\.ramp-operational-line\{/);
});

test("Relationship cards are closed native disclosures in one shared list, retaining evidence and visible exceptions",()=>{
 const start=ramp.indexOf("    const attachmentRefresh=[];"),end=ramp.indexOf("    if(externalChecks.length)",start),group=ramp.slice(start,end);
 assert.equal((group.match(/create\("details","ramp-attachment-row ramp-relationship"\)/g)||[]).length,4);
 assert.equal((group.match(/create\("summary","ramp-attachment-header ramp-relationship-header"\)/g)||[]).length,4);
 assert.match(group,/ctx.append\(content\);relationships.append\(ctx\)/);
 assert.match(group,/content.hidden=edited/);
 assert.doesNotMatch(group,/\.open\s*=|setAttribute\("open"/);
 assert.match(group,/checks.filter\(c=>c.status==="advisory"\)/);
 assert.match(group,/checks.filter\(c=>c.status==="inconclusive"\)/);
 assert.match(group,/header.append\(statusBox\)/);
 assert.match(group,/row.append\(header,content\);relationships.append\(row\)/);
 assert.match(group,/if\(relationships.childElementCount\)compact.append\(relationships\)/);
 assert.match(css,/\.ramp-relationship-header:focus-visible\{/);
});


test("Collapsed source drawer does not consume Jar layout width or stretch the review card",()=>{
  assert.match(css,/\.ramp-source-handle\[data-gutter="true"\]\{position:fixed;/);
  assert.match(css,/\.result-body:has\(\.ramp-review-workspace\)\{flex:0 1 auto;min-height:0!important\}/);
  assert.doesNotMatch(css,/writing-mode:vertical/);
  assert.doesNotMatch(ramp,/ramp-source-label/);
  assert.match(ramp,/toggleEvidence\.setAttribute\("aria-label",label\)/);
});
test("Split review keeps the original centered and the Jar independently scrollable",()=>{
  assert.match(ramp,/workspace.append\(evidence,toggleEvidence,compact\)/);
  assert.match(ramp,/bounds=resultScroller\?\.getBoundingClientRect/);
  assert.match(ramp,/gutter=Boolean\(bounds&&viewport>=901\)/);
  assert.match(css,/\.ramp-source-handle\[data-gutter="true"\]\{position:fixed;top:50%;transform:translateY\(-50%\)/);
  assert.doesNotMatch(ramp,/toggleEvidence\.style\.top/);
  assert.match(css,/\.ramp-review-workspace\[data-source-open="true"\]>\.ramp-ui\{grid-column:3;grid-row:1/);
  assert.match(css,/\.ramp-review-workspace\[data-source-open="true"\]>\.ramp-evidence\{grid-column:1;grid-row:1/);
  assert.doesNotMatch(ramp,/detail.hidden=true;setSourceOpen\(false\)/);
  assert.match(css,/\.ramp-review-workspace\[data-source-open="true"\]\{display:grid;[^}]*height:100%/);
  assert.match(css,/\.ramp-review-workspace\[data-source-open="true"\]>\.ramp-ui\{[^}]*overflow-y:auto/);
  assert.match(css,/\.ramp-review-workspace\[data-source-open="true"\]>\.ramp-evidence\{[^}]*justify-content:safe center/);
  assert.match(css,/\.review-visual\[data-viewer="compact"\] \.review-preview-scroll\{[^}]*overflow:auto/);
  assert.match(css,/\[data-highlights="false"\] \.review-sheet-markers\{display:none\}/);
});
