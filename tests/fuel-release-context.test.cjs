const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.normalize=normalizeDocument;this.station=fuelStationCandidate;this.flight=reconcileFuelFlightReference;this.temp=canonicalFuelTemperature;this.check=documentCrossChecks;this.sequence=fuelSequenceReference;",ctx);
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

const region=(field_path,transcription,box_2d,page=1)=>({field_path,transcription,box_2d,page,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
function fuelSample(){
  const d={supplier_name:"Airport Altenrhein AG",merchant_city:"Altenrhein",merchant_country:"CH",meter_sequence_number:"7104",meter_identifier:"002519",aircraft_registration:"YR-DDN",delivery_date:"01.12.2026",fuel_type:"JET A-1",delivered_quantity:"2005",quantity_unit:"L",reported_quantity:"2024",reported_quantity_unit:"L",fuel_temperature:"4.9 Grad C",reported_quantity_temperature:"15 Grad C",delivered_volume_basis:"Menge Abg. Temp.",handwritten_entries:[]};
  const r=[region("meter_sequence_number","Lfd.Nr. 7104",[390,200,415,400]),region("meter_identifier","Zähler 002519",[390,410,415,600]),region("delivered_volume_basis","Menge Abg. Temp.",[460,200,480,400]),region("delivered_quantity","2005 L",[460,650,480,800]),region("fuel_temperature","4.9 Grad C",[435,650,455,800])];
  return {d,r};
}
test("Explicit temperature words normalize across languages without guessing a scale",()=>{
  for(const [raw,expected] of [["4.9 Grad C",4.9],["15 Grad C",15],["4,9 degrés C",4.9],["15 grade Celsius",15],["15 degrees Celsius",15],["15 grados C",15],["59 degrees Fahrenheit",15],["−2 °C",-2],["4.9 C",4.9]]){
    assert.ok(Math.abs(ctx.temp(raw).value-expected)<1e-8,raw);
  }
  for(const raw of ["4.9","4.9 Grad","4.9 degrees","4.9 °","4.9 K","15 Grad C 2024 L","999 C"]){
    assert.notEqual(ctx.temp(raw).status,"ok",raw);
  }
});
test("Actual and corrected volumes remain distinct with a directional check, not a mass or exact conversion",()=>{
  const {d,r}=fuelSample(),n=ctx.normalize(d,"fuel_release","fuel_release",r);
  assert.equal(n.values.fuel_temperature,4.9);
  assert.equal(n.values.reported_quantity_temperature,15);
  assert.equal(n.fuel.delivered_volume_temperature_c,4.9);
  assert.equal(n.fuel.delivered_volume_temperature_source,"actual_temperature_label_and_mean_reading");
  assert.equal(n.fuel.litres,2005);
  assert.equal(n.fuel.reported_quantity,2024);
  assert.equal(n.fuel.kilograms,null);
  assert.equal(n.fuel.temperature_volume_check.delta_litres,19);
  assert.equal(n.fuel.temperature_volume_check.delta_percent,.947631);
  assert.equal(n.fuel.temperature_volume_check.scope,"direction_only_not_exact_conversion");
  assert.equal(ctx.check(d,"fuel_release","fuel_release",[],r).checks.find(c=>c.id==="fuel_temperature_volume_direction").status,"consistent");
  assert.equal(ctx.check({...d,reported_quantity:"1986"},"fuel_release","fuel_release",[],r).checks.find(c=>c.id==="fuel_temperature_volume_direction").status,"conflict");
  assert.equal(ctx.normalize(d,"fuel_release","fuel_release",[]).fuel.temperature_volume_check,null);
  assert.equal(ctx.normalize(d,"fuel_release","fuel_release",r.map((x,i)=>i===4?{...x,page:2}:x)).fuel.temperature_volume_check,null);
  assert.equal(ctx.normalize({...d,reported_quantity_unit:"kg"},"fuel_release","fuel_release",r).fuel.temperature_volume_check,null);
  assert.equal(ctx.normalize({...d,delivered_volume_temperature:"4.9 Grad C"},"fuel_release","fuel_release",[]).fuel.temperature_volume_check.status,"consistent");
});
test("Meter sequence can suggest a document reference without conflating meter identity or assigning an airport",()=>{
  const {d,r}=fuelSample(),n=ctx.normalize(d,"fuel_release","fuel_release",r);
  assert.equal(n.values.meter_identifier,"002519");
  assert.equal(n.values.meter_sequence_number,"7104");
  assert.equal(n.values.meter_start,undefined);
  assert.equal(n.values.meter_finish,undefined);
  assert.equal(n.fields.release_number.suggested_value,"7104");
  assert.equal(n.values.release_number,undefined);
  assert.equal(n.fields.airport.suggested_value,"LSZR");
  assert.equal(n.values.airport_icao,undefined);
  assert.equal(ctx.normalize({...d,release_number:"R-777"},"fuel_release","fuel_release",r).values.release_number,"R-777");
  assert.equal(ctx.sequence(d,[]),null);
  assert.equal(ctx.sequence(d,[{...r[0],transcription:"Zähler 7104"}]),null);
  assert.equal(ctx.sequence(d,[{...r[0],visual_clarity:"ambiguous"}]),null);
  assert.equal(ctx.normalize({...d,merchant_country:"AT"},"fuel_release","fuel_release",r).fields.airport,undefined);
  assert.equal(ctx.normalize({...d,supplier_name:"Fuel Service Altenrhein AG"},"fuel_release","fuel_release",r).fields.airport,undefined);
});
test("New fuel fields are available in both review interfaces",()=>{
  for(const p of ["site/ramp-review.js","site/vision-review.js"]){
    const src=read(p);
    for(const field of ["meter_identifier","meter_sequence_number","delivered_volume_basis","merchant_city","merchant_country"])assert.ok(src.includes(field));
  }
  assert.match(read("site/ramp-review.js"),/Suggested release reference:/);
});

test("Multilingual supplier countries resolve to airport catalog codes without changing raw data",()=>{
  for(const name of ["CH","Switzerland","Schweiz","Suisse","Svizzera","Elveția","Suiza"]){
    const d={supplier_name:"AIRPORT ALTENRHEIN AG",merchant_city:"ALTENRHEIN",merchant_country:name};
    for(const [type,profile,path] of [["fuel_release","fuel_release","airport"],["invoice","handling_invoice","airport_icao"]]){
      const n=ctx.normalize(d,type,profile);
      assert.equal(n.fields[path]?.suggested_value,"LSZR",name);
      assert.equal(n.values.airport_icao,undefined);
    }
    assert.equal(d.merchant_country,name);
  }
  for(const name of ["Austria","unknown","CH / AT",""]){
    const n=ctx.normalize({supplier_name:"Airport Altenrhein AG",merchant_city:"Altenrhein",merchant_country:name},"fuel_release","fuel_release");
    assert.equal(n.fields.airport,undefined,name);
  }
});
test("Country matching supports other operators, not a document-specific exception",()=>{
  const d={supplier_name:"Linate Airport",merchant_city:"Linate",merchant_country:"Italia"};
  assert.equal(ctx.normalize(d,"invoice","handling_invoice").fields.airport_icao?.suggested_value,"LIML");
  const invalid={...d,merchant_country:"Deutschland"};
  assert.equal(ctx.normalize(invalid,"invoice","handling_invoice").fields.airport_icao,undefined);
});
test("Airport is always available in compact aviation review even when no extraction or suggestion exists",()=>{
  const s=read("site/ramp-review.js");
  const start=s.indexOf("  const invoiceFields="),end=s.indexOf("  // Confidence Engine v1",start);
  assert.ok(start>=0&&end>start);
  const sandbox={};
  vm.runInNewContext(s.slice(start,end)+"\nthis.paths=fieldsFor;",sandbox);
  for(const [type,profile,path] of [["fuel_release","fuel_release","airport"],["invoice","handling_invoice","airport_icao"],["invoice","fuel_invoice","airport_icao"]]){
    assert.ok(sandbox.paths({},type,profile).includes(path));
  }
  assert.ok(!sandbox.paths({},"invoice","taxi_receipt").includes("airport_icao"));
  assert.match(s,/supplierAirportCandidate\?\.\(doc\)/);
});


test("Printed litre punctuation and digit-by-digit meter words normalize without guessing",()=>{
  const helper={};
  vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.unit=canonicalUnit;this.words=fuelWords;this.normalize=normalizeDocument;",helper);
  for(const s of ["lt.","LT.","l.","ltr.","L"])assert.equal(helper.unit(s).value,"L");
  assert.equal(helper.unit("gal.").value,null);
  assert.equal(helper.words("one one seven eight").value,1178);
  assert.equal(helper.words("one one seven eight litres").unit,"L");
  assert.equal(helper.words("one thousand one hundred seventy eight").value,1178);
  for(const s of ["one one seventy eight","zero one one seven eight","one one seven unknown","one one seven eight kilograms litres"])assert.equal(helper.words(s),null,s);
  const d={quantity_unit:"lt.",delivered_quantity:"1178",fuel_quantity_words:"one one seven eight",meter_start:"93498902",meter_finish:"93500080",fueling_requested_time:"05:46",fueling_start_time:"06:03",fueling_end_time:"06:10"};
  const n=helper.normalize(d,"fuel_release","fuel_release");
  assert.equal(n.values.quantity_unit,"L");
  assert.equal(n.fuel.litres,1178);
  assert.equal(n.values.fueling_requested_time,"05:46");
  assert.equal(n.values.fueling_arrival_time,undefined);
  assert.equal(n.fields.fuel_quantity_words.value,1178);
  assert.ok(read("site/ramp-review.js").includes("fueling_requested_time"));
  assert.ok(read("site/vision-review.js").includes("fueling_requested_time"));
});