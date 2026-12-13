const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.normalize=normalizeDocument;this.station=fuelStationCandidate;this.flight=reconcileFuelFlightReference;",ctx);
const sample=()=>({release_number:"LHR2-26-123456",delivery_station_code:"LHR2",aircraft_registration:"YR-ABC",flight_number:"ABC ABC",destination:"CDG",supplier_name:"Example Energy PLC",supplier_tax_id:"GB123456789",fuel_service_operator:"Example Fuel Services Ltd",fuel_service_operator_tax_id:"GB987654321",delivery_document_issuer:"Example Fuel Services Ltd",delivery_document_issuer_tax_id:"GB987654321",handwritten_entries:[]});
const clear=(field_path,transcription)=>({field_path,transcription,visual_clarity:"clear",alternate_readings:[]});
test("Distinct supplier and service operator identities remain intact",()=>{
  const d=sample(),n=ctx.normalize(d,"fuel_release","fuel_release");
  assert.equal(n.values.supplier_tax_id,"GB123456789");
  assert.equal(n.values.fuel_service_operator_tax_id,"GB987654321");
  assert.equal(n.values.delivery_document_issuer_tax_id,"GB987654321");
  assert.equal(d.supplier_name,"Example Energy PLC");
});
test("Printed station and matching serial generate a review candidate, never an assigned airport",()=>{
  const d=sample(),r=[clear("delivery_station_code","LHR2")];
  const n=ctx.normalize(d,"fuel_release","fuel_release",r);
  assert.equal(n.fields.airport.suggested_value,"EGLL");
  assert.equal(n.values.airport_icao,undefined);
  assert.equal(n.values.destination,"LFPG");
  assert.equal(n.issues.find(i=>i.field_path==="airport").code,"station_candidate");
  assert.equal(ctx.station(d,[]),null);
  assert.equal(ctx.station({...d,release_number:"ABC2-26-123456"},r),null);
  assert.equal(ctx.station(d,[{...r[0],visual_clarity:"ambiguous"}]),null);
  const conflict=ctx.normalize({...d,airport:"CDG"},"fuel_release","fuel_release",r);
  assert.equal(conflict.issues.find(i=>i.field_path==="airport").code,"station_conflict");
});
test("Printed registration-related reference is retained without fabricating a flight number",()=>{
  const d=sample(),r=[clear("flight_number","ABC ABC")];
  assert.equal(ctx.flight(d,r).length,2);
  assert.equal(d.flight_reference,"ABC ABC");
  assert.equal(d.flight_number,null);
  assert.equal(r[0].field_path,"flight_reference");
  const n=ctx.normalize(d,"fuel_release","fuel_release",r);
  assert.equal(n.values.flight_reference,"ABC ABC");
  assert.equal(n.values.flight_number,undefined);
  for(const raw of ["MYJ850","ABC DEF","ABC123"]){
    const other={...sample(),flight_number:raw};
    assert.equal(ctx.flight(other,[clear("flight_number",raw)]).length,0);
  }
  assert.equal(ctx.flight(sample(),[]).length,0);
});
test("Fuel review exposes new fields and airport suggestion",()=>{
  const ramp=read("site/ramp-review.js"),review=read("site/vision-review.js");
  for(const k of ["fuel_service_operator_tax_id","delivery_document_issuer","delivery_document_issuer_tax_id","delivery_station_code","flight_reference","parking_stand"]){
    assert.ok(ramp.includes(k));assert.ok(review.includes(k));
  }
  assert.match(ramp,/Suggested delivery airport:/);
});
