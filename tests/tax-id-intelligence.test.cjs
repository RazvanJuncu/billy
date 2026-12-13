const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const edge=read("supabase/functions/billy-vision/index.ts");
const ctx={};
vm.runInNewContext(edge.slice(edge.indexOf("function parseAmount("),edge.indexOf("async function saveCrossCheckAudit("))+
  "\nthis.assess=taxIdAssessment;this.normalize=normalizeDocument;this.suspicious=suspiciousTaxIds;this.suggest=taxIdReviewSuggestions;",ctx);
test("Country-specific formats and Romanian checksum catch digit errors",()=>{
  assert.equal(ctx.assess("RO 185 472 90").status,"checksum_valid");
  assert.equal(ctx.assess("RO18547291").status,"invalid_checksum");
  assert.equal(ctx.assess("RO 12345678901").status,"invalid_format");
  assert.equal(ctx.assess("ATU12345678").status,"format_valid");
  assert.equal(ctx.assess("AT12345678").status,"invalid_format");
  assert.equal(ctx.assess("DE123456789").status,"format_valid");
  assert.equal(ctx.assess("EE12345678").status,"invalid_format");
  assert.equal(ctx.assess("FRAB123456789").status,"format_valid");
  assert.equal(ctx.assess("NL123456789B01").status,"format_valid");
  assert.equal(ctx.assess("123456789").status,"unsupported");
  assert.equal(ctx.assess("US123456789").status,"unsupported");
});
test("Invalid source reading is preserved and excluded from canonical values for all entity roles",()=>{
  for(const key of ["supplier_tax_id","issuer_tax_id","fuel_service_operator_tax_id","delivery_document_issuer_tax_id"]){
    const doc={[key]:"RO18547291"};
    const n=ctx.normalize(doc,"invoice","generic_invoice");
    assert.equal(doc[key],"RO18547291");
    assert.equal(n.values[key],undefined);
    assert.equal(n.issues.find(i=>i.field_path===key).code,"invalid_checksum");
  }
});
test("Independent visual suggestions require exact role, matching page, clarity and valid format",()=>{
  const d={supplier_tax_id:"RO18547291"};
  const r=ctx.suspicious(d,[{field_path:"supplier_tax_id",page:1,box_2d:[1,1,2,2]}]);
  const row={field_path:"supplier_tax_id",page:1,value:"RO18547290",clarity:"clear"};
  assert.equal(ctx.suggest(d,r,[row])[0].suggested_value,"RO18547290");
  for(const change of [{page:2},{clarity:"unclear"},{value:"RO18547292"},{value:"DE123456789"},{field_path:"issuer_tax_id"}])
    assert.equal(ctx.suggest(d,r,[{...row,...change}])[0].suggested_value,null);
  assert.equal(ctx.suggest(d,r,[row,row])[0].suggested_value,null);
  assert.equal(d.supplier_tax_id,"RO18547291");
});
test("Review and approval retain operator control over tax ID suggestions and entity roles",()=>{
  assert.match(edge,/const unresolvedTax=suspiciousTaxIds\(checked\)/);
  assert.match(edge,/tax_id_review:\{visual:taxVisualReview,company:taxCompanyReview\}/);
  const ramp=read("site/ramp-review.js"),review=read("site/vision-review.js");
  assert.match(ramp,/Independent visual reread suggests/);
  assert.match(ramp,/Public company sources suggest/);
  for(const key of ["customer_name","aircraft_operator_name"]){assert.ok(ramp.includes(key));assert.ok(review.includes(key));}
});
