const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const window={};
vm.runInNewContext(read("site/vision-regions.js"),{window});
const g=window.BillyRegions;
const box=[100,200,300,450];
test("clockwise page rotation transforms display boxes without mutating source evidence",()=>{
  assert.deepEqual(Array.from(g.rotateBox(box,0)),box);
  assert.deepEqual(Array.from(g.rotateBox(box,90)),[200,700,450,900]);
  assert.deepEqual(Array.from(g.rotateBox(box,180)),[700,550,900,800]);
  assert.deepEqual(Array.from(g.rotateBox(box,270)),[550,100,800,300]);
  assert.deepEqual(Array.from(g.rotateBox(box,45)),box);
  assert.deepEqual(Array.from(g.rotateBox(g.rotateBox(box,90),270)),box);
  assert.deepEqual(box,[100,200,300,450]);
  assert.equal(g.normalizeRotation(null),0);
  assert.equal(g.normalizeRotation("90"),0);
});
test("rotated display crops map back into the original pixel space",()=>{
  const width=800,height=1000,original={sx:160,sy:100,sw:200,sh:200};
  for(const [angle,display] of [[0,original],[90,{sx:700,sy:160,sw:200,sh:200}],[180,{sx:440,sy:700,sw:200,sh:200}],[270,{sx:100,sy:440,sw:200,sh:200}]]){
    assert.deepEqual({...g.originalCrop(display,width,height,angle)},original);
  }
  assert.deepEqual({...g.rotatedSize(800,1000,90)},{width:1000,height:800});
  assert.deepEqual({...g.rotatedSize(800,1000,180)},{width:800,height:1000});
});
test("draw rotation swaps dimensions and uses the correct origin",()=>{
  const calls=[];
  const ctx={save:()=>calls.push(["save"]),restore:()=>calls.push(["restore"]),translate:(...args)=>calls.push(["translate",...args]),rotate:(...args)=>calls.push(["rotate",...args]),drawImage:(...args)=>calls.push(["draw",...args])};
  g.drawRotated(ctx,"image",{sx:10,sy:20,sw:30,sh:40},80,60,90);
  assert.deepEqual(calls,[["save"],["translate",80,0],["rotate",Math.PI/2],["draw","image",10,20,30,40,0,0,60,80],["restore"]]);
});
test("orientation travels through extraction, resumed HQ review and local crop rendering",()=>{
  const backend=read("supabase/functions/billy-vision/index.ts");
  assert.match(backend,/preview_rotations:PREVIEW_ROTATIONS_SCHEMA/);
  assert.match(backend,/preview_rotations:previewRotations/);
  assert.match(backend,/preview_rotations:meta\.preview_rotations/);
  assert.match(backend,/preview_rotations:record\.review_metadata\?\.preview_rotations/);
  assert.match(backend,/cleanPreviewRotations\(previewRotationInput,mime\)/);
  assert.match(read("site/vision-review.js"),/rotations:result\.preview_rotations/);
  assert.match(read("site/vision-regions.js"),/rotateBox\(region\.box_2d,rotationFor\(pageNumber\)\)/);
  assert.match(read("site/quickverify-crop.js"),/geometry\.originalCrop\(bounds/);
  assert.match(read("site/ramp-review.js"),/billy-preview-rotation/);
});
