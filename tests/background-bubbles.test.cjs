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

test("Task bubbles have distinct visible status dots and retain accessible state labels",()=>{
  const js=read("site/background-intelligence.js"),css=read("site/simple.css");
  assert.match(js,/billy-processing-status-dot/);
  assert.match(js,/b\.setAttribute\("aria-label",itemLabel\(item\)\+": "\+stageText\(item\)\)/);
  assert.match(js,/item.status==="ready"\?"Review":"Inspect"/);
  assert.match(css,/\.billy-processing-status-dot\{[^}]*top:0;right:0/);
  for(const state of ["ready","needs_type","failed"])assert.ok(css.includes('data-status="'+state+'"]{--task-status:'));
  assert.match(css,/\.billy-processing-popover\{border:0!important/);
});

test("Only active extraction shows the prominent spinning loading donut",()=>{
  const css=read("site/simple.css");
  assert.match(css,/data-status="running"\] \.billy-processing-ring\{\s*inset:-3px;border:2.5px solid/);
  assert.match(css,/animation:billy-processing-orbit \.95s linear infinite/);
  assert.match(css,/data-status="queued"\] \.billy-processing-ring\{\s*animation:none/);
});
