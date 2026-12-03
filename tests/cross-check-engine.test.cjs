const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const ctx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.run=documentCrossChecks;this.mca=mathematicalConfidence;this.normalize=normalizeDocument;",ctx);
const invoice={currency:"RON",subtotal:"200.00",vat_total:"42.00",grand_total:"242.00",aircraft_registration:"YR-ABC",flight_number:"ABC123",service_date:"07.11.2026",lines:[{description:"Synthetic handling",quantity:"1",unit_price:"200.00",net_amount:"200.00",vat_rate:"21%",vat_amount:"42.00"}]};
const item=(role,value,page=2,currency=null,target_currency=null,line_index=null)=>({role,value,page,currency,target_currency,line_index,box_2d:[1,1,2,2]});
const evidence=[item("aircraft_registration","YR-ABC",1),item("aircraft_registration","YR ABC",2),item("flight_number","ABC123",1),item("flight_number","ABC123",2),item("service_date","07.11.2026",1),item("service_date","07.11.2026",2),item("period_start","01.11.2026",1),item("period_end","20.11.2026",1),item("exchange_rate","5.00",1,"EUR","RON"),item("foreign_line_net","40.00",1,"EUR",null,0),item("handling_basic","30.00",2,"EUR"),item("handling_additional_total","10.00",2,"EUR"),item("handling_total","40.00",2,"EUR",null,0),item("airport_landing","0",2,"EUR"),item("airport_lighting","0",2,"EUR"),item("airport_passenger","0",2,"EUR"),item("airport_security","0",2,"EUR"),item("airport_parking","0",2,"EUR"),item("airport_total","0",2,"EUR"),item("charge_note_grand_total","48.40",2,"EUR")];
const byId=(report,id)=>report.checks.find(c=>c.id===id);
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
  assert.match(edge,/cross_check_evidence:_crossEvidence,\.\.\.structured/);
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
