const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts"),ctx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.temp=fuelNoteTemperature;this.plan=extractionRegressionPlan;",ctx);
vm.runInNewContext(edge.slice(edge.indexOf("function reviewCropBox("),edge.indexOf("async function localizedReviewRead("))+"\nthis.crop=reviewCropBox;",ctx);
test("Temperature recovery requires labelled note, explicit scale and matching density",()=>{
  const d={fuel_density:"805 kg/m³",notes:["Temp/Dens: 2 C / 805 kg/m³"]};
  assert.equal(ctx.temp(d),"2 C");
  assert.equal(ctx.temp({...d,fuel_temperature:"3 C"}),null);
  assert.equal(ctx.temp({...d,fuel_density:"800 kg/m³"}),null);
  assert.equal(ctx.temp({...d,notes:["Temp/Dens: 2 / 805 kg/m³"]}),null);
  assert.equal(ctx.temp({...d,notes:[...d.notes,"Temp/Dens: 3 C / 805 kg/m³"]}),null);
});
const prior=(field,value,clarity="clear")=>({extracted_data:{[field]:value},regions_data:[{field_path:field,transcription:value,visual_clarity:clarity,page:1,box_2d:[100,200,130,300]}]});
test("Reprocessing detects missing and changed fields, skips invalid prior VAT and unclear readings",()=>{
  const versions=[prior("fueler_name","Example Person"),prior("fuel_temperature","2 C"),prior("supplier_tax_id","RO18547291"),prior("meter_start","123456","ambiguous")];
  const d={fuel_temperature:"3 C"};
  const items=ctx.plan(d,versions,"fuel_release");
  assert.equal(items.length,2);
  assert.equal(items.find(i=>i.field_path==="fueler_name").kind,"missing");
  assert.equal(items.find(i=>i.field_path==="fuel_temperature").kind,"changed");
  assert.equal(d.fueler_name,undefined);
  assert.equal(ctx.plan({fuel_temperature:"2 C"},[versions[1]],"fuel_release").length,0);
  assert.equal(ctx.plan({},[prior("grand_total","69.90")],"invoice").length,1);
});
test("Crop coordinates are padded, clipped and invalid geometry rejected",()=>{
  const b=ctx.crop([2,950,20,999]);
  assert.equal(b.y1,0);assert.equal(b.x2,1000);
  assert.ok(b.x1<950&&b.y2>20);
  assert.equal(ctx.crop([1,2,0,3]),null);
  assert.equal(ctx.crop([0,2,10,1001]),null);
});
test("Changes require explicit review; no automatic replacement from previous OCR",()=>{
  assert.match(edge,/const unresolvedRegression=/);
  assert.match(edge,/const unresolvedRecovery=/);
  assert.match(edge,/regression_audit=\{version:"1\.0"/);
  assert.match(edge,/cropIntakeImage\(bytes,mime,eligible\.map\(r=>reviewCropBox\(r\.box_2d\)\),true\)/);
  assert.match(read("site/ramp-review.js"),/Previous localized reading:/);
});

test("Line regression protects localized monetary values across reordered and bilingual rows",()=>{
  const prior={extracted_data:{lines:[{description:"Ürün Tutarı/Fare",gross_amount:"600,00"},{description:"Hizmet Bedeli/Service Fee",gross_amount:"75,00"}]},regions_data:[
    {field_path:"lines[0].gross_amount",transcription:"600,00",visual_clarity:"clear",page:1,box_2d:[100,200,130,300]},
    {field_path:"lines[1].gross_amount",transcription:"75,00",visual_clarity:"clear",page:1,box_2d:[150,200,180,300]}
  ]};
  const d={lines:[{description:"Service Fee",gross_amount:null},{description:"Product Amount/Fare",gross_amount:"601,00"}]};
  const plan=ctx.plan(d,[prior],"invoice");
  assert.equal(plan.length,2);
  assert.equal(plan.find(x=>x.field_path==="lines[0].gross_amount").previous_value,"75,00");
  assert.equal(plan.find(x=>x.field_path==="lines[1].gross_amount").kind,"changed");
  assert.equal(ctx.plan({lines:[{description:"Fare",gross_amount:"600.00"},{description:"Service Fee",gross_amount:"75.00"}]},[prior],"invoice").length,0);
  assert.equal(ctx.plan({lines:[{description:"Other charge",gross_amount:"10"}]},[prior],"invoice").length,0);
});
test("Explicit labelled note candidates are matched conservatively and reconcile to total",()=>{
  const helpers={};
  vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.notes=receiptLineNoteCandidates;this.gaps=receiptLineAmountGaps;",helpers);
  const d={currency:"TL",grand_total:"675,00",lines:[{description:"Product Amount/Fare"},{description:"Service Fee"}],notes:["Product Amount/Fare: 600,00 TL","Service Fee: 75,00 TL"]};
  assert.equal(helpers.gaps(d,"taxi_receipt").length,2);
  const candidates=helpers.notes(d,"taxi_receipt");
  assert.equal(candidates.length,2);
  assert.equal(candidates[0].value,"600,00 TL");
  assert.equal(candidates[0].reason,"labelled_note_candidate");
  assert.equal(d.lines[0].gross_amount,undefined);
  assert.equal(helpers.notes({...d,grand_total:"700"},"taxi_receipt").length,0);
  assert.equal(helpers.notes({...d,notes:["Product Amount/Fare: 600,00 EUR",d.notes[1]]},"taxi_receipt").length,0);
  assert.equal(helpers.notes({...d,vat_total:"5"},"taxi_receipt").length,0);
  assert.equal(helpers.gaps(d,"payment_slip").length,0);
});


test("Semantic migrations require the same localized printed ticket evidence and a clean target",()=>{
  const helper={};
  vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.migrate=semanticRegressionMigration;this.plan=extractionRegressionPlan;",helper);
  const oldRegion=(field,transcription,box_2d)=>({field_path:field,transcription,box_2d,page:1,script_type:"printed",visual_clarity:"clear",alternate_readings:[]});
  const old={extracted_data:{invoice_number:"273 1855519697 01120817",service_date:"01.12.2026"},review_metadata:{classification:{profile:"taxi_receipt"}},regions_data:[oldRegion("invoice_number","273 1855519697 01120817",[926,75,952,476]),oldRegion("service_date","01.12.2026",[154,417,181,653])]};
  const payload={extracted_data:{ticket_reference:old.extracted_data.invoice_number,ticket_valid_from:"01.12.2026 00:00"},review_metadata:{classification:{profile:"public_transport_ticket"},normalization:{extracted:{fields:{ticket_reference:{status:"unchanged",value:old.extracted_data.invoice_number},ticket_valid_from:{status:"normalized",value:"2026-12-01T00:00"}},issues:[]}}},regions_data:[oldRegion("ticket_reference",old.extracted_data.invoice_number,[928,72,951,471]),oldRegion("ticket_valid_from","01.12.2026 00:00",[153,415,181,828])]};
  const plan=helper.plan(payload.extracted_data,[old],"invoice");
  assert.equal(plan.length,2);
  const id=plan.find(x=>x.field_path==="invoice_number"),date=plan.find(x=>x.field_path==="service_date");
  assert.equal(helper.migrate(id,payload,[old]).migration_target,"ticket_reference");
  assert.equal(helper.migrate(date,payload,[old]).migration_target,"ticket_valid_from");
  assert.equal(helper.migrate(id,{...payload,regions_data:[]},[old]),null);
  const copy=()=>JSON.parse(JSON.stringify(payload));
  let p=copy();p.regions_data[1].box_2d=[350,415,380,828];assert.equal(helper.migrate(date,p,[old]),null);
  p=copy();p.regions_data[1].page=2;assert.equal(helper.migrate(date,p,[old]),null);
  p=copy();p.regions_data[1].visual_clarity="slight_uncertainty";assert.equal(helper.migrate(date,p,[old]),null);
  p=copy();p.extracted_data.ticket_reference="273 1855519696 01120817";assert.equal(helper.migrate(id,p,[old]),null);
  p=copy();p.review_metadata.normalization.extracted.issues=[{field_path:"ticket_valid_from"}];assert.equal(helper.migrate(date,p,[old]),null);
  p=copy();p.review_metadata.classification.profile="generic_invoice";assert.equal(helper.migrate(id,p,[old]),null);
  p=copy();p.extracted_data.service_date="02.12.2026";assert.equal(helper.migrate(date,p,[old]),null);
  assert.equal(helper.migrate({...date,kind:"changed"},payload,[old]),null);
  assert.equal(helper.migrate(date,payload,[]),null);
  const newer={...old,extracted_data:payload.extracted_data,regions_data:payload.regions_data,review_metadata:payload.review_metadata};
  assert.ok(helper.plan({ticket_reference:null},[newer],"invoice").some(x=>x.field_path==="ticket_reference"&&x.kind==="missing"));
});


test("Equivalent monetary formats are not regressions, but changed values or currencies are",()=>{
  const original=prior("payment_amount","363,60");
  original.extracted_data.currency="EUR";
  for(const payment_amount of ["363,60 EUR","€363.60","363.60"])
    assert.equal(ctx.plan({payment_amount,currency:"EUR"},[original],"invoice").length,0,payment_amount);
  for(const payment_amount of ["363,61 EUR","363,60 USD","USD 363,60 EUR","363,600",""])
    assert.equal(ctx.plan({payment_amount,currency:"EUR"},[original],"invoice").length,1,payment_amount);
  assert.ok(ctx.plan({payment_amount:"363,60",currency:"USD"},[original],"invoice").some(x=>x.field_path==="payment_amount"));
  assert.equal(ctx.plan({invoice_number:"123 EUR",currency:"EUR"},[prior("invoice_number","123")],"invoice").length,1);
});
test("Stored equivalent monetary regression can be retired without editing history or bypassing other review",()=>{
  const helpers={};
  vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+"\nthis.equivalent=equivalentRecordedMoneyRegression;",helpers);
  const old=prior("payment_amount","363,60");old.extracted_data.currency="EUR";
  const item={field_path:"payment_amount",kind:"changed",previous_value:"363,60",current_value:"363,60 EUR",page:1,box_2d:[100,200,130,300]};
  const record={extracted_data:{payment_amount:item.current_value,currency:"EUR"},review_metadata:{reprocess_history:[{previous:old}]}};
  assert.equal(helpers.equivalent(record,item),true);
  assert.equal(helpers.equivalent(record,{...item,page:2}),false);
  assert.equal(helpers.equivalent(record,{...item,current_value:"363,61 EUR"}),false);
  assert.equal(helpers.equivalent({...record,extracted_data:{...record.extracted_data,currency:"USD"}},item),false);
  assert.equal(helpers.equivalent({...record,review_metadata:{}},item),false);
});