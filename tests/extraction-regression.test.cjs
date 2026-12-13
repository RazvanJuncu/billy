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
