const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const ctx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  edge.slice(edge.indexOf("function safeRecoveredText("),edge.indexOf("function mergeCompletenessReadings("))+
  edge.slice(edge.indexOf("function sameApprovalEvidence("),edge.indexOf("\n}",edge.indexOf("function sameApprovalEvidence("))+2)+
  "\nthis.run=documentCrossChecks;this.mca=mathematicalConfidence;this.normalize=normalizeDocument;this.taxiNotes=taxiFiscalNoteCandidates;this.semantic=semanticShadow;this.semanticScope=semanticEvidenceScope;this.hybrid=semanticNormalizedDocument;this.storedSemantic=storedSemanticInputs;this.staleSemantic=staleSemanticProof;",ctx);
const invoice={currency:"RON",subtotal:"200.00",vat_total:"42.00",grand_total:"242.00",aircraft_registration:"YR-ABC",flight_number:"ABC123",service_date:"07.11.2026",lines:[{description:"Synthetic handling",quantity:"1",unit_price:"200.00",net_amount:"200.00",vat_rate:"21%",vat_amount:"42.00"}]};
const item=(role,value,page=2,currency=null,target_currency=null,line_index=null)=>({role,value,page,currency,target_currency,line_index,box_2d:[1,1,2,2]});
const evidence=[item("aircraft_registration","YR-ABC",1),item("aircraft_registration","YR ABC",2),item("flight_number","ABC123",1),item("flight_number","ABC123",2),item("service_date","07.11.2026",1),item("service_date","07.11.2026",2),item("period_start","01.11.2026",1),item("period_end","20.11.2026",1),item("exchange_rate","5.00",1,"EUR","RON"),item("foreign_line_net","40.00",1,"EUR",null,0),item("handling_basic","30.00",2,"EUR"),item("handling_additional_total","10.00",2,"EUR"),item("handling_total","40.00",2,"EUR",null,0),item("airport_landing","0",2,"EUR"),item("airport_lighting","0",2,"EUR"),item("airport_passenger","0",2,"EUR"),item("airport_security","0",2,"EUR"),item("airport_parking","0",2,"EUR"),item("airport_total","0",2,"EUR"),item("charge_note_grand_total","48.40",2,"EUR")];
const byId=(report,id)=>report.checks.find(c=>c.id===id);
test("Separate printed fuel difference is checked against both meter and delivered volume",()=>{
  const doc={meter_start:"10000",meter_finish:"11900",delivered_quantity:"1900",quantity_unit:"L",meter_difference:"1900",meter_difference_unit:"LT"};
  const report=ctx.run(doc,"fuel_release","fuel_release");
  for(const id of ["fuel_printed_meter_difference","fuel_printed_difference_vs_delivery"])assert.equal(byId(report,id).status,"consistent");
  assert.equal(byId(ctx.run({...doc,meter_difference:"1800"},"fuel_release","fuel_release"),"fuel_printed_meter_difference").status,"conflict");
  assert.equal(byId(ctx.run({...doc,meter_difference_unit:"kg"},"fuel_release","fuel_release"),"fuel_printed_meter_difference").status,"inconclusive");
});
test("Meter arithmetic resolves a dotted thousands separator without changing source",()=>{
  const doc={meter_start:"17.596.828",meter_finish:"17.598.728",delivered_quantity:"1.900",quantity_unit:"L"};
  const report=ctx.run(doc,"fuel_release","fuel_release");
  assert.equal(byId(report,"fuel_meter_arithmetic").status,"consistent");
  assert.equal(byId(report,"fuel_meter_arithmetic").actual,1900);
  assert.equal(report.warnings.length,0);
  assert.equal(doc.delivered_quantity,"1.900");
  assert.equal(byId(ctx.run({...doc,meter_finish:"17.598.729"},"fuel_release","fuel_release"),"fuel_meter_arithmetic").status,"inconclusive");
});
test("linked invoice, FX, VAT, charge note and flight checks pass silently",()=>{
  const report=ctx.run(invoice,"invoice","handling_invoice",evidence);
  for(const id of ["invoice_subtotal_plus_vat","invoice_line_net_sum","line_vat_rate","foreign_line_conversion","charge_note_handling_total","charge_note_airport_total","charge_note_grand_total_conversion","cross_page_aircraft_registration","cross_page_flight_number","service_date_within_billing_period","handling_charge_to_invoice"])
    assert.equal(byId(report,id).status,"consistent",id);
  assert.equal(report.warnings.length,0);
});
test("minor rounding stays private, material differences target existing field paths",()=>{
  const changed=structuredClone(invoice);changed.lines[0].net_amount="200.01";
  assert.equal(byId(ctx.run(changed,"invoice","handling_invoice",evidence),"foreign_line_conversion").status,"rounding");
  changed.grand_total="250.00";changed.service_date="25.11.2026";
  const report=ctx.run(changed,"invoice","handling_invoice",evidence);
  assert.equal(byId(report,"charge_note_grand_total_conversion").status,"conflict");
  assert.ok(report.warnings.some(w=>w.includes("grand_total")));
  assert.ok(report.warnings.some(w=>w.includes("service_date")));
});
test("missing and mixed-source evidence never becomes a positive check",()=>{
  const report=ctx.run(invoice,"invoice","handling_invoice",[]);
  assert.equal(byId(report,"foreign_line_conversion").status,"inconclusive");
  assert.equal(byId(report,"cross_page_aircraft_registration").status,"inconclusive");
  const mixed=[...evidence,item("handling_total","40.00",3,"EUR")];
  assert.equal(byId(ctx.run(invoice,"invoice","handling_invoice",mixed),"charge_note_handling_total").status,"inconclusive");
  const coded=structuredClone(invoice);coded.lines[0].vat_rate="21";
  assert.equal(byId(ctx.run(coded,"invoice","generic_invoice"),"line_vat_rate").status,"inconclusive");
});
test("no additional provider call, audit not returned as document data, approval reloads stored evidence",()=>{
  assert.match(edge,/cross_check_evidence:_crossEvidence,\s*document_context:semanticContextInput,semantic_interpretations:semanticCandidatesInput,\.\.\.structured/);
  assert.match(edge,/saveCrossCheckAudit\(principal,id,"extracted",crossEvidence,crossContext.report\)/);
  assert.match(edge,/loadCrossCheckAudit\(principal,source.id\)/);
  assert.match(edge,/saveCrossCheckAudit\(principal,source.id,"approved",approvalEvidence,crossContext.report\)/);
  assert.doesNotMatch(edge,/review_metadata:\{[^}]*crossEvidence/);
});
test("partial charge note cannot reconcile an entire multi-line invoice",()=>{
  const changed=structuredClone(invoice);
  changed.lines.push({description:"Another unrelated service",quantity:"1",unit_price:"100.00",net_amount:"100.00",vat_rate:"0%",vat_amount:"0.00"});
  changed.subtotal="300.00";changed.grand_total="342.00";
  const report=ctx.run(changed,"invoice","handling_invoice",evidence);
  assert.equal(byId(report,"charge_note_grand_total_conversion").status,"inconclusive");
  assert.ok(!report.warnings.some(w=>w.includes("charge note grand total conversion")));
});
test("fuel arithmetic pass is private and a real mismatch remains actionable",()=>{
  const fuel={meter_start:"100",meter_finish:"200",delivered_quantity:"100"};
  const report=ctx.run(fuel,"fuel_release","fuel_release");
  assert.equal(byId(report,"fuel_meter_arithmetic").status,"consistent");
  assert.equal(report.warnings.length,0);
  assert.ok(ctx.run({...fuel,delivered_quantity:"101"},"fuel_release","fuel_release").warnings.some(w=>w.includes("Meter mismatch")));
});
test("unit-aware invoice arithmetic abstains when incompatible units are printed",()=>{
  const changed=structuredClone(invoice);
  changed.lines[0]={...changed.lines[0],quantity:"2 t",unit_price:"100.00 RON/h"};
  assert.equal(byId(ctx.run(changed,"invoice","generic_invoice"),"line_quantity_times_price").status,"inconclusive");
});

const mcaDoc={currency:"RON",subtotal:"99.70",vat_total:"20.94",grand_total:"120.64",
  lines:[{description:"Synthetic service",quantity:"1",unit_price:"99.70",net_amount:"99.70",vat_rate:"21%",vat_amount:"20.94"}]};
const rawAt=(doc,p)=>{const m=p.match(/^lines\[(\d+)\]\.(\w+)$/);return m?doc.lines[+m[1]][m[2]]:doc[p];};
const mcaPaths=["currency","subtotal","vat_total","grand_total","lines[0].quantity","lines[0].unit_price","lines[0].net_amount","lines[0].vat_rate","lines[0].vat_amount"];
function mcaRegions(doc,uncertain=[],paths=mcaPaths){
  return paths.map((field_path,i)=>({field_path,page:1,box_2d:[i*50,0,i*50+20,50],
    transcription:rawAt(doc,field_path),visual_clarity:uncertain.includes(field_path)?"slight_uncertainty":"clear",
    script_type:"printed",alternate_readings:[]}));
}
function promotions(doc,regions,warnings=[],type="invoice",profile="generic_invoice"){
  const report=ctx.run(doc,type,profile,[]);
  return ctx.mca(doc,type,profile,regions,[...warnings,...report.warnings],ctx.normalize(doc,type,profile),report);
}
const has=(p,path)=>p.some(x=>x.field_path===path);
test("exact cent arithmetic can silently clear an existing slight uncertainty without changing the source",()=>{
  const doc=structuredClone(mcaDoc),before=JSON.stringify(doc),path="lines[0].vat_amount";
  const result=promotions(doc,mcaRegions(doc,[path]),["Needs verification: "+path+" has slight uncertainty source evidence"]);
  assert.ok(has(result,path));
  assert.ok(result.find(p=>p.field_path===path).proofs.some(p=>p.check_id==="line_vat_rate"&&p.expected===2094));
  assert.equal(JSON.stringify(doc),before);
  assert.ok(has(promotions(doc,mcaRegions(doc,["vat_total"])),"vat_total"));
});
test("a tolerance-only match, missing, ambiguous or competing reading never promotes",()=>{
  const doc=structuredClone(mcaDoc),path="lines[0].vat_amount";
  doc.lines[0].vat_amount="20.95";doc.vat_total="20.94";
  assert.ok(!has(promotions(doc,mcaRegions(doc,[path])),path));
  for(const patch of [{visual_clarity:"ambiguous"},{visual_clarity:"unreadable"},{alternate_readings:["20.95"]},{transcription:"20.95"}]){
    const regions=mcaRegions(mcaDoc,[path]).map(r=>r.field_path===path?{...r,...patch}:r);
    assert.ok(!has(promotions(mcaDoc,regions),path));
  }
  assert.ok(!has(promotions(mcaDoc,mcaRegions(mcaDoc,[path]).filter(r=>r.field_path!==path)),path));
});
test("two uncertain operands cannot bootstrap each other, and a rounded rate is not uniquely invertible",()=>{
  const doc=structuredClone(mcaDoc),path="lines[0].vat_amount";
  const regions=mcaRegions(doc,[path,"lines[0].net_amount","vat_total","grand_total","subtotal","lines[0].quantity"]);
  assert.ok(!has(promotions(doc,regions),path));
  assert.ok(!has(promotions(doc,mcaRegions(doc,["lines[0].vat_rate"])),"lines[0].vat_rate"));
});
test("separately located evidence, reliable currency, and no conflicting checks are mandatory",()=>{
  const doc=structuredClone(mcaDoc),path="lines[0].vat_amount";
  const region=mcaRegions(doc,[path]),target=region.find(r=>r.field_path===path);
  for(const r of region)if(["lines[0].net_amount","vat_total"].includes(r.field_path))r.box_2d=target.box_2d;
  assert.ok(!has(promotions(doc,region),path));
  assert.ok(!has(promotions(doc,mcaRegions(doc,[path,"currency"])),path));
  assert.ok(!has(promotions(doc,mcaRegions(doc,[path]),["Cross-check discrepancy: "+path+"; verify the original."]),path));
});
test("fuel meter arbitration needs a clear explicit unit and one uncertain integer operand",()=>{
  const doc={meter_start:"100",meter_finish:"200",delivered_quantity:"100",quantity_unit:"L",handwritten_entries:[]};
  const paths=["meter_start","meter_finish","delivered_quantity","quantity_unit"];
  assert.ok(has(promotions(doc,mcaRegions(doc,["delivered_quantity"],paths),[],"fuel_release","fuel_release"),"delivered_quantity"));
  assert.ok(!has(promotions(doc,mcaRegions(doc,["delivered_quantity","quantity_unit"],paths),[],"fuel_release","fuel_release"),"delivered_quantity"));
});
test("backend audit, minimal client decision and stale promotion protection are wired",()=>{
  assert.match(edge,/confidence_promotions:auditSaved\?promotionPaths/);
  assert.match(edge,/crossContext\.report\.promotions=mathematicalConfidence/);
  assert.match(edge,/originalPromotions\.has\(row\.field_path\).*finalPromotions\.has/);
  assert.match(edge,/loadCrossCheckAudit\(principal,source.id\)/);
  assert.doesNotMatch(edge,/review_metadata:\{[^}]*promotions/);
});


test("Fuel Intelligence compares explicit compatible measurements and written quantities",()=>{
  const doc={meter_start:"87803870",meter_finish:"87805378",delivered_quantity:"1508",quantity_unit:"L",
    fuel_density:"0,813 kg/L",delivered_volume_temperature:"15 °C",density_temperature:"15 °C",
    reported_quantity:"1226",reported_quantity_unit:"kg",reported_quantity_temperature:"15 °C",
    fuel_temperature:"5 °C",fuel_quantity_words:"o mie cinci sute opt litri",handwritten_entries:[]};
  const report=ctx.run(doc,"fuel_release","fuel_release");
  assert.equal(byId(report,"fuel_meter_arithmetic").status,"consistent");
  assert.equal(byId(report,"fuel_volume_density_mass").status,"rounding");
  assert.equal(byId(report,"fuel_written_quantity").status,"consistent");
  assert.equal(report.warnings.length,0);
  const normalized=ctx.normalize(doc,"fuel_release","fuel_release");
  assert.equal(normalized.fuel.reported_mass_kg,1226);
  assert.ok(Math.abs(normalized.fuel.calculated_mass_kg-1226.004)<1e-8);
  assert.equal(normalized.fuel.calculated_mass_status,"compatible_reference_basis");
  assert.equal(normalized.fuel.written_quantity,1508);
  assert.equal(byId(ctx.run({...doc,reported_quantity_temperature:"5 °C"},"fuel_release","fuel_release"),"fuel_volume_density_mass").status,"inconclusive");
  assert.equal(byId(ctx.run({...doc,reported_quantity:"1400"},"fuel_release","fuel_release"),"fuel_volume_density_mass").status,"conflict");
  assert.equal(byId(ctx.run({...doc,fuel_quantity_words:"one thousand five hundred nine litres"},"fuel_release","fuel_release"),"fuel_written_quantity").status,"conflict");
  const questionable=ctx.normalize({...doc,reported_quantity_unit:"L",fuel_density:"0,813",delivered_volume_temperature:null,density_temperature:null},"fuel_release","fuel_release");
  assert.equal(questionable.fuel.reported_unit,"L");
  assert.equal(questionable.fuel.reported_mass_kg,null);
  assert.equal(questionable.fuel.calculated_mass_kg,null);
  assert.ok(questionable.issues.some(i=>i.field_path==="reported_quantity_unit"&&i.code==="possible_mass_unit"));
});
test("Fuel word grammar is strict in Romanian and English",()=>{
  const parse=vm.runInNewContext("fuelWords",ctx);
  for(const raw of ["omie cinci sute opt","o mie cinci sute opt litri","one thousand five hundred and eight litres"]){
    assert.equal(parse(raw).value,1508,raw);
  }
  assert.equal(parse("două mii una sută litri").value,2100);
  // Meter printouts can express a complete quantity as individual digit words.
  assert.equal(parse("one two three").value,123);
  for(const raw of ["one two thirteen","two thousand thousand","some litres","cinci sute opt kg litri","one hundred six seven"]){
    assert.equal(parse(raw),null,raw);
  }
});
test("Unit correction requires competing kg reading, explicit mass label and localized compatible measurements",()=>{
  const correct=vm.runInNewContext("reconcileFuelUnit",ctx);
  const doc={delivered_quantity:"1508",quantity_unit:"L",fuel_density:"0.813 kg/L",delivered_volume_temperature:"15 °C",
    density_temperature:"15 °C",reported_quantity:"1226",reported_quantity_unit:"L",reported_quantity_temperature:"15 °C",
    handwritten_entries:[{label:"Mass at 15°C",transcription:"1226 L",interpreted_as:"reported_quantity",legibility:"clear"}]};
  const regions=["delivered_quantity","quantity_unit","fuel_density","delivered_volume_temperature","density_temperature","reported_quantity","reported_quantity_temperature"]
    .map((field_path,i)=>({field_path,transcription:doc[field_path],visual_clarity:"clear",alternate_readings:[],page:1,script_type:"handwritten",box_2d:[i*30,10,i*30+20,50]}));
  regions.push({field_path:"reported_quantity_unit",transcription:"L",visual_clarity:"slight_uncertainty",alternate_readings:["kg"],page:1,script_type:"handwritten",box_2d:[240,10,260,50]});
  const valid=structuredClone(doc);
  assert.equal(correct(valid,regions).reason,"fuel_unit_corroboration");
  assert.equal(valid.reported_quantity_unit,"kg");
  assert.equal(valid.handwritten_entries[0].transcription,"1226 L");
  for(const [changes,source] of [[{density_temperature:"5 °C"},regions],[{fuel_density:"0.813"},regions],
    [{handwritten_entries:[{label:"Volume at 15°C",interpreted_as:"reported_quantity"}]},regions],
    [{},regions.map(r=>({...r,visual_clarity:"clear"}))],[{},[]],[{reported_quantity:"1300"},regions],[{},regions.map(r=>({...r,box_2d:[10,10,20,20]}))]]){
    const sample={...structuredClone(doc),...changes};
    assert.equal(correct(sample,source),null);
    assert.equal(sample.reported_quantity_unit,"L");
  }
});


test("Confidence arbitration refuses competing units, wrong digits, overlapping evidence and unsupported fuel types",()=>{
  const arbitrate=vm.runInNewContext("confidenceArbitration",ctx);
  const doc={fuel_type:"Jet A1",delivered_quantity:"1508",quantity_unit:"L",fuel_density:"0.813",
    meter_start:"87803870",meter_finish:"87805378",reported_quantity:"1226",reported_quantity_unit:"kg",
    fuel_quantity_words:"o mie cinci sute opt",handwritten_entries:[]};
  const paths=["delivered_quantity","fuel_density","meter_start","meter_finish","reported_quantity","reported_quantity_unit","fuel_quantity_words"];
  const regions=paths.map((field_path,i)=>({field_path,transcription:doc[field_path],page:1,box_2d:[i*30,10,i*30+20,50],
    script_type:"handwritten",visual_clarity:field_path==="reported_quantity_unit"?"slight_uncertainty":"clear",alternate_readings:[]}));
  const run=(d,r=regions,w=[])=>arbitrate(d,"fuel_release",r,w,ctx.normalize(d,"fuel_release","fuel_release",r),ctx.run(d,"fuel_release","fuel_release")).decisions;
  assert.equal(run(doc).length,1);
  for(const changed of [{reported_quantity_unit:"L"},{reported_quantity_unit:null},{reported_quantity:"1300"},
    {fuel_density:"0.813 kg/m3"},{fuel_type:"AVGAS"},{meter_finish:"87805379"},{fuel_quantity_words:"o mie cinci sute noua"},
    {handwritten_entries:[{interpreted_as:"reported_quantity",label:"Volume at 15 C",transcription:"1226 L",legibility:"clear"}]}]){
    assert.equal(run({...doc,...changed}).length,0,JSON.stringify(changed));
  }
  for(const changed of [regions.filter(r=>r.field_path!=="fuel_quantity_words"),
    regions.map(r=>({...r,box_2d:[1,1,2,2]})),
    regions.map(r=>r.field_path==="reported_quantity_unit"?{...r,alternate_readings:["L"]}:r),
    regions.map(r=>r.field_path==="reported_quantity_unit"?{...r,visual_clarity:"ambiguous"}:r),
    regions.map(r=>r.field_path==="fuel_density"?{...r,visual_clarity:"slight_uncertainty"}:r)]){
    assert.equal(run(doc,changed).length,0);
  }
  assert.equal(run(doc,regions,["Needs verification: reported_quantity has invalid digits."]).length,0);
});


test("Competing litre reading is resolved only on explicit compatible reference conditions",()=>{
  const arbitrate=vm.runInNewContext("confidenceArbitration",ctx);
  const doc={fuel_type:"Jet A1",delivered_quantity:"1508",quantity_unit:"L",fuel_density:"0.813 kg/L",
    meter_start:"87803870",meter_finish:"87805378",reported_quantity:"1226",reported_quantity_unit:"kg",
    fuel_quantity_words:"o mie cinci sute opt",handwritten_entries:[],
    density_temperature:"15°C",delivered_volume_temperature:"15°C",reported_quantity_temperature:"15°C"};
  const paths=["delivered_quantity","fuel_density","meter_start","meter_finish","reported_quantity","reported_quantity_unit","fuel_quantity_words","quantity_unit","density_temperature","delivered_volume_temperature","reported_quantity_temperature"];
  const regions=paths.map((field_path,i)=>({field_path,transcription:doc[field_path],page:1,box_2d:[i*30,10,i*30+20,50],
    script_type:"handwritten",visual_clarity:field_path==="reported_quantity_unit"?"slight_uncertainty":"clear",alternate_readings:field_path==="reported_quantity_unit"?["l"]:[]}));
  const run=(d,r=regions)=>arbitrate(d,"fuel_release",r,[],ctx.normalize(d,"fuel_release","fuel_release",r),ctx.run(d,"fuel_release","fuel_release")).decisions;
  assert.equal(run(doc).length,1);
  assert.equal(run(doc)[0].reference_basis_corroborated,true);
  assert.equal(run(doc)[0].competing_litre_reading,true);
  for(const changed of [{density_temperature:null},{delivered_volume_temperature:"5°C"},{fuel_density:"0.813"},{reported_quantity:"1508"}])
    assert.equal(run({...doc,...changed}).length,0);
  assert.equal(run(doc,regions.filter(r=>r.field_path!=="density_temperature")).length,0);
});

test("Fuel reading recovery does not erase competing digits, overwrite existing values or infer a role",()=>{
  const recover=vm.runInNewContext("reconcileFuelReadings",ctx);
  const doc={reported_quantity:"1226.",receiver_name:null,fueler_name:null,fuel_temperature:null,
    handwritten_entries:[
      {label:"Receiver name",transcription:"MEL",legibility:"clear",interpreted_as:"receiver_name"},
      {label:"Fueler name",transcription:"CLAUDIU",legibility:"clear",interpreted_as:null},
      {label:"Fuel temperature",transcription:"5°C",legibility:"clear",interpreted_as:null}]};
  const crop={field_path:"reported_quantity",transcription:"1226.",visual_clarity:"clear",alternate_readings:[]};
  const sample=structuredClone(doc);
  assert.equal(recover(sample,[crop]).length,4);
  assert.equal(sample.reported_quantity,"1226");
  assert.equal(sample.receiver_name,"MEL");
  assert.equal(sample.fueler_name,"CLAUDIU");
  assert.equal(sample.fuel_temperature,"5°C");
  const conflict={...structuredClone(doc),receiver_name:"EXISTING"};
  recover(conflict,[{...crop,alternate_readings:["1228."]}]);
  assert.equal(conflict.reported_quantity,"1226.");
  assert.equal(conflict.receiver_name,"EXISTING");
  for(const raw of ["12.26.","1226,","1226..","-1226.","1226.5"]){
    const value={reported_quantity:raw,handwritten_entries:[]};
    assert.equal(recover(value,[{...crop,transcription:raw}]).length,0);
  }
  const naked={fuel_temperature:null,handwritten_entries:[{label:"Fuel temperature",transcription:"5°",legibility:"clear"}]};
  assert.equal(recover(naked,[]).length,0);
});

test("Labeled source evidence is typed, not a substring match; supports fuel and financial documents",()=>{
  const doc={meter_start:"17.596.828",meter_finish:"17.598.728",delivered_quantity:"1.900",quantity_unit:"Litre",meter_difference:"1.900",meter_difference_unit:"LT"};
  const labels={meter_start:"Avant Plein (Before Fuelling) 17.596.828",meter_finish:"Après plein (After Fuelling) 17.598.728",delivered_quantity:"Volume Livré (Total Delivered) 1.900 Litre",quantity_unit:"Litre",meter_difference:"Différence (Difference) 1.900 LT"};
  const regions=Object.entries(labels).map(([field_path,transcription])=>({field_path,transcription,visual_clarity:"clear",alternate_readings:[]}));
  assert.equal(ctx.normalize(doc,"fuel_release","fuel_release",regions).values.delivered_quantity,1900);
  assert.equal(ctx.normalize(doc,"fuel_release","fuel_release",regions).values.meter_difference,1900);
  assert.ok(ctx.run(doc,"fuel_release","fuel_release",[],regions).checks.every(c=>c.status==="consistent"));
  for(const transcription of ["Requested quantity 1.900 Litre","Total delivered 1.900 kg","Total delivered 1.900 Litre 19.00","Total delivered 11.900 Litre"]){
    const changed=regions.map(r=>r.field_path==="delivered_quantity"?{...r,transcription}:r);
    assert.equal(ctx.normalize(doc,"fuel_release","fuel_release",changed).values.delivered_quantity,undefined,transcription);
  }
  const path="vat_total";
  const invoiceRegions=mcaRegions(mcaDoc,[path]).map(r=>r.field_path===path?{...r,transcription:"Total TVA 20.94 RON"}:r);
  assert.ok(has(promotions(mcaDoc,invoiceRegions),path));
  for(const transcription of ["Subtotal 20.94 RON","Total TVA 20.94 EUR","Total TVA 20.94 RON 99.70"]){
    assert.ok(!has(promotions(mcaDoc,invoiceRegions.map(r=>r.field_path===path?{...r,transcription}:r)),path),transcription);
  }
});


test("VAT-inclusive retail or transport charges use gross sums without weakening net-invoice checks",()=>{
  const doc={currency:"EUR",subtotal:"20.00",vat_total:"2.00",grand_total:"22.00",lines:[{gross_amount:"4.00"},{gross_amount:"18.00"}]};
  const result=ctx.run(doc,"invoice","taxi_receipt");
  assert.equal(byId(result,"invoice_line_gross_sum").status,"consistent");
  assert.equal(byId(result,"invoice_line_net_sum").status,"inconclusive");
  assert.equal(result.warnings.length,0);
  doc.lines[1].gross_amount="17.00";
  assert.equal(byId(ctx.run(doc,"invoice","generic_receipt"),"invoice_line_gross_sum").status,"conflict");
  assert.equal(byId(ctx.run({...doc,lines:[{gross_amount:"4.00"},{net_amount:"18.00"}]},"invoice","generic_receipt"),"invoice_line_gross_sum").status,"inconclusive");
  assert.equal(byId(ctx.run({...doc,lines:[{net_amount:"22.00"}]},"invoice","generic_invoice"),"invoice_line_net_sum").status,"conflict");
});
test("Taxi distances, printed elapsed duration, VAT and regional date suggestions retain raw evidence",()=>{
  const doc={currency:"EUR",subtotal:"20.00",vat_total:"2.00",grand_total:"22.00",tax_rate:"10%",
    trip_departure_time:"10:20",trip_arrival_time:"10:31",trip_duration_minutes:"00:11",trip_distance_km:"8.5 km",
    issue_date:"03/04/2026",service_date:"03/04/2026",merchant_city:"Example",merchant_postcode:"75000",
    lines:[{gross_amount:"4.00"},{gross_amount:"18.00",quantity:"8.5km"}]};
  const regions=["issue_date","service_date"].map(field_path=>({field_path,visual_clarity:"clear",transcription:"03/04/2026"}));
  const norm=ctx.normalize(doc,"invoice","taxi_receipt",regions,"fr");
  assert.equal(norm.fields.issue_date.suggested_value,"2026-04-03");
  assert.equal(norm.fields.service_date.suggested_value,"2026-04-03");
  assert.equal(norm.fields.issue_date.value,null);
  assert.equal(norm.values.trip_duration_minutes,11);
  assert.equal(norm.fields.trip_duration_minutes.raw,"00:11");
  assert.equal(norm.values.trip_distance_km,8.5);
  assert.equal(norm.line_items[1].values.quantity_unit,"km");
  assert.equal(norm.line_items[1].values.gross_amount.value,18);
  const checks=ctx.run(doc,"invoice","taxi_receipt");
  assert.equal(byId(checks,"taxi_duration").status,"consistent");
  assert.equal(byId(checks,"taxi_printed_vat_rate").status,"consistent");
  assert.equal(byId(ctx.run({...doc,trip_duration_minutes:"00:09"},"invoice","taxi_receipt"),"taxi_duration").status,"conflict");
  assert.equal(byId(ctx.run({...doc,trip_arrival_time:"00:01"},"invoice","taxi_receipt"),"taxi_duration").status,"inconclusive");
  assert.equal(ctx.normalize({...doc,merchant_city:null,merchant_postcode:null},"invoice","taxi_receipt",regions,"fr").fields.issue_date.suggested_value,undefined);
});
test("Same-photo debit evidence is confirmed only after explicit review and a unique financial match",()=>{
  const source=edge.slice(edge.indexOf("function cardPaymentMethod("),edge.indexOf("async function reconcilePhotoBatch("));
  const money=edge.slice(edge.indexOf("function assistantMoney("),edge.indexOf("function assistantAggregate("));
  const c={};
  vm.runInNewContext(edge.slice(edge.indexOf("// Billy Normalization Engine 1.0"),edge.indexOf("async function saveCrossCheckAudit("))+source+money+
    "\nthis.status=financialTransactionStatus;this.candidate=photoBatchCandidate;this.pairs=uniquePhotoPairs;this.separate=separatePosTransactionType;",c);
  const record=(id,profile,values)=>({id,state:"approved",reviewed_data:{supplier_name:"Synthetic Transport",issue_date:"2026-04-03",...values},
    review_metadata:{classification:{profile},normalization:{approved:{values:{grand_total:22,currency:"EUR",issue_date:"2026-04-03"}}}}});
  const expense=record("e","taxi_receipt",{trip_arrival_time:"10:31"});
  const payment=record("p","payment_slip",{transaction_status:"DÉBIT",card_last4:"1234",payment_method:"CARTE BANCAIRE",authorization_code:"654321",transaction_time:"10:31:17"});
  payment.review_metadata.card_intelligence={last4_status:"ai_source_evidence"};
  assert.equal(c.status(payment),"unverified");
  payment.review_metadata.field_provenance=[{field_path:"transaction_status",source:"operator_verified",action:"confirmed"}];
  assert.equal(c.status(payment),"confirmed");
  const pair=c.candidate(expense,payment);
  assert.equal(pair.amount_minor,2200);assert.equal(pair.payment_result,"confirmed");
  assert.equal(pair.evidence.seconds_after_trip_end,17);
  assert.equal(c.pairs([expense,payment,{...payment,id:"p2"}]).length,0);
  assert.equal(c.candidate(expense,{...payment,reviewed_data:{...payment.reviewed_data,transaction_status:"declined"}}),null);
  assert.equal(c.status({...payment,reviewed_data:{...payment.reviewed_data,authorization_code:null}}),"unverified");
  assert.equal(c.candidate(expense,{...payment,state:"extracted"}),null);
  const doc={transaction_status:"DÉBIT",transaction_type:null};
  const regions=[{field_path:"transaction_status",transcription:"DÉBIT"}];
  c.separate(doc,regions);
  assert.equal(doc.transaction_type,"DÉBIT");
  assert.equal(doc.transaction_status,null);
  assert.equal(regions[0].field_path,"transaction_type");
  const modern={...payment,reviewed_data:{...payment.reviewed_data,...doc}};
  assert.equal(c.status(modern),"unverified");
  assert.equal(c.candidate(expense,modern).payment_result,"unverified");
  assert.equal(c.status({...modern,reviewed_data:{...modern.reviewed_data,transaction_status:"APPROVED"}}),"confirmed");
  assert.equal(c.status({...modern,reviewed_data:{...modern.reviewed_data,transaction_status:"APPROVED",transaction_type:"REFUND"}}),"failed");
  assert.equal(c.status({...modern,reviewed_data:{...modern.reviewed_data,transaction_status:"REVERSED"}}),"failed");
});


// An anonymized structural regression fixture: no vendor, card or aircraft identifiers.
const hierarchyCtx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.shadow=hierarchicalFinancialShadow;this.legacy=documentCrossChecks;",hierarchyCtx);
const hierarchyFixture=()=>({currency:"EUR",subtotal:"1641.82",grand_total:"1691.07",vat_total:null,
  notes:["Subtotal: 1510.78 EUR","Subtotal Third-party: 117.00 EUR"],
  lines:[
    ["Basic handling","1","900.00","900.00"],
    ["Parking","12","3.66","43.92"],
    ["Passenger handling","7","25.00","175.00"],
    ["Slot coordination","1","30.00","30.00"],
    ["Push out","1","67.48","67.48"],
    ["Waste","1","15.00","15.00"],
    ["Hangar","12","22.90","274.80"],
    ["Apron","1","4.58","4.58"],
    ["Landing","1","72.00","72.00"],
    ["Lighting","1","45.00","45.00"],
    ["Disbursement fee (12%)",null,null,"14.04"],
    ["Credit Card Fee (3%)",null,null,"49.25"]
  ].map(([description,quantity,unit_price,net_amount])=>({description,quantity,unit_price,net_amount,vat_amount:null,vat_rate:null,gross_amount:null}))});
const shadowRun=doc=>hierarchyCtx.shadow(doc,"invoice","handling_invoice");
test("Hierarchical reconciliation: printed checkpoints and both fee percentages reconcile without changing legacy warnings or source",()=>{
  const doc=hierarchyFixture(),original=JSON.stringify(doc),report=shadowRun(doc);
  assert.equal(report.mode,"shadow");
  assert.equal(report.status,"consistent_candidate");
  assert.equal(report.checks.length,16);
  assert.ok(report.checks.every(c=>c.status==="consistent"));
  assert.equal(byId(report,"payment_fee_percentage").expected_minor,4925);
  assert.equal(byId(report,"disbursement_fee_percentage").expected_minor,1404);
  assert.equal(byId(report,"section_checkpoints_plus_disbursement").expected_minor,164182);
  assert.equal(report.legacy_candidates[0],"invoice_line_net_sum");
  assert.ok(report.limitations.includes("section_membership_not_independently_localized"));
  assert.equal(byId(hierarchyCtx.legacy(doc,"invoice","handling_invoice"),"invoice_line_net_sum").status,"conflict");
  assert.equal(JSON.stringify(doc),original);
});
test("Hierarchical reconciliation catches a wrong fee even when the final total is adjusted to match",()=>{
  const doc=hierarchyFixture();doc.lines[11].net_amount="49.26";doc.grand_total="1691.08";
  const report=shadowRun(doc);
  assert.equal(report.status,"conflict");
  assert.equal(byId(report,"subtotal_plus_payment_fee").status,"consistent");
  assert.equal(byId(report,"payment_fee_percentage").status,"conflict");
  assert.equal(report.legacy_candidates.length,0);
});
test("Wrong percentage, total or service amount remains a real discrepancy",()=>{
  for(const [mutate,id] of [
    [d=>d.lines[10].description="Disbursement fee (13%)","disbursement_fee_percentage"],
    [d=>d.lines[11].description="Credit Card Fee (4%)","payment_fee_percentage"],
    [d=>d.grand_total="1690.07","subtotal_plus_payment_fee"],
    [d=>d.lines[2].net_amount="174.00","pre_payment_fee_subtotal"]
  ]){
    const doc=hierarchyFixture();mutate(doc);const report=shadowRun(doc);
    assert.equal(report.status,"conflict");
    assert.equal(byId(report,id).status,"conflict");
    assert.equal(report.legacy_candidates.length,0);
  }
  const doc=hierarchyFixture();
  doc.lines[0].net_amount="901.00";doc.lines[1].net_amount="42.92";
  const report=shadowRun(doc);
  assert.equal(byId(report,"all_charge_rows_total").status,"consistent");
  assert.equal(report.checks.filter(c=>c.id==="line_quantity_times_price"&&c.status==="conflict").length,2);
});
test("Unknown, contradictory, taxed, signed, and mixed-currency hierarchies abstain rather than force a fit",()=>{
  for(const mutate of [
    d=>d.subtotal=null,
    d=>d.lines[11].net_amount=null,
    d=>d.lines[11].net_amount="49.25 USD",
    d=>d.currency="JPY",
    d=>d.vat_total="10.00",
    d=>d.lines[0].vat_rate="21%",
    d=>d.lines[0].net_amount="-900.00",
    d=>d.lines[0].gross_amount="901.00",
    d=>d.lines.reverse(),
    d=>d.lines.push({...d.lines[11]}),
    d=>d.notes=[],
    d=>d.lines[10].description="Disbursement fee (101%)"
  ]){
    const doc=hierarchyFixture();mutate(doc);const report=shadowRun(doc);
    assert.equal(report.status,"inconclusive");
    assert.equal(report.legacy_candidates.length,0);
  }
  const ordinary=structuredClone(invoice);
  assert.equal(shadowRun(ordinary).status,"not_applicable");
  assert.equal(hierarchyCtx.shadow(hierarchyFixture(),"fuel_release","fuel_release").status,"not_applicable");
  const noRate=hierarchyFixture();noRate.lines[11].description="Card payment fee";
  assert.equal(shadowRun(noRate).legacy_candidates.length,0);
});
test("Hierarchical integration preserves the original arithmetic check for audit and only replaces its exact warning",()=>{
  assert.match(edge,/legacy\.hierarchical_shadow=hierarchicalFinancialShadow\(doc,type,profile\)/);
  assert.match(edge,/legacy\.checks=legacy\.checks\.map\(c=>c\.id===decision\.check_id\?\{\.\.\.c,status:"superseded",legacy_status:c\.status\}/);
  assert.match(edge,/return \[\.\.\.new Set\(\[\.\.\.cross\.warnings,\.\.\.warnings\]\)\]\.slice\(0,60\)/);
});
const arbCtx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.attach=attachHierarchicalIntelligence;this.legacy=documentCrossChecks;this.apply=applyHierarchicalWarning;",arbCtx);
const hRegion=(field_path,transcription,box_2d)=>({field_path,transcription,box_2d,page:1,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
const checkpoints=()=>[hRegion("subtotal","1641.82 EUR",[684,839,694,921]),hRegion("grand_total","1691.07 EUR",[721,837,732,922])];
const localized=()=>[...checkpoints(),hRegion("lines[11].description","Credit Card Fee (3%)",[702,530,713,800]),hRegion("lines[11].net_amount","49.25 EUR",[702,840,713,923])];
const arun=(doc,regions=checkpoints())=>arbCtx.attach(doc,"invoice","handling_invoice",arbCtx.legacy(doc,"invoice","handling_invoice",[],regions),regions);
test("Missing fee layout reduces the false subtotal cascade to one explicit human confirmation",()=>{
  const doc=hierarchyFixture(),before=JSON.stringify(doc),report=arun(doc);
  assert.equal(report.hierarchical_arbitration.status,"operator_layout_confirmation_required");
  assert.equal(report.hierarchical_arbitration.review_path,"lines[11].description");
  assert.equal(report.warnings.length,1);
  assert.match(report.warnings[0],/^Needs verification: lines\[11\]\.description —/);
  assert.equal(byId(report,"invoice_line_net_sum").status,"superseded");
  assert.equal(byId(report,"invoice_line_net_sum").legacy_status,"conflict");
  assert.equal(JSON.stringify(doc),before);
  const old=arbCtx.legacy(doc,"invoice","handling_invoice").warnings;
  assert.equal(JSON.stringify(arbCtx.apply([...old,"Independent date uncertainty"],report.hierarchical_arbitration)),JSON.stringify([...report.warnings,"Independent date uncertainty"]));
  assert.equal(JSON.stringify(arbCtx.apply(["Independent date uncertainty"],report.hierarchical_arbitration)),JSON.stringify(["Independent date uncertainty"]));
});
test("Explicit non-overlapping fee label and amount between printed checkpoints can resolve the semantic discrepancy",()=>{
  const report=arun(hierarchyFixture(),localized());
  assert.equal(report.hierarchical_arbitration.status,"source_layout_corroborated");
  assert.equal(report.warnings.length,0);
  for(const change of [
    r=>r[2].box_2d=[660,530,673,800],
    r=>r[3].transcription="49.26 EUR",
    r=>r[2].visual_clarity="slight_uncertainty",
    r=>r[3].box_2d=[702,530,713,800],
    r=>r[3].page=2
  ]){
    const regions=localized();change(regions);
    assert.equal(arun(hierarchyFixture(),regions).hierarchical_arbitration.status,"operator_layout_confirmation_required");
  }
});
test("Insufficient checkpoints or real arithmetic conflicts never suppress the legacy warning",()=>{
  for(const regions of [[],[checkpoints()[0]],checkpoints().map(r=>({...r,visual_clarity:"slight_uncertainty"})),[...checkpoints(),{...checkpoints()[0]}]]){
    const report=arun(hierarchyFixture(),regions);
    assert.equal(report.hierarchical_arbitration,undefined);
    assert.equal(byId(report,"invoice_line_net_sum").status,"conflict");
  }
  for(const change of [
    d=>d.lines[11].net_amount="49.26",
    d=>d.grand_total="1690.00",
    d=>d.lines[10].description="Disbursement fee (13%)",
    d=>d.lines[0].net_amount="901.00"
  ]){
    const doc=hierarchyFixture();change(doc);
    const report=arun(doc,localized());
    assert.equal(report.hierarchical_arbitration,undefined);
    assert.equal(byId(report,"invoice_line_net_sum").status,"conflict");
  }
});
test("Approval recomputes financial proof using original source regions and requires explicit fee confirmation",()=>{
  assert.match(edge,/const crossContext=\{evidence:approvalEvidence,originalRegions:source\.regions_data\|\|\[\]\}/);
  assert.match(edge,/if\(originalDecision&&!finalDecision&&\(/);
  assert.match(edge,/if\(!operatorVerified\.has\(finalDecision\.review_path\)\)return error/);
  assert.match(edge,/operator_verified:true,operator_verified_path:path/);
});

test("Romanian fiscal taxi dates, meter duration and decimal distance share corroborated context",()=>{
  const doc={supplier_name:"Synthetic PFA",supplier_tax_id:"39584746",merchant_city:"SUCEAVA",currency:"LEI",invoice_number:"0010",transaction_time:"17:02:39",
    issue_date:"03-12-26",service_date:"03-12-26",payment_date:"03-12-26",trip_duration_minutes:"33:32",trip_distance_km:"12,682",grand_total:"56,04",vat_total:"0,00",tax_rate:"0,00%",fiscal_disclaimer:"<<NEPLATITOR TVA>>",
    notes:["Document heading: BON FISCAL","Fiscal heading visibility: clear","Document reference label: BF:"],
    lines:[{description:"Starting fee",gross_amount:"3,50"},{description:"KM 12,682: LEI",quantity:"12,682",unit_price:"3,50",gross_amount:"44,39"},{description:"Waiting time 13:58 LEI",quantity:"13:58",unit_price:"35,00",gross_amount:"8,15"}]};
  const paths=["supplier_tax_id","merchant_city","invoice_number","transaction_time","issue_date","service_date","payment_date","trip_duration_minutes","trip_distance_km","fiscal_disclaimer"];
  const region=(field_path,transcription)=>({field_path,transcription,page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=paths.map(k=>region(k,doc[k]));
  for(const i of [1,2])for(const k of ["quantity","unit_price","gross_amount"])regions.push(region("lines["+i+"]."+k,doc.lines[i][k]));
  const norm=ctx.normalize(doc,"invoice","taxi_receipt",regions,"ro");
  for(const k of ["issue_date","service_date","payment_date"])assert.equal(norm.values[k],"2026-12-03",k);
  assert.ok(Math.abs(norm.values.trip_duration_minutes-(33+32/60))<1e-8);
  assert.equal(norm.values.trip_distance_km,12.682);
  assert.equal(norm.line_items[2].values.quantity_unit,"h");
  assert.ok(Math.abs(norm.line_items[2].values.quantity-(13*60+58)/3600)<1e-8);
  assert.equal(norm.values.vat_document_treatment,"supplier_not_vat_registered");
  assert.equal(norm.issues.length,0);
  assert.equal(doc.issue_date,"03-12-26");
  assert.equal(doc.trip_duration_minutes,"33:32");
  const noContext=ctx.normalize({...doc,supplier_tax_id:"39584745"},"invoice","taxi_receipt",regions,"ro");
  assert.equal(noContext.fields.issue_date.status,"ambiguous");
  assert.equal(noContext.fields.trip_duration_minutes.status,"ambiguous");
  const conflict=ctx.normalize({...doc,merchant_country:"US"},"invoice","taxi_receipt",regions,"ro");
  assert.equal(conflict.fields.issue_date.status,"ambiguous");
  const unclear=ctx.normalize(doc,"invoice","taxi_receipt",regions.filter(r=>r.field_path!=="issue_date"),"ro");
  assert.equal(unclear.fields.issue_date.status,"ambiguous");
  const badFare=structuredClone(doc);badFare.lines[2].gross_amount="9,15";
  assert.equal(ctx.normalize(badFare,"invoice","taxi_receipt",regions,"ro").fields.trip_duration_minutes.status,"ambiguous");
  assert.equal(ctx.normalize({issue_date:"23-12-26"},"invoice").values.issue_date,"2026-12-23");
  assert.equal(ctx.normalize({issue_date:"03-12-26"},"invoice").fields.issue_date.status,"ambiguous");
});

test("Explicit taxi note recovery does not claim independent visual verification",()=>{
  const doc={notes:["NR.AUTO SU-78-TDH","<<NEPLATITOR TVA>>"]};
  const corrections=ctx.taxiNotes(doc,"taxi_receipt");
  assert.equal(doc.vehicle_registration,"SU-78-TDH");
  assert.equal(doc.fiscal_disclaimer,"<<NEPLATITOR TVA>>");
  assert.equal(corrections.length,2);
  assert.ok(corrections.every(c=>c.reason==="labelled_note_candidate"));
  const conflict={notes:["NR.AUTO SU-78-TDH","NR.AUTO B-123-ABC"]};
  assert.equal(ctx.taxiNotes(conflict,"taxi_receipt").length,0);
  assert.equal(ctx.taxiNotes({notes:doc.notes},"handling_invoice").length,0);
});

test("Semantic shadow retains raw evidence, recognizes ambiguous numbers and dates, and does not change normalization",()=>{
  const doc={supplier_name:"Synthetic PFA",supplier_tax_id:"39584746",merchant_city:"SUCEAVA",currency:"LEI",issue_date:"03-12-26",trip_distance_km:"12,682",trip_duration_minutes:"33:32",grand_total:"3,50",lines:[{quantity:"1.000",unit_price:"3,50",gross_amount:"3,50"}]};
  const region=(field_path,transcription)=>({field_path,transcription,page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=["supplier_name","supplier_tax_id","merchant_city","issue_date","trip_distance_km","trip_duration_minutes"].map(k=>region(k,doc[k]));
  regions.push(region("lines[0].quantity","1.000"));
  const context={issuer_country:"RO",country_basis:"inferred",date_order:"DMY",decimal_separator:",",thousands_separator:".",evidence_paths:["supplier_name","merchant_city","supplier_tax_id"]};
  const item=(field_path,kind,raw,value,format,unit=null)=>({field_path,kind,raw,value,format,unit});
  const candidates=[item("issue_date","date","03-12-26","2026-12-03","DMY"),item("trip_distance_km","number","12,682","12.682","decimal_comma","km"),item("trip_duration_minutes","duration","33:32","33.533333","MM:SS","min"),item("lines[0].quantity","number","1.000","1","decimal_dot")];
  const norm=ctx.normalize(doc,"invoice","taxi_receipt",regions,"ro"),before=JSON.stringify(norm),original=JSON.stringify(doc);
  const audit=ctx.semantic(doc,regions,context,candidates,norm,"ro");
  assert.equal(audit.context.country_status,"context_candidate");
  assert.equal(audit.candidates.length,4);
  assert.equal(audit.candidates[0].status,"compatible");
  assert.equal(audit.candidates[1].interpreted,12.682);
  assert.ok(Math.abs(audit.candidates[2].interpreted-(33+32/60))<1e-8);
  assert.equal(audit.candidates[3].status,"agree");
  assert.equal(JSON.stringify(norm),before);
  assert.equal(JSON.stringify(doc),original);
  assert.equal(ctx.semantic(doc,regions,context,candidates,norm,"ro",true).status,"skipped_layout");
  assert.equal(ctx.semantic(doc,regions,null,null,norm,"ro").status,"unavailable");
  const bad=ctx.semantic(doc,regions,context,[item("issue_date","date","03-12-26","2026-12-04","DMY"),item("trip_distance_km","number","12,682","9999","decimal_comma"),item("trip_duration_minutes","duration","33:32","33.533333","MM:SS","h"),item("card_last4","number","1234","1234","explicit")],norm,"ro");
  assert.equal(bad.counts.rejected,2);
  assert.equal(bad.candidates.length,3);
  const wrong=ctx.semantic(doc,regions,context,[item("lines[0].quantity","number","1.000","1000","grouped_dot")],norm,"ro");
  assert.equal(wrong.counts.conflict,1);
  assert.equal(ctx.semantic(doc,regions.filter(r=>r.field_path!=="issue_date"),context,candidates.slice(0,1),norm,"ro").counts.rejected,1);
});

test("Semantic analysis follows individual document boundaries for nested and split layouts",()=>{
  const doc={issue_date:"03-12-26",payment_date:"03-12-26",merchant_city:"SUCEAVA"};
  const r=(field_path,transcription,box_2d)=>({field_path,transcription,page:1,box_2d,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=[r("issue_date",doc.issue_date,[10,10,20,20]),r("payment_date",doc.payment_date,[250,250,300,300]),r("merchant_city",doc.merchant_city,[30,30,40,40])];
  const candidates=["issue_date","payment_date"].map(field_path=>({field_path,kind:"date",raw:doc[field_path],value:"2026-12-03",format:"DMY",unit:null}));
  const context={issuer_country:"RO",country_basis:"inferred",date_order:"DMY",evidence_paths:["merchant_city"]};
  const baseline=ctx.normalize(doc,"invoice","generic_invoice",regions,"ro");
  const parent=ctx.semanticScope({multiple_documents_visible:false},true,[{x1:200,y1:200,x2:400,y2:400}],null,[{}]);
  const result=ctx.semantic(doc,regions,context,candidates,baseline,"ro",parent.blocked,parent);
  assert.equal(result.evidence_scope,"primary_with_exclusions");
  assert.equal(result.candidates[0].status,"compatible");
  assert.equal(result.candidates[1].status,"rejected");
  for(const hint of ["payment_slip","fuel_release","generic_receipt","handling_invoice"]){
    const child=ctx.semanticScope({multiple_documents_visible:false,nested_crop_background_visible:true},false,[],hint);
    assert.equal(child.kind,"foreground_crop");
    assert.equal(child.blocked,false);
    assert.equal(ctx.semantic(doc,regions,context,candidates,baseline,"ro",child.blocked,child).counts.compatible,2);
  }
  assert.equal(ctx.semanticScope({multiple_documents_visible:true},false,[],null).blocked,true);
  assert.equal(ctx.semanticScope({multiple_documents_visible:false},true,[],null).blocked,true);
  assert.equal(ctx.semanticScope({multiple_documents_visible:false},false,[],null).kind,"individual_document");
});

test("Hybrid normalization uses corroborated issuer context and jointly reconciles ambiguous line quantity and price",()=>{
  const doc={supplier_tax_id:"FR22531680445",merchant_city:"NANTERRE",supplier_name:"Synthetic issuer",issue_date:"03-12-26",currency:"EUR",grand_total:"2,50",lines:[{description:"Synthetic item",quantity:"1.000",unit_price:"2.500",gross_amount:"2,50"}]};
  const r=(field_path,transcription)=>({field_path,transcription,page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=["supplier_tax_id","merchant_city","supplier_name","issue_date","grand_total"].map(k=>r(k,doc[k]));
  for(const k of ["quantity","unit_price","gross_amount"])regions.push(r("lines[0]."+k,doc.lines[0][k]));
  const context={issuer_country:"FR",country_basis:"inferred",date_order:"DMY",decimal_separator:",",thousands_separator:".",evidence_paths:["supplier_tax_id","merchant_city","supplier_name"]};
  const item=(field_path,kind,raw,value,format)=>({field_path,kind,raw,value,format,unit:null});
  const candidates=[item("issue_date","date","03-12-26","2026-12-03","DMY"),item("lines[0].quantity","number","1.000","1","decimal_dot"),item("lines[0].unit_price","number","2.500","2.5","decimal_dot")];
  const scope=ctx.semanticScope({multiple_documents_visible:false},false,[],null);
  const original=JSON.stringify(doc);
  const {normalized,audit}=ctx.hybrid(doc,"invoice","generic_invoice",regions,"fr",null,context,candidates,scope);
  assert.equal(normalized.values.issue_date,"2026-12-03");
  assert.equal(normalized.line_items[0].values.quantity,1);
  assert.equal(normalized.line_items[0].values.unit_price.value,2.5);
  assert.equal(normalized.issuer_context.country,"FR");
  assert.equal(audit.applied.length,3);
  assert.equal(JSON.stringify(doc),original);
  const source={document_type:"invoice",extracted_data:doc,regions_data:regions,translation_metadata:{source_language:"fr"},review_metadata:{classification:{profile:"generic_invoice"},semantic_shadow:audit,semantic_scope:scope}};
  assert.equal(ctx.staleSemantic(source,doc),null);
  assert.equal(ctx.staleSemantic(source,{...doc,issue_date:"2026-03-12"}),"issue_date");
  assert.equal(ctx.staleSemantic(source,{...doc,merchant_city:"OTHER CITY"}),null);
  assert.equal(ctx.staleSemantic(source,{...doc,issue_date:"2026-12-03"}),null);
  assert.equal(ctx.staleSemantic(source,{...doc,issue_date:"2026-03-12"},new Set(["issue_date"])),null);
  const replay=ctx.storedSemantic(source,doc);
  assert.equal(ctx.hybrid(doc,"invoice","generic_invoice",regions,"fr",null,replay.context,replay.candidates,replay.scope).normalized.values.issue_date,"2026-12-03");
  const changed={...doc,issue_date:"2026-03-12"};
  const manual=new Set(["issue_date"]),manualInput=ctx.storedSemantic(source,changed,manual);
  assert.equal(ctx.hybrid(changed,"invoice","generic_invoice",regions,"fr",null,manualInput.context,manualInput.candidates,manualInput.scope,manual).normalized.values.issue_date,"2026-03-12");
  assert.equal(ctx.hybrid(doc,"invoice","generic_invoice",regions,"fr",null,{...context,issuer_country:"US"},candidates,scope).normalized.values.issue_date,"2026-12-03");
  const badFare={...doc,grand_total:"9,50",lines:[{...doc.lines[0],gross_amount:"9,50"}]};
  assert.equal(ctx.hybrid(badFare,"invoice","generic_invoice",regions,"fr",null,context,candidates,scope).normalized.fields["lines[0].quantity"].status,"ambiguous");
});

test("Explicit non-VAT registration remains separate from zero-rating and is not inferred from a missing tax",()=>{
  const doc={currency:"EUR",grand_total:"12.00",vat_total:"0.00",fiscal_disclaimer:"Not registered for VAT",lines:[]};
  const r=(field_path)=>({field_path,transcription:doc[field_path],page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=["vat_total","fiscal_disclaimer"].map(r);
  const candidates=[{field_path:"fiscal_disclaimer",kind:"vat_treatment",raw:doc.fiscal_disclaimer,value:"supplier_not_vat_registered",format:"explicit",unit:null}];
  const result=ctx.hybrid(doc,"invoice","generic_invoice",regions,"en",null,null,candidates,null);
  assert.equal(result.normalized.values.vat_document_treatment,"supplier_not_vat_registered");
  assert.equal(result.audit.applied[0].resolution,"ai_explicit_non_vat_declaration_and_zero_vat");
  assert.equal(ctx.hybrid({...doc,tax_rate:"20%"},"invoice","generic_invoice",regions,"en",null,null,candidates,null).normalized.values.vat_document_treatment,undefined);
  assert.equal(ctx.hybrid(doc,"invoice","generic_invoice",regions.slice(1),"en",null,null,candidates,null).normalized.values.vat_document_treatment,undefined);
});

test("Gemini date order needs no issuer corroboration; numeric readings retain independent proof requirements",()=>{
  const doc={supplier_name:"Synthetic restaurant SRL",merchant_city:"SUCEAVA",currency:"LEI",issue_date:"03/12/2026",payment_date:"03/12/2026",grand_total:"1.500"};
  const r=(field_path)=>({field_path,transcription:doc[field_path],page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=Object.keys(doc).map(r);
  const context={issuer_country:"RO",country_basis:"inferred",date_order:"DMY",evidence_paths:["merchant_city","currency"]};
  const candidates=["issue_date","payment_date"].map(field_path=>({field_path,kind:"date",raw:doc[field_path],value:"2026-12-03",format:"DMY",unit:null}));
  candidates.push({field_path:"grand_total",kind:"number",raw:"1.500",value:"1500",format:"grouped_dot",unit:null});
  const original=JSON.stringify(doc);
  const run=(c=context,items=candidates,rr=regions,manual=new Set(),language="ro",d=doc)=>ctx.hybrid(d,"invoice","payment_slip",rr,language,null,c,items,null,manual);
  const {normalized,audit}=run();
  for(const p of ["issue_date","payment_date"]){
    assert.equal(normalized.fields[p].status,"normalized");
    assert.equal(normalized.fields[p].value,"2026-12-03");
    assert.equal(normalized.fields[p].resolution,"ai_date_order_normalized");
    assert.equal(normalized.issues.some(i=>i.field_path===p&&i.requires_review!==false),false);
    assert.equal(normalized.values[p],"2026-12-03");
  }
  assert.equal(normalized.fields.grand_total.suggested_value,1500);
  assert.equal(normalized.values.grand_total,undefined);
  assert.equal(audit.applied.length,2);
  assert.equal(JSON.stringify(doc),original);
  assert.equal(run({...context,date_order:"MDY"}).normalized.fields.issue_date.value,"2026-12-03");
  assert.equal(run({...context,evidence_paths:["currency"]}).normalized.fields.issue_date.value,"2026-12-03");
  assert.equal(run(context,candidates,regions.filter(r=>r.field_path!=="issue_date")).normalized.fields.issue_date.value,null);
  assert.equal(run(context,candidates,regions,new Set(["issue_date"])).normalized.fields.issue_date.value,null);
  assert.equal(run(context,candidates,regions,new Set(),"en").normalized.fields.issue_date.value,"2026-12-03");
  const otherPage=regions.map(r=>r.field_path==="currency"?{...r,page:2}:r);
  assert.equal(run(context,candidates,otherPage).normalized.fields.issue_date.value,"2026-12-03");
  const foreign={...doc,currency:"USD"};
  assert.equal(run(context,candidates,regions.map(r=>r.field_path==="currency"?{...r,transcription:"USD"}:r),new Set(),"ro",foreign).normalized.fields.issue_date.value,"2026-12-03");
  const duplicate={...candidates[0],format:"MDY",value:"2026-03-12"};
  assert.equal(run(context,[...candidates,duplicate]).normalized.fields.issue_date.value,null);
  const wrongLanguage=run(context,candidates,regions,new Set(),"en").normalized.fields.issue_date;
  assert.equal(wrongLanguage.value,"2026-12-03");
  // 029: no printed city, issuer country or address; only the date is relevant.
  const taxi={issue_date:"03-12-26",currency:"LEI",fiscal_disclaimer:"<<NEPLATITOR TVA>>",grand_total:"77,14",trip_duration_minutes:"30:37"};
  const taxiRegions=Object.keys(taxi).map(field_path=>({...r(field_path),transcription:taxi[field_path]}));
  const taxiDate={field_path:"issue_date",kind:"date",raw:taxi.issue_date,value:"2026-12-03",format:"DMY",unit:null};
  const taxiContext={issuer_country:"RO",country_basis:"inferred",date_order:"DMY",evidence_paths:["fiscal_disclaimer"]};
  const taxiRun=(items=[taxiDate],context=taxiContext)=>ctx.hybrid(taxi,"invoice","taxi_receipt",taxiRegions,"ro",null,context,items,null);
  assert.equal(taxiRun().normalized.values.issue_date,"2026-12-03");
  assert.equal(taxiRun([taxiDate],null).normalized.values.issue_date,"2026-12-03");
  assert.equal(taxiRun().normalized.fields.trip_duration_minutes.status,"ambiguous");
  assert.equal(taxiRun().normalized.values.grand_total,77.14);
  assert.equal(taxiRun([{...taxiDate,value:"2026-12-04"}]).normalized.fields.issue_date.status,"ambiguous");
  assert.equal(taxiRun([{...taxiDate,raw:"04-12-26"}]).normalized.fields.issue_date.status,"ambiguous");
  assert.equal(taxiRun([{...taxiDate,value:"2026-03-12",format:"MDY"}]).normalized.values.issue_date,"2026-03-12");
  const stored={document_type:"invoice",extracted_data:doc,regions_data:regions,translation_metadata:{source_language:"ro"},review_metadata:{classification:{profile:"payment_slip"},semantic_shadow:audit}};
  const replay=ctx.storedSemantic(stored,doc);
  assert.equal(run(replay.context,replay.candidates).normalized.fields.issue_date.value,"2026-12-03");
  assert.equal(ctx.staleSemantic(stored,doc),null);
  assert.equal(ctx.staleSemantic(stored,{...doc,merchant_city:"OTHER CITY"}),null);
  assert.equal(ctx.staleSemantic(stored,{...doc,currency:"USD"}),null);
});


test("Gemini contextual photo links: 028-style multi-option tip, brand and missing bill date",()=>{
 const names=["canonicalCurrency","printedAmountCurrency","canonicalNumber","canonicalDate","validIsoDay","dateEvidenceClear","receiptMinor","cardPaymentMethod","financialProfile","financialDay","financialTransactionStatus","assistantMoney","validatePhotoRelationships","contextualPhotoProof"];
 const source=edge.match(/^const ISO_CURRENCIES=.*$/m)[0]+"\n"+names.map(name=>{
   const a=edge.indexOf("function "+name+"("),b=edge.indexOf("\nfunction ",a+1),c=edge.indexOf("\nasync function ",a+1),d=edge.indexOf("\nconst ",a+1);
   assert.ok(a>=0,name);
   return edge.slice(a,Math.min(...[b,c,d].filter(x=>x>=0)));
 }).join("\n");
 const ctx={};vm.runInNewContext(source+"\nthis.proof=contextualPhotoProof;this.validate=validatePhotoRelationships;",ctx);
 const offer="Optional gratuity [ ] 10% = 56.3 - Total: 619.3 [ ] 12% = 67.56 - Total: 630.56 [ ] 15% = 84.45 - Total: 647.45";
 const day="2026-12-03";
 const record=(id,profile,doc,values)=>({id,state:"approved",reviewed_data:doc,
   regions_data:Object.entries(doc).filter(([,v])=>typeof v==="string").map(([field_path,transcription])=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]})),
   review_metadata:{classification:{profile},normalization:{approved:{values}}}});
 const bill=record("bill","crew_expense_receipt",{supplier_name:"Example Restaurant",currency:"RON",grand_total:"563,00",gratuity_offer:offer},{currency:"RON",grand_total:563});
 const pos=record("pos","payment_slip",{supplier_name:"Example Legal SRL",commercial_brand:"EXAMPLE RESTAURANT",currency:"LEI",grand_total:"619.30",payment_amount:"619.30",payment_method:"Visa Debit",transaction_status:"Tranzactie Aprobata",payment_date:"03/12/2026"},{currency:"RON",grand_total:619.30,payment_date:day});
 const pair={a:1,b:2,status:"linked",kind:"payment_for",tip_minor:5630,tip_quote:"10% = 56.3 - Total: 619.3",evidence:"Same merchant brand, printed tip and approved POS."};
 const before=JSON.stringify([bill,pos]);
 assert.equal(ctx.validate({pairs:[pair]},2).length,1);
 const result=ctx.proof(bill,pos,pair);
 assert.equal(result.amount_minor,56300);assert.equal(result.evidence.payment_total_minor,61930);
 assert.equal(result.evidence.gratuity_minor,5630);assert.equal(result.evidence.date_basis,"payment_date_only");
 assert.equal(result.payment_result,"confirmed");assert.equal(JSON.stringify([bill,pos]),before);
 for(const p of [{...pair,status:"unlinked"},{...pair,status:"uncertain"},{...pair,kind:"other"},{...pair,tip_minor:1},{...pair,tip_quote:"12% = 67.56 - Total: 630.56"},{...pair,tip_quote:"10% = 56.3 - Total: 619.3 [ ] 12% = 67.56"}])
   assert.equal(ctx.proof(bill,pos,p),null);
 const mutate=(r,changes,values={})=>record(r.id,r.review_metadata.classification.profile,{...r.reviewed_data,...changes},{...r.review_metadata.normalization.approved.values,...values});
 assert.equal(ctx.proof(bill,mutate(pos,{transaction_status:"DECLINED"}),pair),null);
 assert.equal(ctx.proof(bill,mutate(pos,{commercial_brand:"OTHER RESTAURANT"}),pair),null);
 assert.equal(ctx.proof(bill,mutate(pos,{currency:"EUR"},{currency:"EUR"}),pair),null);
 assert.equal(ctx.proof(mutate(bill,{issue_date:"2026-12-04"},{issue_date:"2026-12-04"}),pos,pair),null);
 assert.equal(ctx.proof(mutate(bill,{gratuity_offer:"10% = 55.30"}),pos,{...pair,tip_quote:"10% = 55.30"}),null);
 assert.equal(ctx.proof({...bill,regions_data:bill.regions_data.filter(r=>r.field_path!=="gratuity_offer")},pos,pair),null);
 const pairs=[];for(let a=1;a<=4;a++)for(let b=a+1;b<=4;b++)pairs.push({a,b,status:"unlinked",kind:"none",tip_minor:0,tip_quote:"",evidence:"Different transactions."});
 assert.equal(ctx.validate({pairs},4).length,6);
 assert.equal(ctx.validate({pairs:pairs.slice(1)},4),null);
 assert.equal(ctx.validate({pairs:[...pairs.slice(1),pairs[1]]},4),null);
 assert.equal(ctx.validate({pairs:[{...pair,a:2,b:1}]},2),null);
 const sql=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261216150000_contextual_photo_financial_links.sql"),"utf8");
 assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g)||[]).length,1);
 assert.equal((sql.match(/end \$function\$;/g)||[]).length,1);
 assert.match(sql,/same_photo_contextual/);
 assert.match(sql,/new\.amount_minor \+ \(new\.evidence->>'gratuity_minor'\)::bigint/);
});


test("029 elapsed format and hourly taxi tariff normalize without issuer corroboration",()=>{
  const doc={currency:"LEI",grand_total:"77,14",trip_duration_minutes:"30:37",lines:[
    {description:"Start fee",quantity:"1",unit_price:"4,99",gross_amount:"4,99"},
    {description:"Rate LEI/km",quantity:"12,890",unit_price:"4,99",gross_amount:"64,32"},
    {description:"Rate LEI/hour",quantity:"9:25",unit_price:"49,90",gross_amount:"7,83"}]};
  const r=(field_path,transcription)=>({field_path,transcription,page:1,box_2d:[10,10,20,20],script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const regions=[r("trip_duration_minutes",doc.trip_duration_minutes),r("lines[2].description","TARIF LEI/ORA"),...["quantity","unit_price","gross_amount"].map(k=>r("lines[2]."+k,doc.lines[2][k]))];
  const candidate={field_path:"trip_duration_minutes",kind:"duration",raw:"30:37",format:"MM:SS",unit:"min",value:"30.62"};
  const run=(c=candidate,rr=regions,d=doc,manual=new Set())=>ctx.hybrid(d,"invoice","taxi_receipt",rr,"ro",null,null,[c],null,manual);
  const {normalized,audit}=run();
  assert.ok(Math.abs(normalized.values.trip_duration_minutes-(30+37/60))<1e-8);
  assert.equal(normalized.fields.trip_duration_minutes.resolution,"ai_elapsed_format_normalized");
  assert.ok(Math.abs(normalized.line_items[2].values.quantity-565/3600)<1e-8);
  assert.equal(normalized.line_items[2].values.quantity_unit,"h");
  assert.equal(normalized.issues.some(i=>["trip_duration_minutes","lines[2].quantity"].includes(i.field_path)),false);
  assert.equal(audit.applied.some(x=>x.field_path==="trip_duration_minutes"),true);
  assert.equal(run({...candidate,raw:"31:37"}).normalized.fields.trip_duration_minutes.status,"ambiguous");
  assert.ok(Math.abs(run({...candidate,unit:"h"}).normalized.values.trip_duration_minutes-(30+37/60))<1e-8);
  assert.ok(Math.abs(run({...candidate,unit:null,value:"30:37"}).normalized.values.trip_duration_minutes-(30+37/60))<1e-8);
  assert.ok(Math.abs(run({...candidate,unit:null,value:""}).normalized.values.trip_duration_minutes-(30+37/60))<1e-8);
  assert.equal(run({...candidate,format:"unknown"}).normalized.fields.trip_duration_minutes.status,"ambiguous");
  assert.equal(run(candidate,regions,doc,new Set(["trip_duration_minutes"])).normalized.fields.trip_duration_minutes.status,"ambiguous");
  assert.equal(run(candidate,regions.filter(r=>r.field_path==="trip_duration_minutes")).normalized.fields["lines[2].quantity"].status,"invalid");
  // Match the actual second reprocessing result, not a translated hourly label.
  const actual=structuredClone(doc);actual.lines[2].description="ST 9:25";
  const actualRegions=regions.map(r=>r.field_path==="lines[2].description"?{...r,transcription:"ST 9:25"}:r);
  const production=run({...candidate,unit:null,value:"30:37"},actualRegions,actual).normalized;
  assert.ok(Math.abs(production.values.trip_duration_minutes-(30+37/60))<1e-8);
  assert.ok(Math.abs(production.line_items[2].values.quantity-565/3600)<1e-8);
  assert.equal(production.issues.some(i=>["trip_duration_minutes","lines[2].quantity"].includes(i.field_path)),false);
  assert.equal(run(candidate,actualRegions.filter(r=>r.field_path!=="lines[2].gross_amount"),actual).normalized.fields["lines[2].quantity"].status,"invalid");
  const wrong=structuredClone(doc);wrong.lines[2].gross_amount="8,00";
  const wrongRegions=regions.map(r=>r.field_path==="lines[2].gross_amount"?{...r,transcription:"8,00"}:r);
  assert.equal(run(candidate,wrongRegions,wrong).normalized.fields["lines[2].quantity"].status,"invalid");
});


// Synthetic post-tax card fee: exact printed checkpoint and fee region evidence.
const postTaxFixture=()=>({currency:"EUR",subtotal:"517.30",vat_total:"108.63",grand_total:"644.71",
  lines:[
    {description:"Services",net_amount:"482.02"},
    {description:"Third party",net_amount:"31.50"},
    {description:"Disbursement fee (12%)",net_amount:"3.78"},
    {description:"Credit Card Fee (3%)",gross_amount:"18.78",net_amount:null,vat_rate:null,vat_amount:null}
  ]});
const postTaxRegions=()=>[
  hRegion("subtotal","517.30",[641,868,650,912]),
  hRegion("vat_total","108.63",[658,868,668,912]),
  hRegion("lines[3].description","Credit Card Fee (3%)",[679,412,690,558]),
  hRegion("lines[3].gross_amount","18.78",[676,876,686,912]),
  hRegion("grand_total","644.71",[695,853,706,906])
];
test("Post-tax card fee extends the hierarchy, not the pre-tax net ledger",()=>{
  const doc=postTaxFixture(),before=JSON.stringify(doc),report=arun(doc,postTaxRegions());
  assert.equal(report.hierarchical_shadow.structure,"post_tax_payment_fee");
  assert.equal(report.hierarchical_shadow.status,"consistent_candidate");
  assert.equal(report.hierarchical_arbitration.status,"source_layout_corroborated");
  assert.equal(report.hierarchical_arbitration.fee_path,"lines[3].gross_amount");
  assert.equal(byId(report,"invoice_subtotal_plus_vat").status,"superseded");
  assert.equal(report.warnings.length,0);
  assert.equal(byId(report.hierarchical_shadow,"post_tax_payment_fee_percentage").expected_minor,1878);
  assert.equal(JSON.stringify(doc),before);
});
test("Post-tax interpretation cannot suppress uncertain layout, competing arithmetic or wrong fee rate",()=>{
  for(const change of [
    r=>r.pop(),
    r=>r[1].visual_clarity="slight_uncertainty",
    r=>r[2].box_2d=[630,412,640,558],
    r=>r[3].transcription="18.79",
    r=>r[3].page=2,
    r=>r.push({...r[0]})
  ]){
    const regions=postTaxRegions();change(regions);
    const report=arun(postTaxFixture(),regions);
    assert.equal(report.hierarchical_arbitration,undefined);
    assert.equal(byId(report,"invoice_subtotal_plus_vat").status,"conflict");
  }
  for(const change of [
    d=>d.grand_total="644.72",
    d=>d.lines[3].description="Credit Card Fee (4%)",
    d=>{d.lines[3].gross_amount="18.79";d.grand_total="644.72";},
    d=>d.lines[0].net_amount="482.03",
    d=>d.lines[3].net_amount="18.78",
    d=>d.lines[3].gross_amount="18.78 USD",
    d=>d.lines[0].quantity="1", // handled separately below
    d=>d.lines.push({...d.lines[3]})
  ]){
    const doc=postTaxFixture();change(doc);
    if(doc.lines[0].quantity){doc.lines[0].unit_price="480.00";}
    const report=arun(doc,postTaxRegions());
    assert.equal(report.hierarchical_arbitration,undefined);
    assert.equal(byId(report,"invoice_subtotal_plus_vat").status,"conflict");
  }
});
test("Post-tax fee evidence is evaluated in the original page coordinate space",()=>{
  const regions=postTaxRegions().map(r=>{const [y1,x1,y2,x2]=r.box_2d;return {...r,box_2d:[x1,1000-y2,x2,1000-y1]};});
  const report=arun(postTaxFixture(),regions);
  assert.equal(report.hierarchical_arbitration.source_reading_rotation,270);
  assert.equal(report.warnings.length,0);
});
test("Invoice extraction schema includes document VAT rate and keeps city tax semantics",()=>{
  assert.match(edge,/\.\.\.\(!NON_EXPENSE_PROFILES\.includes\(profile\)\?\["tax_rate"\]:\[\]\)/);
  assert.match(edge,/city_tax_receipt:\["property_name","guest_name","stay_start","stay_end","night_count","tax_rate"\]/);
  assert.match(fs.readFileSync(path.join(__dirname,"../site/ramp-review.js"),"utf8"),/tax_rate:"VAT rate"/);
});

 
// 035-inspired synthetic fixture: all values are read, but the displayed basic
// rate is not a payable component. Checkpoint boxes are synthetic test evidence.
const structuredDoc=()=>({currency:"EUR",grand_total:"1.011,70",notes:[],lines:[
  ["Basic Handling Fee","575"],["Deicing Unit","635.00"],["Toilet Service","50.00"],["Trash","15.00"],
  ["Crew Transfer","130.00"],["Landing Fee","54.40"],["Lighting Fee","61.20"],["Parking Fee","39.10"],
  ["Security Charge","4.50"],["Passenger Fee","10.50"],["Disbursement Fee (7 %)","12"]
].map(([description,gross_amount])=>({description,gross_amount}))});
const structuredGraph=()=>({groups:[
  {label:"Subtotal C",amount:"830",currency:"EUR",page:1,label_box:[630,300,640,500],amount_box:[630,550,640,610],members:["r1","r2","r3","r4"]},
  {label:"Subtotal D",amount:"169.70",currency:"EUR",page:1,label_box:[660,700,670,840],amount_box:[660,900,670,960],members:["r5","r6","r7","r8","r9"]},
  {label:"GENERAL TOTAL",amount:"181.70",currency:"EUR",page:1,label_box:[750,700,760,840],amount_box:[750,900,760,960],members:["g1","r10"]}
],total_members:["g0","g2"],excluded_rows:[0]});
const structuredRegions=doc=>[hRegion("grand_total",doc.grand_total,[867,548,889,639]),
  ...doc.lines.map((r,i)=>hRegion("lines["+i+"].gross_amount",r.gross_amount,[300+i*20,570,310+i*20,610]))];
const structuredRun=(doc=structuredDoc(),graph=structuredGraph(),regions=structuredRegions(doc),profile="handling_invoice")=>
  arbCtx.attach(doc,"invoice",profile,arbCtx.legacy(doc,"invoice",profile,[],regions),regions,graph);
test("Printed financial checkpoint graph reconciles 035 with one exclusion confirmation, never deleting the displayed tariff",()=>{
  const doc=structuredDoc(),before=JSON.stringify(doc),report=structuredRun(doc);
  assert.equal(report.hierarchical_shadow.structure,"printed_financial_graph");
  assert.equal(report.hierarchical_shadow.status,"consistent_candidate");
  assert.equal(byId(report.hierarchical_shadow,"printed_group_0").actual_minor,83000);
  assert.equal(byId(report.hierarchical_shadow,"printed_group_1").actual_minor,16970);
  assert.equal(byId(report.hierarchical_shadow,"printed_group_2").actual_minor,18170);
  assert.equal(byId(report.hierarchical_shadow,"printed_graph_payable").actual_minor,101170);
  assert.equal(report.hierarchical_arbitration.review_path,"lines[0].gross_amount");
  assert.equal(report.hierarchical_arbitration.status,"operator_layout_confirmation_required");
  assert.equal(byId(report,"invoice_line_gross_sum").status,"superseded");
  assert.equal(report.warnings.length,1);
  assert.match(report.warnings[0],/^Needs verification: lines\[0\]\.gross_amount/);
  assert.equal(JSON.stringify(doc),before);
  assert.equal(structuredRun(doc,structuredGraph(),structuredRegions(doc),"generic_invoice").hierarchical_arbitration.review_path,"lines[0].gross_amount");
});
test("Invalid graphs, mismatched totals, duplicate references and unlocalized checkpoints preserve legacy conflicts",()=>{
  for(const mutate of [
    g=>g.groups[0].amount="829",
    g=>g.groups[0].members.push("r0"),
    g=>g.groups[0].members.push("r1"),
    g=>g.groups[0].members=["g0"],
    g=>g.total_members=["g0"],
    g=>g.groups[1].page=2,
    g=>g.groups[1].currency="RON",
    g=>g.groups[0].amount_box=[300,570,310,610],
    g=>g.excluded_rows=[]
  ]){
    const graph=structuredGraph();mutate(graph);
    const report=structuredRun(structuredDoc(),graph);
    assert.equal(report.hierarchical_arbitration,undefined);
    assert.equal(byId(report,"invoice_line_gross_sum").status,"conflict");
  }
  for(const mutate of [r=>r.pop(),r=>r[1].transcription="576",r=>r[1].page=2,r=>r[1].visual_clarity="ambiguous"]){
    const doc=structuredDoc(),regions=structuredRegions(doc);mutate(regions);
    assert.equal(structuredRun(doc,structuredGraph(),regions).hierarchical_arbitration,undefined);
  }
  const doc=structuredDoc();doc.grand_total="1010.70";
  assert.equal(structuredRun(doc).hierarchical_arbitration,undefined);
  assert.equal(structuredRun(structuredDoc(),null).hierarchical_arbitration,undefined);
  assert.equal(structuredRun(structuredDoc(),structuredGraph(),structuredRegions(structuredDoc()),"payment_slip").hierarchical_arbitration,undefined);
});
test("Structured reconciliation does not remove competing warnings or source values",()=>{
  const doc=structuredDoc();doc.payment_amount="1000";
  const report=structuredRun(doc);
  assert.equal(byId(report,"invoice_full_payment_total").status,"conflict");
  assert.ok(report.warnings.some(w=>w.includes("payment_amount")));
  assert.ok(report.warnings.some(w=>w.startsWith("Needs verification: lines[0].gross_amount")));
  const taxed=structuredDoc();taxed.vat_total="0";
  assert.equal(structuredRun(taxed).hierarchical_arbitration,undefined);
});
test("Financial graph is captured in the existing request and rebuilt on approval and pending review",()=>{
  assert.match(edge,/financial_structure:FINANCIAL_STRUCTURE_SCHEMA/);
  assert.match(edge,/financial_structure:financialInput/);
  assert.match(edge,/financial_structure:financialStructure/);
  assert.match(edge,/crossContext\.financialStructure=source\.review_metadata\?\.financial_structure/);
  assert.match(edge,/originalRegions,source\.review_metadata\?\.financial_structure\)/);
  assert.match(edge,/record\.review_metadata\?\.financial_structure,record\.regions_data/);
});

test("035 actual checkpoint tokens and source boxes resolve contextual E as EUR without changing OCR",()=>{
  const doc=structuredDoc();
  const graph={groups:[
    {page:1,label:"Subtotal C:",amount:"830",members:["r1","r2","r3","r4"],currency:"EURO",label_box:[715,353,725,421],amount_box:[713,550,724,571]},
    {page:1,label:"Subtotal D",amount:"169.70",members:["r5","r6","r7","r8","r9"],currency:"E",label_box:[663,716,675,779],amount_box:[658,916,669,954]},
    {page:1,label:"GENERAL TOTAL",amount:"181.70",members:["g1","r10"],currency:"EURO",label_box:[727,668,740,774],amount_box:[723,911,735,949]}
  ],excluded_rows:[0],total_members:["g0","g2"]};
  const boxes=[[414,198,424,221],[480,567,491,605],[516,571,527,602],[552,571,562,602],[605,569,616,606],
    [420,916,431,948],[438,917,449,949],[456,918,467,950],[473,922,484,947],[522,921,534,952],[694,932,705,947]];
  const regions=[hRegion("grand_total",doc.grand_total,[868,548,888,637]),...doc.lines.map((r,i)=>hRegion("lines["+i+"].gross_amount",r.gross_amount,boxes[i]))];
  const before=JSON.stringify({doc,graph,regions});
  const report=structuredRun(doc,graph,regions);
  assert.equal(report.hierarchical_shadow.status,"consistent_candidate");
  assert.equal(byId(report.hierarchical_shadow,"printed_group_1").actual_minor,16970);
  assert.equal(byId(report.hierarchical_shadow,"printed_graph_payable").actual_minor,101170);
  assert.equal(report.hierarchical_arbitration.review_path,"lines[0].gross_amount");
  assert.equal(report.warnings.length,1);
  assert.equal(JSON.stringify({doc,graph,regions}),before);
  for(const mutate of [
    g=>g.groups.forEach(x=>x.currency="E"),
    g=>g.groups[1].currency="RON",
    g=>g.groups[2].currency="USD",
    g=>g.groups[1].page=2,
    g=>g.groups[1].amount_box=boxes[5],
    g=>g.groups[1].amount="169.71"
  ]){
    const changed=structuredClone(graph);mutate(changed);
    const failed=structuredRun(doc,changed,regions);
    assert.equal(failed.hierarchical_arbitration,undefined);
    assert.equal(byId(failed,"invoice_line_gross_sum").status,"conflict");
  }
  const ron={...doc,currency:"RON"};
  const mixed=structuredClone(graph);mixed.groups[0].currency="RON";mixed.groups[2].currency="RON";
  assert.equal(structuredRun(ron,mixed,regions).hierarchical_arbitration,undefined);
  const c={};vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.currency=canonicalCurrency;",c);
  assert.equal(c.currency("E").value,null);
});

test("Final invoice prompt prioritizes indexed fee label and amount evidence",()=>{
  assert.match(edge,/FINAL INVOICE EVIDENCE CHECK/);
  assert.match(edge,/put the fee evidence FIRST in regions/);
  assert.match(edge,/lines\[i\]\.description/);
  assert.match(edge,/lines\[i\]\.net_amount or lines\[i\]\.gross_amount/);
  assert.match(edge,/A financial_structure checkpoint or a note is NOT a substitute/);
  assert.match(edge,/type==="invoice"&&!NON_EXPENSE_PROFILES\.includes\(profile\)\?FINANCIAL_FEE_EVIDENCE_PROMPT/);
});
test("037 amounts: preserve a terminal colon on the printed fee label, require actual evidence",()=>{
  const doc={currency:"EUR",subtotal:"785.50",vat_total:"164.96",grand_total:"978.97",
    lines:[...["220.00","105.70","75.00","90.00","30.00","48.16","163.20","1.36","24.00","22.50","5.58"].map(net_amount=>({description:"Service",net_amount})),
      {description:"Credit Card Fee (3%)",gross_amount:"28.51",net_amount:null,vat_rate:null,vat_amount:null}]};
  const regions=[hRegion("subtotal","785.50",[663,850,671,896]),hRegion("vat_total","164.96",[682,850,690,896]),hRegion("grand_total","978.97",[718,845,727,895])];
  // Fee regions are deliberately synthetic: they were absent from the actual extraction.
  assert.equal(arun(doc,regions).hierarchical_arbitration,undefined);
  const label=hRegion("lines[11].description","Credit Card Fee (3%):",[700,420,710,580]);
  const amount=hRegion("lines[11].gross_amount","28.51 EUR",[700,850,710,896]);
  const report=arun(doc,[...regions,label,amount]);
  assert.equal(report.hierarchical_arbitration.status,"source_layout_corroborated");
  assert.equal(report.warnings.length,0);
  assert.equal(byId(report.hierarchical_shadow,"post_tax_payment_fee_percentage").expected_minor,2851);
  const colonDoc=structuredClone(doc);colonDoc.lines[11].description="Credit Card Fee (3%):";
  assert.equal(arun(colonDoc,[...regions,label,amount]).hierarchical_arbitration.status,"source_layout_corroborated");
  for(const changed of [{...label,transcription:"Credit Card Fee (4%):"},{...label,visual_clarity:"ambiguous"},{...label,box_2d:[700,860,710,896]}]){
    assert.equal(arun(doc,[...regions,changed,amount]).hierarchical_arbitration,undefined);
  }
  assert.equal(arun(doc,[...regions,label,{...amount,transcription:"28.51 USD"}]).hierarchical_arbitration,undefined);
});
