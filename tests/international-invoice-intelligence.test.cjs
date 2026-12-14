const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts"),ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.number=canonicalNumber;this.parse=parseAmount;this.normalize=normalizeDocument;this.check=documentCrossChecks;this.tax=taxIdAssessment;this.move=reconcileHandlingMovement;this.station=handlingStationCandidate;this.shareUnits=sharedQuantityUnitRegions;this.sharePaid=sharedPaidSentenceRegions;this.evidenceTargets=missingInvoiceEvidenceTargets;this.mergeEvidence=mergeInvoiceEvidence;this.markerRequests=missingVatMarkerRegions;this.recoverMarkers=applyRecoveredVatMarkers;",ctx);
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

const vatRegion=(field_path,transcription,box_2d,page=1)=>({field_path,transcription,box_2d,page,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
function mixedVatSample(){
  const lines=[320,682,5,154.8,74].map((net,i)=>({net_amount:String(net),quantity:"1",unit_price:String(net),vat_rate:i===4?"8.1":"*"}));
  const d={vat_column_heading:"VAT",currency:"CHF",subtotal:"1'235.80",vat_total:"6.00",grand_total:"1'241.80",lines,notes:["*) VAT exempted in accordance with Article 23"]};
  const r=[vatRegion("vat_column_heading","VAT",[100,900,120,950]),...lines.map((l,i)=>vatRegion("lines["+i+"].vat_rate",l.vat_rate,[150+i*30,908,170+i*30,944]))];
  return {d,r};
}
test("A bare decimal VAT rate in a generic tax column needs localized aligned header, marked exemptions and consistent independent totals",()=>{
  const {d,r}=mixedVatSample();
  const n=ctx.normalize(d,"invoice","handling_invoice",r);
  assert.equal(n.fields["lines[4].vat_rate"].value,8.1);
  assert.equal(n.fields["lines[4].vat_rate"].raw,"8.1");
  assert.equal(n.fields["lines[4].vat_rate"].unit,"%");
  assert.equal(n.fields["lines[4].vat_rate"].resolution,"tax_column_and_invoice_arithmetic");
  assert.equal(n.line_items[0].values.vat_treatment,"exempt");
  assert.equal(n.line_items[0].values.vat_rate,undefined);
  assert.equal(n.line_items[0].derived.basis,"explicit_exemption_and_net_amount");
  assert.ok(["consistent","rounding"].includes(ctx.check(d,"invoice","handling_invoice",[],r).checks.find(c=>c.id==="invoice_mixed_vat_expected").status));
  for(const [doc,regions] of [[d,[]],[d,r.slice(1)],[d,r.map((x,i)=>i===5?{...x,page:2}:x)],[d,r.map((x,i)=>i===5?{...x,box_2d:[270,500,290,540]}:x)],[{...d,vat_total:"8.10",grand_total:"1243.90"},r],[{...d,notes:[]},r],[{...d,lines:d.lines.map((l,i)=>i===0?{...l,vat_rate:null}:l)},r]]){
    assert.equal(ctx.normalize(doc,"invoice","handling_invoice",regions).fields["lines[4].vat_rate"].status,"ambiguous");
  }
  assert.equal(d.lines[4].vat_rate,"8.1");
});
test("Explicit rate headings support bare integers, generic VAT labels do not turn tax codes into rates",()=>{
  const d={currency:"EUR",vat_column_heading:"VAT %",lines:[{net_amount:"100",vat_rate:"19"}]};
  const r=[vatRegion("vat_column_heading","VAT %",[100,900,120,950]),vatRegion("lines[0].vat_rate","19",[150,908,170,944])];
  assert.equal(ctx.normalize(d,"invoice","generic_invoice",r).fields["lines[0].vat_rate"].value,19);
  assert.equal(ctx.normalize({...d,vat_column_heading:"VAT"}, "invoice","generic_invoice",[ {...r[0],transcription:"VAT"},r[1]]).fields["lines[0].vat_rate"].status,"ambiguous");
});
test("Explicit exemption remains distinct from genuine zero rating and is restored only from localized marker evidence",()=>{
  const {d,r}=mixedVatSample();
  const doc={...d,lines:d.lines.map((l,i)=>i===0?{...l,vat_rate:"0%"}:l)};
  assert.equal(ctx.normalize(doc,"invoice","handling_invoice",r).line_items[0].values.vat_treatment,"exempt");
  const noMarker=r.map((x,i)=>i===1?{...x,transcription:"0%"}:x);
  assert.equal(ctx.normalize(doc,"invoice","handling_invoice",noMarker).line_items[0].values.vat_treatment,"zero_rate");
  assert.equal(ctx.normalize({...doc,notes:[]},"invoice","handling_invoice",r).line_items[0].values.vat_treatment,"zero_rate");
  assert.equal(doc.lines[0].vat_rate,"0%");
});

test("Missing VAT marker is flagged and only localized positive reread restores exemption",()=>{
  const {d,r}=mixedVatSample();
  d.notes=[") VAT exempted in accordance with Article 23"];
  for(let i=0;i<4;i++){d.lines[i].vat_rate="";r[i+1].transcription="";}
  const before=ctx.normalize(d,"invoice","handling_invoice",r);
  assert.equal(before.issues.filter(i=>i.code==="vat_marker_missing").length,4);
  assert.equal(before.fields["lines[4].vat_rate"].status,"ambiguous");
  const requests=ctx.markerRequests(d,r);
  assert.equal(requests.length,4);
  assert.equal(ctx.recoverMarkers(d,r,requests,requests.map(x=>({field_path:x.field_path,page:x.page,value:"*",clarity:"unclear"}))).length,0);
  assert.equal(ctx.recoverMarkers(d,r,requests,requests.map(x=>({field_path:x.field_path,page:x.page,value:"*",clarity:"clear"}))).length,4);
  const after=ctx.normalize(d,"invoice","handling_invoice",r);
  assert.equal(after.fields["lines[4].vat_rate"].value,8.1);
  assert.equal(after.line_items[0].values.vat_treatment,"exempt");
  assert.equal(after.issues.filter(i=>i.code==="vat_marker_missing").length,0);
  assert.equal(d.notes[0],") VAT exempted in accordance with Article 23");
  const unresolved=r.map(x=>({...x,visual_reason:null}));
  assert.equal(ctx.normalize(d,"invoice","handling_invoice",unresolved).fields["lines[4].vat_rate"].status,"ambiguous");
});
test("Missing marker recovery requires aligned localized tax heading and a matching exemption note",()=>{
  const {d,r}=mixedVatSample();
  d.lines[0].vat_rate="";r[1].transcription="";
  assert.equal(ctx.markerRequests({...d,notes:[]},r).length,0);
  assert.equal(ctx.markerRequests(d,r.map((x,i)=>i===1?{...x,box_2d:[150,100,170,130]}:x)).length,0);
  assert.equal(ctx.markerRequests(d,r.filter(x=>x.field_path!=="vat_column_heading")).length,0);
});
test("A localized POS transaction date provides a canonical payment date without changing raw data",()=>{
  const d={issue_date:"01.12.2026",currency:"CHF",grand_total:"875.00"};
  const r=[vatRegion("issue_date",d.issue_date,[100,100,120,200])];
  assert.equal(ctx.normalize(d,"invoice","payment_slip",r).values.payment_date,"2026-12-01");
  assert.equal(d.payment_date,undefined);
  assert.equal(ctx.normalize(d,"invoice","payment_slip",[]).values.payment_date,undefined);
  assert.equal(ctx.normalize(d,"invoice","handling_invoice",r).values.payment_date,undefined);
  assert.equal(ctx.normalize({...d,payment_date:"02.12.2026"},"invoice","payment_slip",r).values.payment_date,"2026-12-02");
});

test("Parenthesized VAT percentage header supports nearby aligned right-hand cells, not distant columns",()=>{
 const lines=[0.74,42.4,7.82,314.9,9.5,11,28,760].map(x=>({net_amount:String(x),vat_rate:"0"}));
 const d={vat_column_heading:"VAT (%)",currency:"EUR",subtotal:"1174.36",vat_total:"0",grand_total:"1174.36",vat_summary_treatment:"Excluded",vat_excluded_base:"1174.36",lines};
 const r=[vatRegion("vat_column_heading","VAT (%)",[456,845,466,888]),...lines.map((l,i)=>vatRegion("lines["+i+"].vat_rate","0",[474+i*15,902,483+i*15,912])),vatRegion("vat_summary_treatment","Excluded",[620,600,632,660]),vatRegion("vat_excluded_base","1174.36",[620,670,632,740])];
 const n=ctx.normalize(d,"invoice","handling_invoice",r);
 assert.equal(n.issues.filter(i=>i.code==="rate_unit_missing").length,0);
 assert.ok(n.line_items.every(l=>l.values.vat_rate===0));
 assert.equal(n.values.vat_document_treatment,"excluded");
 assert.equal(ctx.normalize({...d,vat_excluded_base:"100"},"invoice","handling_invoice",r).values.vat_document_treatment,undefined);
 const distant=r.map(x=>x.field_path.endsWith(".vat_rate")?{...x,box_2d:[x.box_2d[0],980,x.box_2d[2],990]}:x);
 assert.equal(ctx.normalize(d,"invoice","handling_invoice",distant).issues.filter(i=>i.code==="rate_unit_missing").length,8);
});
test("Unlocalized issuer country does not block independent airport, tax and month-name date corroboration",()=>{
 const d={issue_date:"01/12/2026",payment_date:"01/12/2026",merchant_country:"FRANCE",supplier_tax_id:"FR77453630642",airport_icao:"LFLB",arrival_datetime:"01 Dec 2026 15:59z",departure_datetime:"01 Dec 2026 17:00z",transaction_status:"PAID",payment_amount:"1174.36",grand_total:"1174.36"};
 const r=Object.keys(d).filter(k=>k!=="merchant_country").map(k=>vatRegion(k,d[k],[100,100,120,200]));
 const n=ctx.normalize(d,"invoice","handling_invoice",r);
 assert.equal(n.values.issue_date,"2026-12-01");
 assert.equal(n.values.payment_date,"2026-12-01");
 assert.equal(ctx.normalize({...d,merchant_country:"United States"},"invoice","handling_invoice",r).values.issue_date,undefined);
 assert.equal(ctx.normalize({...d,transaction_status:null},"invoice","handling_invoice",r).values.payment_date,undefined);
});
test("Directional callsigns and agreeing printed airport code pairs stay distinct",()=>{
 const n=ctx.normalize({arrival_flight_number:"MYJ794",departure_flight_number:"MYJ828",arrival_airport:"LSZR - ACH - Altenrhein",departure_destination:"LRSB - SBZ - Sibiu/Turnisor"},"invoice","handling_invoice");
 assert.equal(n.values.arrival_flight_number,"MYJ794");
 assert.equal(n.values.departure_flight_number,"MYJ828");
 assert.equal(n.values.arrival_airport,"LSZR");
 assert.equal(n.values.departure_destination,"LRSB");
});
test("Shared quantity and unit evidence needs exact numeric and unit agreement",()=>{
 const d={reported_quantity:"1483",reported_quantity_unit:"L",delivered_quantity:"1471",quantity_unit:"L"};
 const r=[vatRegion("reported_quantity","1483L",[645,749,663,883]),vatRegion("delivered_quantity","1471L",[620,749,639,882])];
 const shared=ctx.shareUnits(d,r,"fuel_release");
 assert.equal(shared.length,2);
 assert.equal(shared.find(x=>x.field_path==="reported_quantity_unit").transcription,"1483L");
 assert.equal(ctx.shareUnits({...d,reported_quantity_unit:"kg"},r,"fuel_release").length,1);
 assert.equal(ctx.shareUnits(d,[...r,vatRegion("reported_quantity_unit","kg",[645,749,663,883])],"fuel_release").length,1);
 assert.equal(ctx.shareUnits({...d,reported_quantity:"1484"},r,"fuel_release").length,1);
});

test("Evidence-only VAT recovery accepts ordered matching rows and rejects overlays or mismatches",()=>{
 const lines=[0.74,42.4,7.82,314.9,9.5,11,28,760].map((x,i)=>({description:"Charge "+i,net_amount:String(x),vat_rate:"0"}));
 const d={vat_column_heading:"VAT (%)",currency:"EUR",subtotal:"1174.36",vat_total:"0",grand_total:"1174.36",lines};
 const base=[vatRegion("vat_column_heading","VAT (%)",[456,849,466,892])];
 const targets=ctx.evidenceTargets(d,base);
 const rows=lines.map((l,i)=>({field_path:"lines["+i+"].vat_rate",page:1,box_2d:[474+i*15,902,483+i*15,912],transcription:"0",script_type:"printed",clarity:"clear",row_description:l.description,date_role:null}));
 const r=base.slice();
 assert.equal(targets.length,8);
 assert.equal(ctx.mergeEvidence(d,r,targets,rows).length,8);
 assert.equal(ctx.normalize(d,"invoice","handling_invoice",r).issues.filter(i=>i.code==="rate_unit_missing").length,0);
 assert.equal(ctx.mergeEvidence(d,base.slice(),targets,rows.slice(0,7)).length,0);
 assert.equal(ctx.mergeEvidence(d,base.slice(),targets,rows,[{x1:890,x2:940,y1:470,y2:490}]).length,0);
 assert.equal(ctx.mergeEvidence(d,base.slice(),targets,rows.map((r,i)=>i===0?{...r,row_description:"Wrong charge"}:r)).length,0);
 assert.equal(ctx.mergeEvidence(d,base.slice(),targets,rows.map((r,i)=>i===0?{...r,transcription:"5"}:r)).length,0);
 assert.equal(ctx.mergeEvidence(d,base.slice(),targets,rows.map((r,i)=>i===0?{...r,box_2d:rows[1].box_2d}:r)).length,0);
 assert.equal(ctx.evidenceTargets(d,r).length,0);
});
test("A clear explicit paid sentence supports its date but not contradictory or absent OCR fields",()=>{
 const d={payment_evidence:"Paid on 01/12/2026 by credit card for 1,174.36€",payment_date:"01/12/2026",payment_method:"credit card",payment_amount:"1,174.36",grand_total:"1174.36",transaction_status:"PAID",merchant_country:"FRANCE"};
 const r=[vatRegion("payment_evidence",d.payment_evidence,[702,710,713,916]),vatRegion("merchant_country","FRANCE",[900,150,918,181])];
 const shared=ctx.sharePaid(d,r);
 assert.equal(shared.length,3);
 assert.equal(ctx.normalize(d,"invoice","handling_invoice",[...r,...shared]).values.payment_date,"2026-12-01");
 assert.ok(!ctx.sharePaid({...d,payment_date:"02/12/2026"},r).some(x=>x.field_path==="payment_date"));
 assert.equal(ctx.sharePaid({...d,payment_amount:"5"},r).length,0);
 assert.equal(ctx.sharePaid(d,r,[{x1:700,x2:950,y1:700,y2:720}]).length,0);
 assert.equal(ctx.sharePaid({...d,transaction_status:"DEBIT"},r).length,0);
});

test("French postal qualifiers are separated only with localized corroborating issuer evidence",()=>{
 const doc={merchant_city:"LYON CEDEX 02",merchant_postcode:"69288",merchant_country:"FRANCE",currency:"EUR"};
 const regions=["merchant_city","merchant_postcode","merchant_country"].map((k,i)=>vatRegion(k,doc[k],[100+i*20,50,112+i*20,180]));
 const n=ctx.normalize(doc,"invoice","handling_invoice",regions);
 assert.equal(n.values.merchant_city,"Lyon");assert.equal(n.values.merchant_postal_locality,"LYON CEDEX 02");assert.equal(n.values.merchant_postal_qualifier,"CEDEX 02");
 assert.equal(doc.merchant_city,"LYON CEDEX 02");
 assert.equal(ctx.normalize(doc,"invoice","handling_invoice",regions.slice(0,2)).values.merchant_city,doc.merchant_city);
 assert.equal(ctx.normalize({...doc,merchant_country:"US"},"invoice","handling_invoice",regions).values.merchant_city,doc.merchant_city);
});
test("Whole excluded base resolves aligned generic VAT cells without inventing a rate",()=>{
 const d={vat_column_heading:"VAT",currency:"EUR",subtotal:"125.00",vat_total:"0.00",grand_total:"125.00",vat_summary_treatment:"Excluded",vat_excluded_base:"125.00",lines:[{net_amount:"100.00",vat_rate:"0"},{net_amount:"25.00",vat_rate:"0"}]};
 const r=[vatRegion("vat_column_heading","VAT",[400,800,412,830]),...d.lines.map((l,i)=>vatRegion("lines["+i+"].vat_rate","0",[425+i*20,840,435+i*20,849])),...["subtotal","vat_total","grand_total","vat_summary_treatment","vat_excluded_base"].map((k,i)=>vatRegion(k,d[k],[600+i*15,400,610+i*15,490]))];
 const n=ctx.normalize(d,"invoice","handling_invoice",r);
 assert.equal(n.issues.filter(i=>i.code==="rate_unit_missing").length,0);
 assert.ok(n.line_items.every(l=>l.values.vat_treatment==="excluded"&&l.values.vat_rate===undefined&&l.derived.vat_amount.value===0));
 assert.equal(n.fields["lines[0].vat_rate"].raw,"0");
 const incomplete=r.filter(x=>x.field_path!=="vat_summary_treatment");
 assert.equal(ctx.normalize(d,"invoice","handling_invoice",incomplete).issues.filter(i=>i.code==="rate_unit_missing").length,2);
 const contradictory={...d,lines:[{...d.lines[0],vat_amount:"10"},d.lines[1]]};
 assert.equal(ctx.normalize(contradictory,"invoice","handling_invoice",r).issues.filter(i=>i.code==="rate_unit_missing").length,2);
 assert.equal(ctx.normalize({...d,vat_excluded_base:"100"},"invoice","handling_invoice",r).issues.filter(i=>i.code==="rate_unit_missing").length,2);
});
