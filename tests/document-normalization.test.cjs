const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"..","supabase/functions/billy-vision/index.ts"),"utf8");
function normalizer(){
  const a=edge.indexOf("// Billy Normalization Engine 1.0");
  const b=edge.indexOf("function validate(doc,type",a);
  assert.ok(a>0&&b>a,"Normalization engine block exists");
  const sandbox={structuredClone};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..","site/airport-intelligence.js"),"utf8")+edge.slice(a,b)+"\nthis.convert=normalizeDocument;this.refresh=refreshPendingNormalization;this.number=canonicalNumber;this.currency=canonicalCurrency;this.date=canonicalDate;this.unit=canonicalUnit;this.register=canonicalRegistration;this.sameDay=fuelSameDayDate;this.words=fuelWords;this.postalInputs=regionalPostalInputs;this.postalMatch=regionalPostalMatch;",sandbox);
  return sandbox;
}
const parsed=n=>normalizer().number(n);
test("Amounts: European, US, spacing and ambiguous thousand separators",()=>{
  assert.equal(parsed("1.234,56").value,1234.56);
  assert.equal(parsed("1,234.56").value,1234.56);
  assert.equal(parsed("1 500,00").value,1500);
  assert.equal(parsed("CHF 714.91").value,714.91);
  assert.equal(parsed("0,800").value,0.8);
  assert.equal(parsed("-1.234,56").value,-1234.56);
  assert.equal(parsed("1.234.567").value,1234567);
  assert.equal(parsed("1,500").status,"ambiguous");
  assert.equal(parsed("1.500").status,"ambiguous");
  assert.equal(parsed("12,34,56").status,"invalid");
  assert.equal(parsed("12abc34").status,"invalid");
});
test("Handling tariffs retain EUR/tonne and EUR/hour without false invalid-number warnings",()=>{
  const c=normalizer();
  const source={currency:"EUR",lines:[
    {description:"Deicing",quantity:"8t",unit_price:"3,00€/t",net_amount:"24,00€"},
    {description:"Ground power",quantity:"2 h",unit_price:"50,00€/h",net_amount:"100,00€"},
    {description:"Service",quantity:"3 tonnes",unit_price:"1,60 EUR/t",net_amount:"4,80€"}
  ]};
  const data=c.convert(source,"invoice","handling_invoice");
  assert.equal(data.fields["lines[0].quantity"].value,8);
  assert.equal(data.fields["lines[0].quantity"].unit,"t");
  assert.equal(data.fields["lines[0].unit_price"].value,3);
  assert.equal(data.fields["lines[0].unit_price"].unit,"per t");
  assert.equal(data.fields["lines[0].unit_price"].currency,"EUR");
  assert.equal(data.fields["lines[1].quantity"].value,2);
  assert.equal(data.fields["lines[1].quantity"].unit,"h");
  assert.equal(data.fields["lines[1].unit_price"].value,50);
  assert.equal(data.fields["lines[1].unit_price"].unit,"per h");
  assert.equal(data.fields["lines[2].unit_price"].value,1.6);
  assert.equal(data.line_items[0].values.quantity_unit,"t");
  assert.equal(data.line_items[0].values.unit_price.per_unit,"t");
  assert.equal(data.line_items[1].values.quantity_unit,"h");
  assert.equal(data.line_items[1].values.unit_price.per_unit,"h");
  assert.ok(!data.issues.some(item=>item.code==="invalid"||
    item.message==="Number contains unsupported characters."),JSON.stringify(data.issues));
  assert.equal(data.fields["lines[0].unit_price"].raw,"3,00€/t");
});
test("Unsupported dimensions are not stripped; incompatible units flag a mismatch",()=>{
  const c=normalizer();
  const invalid=c.convert({currency:"EUR",lines:[
    {description:"Unsupported unit",quantity:"8mystery",unit_price:"3,00€/widget"},
    {description:"Mismatched",quantity:"8t",unit_price:"3,00€/h"}
  ]},"invoice","handling_invoice");
  assert.equal(invalid.fields["lines[0].quantity"].status,"invalid");
  assert.equal(invalid.fields["lines[0].unit_price"].status,"invalid");
  assert.ok(invalid.issues.some(i=>i.code==="unit_mismatch"&&i.field_path==="lines[1].unit_price"));
  assert.equal(c.convert({currency:"EUR",lines:[{quantity:"8t",unit_price:"3,00USD/t"}]},
    "invoice","handling_invoice").issues.some(i=>i.code==="currency_mismatch"),true);
});
test("Romanian POS receipt month labels normalize unambiguously",()=>{
  const c=normalizer();
  const cases={
    "09 NOI 26":"2026-11-09",
    "09 noi 2026":"2026-11-09",
    "09.NOV.26":"2026-11-09",
    "09 NOI. 26":"2026-11-09",
    "01 IAN 26":"2026-01-01",
    "12 FEB 26":"2026-02-12",
    "03 MAR 26":"2026-03-03",
    "04 APR 26":"2026-04-04",
    "05 MAI 26":"2026-05-05",
    "06 IUN 26":"2026-06-06",
    "07 IUL 26":"2026-07-07",
    "08 AUG 26":"2026-08-08",
    "09 SEP 26":"2026-09-09",
    "10 OCT 26":"2026-10-10",
    "11 DEC 26":"2026-12-11",
    "09 NOV 2026":"2026-11-09"
  };
  for(const [input,expected] of Object.entries(cases)){
    assert.equal(c.date(input).value,expected,input);
    const normalized=c.convert({issue_date:input},"receipt","generic_invoice");
    assert.equal(normalized.values.issue_date,expected,input);
    assert.equal(normalized.issues.some(item=>item.field_path==="issue_date"),false,input);
  }
  assert.equal(c.date("31 NOI 26").status,"invalid");
  assert.equal(c.date("09 XYZ 26").status,"ambiguous");
  assert.equal(c.date("09 NOI 99").status,"ambiguous");
  assert.equal(c.date("09 NOI 26 12:30").status,"ambiguous");
});
test("Romanian registrations use YR-XXX; foreign registrations are not transformed into Romanian",()=>{
  const c=normalizer();
  for(const text of ["YRWNT","YR WNT","yr-wnt","YR—WNT"])
    assert.equal(c.register(text).value,"YR-WNT",text);
  assert.equal(c.register("YR-NKA").value,"YR-NKA");
  assert.equal(c.register("N722BD").value,"N722BD");
  assert.equal(c.register("D-ABCD").value,"D-ABCD");
  assert.equal(c.register("YRABCD").status,"ambiguous");
  assert.equal(c.register("WNT").value,null,"do not guess the country prefix");
});
test("Currencies are ISO and dates are unambiguous calendar dates",()=>{
  const c=normalizer();
  assert.equal(c.currency("lei").value,"RON");
  assert.equal(c.currency("eur").value,"EUR");
  assert.equal(c.currency("CHF").value,"CHF");
  assert.equal(c.currency("$").status,"ambiguous");
  assert.equal(c.date("10.11.2026").value,"2026-11-10");
  assert.equal(c.date("2026-11-10").value,"2026-11-10");
  assert.equal(c.date("10-Nov-2026").value,"2026-11-10");
  assert.equal(c.date("11/10/2026").status,"ambiguous");
  // Date-only documents do not need a timezone. A day above 12 also
  // disambiguates DD/MM/YY from US MM/DD/YY.
  assert.equal(c.date("20/10/26").value,"2026-10-20");
  assert.equal(c.date("20.10.26").value,"2026-10-20");
  assert.equal(c.date("10.11.26").value,"2026-11-10");
  assert.equal(c.date("10/11/26").status,"ambiguous");
  assert.equal(c.date("10/20/26").value,"2026-10-20");
  assert.equal(c.date("29/02/25").status,"invalid");
  assert.equal(c.date("20/10/99").status,"ambiguous");
  const normalized=c.convert({issue_date:"20/10/26"},"invoice","generic_invoice");
  assert.equal(normalized.values.issue_date,"2026-10-20");
  assert.equal(normalized.fields.issue_date.status,"normalized");
  assert.ok(!normalized.issues.some(issue=>issue.field_path==="issue_date"));

  assert.equal(c.date("29.02.2025").status,"invalid");
});
test("Normalization preserves raw evidence and creates typed inventory values",()=>{
  const c=normalizer();
  const original={supplier_name:"CAT Air Service AG",aircraft_registration:"YRWNT",
    airport_icao:"lszh",currency:"CHF",grand_total:"714,91",
    issue_date:"10.11.2026",lines:[{description:"Travel fare",quantity:"2",
      unit_price:"100,00",net_amount:"200,00",vat_rate:"8,1%",vat_amount:"16,20"}]};
  const saved=JSON.stringify(original);
  const norm=c.convert(original,"invoice","handling_invoice");
  assert.equal(JSON.stringify(original),saved,"must never mutate source strings");
  assert.equal(norm.values.aircraft_registration,"YR-WNT");
  assert.equal(norm.values.airport_icao,"LSZH");
  assert.equal(norm.values.currency,"CHF");
  assert.equal(norm.values.grand_total,714.91);
  assert.equal(norm.values.issue_date,"2026-11-10");
  assert.equal(norm.amounts.grand_total.currency,"CHF");
  assert.equal(norm.line_items[0].values.unit_price.value,100);
  assert.equal(norm.line_items[0].values.vat_rate,8.1);
  assert.equal(norm.fields.grand_total.raw,"714,91");
  assert.equal(norm.status,"ready");
});
test("Fuel quantities convert with explicit units, but mass requires density",()=>{
  const c=normalizer();
  assert.equal(c.unit("litres").value,"L");
  assert.equal(c.unit("gal").status,"ambiguous");
  const fuel={aircraft_registration:"yr-wnt",delivered_quantity:"1500",
    quantity_unit:"Litres",delivery_date:"2026-11-10",fuel_density:"0,800 kg/L"};
  const normalized=c.convert(fuel,"fuel_release","fuel_release");
  assert.equal(normalized.fuel.litres,1500);
  assert.equal(normalized.fuel.kilograms,null);
  assert.equal(normalized.fuel.calculated_mass_kg,1200);
  assert.equal(normalized.fuel.calculated_mass_status,"unverified_reference_basis");
  const compatible=c.convert({...fuel,delivered_volume_temperature:"15 °C",density_temperature:"15 °C",reported_quantity_temperature:"15 °C"},"fuel_release","fuel_release");
  assert.equal(compatible.fuel.kilograms,1200);
  assert.equal(compatible.fuel.metric_tonnes,1.2);
  const noDensity=c.convert({...fuel,fuel_density:"0,800"},"fuel_release","fuel_release");
  assert.equal(noDensity.fuel.litres,1500);
  assert.equal(noDensity.fuel.kilograms,null);
  assert.ok(noDensity.issues.some(i=>i.field_path==="fuel_density"&&i.requires_review===false));
  assert.equal(noDensity.status,"ready");
  assert.equal(noDensity.fuel.density_reading,.8);
  assert.equal(noDensity.fuel.density_kg_per_litre,null);
  assert.equal(noDensity.values.fuel_density,undefined);
  assert.equal(c.convert({...fuel,fuel_density:"unreadable"},"fuel_release","fuel_release").status,"needs_review");
  assert.equal(c.convert({...fuel,fuel_density:"0,800"},"invoice","fuel_invoice").status,"needs_review");
  const gallons=c.convert({fuel_quantity:"100",fuel_unit:"US gal"},"invoice","fuel_invoice");
  assert.equal(gallons.fuel.litres,378.541178);
  assert.equal(gallons.fuel.kilograms,null);
  const ambiguous=c.convert({fuel_quantity:"1,500",fuel_unit:"L"},"invoice","fuel_invoice");
  assert.equal(ambiguous.fuel.quantity,null);
  assert.ok(ambiguous.issues.some(i=>i.field_path==="fuel_quantity"));
});
test("Inline units, conflicting units, VAT rates, and currency disagreement remain auditable",()=>{
  const c=normalizer();
  assert.equal(c.unit("litri").value,"L");
  const inline=c.convert({fuel_quantity:"1500L"},"invoice","fuel_invoice");
  assert.equal(inline.fuel.litres,1500);
  assert.equal(inline.fields.fuel_quantity.raw,"1500L");
  const mismatch=c.convert({fuel_quantity:"100 kg",fuel_unit:"L"},"invoice","fuel_invoice");
  assert.equal(mismatch.fuel.unit,null);
  assert.equal(mismatch.fuel.litres,null);
  assert.ok(mismatch.issues.some(issue=>issue.code==="unit_mismatch"));
  const taxes=c.convert({tax_rate:"3 CHF/night",currency:"CHF",grand_total:"12.00",
    lines:[{vat_rate:"8,1%",vat_amount:"1,20"}]},"invoice","city_tax_receipt");
  assert.equal(taxes.values.tax_rate,3);
  assert.equal(taxes.values.tax_rate_unit,"CHF/night");
  assert.equal(taxes.line_items[0].values.vat_rate,8.1);
  const contradiction=c.convert({grand_total:"CHF 100.00",currency:"EUR"},"invoice","generic_invoice");
  assert.ok(contradiction.issues.some(i=>i.code==="currency_mismatch"));
  const noUnit=c.convert({tax_rate:"3",currency:"CHF"},"invoice","city_tax_receipt");
  assert.ok(noUnit.issues.some(i=>i.code==="rate_unit_missing"));
});

test("Normalization is recalculated after approval and stored as metadata, not OCR overwrite",()=>{
  assert.match(edge,/const \{normalized,audit:semanticAudit\}=semanticNormalizedDocument\(fields,type,profile,regions,translation\?\.source_language,postalContext,semanticContext,semanticCandidates,semanticScope\)/);
  assert.match(edge,/normalization:\{version:NORMALIZATION_VERSION,extracted:normalized,\.\.\.\(postalContext\?\{postal_date_context:postalContext\}:\{\}\)\}/);
  assert.match(edge,/const \{normalized:approvedNormalized,audit:approvedSemanticAudit\}=semanticNormalizedDocument\(checked,data\.document_type/);
  assert.match(edge,/approved:approvedNormalized/);
  assert.match(edge,/normalized_data:approvedNormalized/);
  assert.match(edge,/reviewed_data:checked/);
  assert.match(edge,/extracted_data:fields/);
});


test("Only a uniquely reconciled ambiguous unit price is resolved; originals remain intact",()=>{
  const c=normalizer();
  const source={currency:"EUR",lines:[
    {quantity:"1",unit_price:"108.200",net_amount:"108.20"},
    {quantity:"2",unit_price:"1,500",net_amount:"3000.00"},
    {quantity:"1",unit_price:"7.000",net_amount:"63.00"},
    {quantity:"1",unit_price:"25.000",net_amount:"0.00"},
    {quantity:"1",unit_price:"55.000",net_amount:"55.00 USD"},
    {quantity:"1h",unit_price:"50.000",net_amount:"50.00"},
    {quantity:null,unit_price:"25.000",net_amount:"25.00"}
  ]};
  const saved=JSON.stringify(source);
  const norm=c.convert(source,"invoice","handling_invoice");
  assert.equal(JSON.stringify(source),saved);
  assert.equal(norm.fields["lines[0].unit_price"].value,108.2);
  assert.equal(norm.fields["lines[0].unit_price"].raw,"108.200");
  assert.equal(norm.fields["lines[0].unit_price"].resolution,"quantity_times_unit_price_equals_net_amount");
  assert.equal(norm.line_items[0].values.unit_price.value,108.2);
  assert.equal(norm.fields["lines[1].unit_price"].value,1500);
  assert.equal(norm.line_items[1].values.unit_price.value,1500);
  for(const i of [2,3,4,5,6]){
    assert.equal(norm.fields["lines["+i+"].unit_price"].status,"ambiguous");
    assert.ok(norm.issues.some(x=>x.field_path==="lines["+i+"].unit_price"));
  }
  assert.ok(!norm.issues.some(x=>x.field_path==="lines[0].unit_price"||x.field_path==="lines[1].unit_price"));
  const unknown=c.convert({lines:[source.lines[0]]},"invoice","handling_invoice");
  assert.equal(unknown.fields["lines[0].unit_price"].status,"ambiguous");
});
test("VAT codes stay ambiguous; an explicitly labelled percentage remains valid",()=>{
  const c=normalizer();
  const norm=c.convert({currency:"EUR",lines:[
    {vat_rate:"03"},{vat_rate:"54"},{vat_rate:"21"},{vat_rate:"21%"}
  ]},"invoice","handling_invoice");
  for(const i of [0,1,2])assert.ok(norm.issues.some(x=>x.field_path==="lines["+i+"].vat_rate"&&x.code==="rate_unit_missing"));
  assert.equal(norm.line_items[3].values.vat_rate,21);
  assert.match(edge,/Tax codes, category IDs and VAT group numbers are NOT rates/);
});

test("Clear same-page invoice dates resolve date order with chronology, never wall-clock recency",()=>{
  const c=normalizer();
  const doc={issue_date:"24/11/2026",due_date:"09/12/2026",currency:"RON"};
  const regions=["issue_date","due_date"].map((p,i)=>({field_path:p,page:1,box_2d:[i*100,10,i*100+50,70],script_type:"printed",visual_clarity:"clear",transcription:doc[p],alternate_readings:[]}));
  const n=c.convert(doc,"invoice","handling_invoice",regions);
  assert.equal(n.values.due_date,"2026-12-09");
  assert.equal(n.fields.due_date.raw,"09/12/2026");
  assert.equal(n.fields.due_date.resolution,"same_page_invoice_date_order_and_chronology");
  assert.equal(n.issues.some(i=>i.field_path==="due_date"),false);
  assert.equal(c.convert(doc,"invoice","handling_invoice").fields.due_date.status,"ambiguous");
  assert.equal(c.convert(doc,"invoice","handling_invoice",regions.map(r=>({...r,visual_clarity:"slight_uncertainty"}))).fields.due_date.status,"ambiguous");
  assert.equal(c.convert(doc,"invoice","handling_invoice",regions.map((r,i)=>({...r,page:i+1}))).fields.due_date.status,"ambiguous");
  assert.equal(c.convert({...doc,issue_date:"24/08/2026"},"invoice","handling_invoice",regions).fields.due_date.status,"ambiguous");
  const us={issue_date:"11/24/2026",due_date:"12/09/2026"};
  assert.equal(c.convert(us,"invoice","generic_invoice",regions.map(r=>({...r,transcription:us[r.field_path]}))).values.due_date,"2026-12-09");
  const past={issue_date:"24/11/2024",due_date:"09/12/2024"};
  assert.equal(c.convert(past,"invoice","handling_invoice",regions.map(r=>({...r,transcription:past[r.field_path]}))).values.due_date,"2024-12-09");
  const impossible={issue_date:"24/11/2026",due_date:"09/10/2026"};
  assert.equal(c.convert(impossible,"invoice","handling_invoice",regions.map(r=>({...r,transcription:impossible[r.field_path]}))).fields.due_date.status,"ambiguous");
});

test("Space separated numeric dates resolve only when order and century are safe",()=>{
  const c=normalizer();
  for(const raw of ["27 11 26","27 11 2026","27   11 26"])
    assert.equal(c.date(raw).value,"2026-11-27");
  for(const raw of ["03 04 26","27 11 99"])
    assert.equal(c.date(raw).status,"ambiguous");
  assert.equal(c.date("31 02 26").status,"invalid");
  const doc={delivery_date:"27 11 26",aircraft_registration:"YR WNT",delivered_quantity:"2100",quantity_unit:"Litres",meter_start:"87819506",meter_finish:"87821606"};
  const n=c.convert(doc,"fuel_release","fuel_release");
  assert.equal(n.values.delivery_date,"2026-11-27");
  assert.equal(n.fields.delivery_date.raw,"27 11 26");
  assert.equal(n.values.aircraft_registration,"YR-WNT");
  assert.equal(n.fuel.litres,2100);
  assert.equal(n.issues.some(x=>x.field_path==="delivery_date"),false);
});
test("Redundant Romanian registration in Flight is safely cleared, conflicts never guessed",()=>{
  const ctx={};
  const a=edge.indexOf("function canonicalRegistration("),b=edge.indexOf("// A handling line",a);
  vm.runInNewContext(edge.slice(a,b)+"\nthis.reconcile=reconcileFlightRegistration;this.flight=canonicalFlight;",ctx);
  const doc={aircraft_registration:"YR WNT",flight_number:"YR-WNT"};
  const audit=ctx.reconcile(doc);
  assert.equal(doc.flight_number,null);
  assert.equal(doc.aircraft_registration,"YR WNT");
  assert.equal(audit[0].original,"YR-WNT");
  assert.equal(audit[0].matched_registration,"YR-WNT");
  for(const other of [{aircraft_registration:null,flight_number:"YR WNT"},{aircraft_registration:"YR-WHO",flight_number:"YR WNT"},{aircraft_registration:"YR-WNT",flight_number:"MYJ844"}]){
    const before=JSON.stringify(other);
    assert.equal(ctx.reconcile(other).length,0);
    assert.equal(JSON.stringify(other),before);
  }
  assert.equal(ctx.flight("YR WNT").status,"ambiguous");
  assert.equal(ctx.flight("MYJ844").value,"MYJ844");
  assert.match(edge,/const semanticCorrections=reconcileFlightRegistration\(fields\)/);
  assert.match(edge,/semantic_corrections:semanticCorrections/);
});


test("Fleet identity needs both a unique one-letter match and independently read type",()=>{
  const a=edge.indexOf("function canonicalRegistration("),b=edge.indexOf("// A handling line",a);
  const ctx={};vm.runInNewContext(edge.slice(a,b)+"\nthis.fleet=fleetIdentity;this.types=FLEET_TYPES;",ctx);
  const doc=(reg,type)=>({aircraft_registration:reg,flight_number:null,handwritten_entries:type?
    [{label:"Tip avion / Aircraft Type",transcription:type,legibility:"clear"}]:[]});
  const region=(reg,clarity="clear",alternate_readings=[])=>[{field_path:"aircraft_registration",transcription:reg,visual_clarity:clarity,alternate_readings}];
  for(const clarity of ["clear","slight_uncertainty"]){
    const value=doc("YR DDH","E55P");
    assert.equal(ctx.fleet(value,region("YR-DDH",clarity,["YR-DDN"]),true).status,"corrected");
    assert.equal(value.aircraft_registration,"YR-DDN");
  }
  for(const [reg,type,clarity,alts] of [["YR-DDH",null,"clear",[]],["YR-DDH","C56X","clear",[]],
    ["YR-DDH","E55P","ambiguous",[]],["YR-DDH","E55P","clear",["YR-DSR"]],
    ["YR-AAA","E55P","clear",[]],["YR-DDN","C56X","clear",[]]]){
    const value=doc(reg,type);
    assert.equal(ctx.fleet(value,region(reg,clarity,alts),true).status,"needs_review");
    assert.equal(value.aircraft_registration,reg);
  }
  const exact=doc("YR DDN","E55P");
  assert.equal(ctx.fleet(exact,[],true).status,"matched");
  const noCrop=doc("YR-DDH","E55P");
  assert.equal(ctx.fleet(noCrop,[],true).status,"needs_review");
  const conflict=doc("YR-DDH","E55P");conflict.flight_number="YR-WNT";
  assert.equal(ctx.fleet(conflict,region("YR-DDH"),true).status,"needs_review");
  const structured={aircraft_registration:"YR-DDH",aircraft_type:"E55P",handwritten_entries:[]};
  const typeRegion={field_path:"aircraft_type",transcription:"E55P",visual_clarity:"clear",alternate_readings:[]};
  assert.equal(ctx.fleet(structured,[...region("YR-DDH"),typeRegion],true).status,"corrected");
  assert.equal(structured.aircraft_registration,"YR-DDN");
  const contradictory={...doc("YR-DDN","C56X"),aircraft_type:"E55P"};
  assert.equal(ctx.fleet(contradictory,[typeRegion],true).status,"needs_review");
  const missingEvidence={...structured,aircraft_registration:"YR-DDH"};
  assert.equal(ctx.fleet(missingEvidence,region("YR-DDH"),true).status,"needs_review");
  assert.equal(Object.keys(ctx.types).length,7);
});

test("Same-day fuel date resolution requires matching clear localized evidence and never invents a date",()=>{
  const n=normalizer(),raw="04 12 26",day="2026-12-04";
  const evidence=[{field_path:"delivery_date",page:1,box_2d:[314,822,333,932],visual_clarity:"clear",transcription:raw,alternate_readings:[]}];
  assert.equal(n.sameDay(raw,evidence,day).value,day);
  assert.equal(n.sameDay(raw,evidence,"2026-04-12").value,"2026-04-12");
  assert.equal(n.sameDay(raw,evidence,"2026-12-05"),null);
  assert.equal(n.sameDay(raw,[],day),null);
  assert.equal(n.sameDay(raw,[{...evidence[0],visual_clarity:"slight_uncertainty"}],day),null);
  assert.equal(n.sameDay(raw,[{...evidence[0],alternate_readings:["04 12 25"]}],day),null);
  assert.equal(n.sameDay("04 12 25",evidence,day),null);
  assert.equal(n.sameDay(raw,evidence,"2026-02-30"),null);
  assert.equal(n.date(raw).status,"ambiguous","Generic dates do not use wall clock");
});
test("Romanian split tens normalize without changing the source text",()=>{
  const n=normalizer(),raw="sapte sute cinci zeci litri";
  assert.equal(n.words(raw).value,750);
  assert.equal(n.words(raw).unit,"L");
  assert.equal(n.words("cincizeci litri").value,50);
  assert.equal(n.words("șase zeci și doi litri").value,62);
  assert.equal(n.words("omie cinci sute opt").value,1508);
  assert.equal(n.words("cinci zeci zeci litri"),null);
  assert.equal(n.words("sapte sute cinci zeci kg litri"),null);
  const a=n.convert({fuel_quantity_words:raw,delivered_quantity:"750",quantity_unit:"L"},"fuel_release","fuel_release");
  assert.equal(a.fields.fuel_quantity_words.raw,raw);
  assert.equal(a.values.fuel_quantity_words,750);
  assert.equal(a.issues.some(i=>i.field_path==="fuel_quantity_words"),false);
  const b=n.convert({fuel_quantity_words:raw,delivered_quantity:"760",quantity_unit:"L"},"fuel_release","fuel_release");
  assert.equal(b.fuel.written_quantity_status,"conflict");
});

test("Fuel separator ambiguity resolves only with consistent litre meters",()=>{
  const n=normalizer();
  const source={delivered_quantity:"1.900",quantity_unit:"L",meter_start:"17.596.828",meter_finish:"17.598.728"};
  const out=n.convert(source,"fuel_release","fuel_release");
  assert.equal(out.values.delivered_quantity,1900);
  assert.equal(out.fields.delivered_quantity.raw,"1.900");
  assert.equal(out.fields.delivered_quantity.resolution,"fuel_meter_thousands_separator");
  assert.equal(out.issues.some(i=>i.field_path==="delivered_quantity"),false);
  for(const change of [{meter_finish:"17.598.729"},{quantity_unit:"kg"},{meter_start:null}]){
    assert.equal(n.convert({...source,...change},"fuel_release","fuel_release").fields.delivered_quantity.status,"ambiguous");
  }
  assert.equal(n.convert(source,"fuel_release","fuel_release",[{field_path:"meter_start",visual_clarity:"ambiguous",transcription:source.meter_start}]).fields.delivered_quantity.status,"ambiguous");
  assert.equal(n.convert({...source,delivered_quantity:"1.95"},"fuel_release","fuel_release").values.delivered_quantity,1.95);
});
test("Chambery station suffix resolves only with agreeing airport name and code",()=>{
  const n=normalizer();
  const out=n.convert({airport:"Aéroport de Chambéry - CMF01"},"fuel_release","fuel_release");
  assert.equal(out.values.airport_icao,"LFLB");
  assert.equal(out.values.airport_iata,"CMF");
  assert.equal(out.fields.airport.raw,"Aéroport de Chambéry - CMF01");
  for(const airport of ["CMF01","Aéroport de Chambéry - BBU01"]){
    assert.equal(n.convert({airport},"fuel_release","fuel_release").values.airport_icao,undefined);
  }
});
test("Fuel ticket operational fields retain printed evidence and local time",()=>{
  const n=normalizer();
  const doc={supplier_tax_id:"FR 37 542 034 327",fueling_arrival_time:"12:24",fueling_start_time:"12:26",fueling_end_time:"12:38",meter_difference:"1900",meter_difference_unit:"LT"};
  const out=n.convert(doc,"fuel_release","fuel_release");
  assert.equal(out.values.supplier_tax_id,doc.supplier_tax_id);
  assert.equal(out.values.fueling_start_time,"12:26");
  assert.equal(out.values.meter_difference,1900);
  assert.equal(out.values.meter_difference_unit,"L");
  assert.equal(n.convert({...doc,fueling_end_time:"25:61"},"fuel_release","fuel_release").fields.fueling_end_time.status,"ambiguous");
  assert.equal(n.date("01-12-2026").status,"ambiguous");
  assert.equal(n.date("23-12-2026").value,"2026-12-23");
});
test("Airport normalization retains OCR and exposes exact code and name",()=>{
  const n=normalizer(),out=n.convert({airport:"BBU"},"fuel_release","fuel_release");
  assert.equal(out.fields.airport.raw,"BBU");
  assert.equal(out.values.airport_icao,"LRBS");
  assert.equal(out.values.airport_iata,"BBU");
  assert.match(out.values.airport_name,/Băneasa/);
  const conflict=n.convert({airport:"BBU",airport_icao:"LROP"},"fuel_release","fuel_release");
  assert.equal(conflict.values.airport,undefined);
  assert.ok(conflict.issues.some(i=>i.field_path==="airport"));
  assert.ok(n.convert({airport:"Bucharest"},"fuel_release","fuel_release").issues.some(i=>i.field_path==="airport"));
});


test("Identical day and month need no regional interpretation",()=>{
  const n=normalizer();
  assert.equal(n.date("12/12/2026").value,"2026-12-12");
  assert.equal(n.date("04/04/26").value,"2026-04-04");
  assert.equal(n.date("01/12/2026").status,"ambiguous");
});
test("Clear issuer country resolves date order across invoice profiles; conflicting or absent evidence fails closed",()=>{
  const n=normalizer();
  const doc={issue_date:"03/04/2026",merchant_country:"France"};
  const region=(field_path,transcription)=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const evidence=[region("issue_date",doc.issue_date),region("merchant_country",doc.merchant_country)];
  const convert=(d=doc,r=evidence,p="generic_invoice")=>n.convert(d,"invoice",p,r);
  assert.equal(convert().values.issue_date,"2026-04-03");
  assert.equal(convert().fields.issue_date.raw,"03/04/2026");
  assert.equal(convert().fields.issue_date.resolution,"clear_printed_merchant_country_date_order");
  assert.equal(convert({...doc,merchant_country:"United States"},[evidence[0],region("merchant_country","United States")]).values.issue_date,"2026-03-04");
  assert.equal(convert(doc,[evidence[0]]).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,[evidence[0],{...evidence[1],visual_clarity:"slight_uncertainty"}]).fields.issue_date.status,"ambiguous");
  assert.equal(convert({...doc,service_date:"04/23/2026"},[...evidence,region("service_date","04/23/2026")]).fields.issue_date.status,"ambiguous");
  const taxi=convert({...doc,service_date:doc.issue_date},evidence,"taxi_receipt");
  assert.equal(taxi.values.service_date,"2026-04-03");
  assert.equal(taxi.fields.service_date.resolution,"same_printed_taxi_date");
  assert.equal(convert({...doc,service_date:doc.issue_date},evidence,"hotel_bill").fields.service_date.status,"ambiguous");
});


test("Official postcode evidence resolves French dates without altering the observed text",()=>{
  const n=normalizer();
  const doc={issue_date:"03/04/2026",service_date:"03/04/2026",merchant_city:"Example St Pierre",merchant_postcode:"12345",currency:"EUR"};
  const regions=["issue_date","merchant_city","merchant_postcode"].map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
  const context={source:"geo.api.gouv.fr",country:"FR",postcode:"12345",observed_city:doc.merchant_city,official_city:"Example-Saint-Pierre",commune_code:"12340"};
  const convert=(d=doc,r=regions,c=context)=>n.convert(d,"invoice","taxi_receipt",r,"fr",c);
  assert.equal(convert().values.issue_date,"2026-04-03");
  assert.equal(convert().values.service_date,"2026-04-03");
  assert.equal(convert().fields.issue_date.resolution,"verified_french_postcode_date_order");
  assert.equal(convert(doc,regions,null).fields.issue_date.status,"ambiguous");
  assert.equal(convert({...doc,merchant_postcode:"12346"}).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,regions,{...context,official_city:"Another city"}).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,regions.filter(r=>r.field_path!=="merchant_city")).fields.issue_date.status,"ambiguous");
  assert.equal(n.convert(doc,"invoice","taxi_receipt",regions,"en",context).fields.issue_date.status,"ambiguous");
});


test("Independent issuer, station and month-name date corroborate a handling invoice date",()=>{
  const n=normalizer();
  const doc={issue_date:"03/04/2027",service_date:"03 Apr 2027",supplier_tax_id:"FR12345678901",airport_icao:"LFPG",currency:"EUR"};
  const evidence=["issue_date","service_date","supplier_tax_id","airport_icao"].map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
  const convert=(d=doc,r=evidence)=>n.convert(d,"invoice","handling_invoice",r);
  assert.equal(convert().values.issue_date,"2027-04-03");
  assert.equal(convert().fields.issue_date.resolution,"corroborated_issuer_airport_month_date_order");
  assert.equal(convert().fields.issue_date.raw,doc.issue_date);
  assert.equal(convert().values.service_country,"FR");
  assert.equal(convert(doc,evidence.filter(r=>r.field_path!=="supplier_tax_id")).fields.issue_date.status,"ambiguous");
  const changed=(field,value)=>convert({...doc,[field]:value},evidence.map(r=>r.field_path===field?{...r,transcription:value}:r));
  assert.equal(changed("supplier_tax_id","DE123456789").fields.issue_date.status,"ambiguous");
  assert.equal(changed("service_date","04 Mar 2027").fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence.map(r=>r.field_path==="issue_date"?{...r,visual_clarity:"slight_uncertainty"}:r)).fields.issue_date.status,"ambiguous");
});
test("Handling invoice preserves distinct station, flight direction, pax and balance",()=>{
  const n=normalizer();
  const out=n.convert({airport_icao:"LFPG",arrival_airport:"LHR",departure_destination:"AMS",arrival_pax:"7",departure_pax:"4",
    arrival_datetime:"02 Apr 2027 10:00z",departure_datetime:"03 Apr 2027 12:00z",service_reference:"HANDLING-TEST",
    aircraft_type:"C56X",currency:"EUR",grand_total:"123.45",outstanding_balance:"0.00"},"invoice","handling_invoice");
  assert.equal(out.values.airport_icao,"LFPG");
  assert.equal(out.values.arrival_airport,"EGLL");
  assert.equal(out.values.departure_destination,"EHAM");
  assert.equal(out.values.arrival_pax,7);
  assert.equal(out.values.departure_pax,4);
  assert.equal(out.values.arrival_datetime,"02 Apr 2027 10:00z");
  assert.equal(out.values.outstanding_balance,0);
  assert.equal(out.values.grand_total,123.45);
});

test("International date parsing handles US receipts and printed month names without guessing ambiguous dates",()=>{
 const n=normalizer();
 for(const [raw,expected] of [["12/23/2026","2026-12-23"],["12/23/26","2026-12-23"],["12 23 26","2026-12-23"],["Dec 23, 2026","2026-12-23"],["23 févr 2026","2026-02-23"],["23 juillet 2026","2026-07-23"]])assert.equal(n.date(raw).value,expected,raw);
 assert.equal(n.date("02/03/26").status,"ambiguous");
 assert.equal(n.date("02/29/25").status,"invalid");
 assert.equal(n.date("12/23/99").status,"ambiguous");
 const doc={issue_date:"03/04/2027",supplier_tax_id:"FR12345678901",airport_icao:"LFPG",departure_datetime:"03 Apr 2027 12:00z"};
 const evidence=Object.keys(doc).map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
 assert.equal(n.convert(doc,"invoice","handling_invoice",evidence).values.issue_date,"2027-04-03");
 assert.equal(n.convert(doc,"invoice","handling_invoice",evidence.filter(x=>x.field_path!=="departure_datetime")).fields.issue_date.status,"ambiguous");
 const us={issue_date:"03/04/2027",merchant_country:"United States"};
 const usEvidence=Object.keys(us).map(field_path=>({field_path,transcription:us[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
 assert.equal(n.convert(us,"invoice","taxi_receipt",usEvidence).values.issue_date,"2027-03-04");
});
test("Explicit zero VAT supports derived gross and VAT amounts, not independent printed evidence",()=>{
 const n=normalizer();
 const out=n.convert({currency:"EUR",lines:[{net_amount:"123.45",vat_rate:"0%"}]},"invoice","handling_invoice");
 assert.equal(out.line_items[0].derived.vat_amount.value,0);
 assert.equal(out.line_items[0].derived.gross_amount.value,123.45);
 assert.equal(out.line_items[0].values.gross_amount,undefined);
 assert.equal(n.convert({currency:"EUR",lines:[{net_amount:"123.45",vat_rate:"20%"}]},"invoice").line_items[0].derived,undefined);
});


test("Printed issuer country plus independently localized billed handling station corroborate calendar order",()=>{
 const n=normalizer();
 const doc={issue_date:"02-12-2026",service_date:"01-12-2026",merchant_country:"Romania",supplier_name:"Example Handling",airport_icao:"LROP",arrival_airport:"LFLB",currency:"EUR"};
 const rows=["issue_date","service_date","supplier_name","airport_icao"].map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
 const convert=(d=doc,r=rows,p="handling_invoice")=>n.convert(d,"invoice",p,r);
 assert.equal(convert().values.issue_date,"2026-12-02");
 assert.equal(convert().values.service_date,"2026-12-01");
 assert.equal(convert().fields.issue_date.raw,doc.issue_date);
 assert.equal(convert().fields.issue_date.resolution,"issuer_country_corroborated_by_printed_handling_station");
 assert.equal(convert({...doc,merchant_country:"United States"}).fields.issue_date.status,"ambiguous");
 assert.equal(convert(doc,rows.filter(r=>r.field_path!=="airport_icao")).fields.issue_date.status,"ambiguous");
 assert.equal(convert(doc,rows.filter(r=>r.field_path!=="supplier_name")).fields.issue_date.status,"ambiguous");
 assert.equal(convert(doc,rows,"generic_invoice").fields.issue_date.status,"ambiguous");
 assert.equal(convert(doc,rows.map(r=>r.field_path==="service_date"?{...r,visual_clarity:"slight_uncertainty"}:r)).fields.service_date.status,"ambiguous");
 assert.equal(convert(doc,[...rows,{field_path:"merchant_country",transcription:"Romania",script_type:"printed",visual_clarity:"slight_uncertainty",alternate_readings:[]}]).fields.issue_date.status,"ambiguous");
});
test("A single localized POS transaction date also normalizes the identical payment-date alias",()=>{
 const n=normalizer(),doc={issue_date:"02/12/2026",payment_date:"02/12/2026",merchant_country:"Romania"};
 const rows=["issue_date","merchant_country"].map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
 const out=n.convert(doc,"invoice","payment_slip",rows);
 assert.equal(out.values.issue_date,"2026-12-02");
 assert.equal(out.values.payment_date,"2026-12-02");
 assert.equal(out.fields.payment_date.resolution,"printed_pos_transaction_date");
 assert.equal(out.issues.some(r=>r.field_path==="payment_date"),false);
 const different=n.convert({...doc,payment_date:"03/12/2026"},"invoice","payment_slip",rows);
 assert.equal(different.fields.payment_date.status,"ambiguous");
});


test("Duplicate clear POS date regions share the validated calendar interpretation, not the upload date",()=>{
 const n=normalizer();
 const doc={issue_date:"08/12/26",payment_date:"08/12/26",currency:"EUR",grand_total:"14,00"};
 const rows=["issue_date","payment_date"].map(field_path=>({field_path,page:1,box_2d:[384,217,418,495],transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
 const hint={value:"2026-12-08",status:"ok",resolution:"ai_date_order_normalized"};
 const convert=(d=doc,r=rows,p="payment_slip",h={issue_date:hint})=>n.convert(d,"invoice",p,r,null,null,h);
 const out=convert();
 assert.equal(out.values.issue_date,"2026-12-08");
 assert.equal(out.values.payment_date,"2026-12-08");
 assert.equal(out.fields.payment_date.raw,"08/12/26");
 assert.equal(out.fields.payment_date.resolution,"same_printed_pos_date_region");
 assert.equal(out.fields.payment_date.anchor_field,"issue_date");
 assert.equal(out.issues.some(i=>i.field_path==="payment_date"),false);
 assert.equal(convert(doc,rows,"payment_slip",{payment_date:hint}).values.issue_date,"2026-12-08");
 assert.equal(convert(doc,rows,"payment_slip",{}).fields.payment_date.status,"ambiguous");
 for(const changes of [{page:2},{box_2d:[450,217,480,495]},{visual_clarity:"slight_uncertainty"},{alternate_readings:["08/12/25"]},{transcription:"09/12/26"}]){
   const differing=[rows[0],{...rows[1],...changes}];
   assert.equal(convert(doc,differing).fields.payment_date.status,"ambiguous");
 }
 assert.equal(convert({...doc,payment_date:"09/12/26"},[{...rows[0]},{...rows[1],transcription:"09/12/26"}]).fields.payment_date.status,"ambiguous");
 assert.equal(convert(doc,rows,"generic_invoice").fields.payment_date.status,"ambiguous");
 const conflict=convert(doc,rows,"payment_slip",{issue_date:hint,payment_date:{...hint,value:"2026-08-12"}});
 assert.equal(conflict.values.payment_date,"2026-08-12");
 assert.equal(doc.payment_date,"08/12/26");
 assert.equal(rows[1].transcription,"08/12/26");
});

test("Universal issuer date intelligence works without currency on fuel releases and receipts",()=>{
  const n=normalizer();
  const region=(field_path,transcription)=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const evidence=d=>Object.entries(d).map(([k,v])=>region(k,v));
  const doc={delivery_date:"02/12/2026",supplier_name:"TotalEnergies Marketing France",supplier_tax_id:"FR 22 531 680 445",merchant_city:"Nanterre",merchant_postcode:"92000"};
  const context={source:"geo.api.gouv.fr",country:"FR",postcode:"92000",observed_city:"Nanterre",official_city:"Nanterre",commune_code:"92050"};
  const convert=(d=doc,r=evidence(d),c=context)=>n.convert(d,"fuel_release","fuel_release",r,"fr",c);
  assert.equal(convert().values.delivery_date,"2026-12-02");
  assert.equal(convert().fields.delivery_date.raw,doc.delivery_date);
  assert.equal(convert().fields.delivery_date.resolution,"verified_french_postcode_date_order");
  assert.equal(convert(doc,evidence(doc),null).fields.delivery_date.status,"ambiguous");
  assert.equal(convert(doc,evidence(doc).filter(r=>r.field_path!=="merchant_postcode")).fields.delivery_date.status,"ambiguous");
  assert.equal(convert(doc,evidence(doc).map(r=>r.field_path==="delivery_date"?{...r,visual_clarity:"slight_uncertainty"}:r)).fields.delivery_date.status,"ambiguous");
  assert.equal(convert({...doc,merchant_country:"United States"}).fields.delivery_date.status,"ambiguous");
  assert.equal(convert({...doc,supplier_tax_id:"DE123456789"}).fields.delivery_date.status,"ambiguous");
  assert.equal(convert({...doc,service_date:"12/23/2026"}).fields.delivery_date.status,"ambiguous");
  const us={delivery_date:"02/12/2026",merchant_country:"United States"};
  assert.equal(n.convert(us,"fuel_release","fuel_release",evidence(us)).values.delivery_date,"2026-02-12");
  assert.equal(n.convert(us,"fuel_release","fuel_release",[region("delivery_date",us.delivery_date)]).fields.delivery_date.status,"ambiguous");
  const aircraft={delivery_date:"02/12/2026",aircraft_registration:"YR-WNT",destination:"LFPG"};
  assert.equal(n.convert(aircraft,"fuel_release","fuel_release",evidence(aircraft)).fields.delivery_date.status,"ambiguous");
  const receipt={issue_date:"02/12/2026",merchant_country:"France"};
  for(const [type,profile] of [["invoice","generic_invoice"],["invoice","payment_slip"],["receipt","generic_receipt"],["other","generic_receipt"]]){
    assert.equal(n.convert(receipt,type,profile,evidence(receipt)).values.issue_date,"2026-12-02",type+"/"+profile);
  }
  assert.match(edge,/const postalContext=await resolvePostalDateContext\(fields,regions,translation\?\.source_language\)/);
});


test("Explicit labelled date boxes resolve clear handwritten digits independently of document type or issuer geography",()=>{
  const n=normalizer();
  // Synthetic layout geometry representing the 017 day/month/year boxes.
  const region={field_path:"delivery_date",page:1,box_2d:[324,807,344,938],transcription:"02 12 26",script_type:"handwritten",visual_clarity:"clear",alternate_readings:[],date_layout:{components:[
    {label:"Ziua / Day",digits:"02",label_box:[309,808,323,846],digits_box:[324,808,344,846]},
    {label:"Luna / Month",digits:"12",label_box:[309,852,323,891],digits_box:[324,852,344,891]},
    {label:"An / Year",digits:"26",label_box:[309,896,323,938],digits_box:[324,896,344,938]}
  ],format_marker:null}};
  const doc={delivery_date:"02 12 26"};
  const convert=(row=region,d=doc)=>n.convert(d,"fuel_release","fuel_release",[row]);
  assert.equal(convert().values.delivery_date,"2026-12-02");
  assert.equal(convert().fields.delivery_date.raw,"02 12 26");
  assert.equal(convert().fields.delivery_date.resolution,"explicit_date_layout");
  assert.equal(convert(region,{delivery_date:"2026-12-02"}).values.delivery_date,"2026-12-02");
  assert.equal(convert(region,{delivery_date:"2026-02-12"}).fields.delivery_date.status,"ambiguous");
  const us={...region,date_layout:{...region.date_layout,components:region.date_layout.components.map((c,i)=>({...c,label:["Month","Day","Year"][i]}))}};
  assert.equal(convert(us).values.delivery_date,"2026-02-12");
  assert.equal(n.convert({issue_date:doc.delivery_date},"invoice","generic_invoice",[{...region,field_path:"issue_date"}]).values.issue_date,"2026-12-02");
  assert.equal(n.convert(doc,"fuel_release","fuel_release",[region,{field_path:"merchant_country",transcription:"United States",script_type:"printed",visual_clarity:"clear",alternate_readings:[]}]).values.delivery_date,"2026-12-02");
  for(const row of [
    {...region,visual_clarity:"slight_uncertainty"},
    {...region,alternate_readings:["02 12 25"]},
    {...region,date_layout:{...region.date_layout,components:region.date_layout.components.slice(0,2)}},
    {...region,date_layout:{...region.date_layout,components:region.date_layout.components.map((c,i)=>i===1?{...c,digits:"11"}:c)}},
    {...region,date_layout:{...region.date_layout,components:region.date_layout.components.map((c,i)=>i===1?{...c,label_box:[10,852,20,891]}:c)}},
    {...region,date_layout:{...region.date_layout,components:region.date_layout.components.map((c,i)=>i===1?{...c,label:"Day"}:c)}},
    {...region,date_layout:{...region.date_layout,format_marker:{text:"MM/DD/YY",box_2d:[350,810,365,930]}}}
  ])assert.equal(convert(row).fields.delivery_date.status,"ambiguous");
  assert.equal(convert({...region,date_layout:undefined}).fields.delivery_date.status,"ambiguous");
  assert.equal(convert({...region,date_layout:{components:[],format_marker:{text:"DD/MM/YY",box_2d:[350,810,365,930]}}}).values.delivery_date,"2026-12-02");
  assert.equal(convert({...region,date_layout:{components:[],format_marker:{text:"DD/MM/YY",box_2d:[10,810,25,930]}}}).fields.delivery_date.status,"ambiguous");
  const invalid={...region,transcription:"31 02 26",date_layout:{...region.date_layout,components:region.date_layout.components.map((c,i)=>({...c,digits:["31","02","26"][i]}))}};
  assert.equal(convert(invalid,{delivery_date:"31 02 26"}).fields.delivery_date.status,"ambiguous");
  const country={...doc,merchant_country:"Romania"};
  assert.equal(n.convert(country,"fuel_release","fuel_release",[{...region,date_layout:undefined},{field_path:"merchant_country",transcription:"Romania",script_type:"printed",visual_clarity:"clear",alternate_readings:[]}]).values.delivery_date,"2026-12-02");
});


test("Concatenated Romanian quantity words retain literal source and resolve unique grammar",()=>{
 const n=normalizer();
 for(const [raw,value] of [["NOUASUTE OPTZECI SI DOI LITRI",982],["OMIESASESUTESAPTEZECISIUNU LITRI.",1671],["douamiitreisuteșidouăzecișicinci litri",2325],["nouăsuteoptzecişidoi litri",982]]){
   assert.equal(n.words(raw)?.value,value,raw);
   assert.equal(n.words(raw)?.unit,"L",raw);
 }
 for(const raw of ["nouasute nonsense litri","nouasutesute litri","nouasute optzeci si doi kg litri","nouasuteoptzecisi litri"])assert.equal(n.words(raw),null,raw);
});
test("Auxiliary written quantity does not block clear independent meter reconciliation; conflicts remain blocking",()=>{
 const n=normalizer();
 const doc={meter_start:"87865692",meter_finish:"87866674",meter_difference:"982",delivered_quantity:"982",quantity_unit:"L",fuel_quantity_words:"unclear words"};
 const region=(field_path,transcription,i)=>({field_path,transcription,page:1,box_2d:[100+i*30,100,120+i*30,200],script_type:"handwritten",visual_clarity:"clear",alternate_readings:[]});
 const rows=["meter_start","meter_finish","meter_difference","delivered_quantity"].map((p,i)=>region(p,doc[p],i));
 const convert=(d=doc,r=rows)=>n.convert(d,"fuel_release","fuel_release",r);
 let out=convert();
 assert.equal(out.status,"ready");
 assert.equal(out.fuel.written_quantity_review_optional,true);
 assert.equal(out.fields.fuel_quantity_words.raw,doc.fuel_quantity_words);
 assert.equal(out.issues.find(i=>i.field_path==="fuel_quantity_words").requires_review,false);
 assert.equal(convert({...doc,fuel_quantity_words:"nouasute optzeci si doi litri"}).fuel.written_quantity_status,"consistent");
 assert.equal(convert({...doc,fuel_quantity_words:"nouasute litri"}).status,"needs_review");
 assert.equal(convert({...doc,fuel_quantity_words:"nouasute optzeci si doi kg"}).status,"needs_review");
 assert.equal(convert(doc,rows.slice(0,3)).status,"needs_review");
 assert.equal(convert({...doc,meter_difference:"981"}).status,"needs_review");
 assert.equal(convert(doc,rows.map((r,i)=>i===1?{...r,visual_clarity:"slight_uncertainty"}:r)).status,"needs_review");
 assert.equal(convert(doc,[...rows,{...region("fuel_quantity_words","unclear words",5),alternate_readings:["noua sute litri"]}]).status,"needs_review");
});
test("Printed serial preserves leading zeroes only with matching certificate identity",()=>{
 const n=normalizer(),doc={release_number:"118700",handwritten_entries:[{label:"Document Nr./ Delivery Certificate nr.",transcription:"118700",legibility:"clear"}]};
 const row={field_path:"release_number",transcription:"Seria ESP nr. 0118700",page:1,box_2d:[10,600,30,850],script_type:"printed",visual_clarity:"clear",alternate_readings:[]};
 const convert=(d=doc,r=[row])=>n.convert(d,"fuel_release","fuel_release",r);
 assert.equal(convert().values.release_number,"0118700");
 assert.equal(convert().fields.release_number.raw,"118700");
 assert.equal(convert().fields.release_number.resolution,"printed_serial_reference");
 assert.equal(convert({...doc,handwritten_entries:[{...doc.handwritten_entries[0],transcription:"118701"}]}).status,"needs_review");
 assert.equal(convert({...doc,release_number:"118701"}).status,"needs_review");
 assert.equal(convert(doc,[]).values.release_number,"118700");
});

test("Regional date order requires matching issuer, clear city and postcode and independent lookup",()=>{
  const n=normalizer();
  const doc={issue_date:"02/12/2026",supplier_tax_id:"03005160993",merchant_city:"GENOVA",merchant_postcode:"16154",currency:"EUR",notes:["Document heading: DOCUMENTO COMMERCIALE di vendita o prestazione","Fiscal heading visibility: clear"]};
  const evidence=["issue_date","supplier_tax_id","merchant_city","merchant_postcode"].map(field_path=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
  const context={source:"api.zippopotam.us",country:"IT",postcode:"16154",observed_city:"GENOVA",official_city:"Genova"};
  const convert=(d=doc,r=evidence,c=context,lang="it")=>n.convert(d,"invoice","crew_expense_receipt",r,lang,c);
  assert.equal(convert().values.issue_date,"2026-12-02");
  assert.equal(convert().fields.issue_date.resolution,"corroborated_issuer_postcode_date_order");
  assert.equal(convert().fields.issue_date.raw,doc.issue_date);
  assert.equal(convert(doc,evidence,null).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence,{...context,official_city:"Roma"}).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence,{...context,country:"US"}).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence.filter(r=>r.field_path!=="supplier_tax_id")).fields.issue_date.status,"ambiguous");
  assert.equal(convert({...doc,notes:[]}).fields.issue_date.status,"ambiguous");
  const translated={...doc,notes:["Document heading: COMMERCIAL DOCUMENT of sale or service","Fiscal heading visibility: clear","Document reference label: DOCUMENTO N."]};
  assert.equal(convert(translated).values.issue_date,"2026-12-02");
  assert.equal(convert({...translated,notes:translated.notes.slice(0,2)}).fields.issue_date.status,"ambiguous");
  const invalid="03005160994";
  assert.equal(convert({...doc,supplier_tax_id:invalid},evidence.map(r=>r.field_path==="supplier_tax_id"?{...r,transcription:invalid}:r)).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence,context,"en").fields.issue_date.status,"ambiguous");
  const input=n.postalInputs(doc,evidence,"it");
  assert.equal(n.postalMatch(input,{"country abbreviation":"IT","post code":"16154",places:[{"place name":"Genova"}]}),"Genova");
  assert.equal(n.postalMatch(input,{"country abbreviation":"IT","post code":"16154",places:[{"place name":"Other city"}]}),null);
  const german={issue_date:"02/12/2026",supplier_tax_id:"DE123456789",merchant_city:"Berlin",merchant_postcode:"10115"};
  const germanEvidence=Object.entries(german).map(([field_path,transcription])=>({field_path,transcription,script_type:"printed",visual_clarity:"clear",alternate_readings:[]}));
  assert.equal(n.convert(german,"invoice","generic_invoice",germanEvidence,"de",{source:"api.zippopotam.us",country:"DE",postcode:"10115",observed_city:"Berlin",official_city:"Berlin"}).values.issue_date,"2026-12-02");
});
test("A receipt reference recovered from notes requires operator verification and never becomes a POS reference",()=>{
  const slice=(a,b)=>edge.slice(edge.indexOf(a),edge.indexOf(b));
  const candidate=vm.runInNewContext(slice("function fiscalNoteValue(","function italianDomesticVatChecksum(")+slice("function safeRecoveredText(","function mergeCompletenessReadings(")+slice("function receiptReferenceNoteCandidate(","function receiptLineNoteCandidates(")+"\nreceiptReferenceNoteCandidate;");
  const doc={notes:["Document heading: DOCUMENTO COMMERCIALE di vendita o prestazione","Fiscal heading visibility: clear","Document reference label: DOCUMENTO N.","Document reference: 0363-0064"]};
  assert.equal(candidate(doc,"crew_expense_receipt")[0].reason,"labelled_note_candidate");
  assert.equal(doc.invoice_number,"0363-0064");
  const conflicting={notes:[...doc.notes,"Document reference: 0363-0065"]};
  assert.equal(candidate(conflicting,"crew_expense_receipt").length,0);
  assert.equal(candidate({notes:doc.notes,transaction_reference:"0363-0064"},"crew_expense_receipt").length,0);
  assert.equal(candidate({notes:doc.notes},"handling_invoice").length,0);
  assert.equal(candidate({notes:doc.notes.map(x=>x.startsWith("Document heading:")?"Document heading: Pro forma invoice":x)},"crew_expense_receipt").length,0);
});

test("Receipt cross-field quantities retain raw decimals and reject inconsistent row totals",()=>{
  const n=normalizer();
  const doc={currency:"RON",grand_total:"106.77",lines:[["1.000","12.99"],["1.000","12.99"],["1.000","16.19"],["1.000","27.29"],["0.268","7.99","2.14"],["1.000","0.19"],["1.000","17.49"],["1.000","17.49"]].map(([quantity,unit_price,gross_amount])=>({quantity,unit_price,gross_amount:gross_amount||unit_price}))};
  const out=n.convert(doc,"invoice","crew_expense_receipt");
  assert.equal(out.fields["lines[0].quantity"].raw,"1.000");
  assert.equal(out.fields["lines[0].quantity"].value,1);
  assert.equal(out.fields["lines[4].quantity"].value,.268);
  assert.equal(out.issues.filter(i=>i.field_path.endsWith(".quantity")).length,0);
  assert.equal(n.convert({...doc,grand_total:"999"},"invoice","crew_expense_receipt").fields["lines[0].quantity"].status,"ambiguous");
  const net={currency:"EUR",lines:[{quantity:"1,000",unit_price:"2.00",net_amount:"2000.00"}]};
  assert.equal(n.convert(net,"invoice").fields["lines[0].quantity"].value,1000);
  const conflict={currency:"EUR",grand_total:"2000",lines:[{quantity:"1,000",unit_price:"2",net_amount:"2",gross_amount:"2000"}]};
  assert.equal(n.convert(conflict,"invoice").fields["lines[0].quantity"].status,"ambiguous");
});
test("Romanian fiscal receipt idB and printed time resolve DMY without postal lookup",()=>{
  const n=normalizer();
  const doc={currency:"Lei",issue_date:"02/12/2026",supplier_tax_id:"RO6719278",invoice_number:"00101",transaction_time:"21-24-47",notes:["Document heading: BON FISCAL","Fiscal heading visibility: clear","Document reference label: BF.","ID UNIC: 90010055442026120221244703600101"]};
  const evidence=["issue_date","supplier_tax_id","invoice_number","transaction_time"].map((field_path,i)=>({field_path,transcription:doc[field_path],script_type:"printed",visual_clarity:"clear",alternate_readings:[],page:1,box_2d:[i*20,10,i*20+10,100]}));
  const convert=(d=doc,r=evidence)=>n.convert(d,"invoice","crew_expense_receipt",r,"ro");
  assert.equal(convert().fields.issue_date.value,"2026-12-02");
  assert.equal(convert().fields.issue_date.resolution,"anaf_fiscal_receipt_identifier_and_printed_clock");
  assert.equal(convert(doc,evidence.filter(r=>r.field_path!=="transaction_time")).fields.issue_date.status,"ambiguous");
  assert.equal(convert({...doc,notes:doc.notes.map(x=>x.startsWith("ID UNIC")?x.replace("20261202","20260212"):x)}).fields.issue_date.status,"ambiguous");
  assert.equal(convert({...doc,merchant_country:"US"}).fields.issue_date.status,"ambiguous");
  assert.equal(convert(doc,evidence.map(r=>r.field_path==="invoice_number"?{...r,page:2}:r)).fields.issue_date.status,"ambiguous");
});
test("VAT letter legend needs every printed marker and reconciled group amounts",()=>{
  const n=normalizer();
  const doc={currency:"RON",grand_total:"106.77",vat_total:"12.63",notes:["Document heading: BON FISCAL","Fiscal heading visibility: clear","TVA A 21.00%: 4.77","TVA B 11.00%: 7.86"],lines:[["12.99","B"],["12.99","B"],["16.19","B"],["27.29","A"],["2.14","B"],["0.19","A"],["17.49","B"],["17.49","B"]].map(([gross_amount,vat_rate])=>({gross_amount,vat_rate}))};
  const region=(field_path,transcription,box_2d)=>({field_path,transcription,box_2d,page:1,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const evidence=[region("grand_total","106.77",[800,600,820,750]),region("vat_total","12.63",[840,600,860,750]),...doc.lines.flatMap((row,i)=>[region("lines["+i+"].gross_amount",row.gross_amount,[100+i*50,600,120+i*50,750]),region("lines["+i+"].vat_rate",row.vat_rate,[100+i*50,760,120+i*50,780])])];
  const convert=(d=doc,r=evidence)=>n.convert(d,"invoice","crew_expense_receipt",r);
  const out=convert();
  assert.equal(out.fields["lines[0].vat_rate"].value,11);
  assert.equal(out.fields["lines[3].vat_rate"].value,21);
  assert.equal(out.fields["lines[3].vat_rate"].raw,"A");
  assert.equal(convert(doc,evidence.filter(r=>r.field_path!=="lines[0].vat_rate")).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert({...doc,notes:doc.notes.map(x=>x.replace("7.86","8.86"))}).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert({...doc,notes:[...doc.notes,"TVA A 11%: 4.77"]}).fields["lines[0].vat_rate"].status,"ambiguous");
});

test("039 Czech invoice dates and koruna preserve literal readings and normalize for inventory",()=>{
  const c=normalizer();
  for(const token of ["Kč","KČ","kč","CZK"])assert.equal(c.currency(token).value,"CZK");
  for(const token of ["K","KC","$","E"])assert.equal(c.currency(token).status,"ambiguous");
  for(const text of ["529,99 Kč","Kč 529,99","529,99Kč","529,99 Kč"])
    assert.equal(c.number(text).value,529.99);
  assert.equal(c.number("529,99 KC").status,"invalid");
  for(const raw of ["7. 12. 2026","07.12.2026","7. 12.2026","7.12. 2026","7.\u00a012.\u202f2026"])
    assert.equal(c.date(raw).value,"2026-12-07");
  assert.equal(c.date("31. 2. 2026").status,"invalid");
  assert.equal(c.date("7/12/2026").status,"ambiguous");
  assert.equal(c.date("7 12 2026").status,"ambiguous");
  assert.equal(c.date("7. 12/2026").status,"ambiguous");
  assert.equal(c.date("7. 12. 2026 19:27").status,"ambiguous");
  const source={currency:"Kč",issue_date:"7. 12. 2026",service_date:"7. 12. 2026",subtotal:"529,99",grand_total:"529,99",
    lines:[{description:"Jízdné",quantity:"1",net_amount:"529,99"}]};
  const before=JSON.stringify(source),result=c.convert(source,"invoice","taxi_receipt");
  assert.equal(result.values.currency,"CZK");
  assert.equal(result.values.issue_date,"2026-12-07");
  assert.equal(result.values.service_date,"2026-12-07");
  assert.equal(result.amounts.grand_total.currency,"CZK");
  assert.equal(result.amounts.grand_total.value,529.99);
  assert.ok(!result.issues.some(i=>["currency","issue_date","service_date"].includes(i.field_path)));
  assert.equal(JSON.stringify(source),before);
  const mismatch=c.convert({currency:"EUR",grand_total:"529,99 Kč"},"invoice","taxi_receipt");
  assert.ok(mismatch.issues.some(i=>i.code==="currency_mismatch"));
});

test("Pending normalization refresh upgrades 039 without mutating stored OCR or independent issues",()=>{
  const c=normalizer();
  const doc={currency:"Kč",issue_date:"7. 12. 2026",service_date:"7. 12. 2026",subtotal:"529,99",grand_total:"529,99",lines:[{description:"Fare",quantity:"1",net_amount:"529,99"}]};
  const record={state:"extracted",document_type:"invoice",extracted_data:doc,review_metadata:{classification:{profile:"taxi_receipt"}}};
  const base=JSON.parse(JSON.stringify(c.convert(doc,"invoice","taxi_receipt")));
  base.version="1.3";
  for(const p of ["currency","issue_date","service_date"]){
    delete base.values[p];base.fields[p].value=null;base.fields[p].status="ambiguous";
    base.issues.push({field_path:p,code:"ambiguous"});
  }
  base.issues.push({field_path:"currency",code:"currency_missing"});
  for(const amount of Object.values(base.amounts))amount.currency=null;
  base.line_items[0].values.net_amount.currency=null;
  const before=JSON.stringify(base),source=JSON.stringify(record);
  const out=c.refresh(record,base);
  assert.equal(out.values.currency,"CZK");
  assert.equal(out.values.issue_date,"2026-12-07");
  assert.equal(out.values.service_date,"2026-12-07");
  assert.equal(out.amounts.grand_total.currency,"CZK");
  assert.equal(out.line_items[0].values.net_amount.currency,"CZK");
  assert.equal(out.issues.length,0);
  assert.equal(out.status,"ready");
  assert.equal(out.effective_version,"1.4");
  assert.equal(JSON.stringify(base),before);
  assert.equal(JSON.stringify(record),source);
  assert.equal(c.refresh({...record,state:"approved"},base),base);
  assert.equal(c.refresh({...record,review_metadata:{reprocess_request:"pending"}},base),base);
  const unsafe=JSON.parse(before);
  unsafe.issues.push({field_path:"issue_date",code:"reprocess_regression"},{field_path:"supplier_name",code:"ambiguous"});
  unsafe.amounts.grand_total.value=530;
  const protectedResult=c.refresh(record,unsafe);
  assert.equal(protectedResult.fields.issue_date.status,"ambiguous");
  assert.equal(protectedResult.fields.currency.status,"ambiguous");
  assert.equal(protectedResult.fields.service_date.value,"2026-12-07");
  assert.ok(protectedResult.issues.some(i=>i.code==="reprocess_regression"));
  assert.ok(protectedResult.issues.some(i=>i.field_path==="supplier_name"));
  assert.equal(protectedResult.status,"needs_review");
});

test("Dotted VAT heading and marked zero with matching exemption footnote preserve raw evidence (053)",()=>{
  const c=normalizer();
  const lines=[188.71,6.66,6.66,41.02,21.04,1.72,40.64,5.40,71.68,80.25,360,44].map((n,i)=>({description:"Service "+i,net_amount:n.toFixed(2),vat_rate:"0 *"}));
  const doc={currency:"EUR",subtotal:"867,78",grand_total:"867,78",vat_total:"0,00",vat_column_heading:"V.A.T. %",notes:["*) V.A.T. free acc. to § 6 Abs. 1 USTG 1994"],lines};
  const region=(field_path,transcription,box_2d,page=1)=>({field_path,transcription,box_2d,page,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
  const regions=[region("vat_column_heading",doc.vat_column_heading,[390,690,400,757]),...lines.map((r,i)=>region("lines["+i+"].vat_rate",r.vat_rate,[406+i*15,714,417+i*15,735]))];
  const convert=(d=doc,r=regions)=>c.convert(d,"invoice","handling_invoice",r);
  const result=convert();
  assert.equal(result.values.grand_total,867.78);
  assert.equal(result.issues.filter(i=>i.code==="rate_unit_missing").length,0);
  for(let i=0;i<lines.length;i++){
    assert.equal(result.fields["lines["+i+"].vat_rate"].raw,"0 *");
    assert.equal(result.line_items[i].values.vat_treatment,"exempt");
    assert.equal(result.line_items[i].values.vat_rate,undefined);
  }
  assert.equal(convert({...doc,notes:[]}).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert({...doc,notes:["*) V.A.T. free shipping"]}).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert(doc,regions.filter(r=>r.field_path!=="lines[0].vat_rate")).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert(doc,regions.map(r=>r.field_path==="lines[0].vat_rate"?{...r,page:2}:r)).fields["lines[0].vat_rate"].status,"ambiguous");
  const variant=(vat_rate,vat_amount=null)=>({...doc,lines:lines.map((r,i)=>i===0?{...r,vat_rate,vat_amount}:r)});
  const vr=raw=>regions.map(r=>r.field_path==="lines[0].vat_rate"?{...r,transcription:raw}:r);
  assert.equal(convert(variant("20 *"),vr("20 *")).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert(variant("0 *","1,00")).fields["lines[0].vat_rate"].status,"ambiguous");
  assert.equal(convert(variant("0%"),vr("0%")).line_items[0].values.vat_treatment,"zero_rate");
  assert.equal(convert({...doc,vat_column_heading:"VAT"},regions.map(r=>r.field_path==="vat_column_heading"?{...r,transcription:"VAT"}:r)).fields["lines[0].vat_rate"].status,"ambiguous");
});
test("Normalization contract uses existing semantic schema and profile-specific instructions",()=>{
  const start=edge.indexOf("function normalizationContractPrompt("),end=edge.indexOf("// Display-only orientation.",start);
  assert.ok(start>0&&end>start);
  const sandbox={};
  const registryStart=edge.indexOf("function billingUnitRegistry("),registryEnd=edge.indexOf("function canonicalLineMeasure(",registryStart);
  vm.runInNewContext(edge.slice(registryStart,registryEnd)+edge.slice(start,end)+"\nthis.prompt=normalizationContractPrompt;",sandbox);
  const invoice=sandbox.prompt("invoice","handling_invoice"),fuel=sandbox.prompt("fuel_release","fuel_release");
  assert.match(invoice,/Raw fields and regions must preserve/);
  assert.match(invoice,/V\.A\.T\. %/);
  assert.match(invoice,/exempt from zero_rate and excluded/);
  assert.match(invoice,/LE \(literal billing code\) → LE/);
  assert.match(invoice,/PAX, passengers → PAX/);
  assert.match(fuel,/Unqualified gallons are ambiguous/);
  assert.doesNotMatch(fuel,/VAT: preserve literal/);
  assert.match(edge,/SEMANTIC_PROMPT\+normalizationContractPrompt\(type,profile\)\+PREVIEW_ROTATIONS_PROMPT/);
});

test("053 billing quantities retain literal LE and ST codes and passenger counts",()=>{
  const c=normalizer();
  const quantities=["1,00 LE","1,00 LE","1,00 LE","2,00 PAX","2,00 PAX","2,00 PAX","6,00 H","1,00 ST","1,00 LE","0,25 H","1,00 ST","1,00 ST"];
  const amounts=[188.71,6.66,6.66,41.02,21.04,1.72,40.64,5.40,71.68,80.25,360,44];
  const prices=[188.71,6.66,6.66,20.51,10.52,.86,6.77,5.40,71.68,321,360,44];
  const units=["LE","LE","LE","PAX","PAX","PAX","h","ST","LE","h","ST","ST"];
  const expected=[1,1,1,2,2,2,6,1,1,.25,1,1];
  const doc={currency:"EUR",subtotal:"867,78",grand_total:"867,78",vat_total:"0,00",vat_column_heading:"V.A.T. %",notes:["*) V.A.T. free acc. to § 6 Abs. 1 USTG 1994"],lines:quantities.map((quantity,i)=>({quantity,description:"Service "+i,unit_price:prices[i].toFixed(2),net_amount:amounts[i].toFixed(2),vat_rate:"0 *"}))};
  const region=(field_path,transcription,box_2d)=>({field_path,transcription,box_2d,page:1,visual_clarity:"clear",script_type:"printed",alternate_readings:[]});
  const regions=[region("vat_column_heading",doc.vat_column_heading,[390,690,400,757]),...doc.lines.map((r,i)=>region("lines["+i+"].vat_rate",r.vat_rate,[406+i*15,714,417+i*15,735]))];
  const result=c.convert(doc,"invoice","handling_invoice",regions);
  assert.equal(result.issues.length,0,JSON.stringify(result.issues));
  assert.equal(result.values.grand_total,867.78);
  for(let i=0;i<quantities.length;i++){
    assert.equal(result.fields["lines["+i+"].quantity"].raw,quantities[i]);
    assert.equal(result.line_items[i].values.quantity,expected[i]);
    assert.equal(result.line_items[i].values.quantity_unit,units[i]);
    assert.equal(result.line_items[i].values.vat_treatment,"exempt");
  }
});
test("Invoice billing registry handles supported aliases, denominators, and unfamiliar codes conservatively",()=>{
  const c=normalizer();
  const pairs=[["2 passengers","PAX","5 EUR/PAX"],["3 pcs","count","7 EUR/each"],["4,00 ST","ST","8 EUR/ST"],["5 LE","LE","9 EUR/LE"],["6 kg","kg","10 EUR/kg"],["7 litres","L","11 EUR/L"],["8 m3","m³","12 EUR/m3"],["9 min","min","13 EUR/min"]];
  const r=c.convert({currency:"EUR",lines:pairs.map(([quantity,u,unit_price])=>({quantity,unit_price}))},"invoice","handling_invoice");
  for(let i=0;i<pairs.length;i++){
    assert.equal(r.line_items[i].values.quantity_unit,pairs[i][1]);
    assert.equal(r.line_items[i].values.unit_price.per_unit,pairs[i][1]);
  }
  assert.equal(r.issues.length,0,JSON.stringify(r.issues));
  const unknown=c.convert({currency:"EUR",lines:[{quantity:"2,00 XZQ",unit_price:"5 EUR/XZQ"},{quantity:"1,00 LE",unit_price:"5 EUR/ST"}]},"invoice","handling_invoice");
  for(const [key,n] of [["quantity",2],["unit_price",5]]){
    const path="lines[0]."+key;
    assert.equal(unknown.fields[path].value,null);
    assert.equal(unknown.fields[path].suggested_value,n);
    assert.equal(unknown.fields[path].unit_raw,"XZQ");
    assert.ok(unknown.issues.some(i=>i.field_path===path&&i.code==="unit_unrecognized"));
  }
  assert.ok(unknown.issues.some(i=>i.code==="unit_mismatch"&&i.field_path==="lines[1].unit_price"));
  assert.equal(c.unit("PAX").status,"invalid","Fuel inventory remains independent");
  assert.equal(c.unit("gal").status,"ambiguous","Unqualified gallons remain ambiguous");
  assert.equal(c.convert({currency:"EUR",lines:[{quantity:"8mystery"}]},"invoice","handling_invoice").fields["lines[0].quantity"].status,"invalid");
});
