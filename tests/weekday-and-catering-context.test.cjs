const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts"),ctx={};
vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.normalize=normalizeDocument;this.weekday=explicitWeekdayDate;this.cleanWeekday=cleanWeekdayMarker;this.catalog=globalThis.BillyAirportIntelligence;",ctx);
const region=(field_path,transcription,box_2d=[100,200,120,300])=>({field_path,transcription,page:1,box_2d,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
const date=(text="Mercredi",raw="02/12/2026",box=[100,110,120,195])=>({...region("issue_date",raw),weekday_marker:{text,box_2d:box}});
test("French printed weekday distinguishes 2 December from 12 February without changing OCR",()=>{
  const doc={issue_date:"02/12/2026"};
  const n=ctx.normalize(doc,"invoice","catering_bill",[date()]);
  assert.equal(n.values.issue_date,"2026-12-02");
  assert.equal(n.fields.issue_date.raw,"02/12/2026");
  assert.equal(n.fields.issue_date.resolution,"explicit_printed_weekday");
  assert.equal(doc.issue_date,"02/12/2026");
  assert.equal(ctx.normalize({issue_date:"2026-12-02"},"invoice","catering_bill",[date()]).values.issue_date,"2026-12-02");
});
test("Multilingual weekday selects either order, not a European default",()=>{
  for(const label of ["Thursday","Jeudi","Donnerstag","Joi","Jueves","Giovedì","Thu."])
    assert.equal(ctx.weekday({issue_date:"02/12/2026"},[date(label)],"issue_date").value,"2026-02-12",label);
  for(const label of ["Wednesday","Mercredi","Mittwoch","Miercuri","Miércoles","Mercoledì"])
    assert.equal(ctx.weekday({issue_date:"02/12/2026"},[date(label)],"issue_date").value,"2026-12-02",label);
});
test("Missing, detached, conflicting, illegible or non-unique weekday proof cannot auto-resolve",()=>{
  const doc={issue_date:"02/12/2026",merchant_country:"FR"};
  assert.equal(ctx.weekday(doc,[region("issue_date",doc.issue_date)],"issue_date"),null);
  for(const r of [date("Friday"),date("Mercredi",doc.issue_date,[300,110,320,195]),date("Mercredi",doc.issue_date,[100,1,120,10]),{...date(),visual_clarity:"slight_uncertainty"},{...date(),alternate_readings:["02/11/2026"]},date("unknown")]){
    const n=ctx.normalize(doc,"invoice","catering_bill",[r,region("merchant_country","FR")]);
    assert.equal(n.values.issue_date,undefined);
    assert.equal(n.fields.issue_date.status,"ambiguous");
    assert.equal(n.fields.issue_date.suggested_value,undefined);
  }
  assert.equal(ctx.weekday(doc,[date(),{...date("Thursday"),page:2}],"issue_date").status,"ambiguous");
  // For 05/09/2026 both calendar interpretations are Saturdays.
  const ambiguous={issue_date:"05/09/2026"};
  assert.equal(ctx.weekday(ambiguous,[date("Saturday",ambiguous.issue_date)],"issue_date").status,"ambiguous");
});
test("Weekday proof cannot transfer to a different date field or override edited conflicting digits",()=>{
  assert.equal(ctx.weekday({payment_date:"02/12/2026"},[date()],"payment_date"),null);
  assert.equal(ctx.weekday({issue_date:"2026-02-12"},[date()],"issue_date").status,"ambiguous");
});
test("Equal separately localized net/gross totals expose arithmetic only, not a printed VAT amount or exemption",()=>{
  const doc={currency:"EUR",subtotal:"363,60",grand_total:"363,60"};
  const rows=[region("subtotal",doc.subtotal,[450,800,465,900]),region("grand_total",doc.grand_total,[475,800,490,900])];
  const n=ctx.normalize(doc,"invoice","catering_bill",rows);
  assert.equal(n.tax_arithmetic.value,0);
  assert.equal(n.tax_arithmetic.basis,"equal_printed_net_and_gross");
  assert.equal(n.fields.vat_total.suggested_value,"0.00");
  assert.equal(n.fields.vat_total.requires_review,false);
  assert.equal(n.values.vat_total,undefined);
  assert.equal(n.values.vat_document_treatment,undefined);
  assert.equal(doc.vat_total,undefined);
  for(const [d,r] of [[{...doc,grand_total:"363,61"},rows],[doc,[]],[doc,[rows[0],{...rows[1],box_2d:rows[0].box_2d}]]])
    assert.equal(ctx.normalize(d,"invoice","catering_bill",r).tax_arithmetic,undefined);
  assert.equal(ctx.normalize(doc,"invoice","payment_slip",rows).tax_arithmetic,undefined);
});
test("Printed catering locality can suggest airport with localized issuer country, never auto-assign",()=>{
  const doc={supplier_tax_id:"FR46923945737",delivery_location:"Nice"};
  const rows=[region("supplier_tax_id",doc.supplier_tax_id),region("delivery_location",doc.delivery_location)];
  const n=ctx.normalize(doc,"invoice","catering_bill",rows);
  assert.equal(n.fields.airport_icao.suggested_value,"LFMN");
  assert.equal(n.values.airport_icao,undefined);
  assert.equal(ctx.catalog.resolve("Nice").status,"unknown");
  assert.equal(ctx.normalize(doc,"invoice","catering_bill",[]).fields.airport_icao,undefined);
  assert.equal(ctx.normalize({...doc,delivery_location:undefined},"invoice","catering_bill",rows).fields.airport_icao,undefined);
  assert.equal(ctx.normalize(doc,"invoice","generic_invoice",rows).fields.airport_icao,undefined);
});
test("Browser and backend airport catalog implementations stay byte-identical",()=>{
  assert.equal(read("site/airport-intelligence.js"),read("supabase/functions/billy-vision/airport-intelligence.js"));
});
test("New weekday evidence survives extraction and cannot become an unverified financial link",()=>{
  assert.match(edge,/weekday_marker:cleanWeekdayMarker\(item.weekday_marker\)/);
  assert.match(edge,/payment\.date_suggestion_only=true/);
  assert.match(edge,/if\(preview\?\.payment\?\.date_suggestion_only\|\|!date/);
});

test("VAT arithmetic proof is shared with cross-check engine without pretending missing VAT is printed",()=>{
  const helper={};
  vm.runInNewContext(read("site/airport-intelligence.js")+edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.check=documentCrossChecks;",helper);
  const doc={currency:"EUR",subtotal:"363,60",grand_total:"363,60",notes:["10% discount"],lines:[{description:"Item A",net_amount:"90,00"},{description:"Item B",net_amount:"273,60"}]};
  const rows=[region("subtotal",doc.subtotal,[450,800,465,900]),region("grand_total",doc.grand_total,[475,800,490,900])];
  const checks=helper.check(doc,"invoice","catering_bill",[],rows).checks;
  assert.equal(checks.find(x=>x.id==="invoice_net_gross_difference").status,"consistent");
  assert.equal(checks.find(x=>x.id==="invoice_subtotal_plus_vat").status,"inconclusive");
  assert.equal(checks.find(x=>x.id==="invoice_discount_already_reconciled").status,"consistent");
  assert.equal(helper.check(doc,"invoice","catering_bill",[],[]).checks.some(x=>x.id==="invoice_net_gross_difference"),false);
  assert.equal(helper.check({...doc,grand_total:"363,60 USD"},"invoice","catering_bill",[],[rows[0],{...rows[1],transcription:"363,60 USD"}]).checks.some(x=>x.id==="invoice_net_gross_difference"),false);
  assert.equal(helper.check({...doc,subtotal:"327,24"},"invoice","catering_bill",[],rows).checks.some(x=>x.id==="invoice_discount_already_reconciled"),false);
  assert.equal(helper.check({...doc,notes:["10% discount: 36.36"]},"invoice","catering_bill",[],rows).checks.some(x=>x.id==="invoice_discount_already_reconciled"),false);
});