const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const ctx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.run=documentCrossChecks;",ctx);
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
  assert.match(edge,/loadCrossCheckEvidence\(principal,source.id\)/);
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
