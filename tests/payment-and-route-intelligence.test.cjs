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

test("Localized currencies normalize without changing the printed source",()=>{
  for(const raw of ["TL","₺","TRY"]){
    const d={currency:raw,grand_total:"675,00",payment_amount:"675,00",lines:[]};
    assert.equal(ctx.normalize(d,"invoice","taxi_receipt").values.currency,"TRY");
    assert.equal(paymentCheck(d).status,"consistent");
    assert.equal(d.currency,raw);
  }
  assert.equal(ctx.normalize({currency:"$",grand_total:"10",lines:[]},"invoice","generic_receipt").values.currency,undefined);
});
test("All invoice profiles request independent POS identifiers and fiscal wording",()=>{
  for(const profile of ["taxi_receipt","hotel_bill","generic_invoice","payment_slip"]){
    for(const k of ["authorization_code","transaction_time","terminal_id","merchant_identifier","bank_reference","pos_transaction_number","fiscal_disclaimer"])
      assert.ok(schema.schema(profile).properties[k],profile+" "+k);
  }
});
test("Continuous receipt identifies logical sections without making another expense or proving settlement",()=>{
  const section=vm.runInNewContext(edge.slice(edge.indexOf("function integratedReceiptSections("),edge.indexOf("function completenessTargets("))+"\nintegratedReceiptSections",{canonicalCurrency:r=>({value:r==="TL"?"TRY":null}),canonicalNumber:r=>({value:Number(String(r).replace(",","."))}),printedAmountCurrency:()=>null});
  const d={card_last4:"6437",payment_amount:"675,00",grand_total:"675,00",currency:"TL",transaction_reference:"633592097454",lines:[{description:"Fare",gross_amount:"600,00"},{description:"Fee",gross_amount:"75,00"}]};
  const regions=[{field_path:"card_last4",visual_clarity:"clear",page:1,box_2d:[200,200,220,500]},{field_path:"payment_amount",visual_clarity:"clear",page:1,box_2d:[300,200,330,500]},{field_path:"grand_total",visual_clarity:"clear",page:1,box_2d:[800,200,830,500]}];
  const result=section(d,regions,"taxi_receipt");
  assert.equal(result.expense_count,1);
  assert.equal(result.payment_outcome_verified,false);
  assert.equal(section({...d,payment_amount:"700"},regions,"taxi_receipt"),null);
  assert.equal(section(d,regions,"payment_slip"),null);
  assert.equal(section(d,regions.map(r=>({...r,box_2d:[300,200,330,500]})),"taxi_receipt"),null);
});

test("Explicit local currency on the payment amount cannot reconcile against a different currency",()=>{
  const d={currency:"EUR",grand_total:"675",payment_amount:"675 TL",lines:[]};
  assert.equal(paymentCheck(d).status,"inconclusive");
  assert.equal(paymentCheck({...d,currency:"TRY"}).status,"consistent");
});

test("Public transport ticket fields preserve reference and validity separately from travel times",()=>{
  const j=schema.schema("public_transport_ticket");
  for(const k of ["ticket_reference","ticket_valid_from","ticket_valid_until","route_from","route_to","route_via","travel_class","fare_type","transport_mode","journey_type","tax_rate"])assert.ok(j.properties[k],k);
  assert.equal(j.properties.trip_departure_time,undefined);
  assert.match(edge,/public_transport_ticket:"public_transport"/);
});
test("Public transport is a selectable accounting category without changing POS extraction identity",()=>{
  const page=fs.readFileSync(path.join(__dirname,"..","site/index.html"),"utf8");
  const ramp=fs.readFileSync(path.join(__dirname,"..","site/ramp-review.js"),"utf8");
  const categories=fs.readFileSync(path.join(__dirname,"..","site/financial-categories.js"),"utf8");
  assert.match(page,/<option value="public_transport">Public Transport<\/option>/);
  assert.match(ramp,/\["public_transport","Public transport"\]/);
  assert.match(ramp,/profile==="payment_slip"\?"":suggestedCategory/);
  assert.match(categories,/payment_slip:\["POS SLIP","card"\]/);
  assert.match(edge,/public_transport_ticket:"public_transport"/);
});
