const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"..","supabase/functions/billy-vision/index.ts"),"utf8");
const ctx={cleanRegions:rows=>rows,editPath:()=>true};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.reconcile=reconcileFuelFlightReference;this.candidates=taxChecksumCandidates;this.assess=taxIdAssessment;this.suspicious=suspiciousTaxIds;this.suggest=taxIdReviewSuggestions;this.sameEntity=sameTaxEntityFields;",ctx);
vm.runInNewContext(edge.slice(edge.indexOf("function safeRecoveredText("),edge.indexOf("async function recheckMissingFields("))+"\nthis.merge=mergeCompletenessReadings;",ctx);
const clear=(field_path,transcription)=>({field_path,transcription,visual_clarity:"clear",alternate_readings:[]});
test("Completeness cannot reintroduce a previously classified fuel reference",()=>{
  const doc={flight_reference:"GAS WNT",aircraft_registration:"YR-WNT",flight_number:null};
  const r=[clear("flight_reference","GAS WNT")];
  const row={field_path:"flight_number",value:"GAS WNT",transcription:"GAS WNT",role:"labelled",page:1,box_2d:[1,2,3,4],script_type:"printed"};
  assert.equal(ctx.merge(doc,r,"fuel_release","fuel_release",["flight_number"],[row]).length,0);
  assert.equal(doc.flight_number,null);
  assert.equal(r.length,1);
  assert.equal(ctx.merge(doc,r,"fuel_release","fuel_release",["flight_number"],[{...row,value:"MYJ850",transcription:"MYJ850"}]).length,1);
  assert.equal(doc.flight_number,"MYJ850");
});
test("Final semantics remove duplicate uncertain evidence but retain conflicting or real flight identifiers",()=>{
  const doc={flight_reference:"GAS WNT",aircraft_registration:"YR-WNT",flight_number:"GAS WNT"};
  const r=[clear("flight_reference","GAS WNT"),{...clear("flight_number","GAS WNT"),visual_clarity:"slight_uncertainty"}];
  assert.equal(ctx.reconcile(doc,r).length,1);
  assert.equal(doc.flight_number,null);
  assert.equal(doc.flight_reference,"GAS WNT");
  assert.equal(r.length,1);
  for(const raw of ["MYJ850","GAS ABC"]){
    const conflict={...doc,flight_number:raw};
    assert.equal(ctx.reconcile(conflict,[clear("flight_number",raw),...r]).length,0);
    assert.equal(conflict.flight_number,raw);
  }
  const unverified={...doc,flight_number:"GAS WNT"};
  assert.equal(ctx.reconcile(unverified,[{...r[0],visual_clarity:"slight_uncertainty"}]).length,0);
});
test("Checksum hypotheses are bounded single-digit changes and do not rewrite raw VAT",()=>{
  const original="RO467608",choices=ctx.candidates(original);
  assert.ok(choices.includes("RO487608"));
  assert.ok(choices.length>1);
  for(const choice of choices){
    assert.equal(ctx.assess(choice).status,"checksum_valid");
    assert.equal([...choice].filter((c,i)=>c!==original[i]).length,1);
  }
  const doc={supplier_tax_id:original};
  const result=ctx.suggest(doc,ctx.suspicious(doc),[])[0];
  assert.equal(result.suggested_value,null);
  assert.ok(result.checksum_candidates.includes("RO487608"));
  assert.equal(doc.supplier_tax_id,original);
  assert.equal(ctx.candidates("RO487608").length,0);
  assert.equal(ctx.candidates("DE123456789").length,0);
});
test("Company corroboration is shared only for the same legal entity and observed identifier",()=>{
  const doc={fuel_service_operator:"OMV Petrom Aviation S.R.L.",delivery_document_issuer:"OMV PETROM AVIATION SRL",supplier_name:"OMV Petrom S.A.",fuel_service_operator_tax_id:"RO467608",delivery_document_issuer_tax_id:"RO 467608",supplier_tax_id:"RO467608"};
  const requests=ctx.suspicious(doc),r=requests.find(x=>x.field_path==="fuel_service_operator_tax_id");
  const fields=ctx.sameEntity(doc,requests,r);
  assert.ok(fields.includes("fuel_service_operator_tax_id"));
  assert.ok(fields.includes("delivery_document_issuer_tax_id"));
  assert.ok(!fields.includes("supplier_tax_id"));
  assert.ok(!ctx.sameEntity({...doc,delivery_document_issuer_tax_id:"RO123456"},ctx.suspicious({...doc,delivery_document_issuer_tax_id:"RO123456"}),r).includes("delivery_document_issuer_tax_id"));
});
test("Grounded identity lookup remains bounded and preserves raw OCR",()=>{
  assert.match(edge,/for\(let attempt=0;attempt<2;attempt\+\+\)/);
  assert.match(edge,/organization_id:"eq\."\+principal\.organization_id,state:"eq\.approved"/);
  assert.match(edge,/vat\.value!==c\.suggested_value/);
  assert.match(edge,/target\.tax_id_checksum_candidates=row\.checksum_candidates/);
  assert.match(edge,/taxCompanyReview\.field_paths\|\|\[taxCompanyReview\.field_path\]/);
});
