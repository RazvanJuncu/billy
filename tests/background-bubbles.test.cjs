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

test("HQ restores the original three document bubbles and complete overflow queue",()=>{
 const vm=require("node:vm");
 class Node{
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attrs={};this.listeners={};this.isConnected=true;this.classList={add:c=>{this.className=(this.className||"")+" "+c;}};}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,v){this.listeners[k]=v;}
  all(){return [this,...this.children.flatMap(n=>n.all?.()||[])];}
 }
 const host=new Node("div"),section={dataset:{billyDocView:"Home"}};
 let jobs=Array.from({length:154},(_,i)=>({id:String(i),filename:"Synthetic "+i,status:i<140?"ready":i===140?"queued":"needs_type"}));
 let reviewed=null;
 const window={BillyAccounts:{active:()=>true},BillyApp:{supportsHQReview:()=>true},BillyHQ:{status:()=>"complete",bubbleJobs:()=>jobs,queueSummary:rows=>({active:rows,review:rows.filter(r=>r.status==="ready").length,working:rows.filter(r=>r.status==="queued").length,attention:rows.filter(r=>r.status==="needs_type").length,archive:0}),openBubble:j=>{reviewed=j.id;}},addEventListener(){}};
 const document={body:{dataset:{billyScreen:"uploaded"}},getElementById:()=>section,createElement:t=>new Node(t),addEventListener(){}};
 vm.runInNewContext(read("site/background-intelligence.js"),{window,document,URL});
 const byClass=c=>host.all().filter(n=>(n.className||"").split(" ").includes(c));
 window.BillyBackground.renderBubbles(host);
 assert.equal(byClass("billy-processing-summary")[0].children[0].textContent,"154 intake jobs");
 assert.equal(byClass("billy-processing-bubble").length,4);
 assert.equal(byClass("billy-processing-overflow")[0].textContent,"+151");
 byClass("billy-processing-overflow")[0].listeners.click();
 assert.equal(byClass("billy-processing-preview").length,154);
 byClass("billy-processing-action")[0].listeners.click();
 assert.equal(reviewed,"0");
 jobs=jobs.slice(0,1);window.BillyBackground.renderBubbles(host);
 assert.equal(byClass("billy-processing-preview").length,0);
 assert.equal(byClass("billy-processing-overflow").length,0);
 byClass("billy-processing-bubble")[0].listeners.click();
 assert.equal(byClass("billy-processing-preview").length,1);
 jobs=[];window.BillyBackground.renderBubbles(host);
 assert.equal(byClass("billy-processing-popover").length,0);
 assert.equal(byClass("billy-processing-summary")[0].children[0].textContent,"0 intake jobs");
 window.BillyApp.supportsHQReview=()=>false;jobs=[{id:"one",status:"ready"}];
 window.BillyBackground.renderBubbles(host);
 assert.equal(byClass("billy-processing-bubble").length,1);
 assert.equal(byClass("billy-queue-open").length,0);
});
