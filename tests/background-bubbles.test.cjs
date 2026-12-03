const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
test("Background task states retain the compact bubble instead of the legacy full-width list",()=>{
  const js=read("site/background-intelligence.js"),css=read("site/simple.css");
  assert.match(js,/\["queued","running","ready","needs_type","failed"\]\.includes\(j.status\)/);
  assert.match(js,/ready:"Ready for review",needs_type:"Document type needs confirmation"/);
  assert.match(js,/item.status==="ready"\?"Open review":"Inspect attachment"/);
  assert.match(js,/copy.append\(control\)/);
  assert.doesNotMatch(js,/root.append\(heading/);
  assert.match(css,/data-status="needs_type"\].*animation:none/);
  assert.match(css,/data-status="ready"\].*animation:none/);
});
