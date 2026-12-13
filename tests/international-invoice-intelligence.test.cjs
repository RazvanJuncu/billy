const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts"),ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.number=canonicalNumber;this.parse=parseAmount;this.normalize=normalizeDocument;this.check=documentCrossChecks;this.tax=taxIdAssessment;this.move=reconcileHandlingMovement;this.station=handlingStationCandidate;",ctx);
test("Strict Swiss grouped amounts work in the canonical parser and legacy fuel amount path",()=>{
  for(const raw of ["1'241.80","1’241.80","1ʼ241.80","CHF 1'241.80","1'241.80 CHF","1 241,80","1.241,80","1,241.80"]){
    assert.equal(ctx.number(raw).value,1241.8,raw);
  }
  assert.equal(ctx.number("1'234'567").value,1234567);
  assert.equal(ctx.number("-1’241.80").value,-1241.8);
  assert.equal(ctx.parse("1'241.80"),1241.8);
  for(const raw of ["12'41.80","1'24'567.80","1'241,80.00","1'241 567.80","1''241.80","1'241.80abc"])
    assert.notEqual(ctx.number(raw).status,"ok",raw);
  assert.equal(ctx.number("1,241").status,"ambiguous");
});
test("Swiss UID checksum is validated without changing raw source value",()=>{
  const uid="CHE-105.518.032 MWST";
  assert.equal(ctx.tax(uid).status,"checksum_valid");
  assert.equal(ctx.tax("CHE-105.518.033 MWST").status,"invalid_checksum");
  assert.equal(ctx.tax("CHE-105.518.03 MWST").status,"invalid_format");
  assert.equal(ctx.tax("CHE-105.518.032 TVA").value,"CHE105518032");
  const d={supplier_tax_id:uid,customer_tax_id:"RO17591289"};
  const n=ctx.normalize(d,"invoice","handling_invoice");
  assert.equal(n.fields.supplier_tax_id.raw,uid);
  assert.equal(n.values.supplier_tax_id,"CHE105518032");
  assert.equal(d.supplier_tax_id,uid);
});
test("Swiss totals and explicitly exempt rows validate without treating unknown VAT as zero",()=>{
  const lines=[320,682,5,154.8,74].map((net,i)=>({net_amount:String(net),quantity:"1",unit_price:String(net),vat_rate:i===4?"8.1%":"*"}));
  const d={currency:"CHF",subtotal:"1'235.80",vat_total:"6.00",grand_total:"1'241.80",payment_amount:"1241.80",lines,notes:["*) VAT exempted in accordance with Article 23"]};
  const n=ctx.normalize(d,"invoice","handling_invoice");
  assert.equal(n.values.grand_total,1241.8);
  assert.equal(n.line_items[0].values.vat_treatment,"exempt");
  const checks=ctx.check(d,"invoice","handling_invoice").checks;
  for(const id of ["invoice_subtotal_plus_vat","invoice_full_payment_total","invoice_line_net_sum"])
    assert.equal(checks.find(c=>c.id===id).status,"consistent");
  assert.ok(["consistent","rounding"].includes(checks.find(c=>c.id==="invoice_mixed_vat_expected").status));
  const unknown={...d,lines:lines.map((l,i)=>i===1?{...l,vat_rate:null}:l)};
  assert.ok(!ctx.check(unknown,"invoice","handling_invoice").checks.some(c=>c.id==="invoice_mixed_vat_expected"));
  assert.ok(!ctx.check({...d,notes:[]},"invoice","handling_invoice").checks.some(c=>c.id==="invoice_mixed_vat_expected"));
});
test("Numeric movement references are distinguished from assigned flight numbers only with source context",()=>{
  const d={flight_number:"459472",notes:["459472 Arrival LIML 19:12Z"]};
  const r=[{field_path:"flight_number",transcription:"459472",visual_clarity:"clear",alternate_readings:[]}];
  assert.equal(ctx.move(d,r).length,2);
  assert.equal(d.service_reference,"459472");assert.equal(d.flight_number,null);
  assert.equal(r[0].field_path,"service_reference");
  for(const other of [{flight_number:"459472",notes:[]},{flight_number:"MYJ867",notes:["MYJ867 Arrival LIML"]}]){
    assert.equal(ctx.move(other,r).length,0);
  }
});
test("Handling station candidate requires an exact airport operator name and compatible country",()=>{
  const d={supplier_name:"Airport Altenrhein AG",merchant_city:"Altenrhein",merchant_country:"CH"};
  assert.equal(ctx.station(d).icao,"LSZR");
  const n=ctx.normalize(d,"invoice","handling_invoice");
  assert.equal(n.fields.airport_icao.suggested_value,"LSZR");
  assert.equal(n.values.airport_icao,undefined);
  assert.equal(ctx.station({...d,supplier_name:"Taxi Altenrhein AG"}),null);
  assert.equal(ctx.station({...d,merchant_country:"AT"}),null);
  assert.equal(ctx.station({...d,merchant_city:"Zurich"}),null);
});
test("Payment date is distinct and business review fields are exposed",()=>{
  const d={issue_date:"01.12.2026",service_date:"25.11.2026",payment_date:"02.12.2026"};
  const n=ctx.normalize(d,"invoice","handling_invoice");
  assert.equal(n.values.issue_date,"2026-12-01");
  assert.equal(n.values.service_date,"2026-11-25");
  assert.equal(n.values.payment_date,"2026-12-02");
  for(const p of ["site/ramp-review.js","site/vision-review.js"])for(const f of ["supplier_email","customer_tax_id","payment_date"])assert.ok(read(p).includes(f));
  assert.equal(read("site/airport-intelligence.js"),read("supabase/functions/billy-vision/airport-intelligence.js"));
  assert.match(read("site/ramp-review.js"),/Checksum-valid alternatives/);
});
