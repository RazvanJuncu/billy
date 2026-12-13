const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.normalize=normalizeDocument;this.check=documentCrossChecks;this.debit=reconcileNamedAccountDebit;this.airport=taxiRouteAirport;",ctx);
const schema={};
vm.runInNewContext(edge.slice(edge.indexOf("const BASE_INVOICE_FIELDS ="),edge.indexOf("const CLASSIFIER_SCHEMA ="))+
  "\nthis.schema=invoiceSchemaFor;",schema);
const sample=()=>({customer_name:"Example Aviation SRL",supplier_name:"Example Transport",invoice_issuer:"Example Platform",issuer_tax_id:"EE123456789",commercial_brand:"Example Ride",
  payment_evidence:"Debitat Example Aviation SRL",payment_amount:"69.90",currency:"RON",grand_total:"69.90",lines:[],route_from:"Terminal, Bucharest Henri Coanda Airport (OTP)",pickup_city:"Bucharest"});
const evidence=d=>["payment_amount","payment_evidence"].map(field_path=>({field_path,transcription:d[field_path],visual_clarity:"clear"}));
const paymentCheck=d=>ctx.check(d,"invoice","taxi_receipt").checks.find(c=>c.id==="invoice_full_payment_total");
test("Issuer and supplier are independent and full payment facts are optional schema fields",()=>{
  for(const p of ["generic_invoice","taxi_receipt","fuel_invoice","payment_slip"]){
    const json=schema.schema(p);
    for(const k of ["supplier_name","supplier_tax_id","invoice_issuer","issuer_tax_id","commercial_brand","payment_amount","payment_evidence"]){
      assert.ok(json.properties[k],p+" missing "+k);
      assert.equal(json.required.filter(x=>x===k).length,1);
    }
  }
  for(const k of ["pickup_city","dropoff_city","pickup_country","dropoff_country"])assert.ok(schema.schema("taxi_receipt").properties[k]);
});
test("Explicit named debit is a reported account charge, never a card or automatic settlement",()=>{
  const d=sample();
  assert.equal(ctx.debit(d,evidence(d)).length,2);
  assert.equal(d.payment_method,"account debit");
  assert.equal(d.transaction_status,"debited");
  assert.equal(d.card_last4,undefined);
  assert.equal(d.card_brand,undefined);
  for(const variant of [
    {payment_evidence:"DEBIT"},
    {payment_evidence:"Debited to Other Company"},
    {payment_amount:null},
    {transaction_status:"declined"},
    {payment_method:"VISA"},
    {card_last4:"1234"}
  ]){
    const other={...sample(),...variant};
    assert.equal(ctx.debit(other,evidence(other)).length,0);
  }
  const unclear=sample();assert.equal(ctx.debit(unclear,[]).length,0);
  const mismatch=sample();assert.equal(ctx.debit(mismatch,[...evidence(mismatch).slice(0,1),{field_path:"payment_amount",transcription:"79.90",visual_clarity:"clear"}]).length,0);
});
test("Printed full payment amount is compared independently; absence or different currency is not proof",()=>{
  const d=sample();
  assert.equal(paymentCheck(d).status,"consistent");
  assert.equal(paymentCheck({...d,payment_amount:"79.90"}).status,"conflict");
  assert.equal(paymentCheck({...d,payment_amount:"69.90 EUR"}).status,"inconclusive");
  assert.equal(paymentCheck({...d,payment_amount:null}),undefined);
  const norm=ctx.normalize(d,"invoice","taxi_receipt",evidence(d));
  assert.equal(norm.amounts.payment_amount.value,69.9);
});
test("Airport code in a printed taxi route resolves without fabricating raw ICAO or flight",()=>{
  const d=sample(),n=ctx.normalize(d,"invoice","taxi_receipt",evidence(d));
  assert.equal(n.values.pickup_airport_icao,"LROP");
  assert.equal(n.values.pickup_airport_iata,"OTP");
  assert.equal(n.values.service_country,"RO");
  assert.equal(n.values.airport_icao,"LROP");
  assert.equal(d.airport_icao,undefined);
  assert.equal(d.flight_number,undefined);
  assert.equal(ctx.airport("City Center, OTP"),null);
  assert.equal(ctx.airport("Heathrow Airport (OTP)"),null);
  const two=ctx.normalize({...d,route_to:"Heathrow Airport (LHR)"},"invoice","taxi_receipt");
  assert.equal(two.values.pickup_airport_icao,"LROP");
  assert.equal(two.values.dropoff_airport_icao,"EGLL");
  assert.equal(two.values.airport_icao,undefined);
});
test("Review and titles use new facts without replacing supplier identity",()=>{
  const ramp=read("site/ramp-review.js"),review=read("site/vision-review.js"),index=read("site/documents-index.js");
  for(const key of ["payment_amount","payment_evidence","invoice_issuer","issuer_tax_id","commercial_brand","pickup_city"]){
    assert.ok(ramp.includes(key));assert.ok(review.includes(key));
  }
  assert.match(index,/const brand=tidy\(d\.commercial_brand\)/);
  assert.match(index,/const readVendor=value\(d,"supplier_name","property_name","operator_name"\)/);
  assert.match(edge,/getPageCount\(\)===1/);
  assert.match(edge,/limitedTargets\|\|completenessTargets/);
});
