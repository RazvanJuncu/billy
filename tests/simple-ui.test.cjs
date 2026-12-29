const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const read=file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
const html=read("site/index.html"),css=read("site/simple.css"),flow=read("site/simple.js");
const app=read("site/app.js"),review=read("site/vision-review.js");
test("Phones and tablets start with only the centered Upload New button and an opt-in reveal control",()=>{
  assert.match(html,/dataset\.billyMobile = "1"/);
  assert.match(html,/navigator\.maxTouchPoints > 1/);
  assert.match(html,/pointer: coarse/);
  assert.match(html,/id="simpleQuickSnap"/);
  assert.match(html,/id="simpleRevealFunctions"/);
  assert.match(html,/aria-expanded="false" aria-controls="simpleFunctionArea"/);
  assert.match(html,/class="simple-quick-art"/);
  assert.match(html,/>Tap to QuickScan<\/span>/);
  assert.match(css,/body:not\(\.billy-functions-revealed\) \.simple-home-expanded\{display:none!important\}/);
  assert.match(css,/body:not\(\.billy-functions-revealed\) \.studio-header\{display:none!important\}/);
  assert.match(css,/body\.billy-functions-revealed \.simple-home-expanded\{display:contents\}/);
  assert.match(flow,/bind\("simpleRevealFunctions", toggleRevealedFunctions\)/);
  assert.match(flow,/body\.classList\.toggle\("billy-functions-revealed"\)/);
  assert.match(flow,/aria-expanded/);
  assert.doesNotMatch(flow,/localStorage\.setItem\("billy-functions-revealed"/);
});

test("QuickScan uses the supplied scan logo, with obvious clickable feedback",()=>{
  const artwork=read("site/upload-new-mark.svg");
  const sw=read("site/sw.js");
  assert.match(html, /src="\.\/upload-new-mark\.svg\?v=2"/);
  assert.doesNotMatch(html, /<svg class="simple-quick-art"/);
  assert.match(artwork, /viewBox="0 0 320 320"/);
  assert.match(artwork, /cx="134\.93"/);
  assert.match(artwork, /cx="161\.81"/);
  assert.match(html, /class="simple-quick-cta">Tap to QuickScan<\/span>/);
  assert.doesNotMatch(html, /class="simple-quick-label">Upload New/);
  assert.doesNotMatch(html, /simple-quick-cta-arrow/);
  assert.match(css, /#simpleQuickSnap\{[\s\S]*?border:0!important/);
  assert.doesNotMatch(css, /border:1px solid #363a40!important/);
  assert.match(css, /box-shadow:0 14px 34px/);
  assert.match(css, /#simpleQuickSnap:active\{/);
  assert.match(css, /#simpleQuickSnap:focus-visible\{/);
  assert.match(sw, /"\.\/upload-new-mark\.svg"/);
});

test("BillyDPI has a responsive Quick Snap action and sequential document workflow",()=>{
  assert.match(html,/id="simpleQuickSnap"/);
  assert.match(flow,/bind\("simpleQuickSnap", startSnapCamera\)/);
  assert.match(css,/any-pointer:coarse/);
  assert.match(css,/background:#2b2d30!important;color:#f2f2f2!important/);
  assert.doesNotMatch(css,/background:#f0f0f0!important;color:#101112!important/);
  assert.match(css,/\.simple-home \.simple-choice-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(html,/id="simpleNewDocument"[^>]*class="simple-choice"|id="simpleNewDocument" class="simple-choice"/);
  assert.match(html,/id="simpleUploadedDocuments"[^>]*class="simple-choice"/);
  for(const id of ["simpleCapture","simpleAddFiles","simpleContinue","simpleRunProcess",
    "simpleBack","simpleExportCsv","simpleExportJson"]){
    assert.match(html,new RegExp('id="'+id+'"'),id);
    assert.match(flow,new RegExp('bind\\("'+id+'"'),"Unbound "+id);
  }
  assert.match(html,/id="simpleDocumentsList"/);
  assert.match(flow,/\$\("simpleDocumentsList"\)/);
  assert.match(flow,/"new",\s*"uploaded",\s*"edit",\s*"type",\s*"process",\s*"review",\s*"upload"/);
  assert.match(flow,/billy:document-loaded/);
  assert.match(flow,/billy:ocr-ready/);
  assert.match(flow,/billy:document-approved/);
  assert.match(review,/dispatchEvent\(new CustomEvent\("billy:document-approved"/);
});
test("Resumed server documents never become clickable local upload drafts",()=>{
  assert.match(flow,/if\(resumedBackground\)\{[\s\S]*?sessionFiles\.splice[\s\S]*?return;/);
  assert.match(flow,/if\(rec&&approvalId\)sessionFiles\.splice/);
  assert.match(flow,/if\(item\.status!=="Not processed"\)return;/);
});
test("The new UI hides permanent rails and control center on desktop and mobile",()=>{
  assert.match(css,/\.studio-inspector,/);
  assert.match(css,/\.mobile-dock\{display:none!important\}/);
  assert.match(css,/body\[data-billy-screen="edit"\] \.source-panel/);
  assert.match(css,/body\[data-billy-screen="review"\] \.result-panel/);
  assert.match(css,/@media\(max-width:720px\)/);
});
test("UI only shows actionable steps, with persistent Gemini data but no company Excel connector",()=>{
  assert.match(flow,/isOnline\(\)/);
  assert.match(flow,/action.disabled = !ready/);
  assert.match(html,/Upload to company Excel/);
  assert.match(html,/Not connected/);
  assert.match(flow,/Extracted dates and amounts are not approved/);
  assert.match(flow,/api\/vision\/records/);
  assert.match(flow,/sessionFiles/);
  assert.match(app,/window.BillyApp/);
  assert.match(app,/billy:process-complete/);
  assert.match(review,/Original archival follows separately/);
  assert.match(review,/company Excel is not updated/);
});
test("The visible interface is monochrome, borderless and has no gradient",()=>{
  assert.match(html,/<title>BillyDPI<\/title>/);
  assert.doesNotMatch(html,/class="auth-brand-tag"/);
  assert.doesNotMatch(read("site/accounts.css"),/radial-gradient|linear-gradient/);
  assert.doesNotMatch(css,/radial-gradient|linear-gradient|conic-gradient/i);
  assert.match(css,/background-image:none!important/);
  assert.match(css,/border:0!important/);
  assert.doesNotMatch(read("site/scanner.js"),/blue corner|#3a97ff|#297cd8/);
  assert.match(read("site/sw.js"),/"\.\/simple\.js"/);
  assert.match(read("site/sw.js"),/"\.\/simple\.css"/);
});

test("One new greeting per refresh, without cycling, mixing named and playful copy",()=>{
  const accounts=read("site/accounts.js");
  const matches=flow.match(/\["[^"\n]+",\s*"[^"\n]+"\]/g)||[];
  assert.equal(matches.length,45);
  assert.equal(new Set(matches).size,matches.length);
  assert.ok(matches.every(pair=>!/[\u2013\u2014]/.test(pair)));
  const named=matches.filter(x=>x.includes("{name}"));
  assert.ok(named.length>=3 && named.length<matches.length);
  assert.match(flow,/Look who's back, back again/);
  assert.match(flow,/localStorage\.getItem/);
  assert.match(flow,/localStorage\.setItem/);
  assert.match(flow,/greetingSelected/);
  assert.doesNotMatch(flow,/setInterval\(rotateGreeting|setTimeout\(rotateGreeting/);
  assert.match(flow,/billy:account-ready/);
  assert.match(accounts,/firstNameFor\(user\)/);
  assert.match(accounts,/firstName:firstNameFor\(user\)/);
});

test("Profile menu has a user icon, a chevron and working menu actions",()=>{
  const accounts=read("site/accounts.js");
  for(const id of ["profileWrap","profileMenu","profileMyAccount","profileWorkspace",
    "profileSignOut","accountButtonName"]){
    assert.match(html,new RegExp('id="'+id+'"'));
    assert.match(accounts,new RegExp(id));
  }
  assert.match(html,/id="accountButton"[^>]+aria-haspopup="menu"/);
  assert.match(accounts,/closeProfileMenu\(\)/);
  assert.match(accounts,/openAccountSheet\(true\)/);
  assert.match(accounts,/client\.auth\.signOut/);
  assert.match(css,/\.profile-menu\{/);
});
test("Card labels occupy separate rows and scan or add file cards use consistent icons",()=>{
  assert.match(css,/\.simple-choice-title\{\s*display:block/);
  assert.match(css,/\.simple-choice-caption\{\s*display:block/);
  assert.match(css,/\.simple-new \.simple-choice\{\s*display:flex!important;flex-direction:row!important/);
  assert.match(html,/Use your camera/);
  assert.match(html,/PDF or image/);
  assert.match(html,/class="ui-icon"/);
  assert.match(css,/\.simple-choice:active/);
});
test("No em dashes in user-facing BillyDPI site assets",()=>{
  const files=["site/index.html","site/app.js","site/simple.js","site/accounts.js",
    "site/vision-review.js","site/scanner.js","site/workspace.js",
    "site/manifest.webmanifest","site/simple.css","site/accounts.css","site/brand.css",
    "site/preloader.css","site/preloader.js"];
  for(const name of files) assert.equal(read(name).includes("\u2014"),false,name);
});

test("Both loaders rotate round circles and morph to the exact BillyDPI mark",()=>{
  const css=read("site/preloader.css"),preloader=read("site/preloader.js");
  const logo=read("site/billydpi-logo.svg");
  assert.match(html,/id="billySplash"/);
  assert.match(html,/id="billyWorkLoader"/);
  assert.equal((html.match(/class="billy-loader-symbol"/g)||[]).length,2);
  assert.equal((html.match(/class="billy-bottom-circle" cx="146" cy="206" r="95"/g)||[]).length,2);
  assert.equal((html.match(/class="billy-top-circle" cx="146" cy="18" r="63"/g)||[]).length,2);
  assert.match(css,/@keyframes billy-circle-orbit/);
  assert.match(css,/rotate\(360deg\)/);
  assert.match(css,/transform-origin:146px 206px/);
  assert.match(css,/translate\(-46px,50px\) scale\(1\.428571429,0\.920634921\)/);
  assert.match(css,/scale\(1\.421052632,0\.610526316\)/);
  assert.match(logo,/<ellipse id="billydpi-head" cx="100" cy="68" rx="90" ry="58"/);
  assert.match(logo,/<ellipse id="billydpi-base" cx="146" cy="206" rx="135" ry="58"/);
  // Logo proportions are not changed: 2:3 width ratio in the circular state.
  assert.ok(Math.abs(63/95-2/3)<.005);
  assert.match(preloader,/animationiteration/);
  assert.match(preloader,/\.classList\.add\("is-settling"\)/);
  assert.match(preloader,/\.classList\.add\("is-revealing"\)/);
  assert.match(preloader,/\.classList\.add\("is-leaving"\)/);
  assert.match(preloader,/billy:auth-resolved/);
  assert.match(preloader,/window\.addEventListener\("load"/);
  assert.match(preloader,/window\.BillyLoader=\{startWork,endWork/);
  assert.match(css,/prefers-reduced-motion:reduce/);
  assert.doesNotMatch(css,/squash|jiggle|billy-head-path|billy-head-deform|billy-base-deform/i);
  assert.match(read("site/accounts.js"),/billy:auth-resolved/);
  assert.match(read("site/scanner.js"),/BillyLoader\?\.startWork\("image"/);
  assert.match(read("site/scanner.js"),/BillyLoader\?\.endWork\("crop"/);
  assert.match(app,/BillyLoader\?\.startWork\("ai"/);
  assert.match(app,/BillyLoader\?\.endWork\("ai"/);
  assert.match(read("site/sw.js"),/preloader\.js/);
  assert.match(read("site/sw.js"),/preloader\.css/);
});

test("Workspace label and all diagonal card arrows are removed",()=>{
  assert.doesNotMatch(html,/class="simple-home-label"/);
  assert.doesNotMatch(html,/class="simple-choice-arrow"/);
  assert.doesNotMatch(html,/Your workspace is ready\./);
  assert.doesNotMatch(html,/>Workspace<\/span><\/button>/);
  assert.doesNotMatch(html,/id="simpleUploadedBackToHome"/);
});


test("Uploaded Documents has distinct monochrome icons for all service categories",()=>{
  const index=read("site/documents-index.js");
  const css=read("site/simple.css");
  for(const category of ["Fuel","Handling","Taxi","Catering","Hotel","City Tax","Parking",
    "Crew Expenses","Aircraft Supplies","Pax Gifts","Public Transport","Other","Unassigned"]){
    assert.ok(index.includes(category+":" )||index.includes("'"+category+"':"),
      "No icon for "+category);
  }
  assert.match(index,/createElementNS\("http:\/\/www\.w3\.org\/2000\/svg","svg"\)/);
  assert.match(index,/header\.append\(serviceIcon\(key\)\)/);
  assert.match(index,/button\.prepend\(serviceIcon\(icon\)\)/);
  assert.match(css,/\.billy-service-icon/);
  assert.match(read("site/index.html"),/documents-index\.js\?v=2\.3\.16-motion/);
});

test("Uploaded archive opens a saved-document preview instead of downloading JSON",()=>{
  const flow=read("site/simple.js"),preview=read("site/document-preview.js");
  const index=read("site/documents-index.js"),html=read("site/index.html");
  assert.match(flow,/BillyDocumentPreview\?\.open\(record\)/);
  assert.doesNotMatch(flow,/link\.download="billy-"\+record\.id/);
  assert.match(preview,/function open\(record\)/);
  assert.match(preview,/aria-modal/);
  assert.match(preview,/Original PDF\/photo is not archived/);
  assert.match(preview,/function exportJSON\(record\)/);
  assert.match(preview,/addField\(brief,sourceAircraft\?"Aircraft"/);
  assert.match(preview,/addField\(brief,confirmed\?\.airport_icao/);
  assert.match(preview,/document\.createElement\(tag\)/);
  assert.match(index,/Fuel:\['path:M4 21V6/);
  assert.match(html,/document-preview\.js\?v=1\.5\.13-pos-treatment/);
  assert.match(read("site/sw.js"),/document-preview\.js/);
});

test("Uploaded Documents defaults to a visual hub with no recent documents",()=>{
  const index=read("site/documents-index.js");
  const hub=read("site/documents-hub.js");
  const css=read("site/simple.css");
  assert.match(index,/mode:"Home",aircraft:null/);
  assert.match(index,/function navigate\(mode,aircraft=null\)/);
  assert.match(index,/function back\(\)/);
  assert.match(index,/function start\(list,preserveView=false,reload=null\)/);
  assert.match(flow,/BillyDocumentsIndex\?\.start\?\.\(list,preserveView,\(\)=>renderUploaded\(0,false,true\)\)/);
  assert.match(flow,/BillyDocumentsIndex\?\.back\?\.\(\)/);
  assert.match(hub,/const views=\["All","Aircraft","Services","Airports","Vendors","Flights"\]/);
  assert.match(hub,/billy-hub-circle/);
  assert.match(css,/#simpleUploaded\[data-billy-doc-view="Home"\] #simpleDocumentsList/);
  assert.match(hub,/if\(state.mode==="Home"\)/);
  assert.match(hub,/if\(state.mode!=="Aircraft"\)return/);
  assert.match(read("site/index.html"),/documents-hub\.js\?v=1\.5\.10-motion/);
});
test("Fleet is explicitly registered; no OCR-constructed aircraft cards",()=>{
  const hub=read("site/documents-hub.js");
  const index=read("site/documents-index.js");
  for(const reg of ["YR-WNT","YR-DSR","YR-WHO","YR-DDN","YR-WSF","YR-NKA","YR-BIG"]){
    assert.ok(hub.includes('registration:"'+reg+'"'),"Missing fleet aircraft: "+reg);
  }
  assert.equal((hub.match(/registration:"YR-[A-Z]{3}"/g)||[]).length,7);
  for(const reg of ["yr-wnt","yr-dsr","yr-who","yr-ddn","yr-wsf","yr-nka","yr-big"]){
    assert.ok(hub.includes('photo:"./fleet/'+reg+'.webp"'));
  }
  assert.match(hub,/registration:"Unassigned",model:"Unmatched documents",photo:null/);
  assert.match(hub,/const unmatched=state\.records\.filter/);
  assert.match(index,/knownAircraft\.has\(aircraft\)/);
  assert.match(hub,/billy-fleet-card/);
  assert.match(hub,/billy-fleet-hero/);
  assert.match(read("site/simple.css"),/prefers-reduced-motion:reduce/);
});

test("Uploaded Documents has neutral headings and only one proper back chevron",()=>{
  const hub=read("site/documents-hub.js");
  const css=read("site/simple.css");
  const flow=read("site/simple.js");
  assert.doesNotMatch(hub,/billy-hub-home/);
  assert.doesNotMatch(hub,/icon\("All","billy-hub-back-icon"\)/);
  assert.doesNotMatch(hub,/const back=make\("button","billy-hub-back"\)/);
  assert.match(flow,/if\(now==="uploaded"&&window\.BillyDocumentsIndex\?\.back\?\.\(\)\)return/);
  assert.doesNotMatch(flow,/bind\("simpleUploadedBackToHome"/);
  assert.match(css,/#simpleUploaded \.billy-hub-title/);
  assert.match(css,/-webkit-text-fill-color:#f1f1f1!important/);
  assert.match(hub,/Airports:\["M20 10c0 5/);
  assert.match(hub,/Vendors:\["M20\.6 13\.1/);
  assert.match(hub,/All:\["M8 3h11/);
  assert.match(read("site/index.html"),/documents-hub\.js\?v=1\.5\.10-motion/);
});

test("Homepage retains a four-zone hierarchy: greeting, Financial, New, Uploaded",()=>{
  const home=read("site/index.html");
  const financialCSS=read("site/financial.css");
  const financialJS=read("site/financial.js");
  const start=home.indexOf('<div class="billy-home-top">');
  const end=home.indexOf('<a href="https://billy-dpi.pages.dev/install.html"',start);
  assert.ok(end>start,"Home install link marks end of the four-zone layout");
  const excerpt=home.slice(start,end);
  const names=["simpleGreetingTitle","billyHomeFinancial","simpleNewDocument","simpleUploadedDocuments"];
  const locations=names.map(id=>excerpt.indexOf('id="'+id+'"'));
  assert.ok(locations.every((index)=>index>=0),"All four fields must be present");
  assert.ok(locations.every((position,i)=>i===0||position>locations[i-1]),
    "Greeting / Financial above New / Uploaded");
  assert.match(home,/id="billyHomeFinancial" class="simple-choice"/);
  assert.match(financialCSS,/\.billy-home-top\{\s*display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(financialCSS,/\.simple-home \.billy-home-financial \.simple-choice\{\s*width:100%;min-height:248px!important/);
  assert.doesNotMatch(excerpt,/billyFinancialMiniChart|billyFinancialMiniCurrency|Approved expenses/);
  assert.doesNotMatch(financialJS,/billyFinancialMiniChart|billyFinancialMiniCurrency|billyFinancialMiniCaption/);
  assert.match(home,/id="billyFinancialChart"/,"Detailed graph remains inside Financial");
});

test("Flights is a sixth archive hub destination and the home alone credits Artonomy",()=>{
  const hub=read("site/documents-hub.js"),index=read("site/documents-index.js");
  const html=read("site/index.html"),css=read("site/simple.css");
  assert.match(hub,/const views=\["All","Aircraft","Services","Airports","Vendors","Flights"\]/);
  assert.match(index,/const flightContext=/);
  assert.match(index,/groupKey==="flight"/);
  assert.match(index,/state\.mode==="Flights"&&state\.flightAircraft/);
  assert.match(html,/class="billy-artonomy-credit"/);
  assert.match(html,/src="\.\/artonomy-lockup\.svg"/);
  assert.match(css,/body:not\(\[data-billy-screen="home"\]\) \.billy-artonomy-credit\{display:none!important\}/);
  assert.match(read("site/sw.js"),/"\.\/artonomy-lockup\.svg"/);
  assert.match(read("site/artonomy-lockup.svg"),/viewBox="0 0 1467 320"/);
});

test("Flight grouping uses explicit identifiers and cannot infer flights from upload/service dates",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const info=context.window.BillyDocumentsIndex.info;
  const row=(d={},meta={})=>({
    state:"approved",created_at:"2026-11-17T10:00:00Z",
    reviewed_data:{aircraft_registration:"YR-WNT",...d},
    review_metadata:{classification:{profile:"handling_invoice",expense_category:"handling"},...meta}
  });
  const linked=info(row({}, {flight_context:{
    skylegs_flight_id:"sk-42",flight_number:"MJT42",flight_date:"2026-11-16",
    departure_icao:"LRBS",arrival_icao:"LROP"}}));
  assert.equal(linked.flight.key,"id:sk-42");
  assert.equal(linked.flight.from,"LRBS");
  assert.equal(linked.flight.to,"LROP");
  const a=info(row({flight_number:"MJT42",flight_date:"2026-11-16"}));
  const b=info(row({flight_number:"MJT42",flight_date:"2026-11-17"}));
  const c=info(row({flight_number:"MJT42",flight_date:"2026-11-16",aircraft_registration:"YR-DSR"}));
  assert.ok(a.flight.key);
  assert.notEqual(a.flight.key,b.flight.key);
  assert.notEqual(a.flight.key,c.flight.key);
  assert.equal(info(row({flight_number:"MJT42",service_date:"2026-11-16"})).flight.key,"");
  assert.equal(info(row({flight_number:"MJT42",flight_date:"invalid"})).flight.key,"");
  const provisional=info(row({flight_number:"myj 845",service_date:"2026-12-08"}));
  assert.equal(provisional.flight.key,"","An expense date is not a flight date");
  assert.equal(provisional.flight.referenceKey,"number:MYJ845");
  assert.equal(provisional.flight.number,"MYJ845");
  assert.equal(provisional.flight.date,"");
  const other=info(row({flight_number:"MYJ845",aircraft_registration:"YR-DSR",issue_date:"2026-12-09"}));
  assert.equal(other.flight.referenceKey,provisional.flight.referenceKey);
  assert.equal(other.flight.key,"","A number group is not an actual leg");
  assert.equal(info(row({flight_number:"YR-DSR"})).flight.referenceKey,"");
  assert.equal(info(row({flight_number:"N/A"})).flight.referenceKey,"");
  assert.equal(info(row({})).flight.referenceKey,"");
  assert.equal(info(row({}, {flight_link:{flight_number:"MYJ845"}})).flight.referenceKey,"number:MYJ845");
  assert.equal(linked.flight.referenceKey,"number:MJT42");
  const source=read("site/documents-index.js");
  assert.ok(source.includes('flight?.key||family.root.__billyDocument.flight?.referenceKey||"__unlinked__"'));
  assert.ok(source.includes("Flight number known · Flight link unconfirmed"));
  assert.ok(source.includes('key==="__unlinked__"?"Unassigned"'));
  assert.match(read("site/index.html"),/documents-index\.js\?v=2\.3\.16-motion/);

  const root={__billyRecordId:"root",__billyParentId:null};
  const slip={__billyRecordId:"slip",__billyParentId:"root"};
  const family=context.window.BillyDocumentsIndex.groupFamilies([root,slip]);
  assert.equal(family.length,1);
  assert.equal(family[0].root,root);
  assert.equal(family[0].children[0],slip);
});

test("Flights uses a recognizable takeoff aircraft, not an abstract route, and Artonomy stays understated",()=>{
  const hub=read("site/documents-hub.js"),css=read("site/simple.css");
  assert.match(hub,/Flights:\["M2 22h20","M6\.36 17\.4/);
  assert.doesNotMatch(hub,/Flights:\["M5 20a2|Flights:\["M4 4h16v4/);
  assert.match(css,/font-size:9px;font-weight:500/);
  assert.match(css,/\.billy-artonomy-credit img\{display:block;width:85px/);
});

test("Artonomy footer shares header viewport gutter rather than homepage positioning context",()=>{
  const html=read("site/index.html"),css=read("site/simple.css");
  const shell=html.indexOf('<div class="studio-shell">');
  const footer=html.indexOf('class="billy-artonomy-credit"');
  const header=html.indexOf('<header class="studio-header">',shell);
  const home=html.indexOf('id="simpleHome"',shell);
  assert.ok(shell>=0&&footer>shell&&footer<header&&footer<home,
    "Keep the footer outside the translated .simple-home container");
  assert.match(css,/body\[data-billy-screen\] \.studio-header\{[\s\S]*?padding:0 max\(24px,5vw\)!important/);
  assert.match(css,/body\[data-billy-screen="home"\] \.billy-artonomy-credit\{[\s\S]*?left:max\(24px,5vw\)/);
  assert.doesNotMatch(css,/\.billy-artonomy-credit\{[\s\S]*?position:static/);
  assert.match(html,/simple\.css\?v=2\.5\.18-motion/);
});

test("Flights icon asset is refreshed on the website and PWA",()=>{
  const html=read("site/index.html"),sw=read("site/sw.js");
  assert.match(html,/documents-hub\.js\?v=1\.5\.10-motion/);
  const cache=sw.match(/billydpi-orbit-v(\d+)-/);
  assert.ok(cache&&Number(cache[1])>=162);
});


test("Uploaded Documents bubbles center three on a row and four in a 2x2 grid",()=>{
  const hub=read("site/documents-hub.js"),css=read("site/simple.css");
  assert.match(hub,/grid\.dataset\.count=String\(grid\.childElementCount\)/);
  assert.match(hub,/if\(state\.mode==="Home"&&count>0&&attentionSlot\)/);
  assert.match(hub,/attentionSlot\.hidden=!attentionSlot\.childElementCount/);
  assert.match(css,/\.billy-hub-grid\[data-count="3"\],[\s\S]*?\.billy-hub-grid\[data-count="6"\]\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css,/\.billy-hub-grid\[data-count="2"\],[\s\S]*?\.billy-hub-grid\[data-count="4"\]\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);max-width:480px\}/);
  assert.match(css,/\.billy-hub-grid\[data-count="5"\]>.billy-hub-app:nth-child\(4\)\{grid-column:2\/span 2\}/);
  assert.match(read("site/index.html"),/simple\.css\?v=2\.5\.18-motion/);
});


test("Work status clears the full orbit sweep on desktop and mobile",()=>{
  const loader=read("site/preloader.css");
  const work=html.slice(html.indexOf('id="billyWorkLoader"'),html.indexOf('id="authGate"'));
  const box=work.match(/viewBox="0 0 (\d+) (\d+)"/);
  const pivot=work.match(/class="billy-bottom-circle" cx="\d+" cy="(\d+)"/);
  const orbit=work.match(/class="billy-top-circle" cx="\d+" cy="(\d+)" r="(\d+)"/);
  const below=Number(pivot[1])+Math.abs(Number(pivot[1])-Number(orbit[1]))+Number(orbit[2])-Number(box[2])/2;
  const clearances=[...loader.matchAll(/--billy-work-orbit-below:(\d+)px/g)].map(m=>Number(m[1]));
  const sizes=[...loader.matchAll(/\.billy-work-loader \.billy-loader-symbol\{width:(\d+)px;height:(\d+)px\}/g)];
  assert.equal(clearances.length,2);
  assert.equal(sizes.length,2);
  for(let i=0;i<sizes.length;i++){
    const scale=Math.min(Number(sizes[i][1])/Number(box[1]),Number(sizes[i][2])/Number(box[2]));
    assert.ok(clearances[i]>=below*scale,"Reserve the entire rotating circle envelope");
  }
  assert.match(loader,/--billy-work-status-gap:22px/);
  assert.match(loader,/top:calc\(50% \+ var\(--billy-work-orbit-below\) \+ var\(--billy-work-status-gap\)\)/);
  assert.match(html,/preloader\.css\?v=1\.4\.1/);
});


test("Decorative processing tiles accumulate on alternating sides and reset without delaying review",()=>{
  const vm=require("node:vm");
  function harness(reduced=false){
    let now=0,id=0;
    const timers=new Map();
    const bank=()=>({children:[],append(tile){this.children.push(tile);},replaceChildren(){this.children=[];}});
    const banks=[bank(),bank()];
    const texture={hidden:true,querySelectorAll:()=>banks};
    const status={textContent:"Processing document"};
    const classes=new Set();
    const orbit={addEventListener(){},removeEventListener(){}};
    const work={hidden:true,querySelector(selector){
      return selector===".billy-work-texture"?texture:selector===".billy-work-status"?status:orbit;
    },classList:{add:v=>classes.add(v),remove:v=>classes.delete(v)}};
    const splash={hidden:true,querySelector:()=>null,classList:{add(){}}};
    const window={matchMedia:()=>({matches:reduced}),addEventListener(){},
      setTimeout(fn,delay){const key=++id;timers.set(key,{fn,at:now+delay});return key;},
      clearTimeout(key){timers.delete(key);}};
    const document={readyState:"loading",documentElement:{dataset:{}},
      getElementById:key=>key==="billySplash"?splash:work,
      createElement:()=>({className:"",style:{values:{},setProperty(k,v){this.values[k]=v;}}}),body:{setAttribute(){},removeAttribute(){}}};
    const tick=ms=>{
      const end=now+ms;
      for(;;){
        const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next)break;
        const [key,t]=next;now=t.at;timers.delete(key);t.fn();
      }
      now=end;
    };
    vm.runInNewContext(read("site/preloader.js"),{window,document});
    return {loader:window.BillyLoader,tick,banks,texture,status,work};
  }
  const h=harness();
  const counts=()=>h.banks.map(b=>b.children.length);
  h.loader.startWork("image","Preparing photo");
  h.tick(5000);
  assert.deepEqual(counts(),[0,0],"No decorative tiles during photo preparation");
  h.loader.endWork("image");
  h.loader.startWork("ai","Processing document");
  h.tick(10000);
  assert.deepEqual(counts(),[5,5]);
  for(const bank of h.banks){
    const rows=bank.children.map(t=>Number(t.style.values["--tile-row"]));
    assert.ok(Math.max(...rows)-Math.min(...rows)>=5,"Early tiles span the screen height");
  }
  assert.ok(h.banks.every(b=>b.children.every(t=>t.className==="billy-work-tile")));
  h.loader.setWorkStatus("ai","Extracting information…");
  assert.equal(h.status.textContent,"Extracting information…");
  h.loader.startWork("ai","Checking information…");
  h.tick(2000);
  assert.deepEqual(counts(),[6,6],"Repeated status/start does not restart texture");
  h.loader.endWork("ai");
  h.tick(1000);
  assert.deepEqual(counts(),[6,6],"Stops creating tiles as soon as processing ends");
  h.tick(2690);
  assert.equal(h.work.hidden,true,"The existing settle watchdog remains unchanged");
  assert.equal(h.texture.hidden,true);
  assert.deepEqual(counts(),[0,0]);
  h.loader.startWork("ai","Processing document");
  h.tick(100000);
  assert.deepEqual(counts(),[32,32],"Long operations have bounded DOM");
  for(const bank of h.banks)for(const prefix of ["--tile-","--tile-mobile-"]){
    const slots=bank.children.map(t=>t.style.values[prefix+"row"]+":"+t.style.values[prefix+"column"]);
    assert.equal(new Set(slots).size,32,"Each tile uses a unique fixed position on desktop and mobile");
  }
  h.loader.endWork("ai");
  h.loader.startWork("ai","Processing next document");
  assert.deepEqual(counts(),[0,0],"A new scan starts from empty");
  h.tick(1000);
  assert.deepEqual(counts(),[1,0]);
  const reduced=harness(true);
  reduced.loader.startWork("ai","Processing document");
  reduced.tick(10000);
  assert.equal(reduced.texture.hidden,true);
  assert.deepEqual(reduced.banks.map(b=>b.children.length),[0,0]);
  const css=read("site/preloader.css");
  assert.match(html,/class="billy-work-texture" aria-hidden="true" hidden/);
  assert.match(css,/\.billy-work-texture\{[\s\S]*?pointer-events:none/);
  assert.match(css,/\.billy-work-loader>\.billy-loader-symbol,\.billy-work-status\{z-index:1\}/);
  assert.match(css,/top:max\(16px,env\(safe-area-inset-top\)\);bottom:max\(16px,env\(safe-area-inset-bottom\)\)/);
  assert.match(css,/grid-template-rows:repeat\(8,minmax\(0,1fr\)\)/);
  assert.match(css,/grid-template-rows:repeat\(16,minmax\(0,1fr\)\)/);
  assert.match(css,/mask-image:linear-gradient\(to right/);
  assert.match(css,/mask-image:linear-gradient\(to left/);
  assert.doesNotMatch(css,/transform:scaleY\(-1\)/);
});

test("Archive months use approved dates, valid calendar days and Bucharest upload fallback",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set,Intl};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  const row=(d={},state="approved",meta={})=>({state,document_type:"invoice",created_at:"2026-11-30T22:30:00Z",reviewed_data:d,review_metadata:meta});
  assert.equal(api.archiveDate(row({issue_date:"2026-10-30"})),"2026-10-30");
  assert.equal(api.archiveDate(row({issue_date:"2026-02-30"})),"2026-12-01");
  assert.equal(api.archiveDate(row({issue_date:"2026-10-30"},"extracted")),"2026-12-01");
  assert.equal(api.archiveDate(row({issue_date:"2026-10-30"},"approved",{normalization:{approved:{fields:{issue_date:{status:"ambiguous"}}}}})),"2026-12-01");
  assert.equal(api.archiveDate({...row({issue_date:"2026-10-30",delivery_date:"2026-11-01"}),document_type:"fuel_release"}),"2026-11-01");
  const parent={__billyRecordId:"p",__billyDocument:api.info(row({issue_date:"2026-10-30"}))};
  const child={__billyRecordId:"c",__billyParentId:"p",__billyDocument:api.info(row({issue_date:"2026-12-01"}))};
  const newest={__billyRecordId:"n",__billyDocument:api.info(row({issue_date:"2026-12-02"}))};
  const families=api.groupFamilies([parent,child,newest]);
  const months=api.groupMonths(families);
  assert.equal(months.map(m=>m.key).join(","),"2026-12,2026-10");
  assert.equal(months[1].count,2);
  assert.equal(months[1].items[0].children[0],child);
  assert.equal(api.groupMonths(families,false)[0].key,"2026-10");
  assert.equal(api.monthLabel("2026-12"),"December 2026");
});
test("Archive retains category groups, lazy month rendering and cumulative pagination",()=>{
  const index=read("site/documents-index.js"),flow=read("site/simple.js");
  assert.match(index,/monthSections\(content,groups.get\(key\),groupId\)/);
  assert.match(index,/MONTH_PAGE_SIZE=30/);
  assert.match(index,/if\(expanded\)renderItems\(\)/);
  assert.match(index,/group.key===current/);
  assert.match(index,/\[\.\.\.state.records,\.\.\.incoming\]/);
  assert.match(flow,/renderUploaded\(result.next_offset,true\)/);
  assert.match(flow,/end\(list,append,result\.has_more/);
});

test("Fleet photographs preserve aspect ratio and original aircraft framing",()=>{
  const hub=read("site/documents-hub.js"),css=read("site/simple.css"),sw=read("site/sw.js");
  assert.match(css,/\.billy-fleet-photo img,\.billy-fleet-hero-image img\{[^}]*object-fit:contain;object-position:center/);
  assert.match(hub,/img.addEventListener\("error",placeholder,\{once:true\}\)/);
  const fs=require("node:fs"),path=require("node:path");
  for(const reg of ["yr-wnt","yr-dsr","yr-who","yr-ddn","yr-wsf","yr-nka","yr-big"]){
    const asset="fleet/"+reg+".webp";
    const bytes=fs.readFileSync(path.join(__dirname,"..","site",asset));
    assert.equal(bytes.toString("ascii",0,4),"RIFF");
    assert.equal(bytes.toString("ascii",8,12),"WEBP");
    assert.ok(sw.includes('"./'+asset+'"'));
  }
});

test("Airport catalog unifies IATA, ICAO, names, preserves conflicts and browser/backend parity",()=>{
  const vm=require("node:vm"),ctx={window:{}};
  const source=read("site/airport-intelligence.js");
  assert.equal(source,read("supabase/functions/billy-vision/airport-intelligence.js"));
  vm.runInNewContext(source+read("site/documents-index.js"),ctx);
  const a=ctx.BillyAirportIntelligence,idx=ctx.window.BillyDocumentsIndex;
  assert.ok(a.count>10000);
  const rows=JSON.parse(source.split("\n").find(line=>line.startsWith("const rows=")).slice(11,-1));
  assert.equal(rows.length,a.count);
  for(const row of rows)assert.doesNotMatch(row[3],/[\u2013\u2014]/);
  assert.equal(a.sanitizeName("Airport\u2013North\u2014South"),"Airport-North-South");
  assert.equal(a.resolve("Soummam\u2013Abane Ramdane Airport").airport.name,"Soummam-Abane Ramdane Airport");
  assert.equal(a.resolve("Soummam\u2014Abane Ramdane Airport").airport.name,"Soummam-Abane Ramdane Airport");
  assert.equal(idx.info({reviewed_data:{airport:"Unknown\u2013Airport"}}).airport,"UNKNOWN-AIRPORT");
  assert.equal(idx.info({airport_resolution:{status:"resolved",airport:{key:"TEST",name:"Airport\u2014North"}}}).airportIdentity.name,"Airport-North");
  for(const input of ["BBU","lrbs","Băneasa Airport","Aurel Vlaicu","Bucharest Băneasa Aurel Vlaicu International Airport"]){
    assert.equal(a.resolve(input).airport.icao,"LRBS");
    assert.equal(a.resolve(input).airport.iata,"BBU");
    assert.equal(idx.info({state:"approved",reviewed_data:{airport:input}}).airport,"LRBS");
  }
  for(const [iata,icao] of [["SCV","LRSV"],["CND","LRCK"],["LIN","LIML"],["BEG","LYBE"],["BCM","LRBC"]])assert.equal(a.resolve(iata).airport.icao,icao);
  assert.notEqual(a.resolve("Bucharest").status,"resolved");
  assert.equal(a.combine(["BBU","OTP"]).status,"conflict");
  assert.equal(a.combine(["BBU","XYZ UNKNOWN"]).status,"unknown");
  assert.equal(idx.info({reviewed_data:{airport:"BBU",airport_icao:"LROP"}}).airport,"Airport needs review");
  assert.match(read("site/sw.js"),/airport-intelligence\.js/);
});


test("Archive titles prioritize reviewed vendor and resolved airport, keep type searchable and distinguish supporting payments",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set,Intl};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  const row=(profile,data={},meta={},extra={})=>({state:"approved",document_type:profile==="fuel_release"?"fuel_release":"invoice",created_at:"2026-12-13T10:00:00Z",reviewed_data:data,review_metadata:{classification:{profile},...meta},...extra});
  const fuel=row("fuel_release",{supplier_name:"Example Energy",airport:"TEST"},{},{airport_resolution:{status:"resolved",airport:{icao:"EGLL",iata:"LHR",name:"Heathrow",key:"example"}}});
  assert.equal(api.label(fuel),"Example Energy · EGLL");
  assert.match(api.info(fuel).search,/Fuel Release/);
  assert.equal(api.label({...fuel,airport_resolution:{status:"ambiguous"}}),"Example Energy");
  assert.equal(api.label(row("taxi_receipt",{supplier_name:"Example Taxi"})),"Example Taxi");
  const payment=row("payment_slip",{supplier_name:"Example Hotel",card_last4:"1234"},{card_intelligence:{last4_status:"ai_source_evidence"}});
  assert.equal(api.label(payment),"Example Hotel · Payment · •••• 1234");
  assert.equal(api.label({...payment,financial_parent_id:"parent"}),"Payment · •••• 1234");
  assert.equal(api.label(row("payment_slip",{card_last4:"1234"})),"Payment Slip");
  assert.equal(api.label(row("fuel_release",{release_number:"R123"})),"Fuel Release · R123");
  assert.equal(api.label(row("generic_invoice",{})),"Generic Invoice");
  assert.equal(api.label(row("taxi_receipt",{supplier_name:"Raw Vendor"},{organization_overrides:{vendor:"Verified Vendor"}})),"Verified Vendor");
});
test("Archive accepts the normalizer's normalized and unchanged date statuses",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set,Intl};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  for(const status of ["normalized","unchanged","ok","ambiguous"]){
    const row={state:"approved",document_type:"invoice",created_at:"2026-12-13T10:00:00Z",reviewed_data:{issue_date:"03/04/2026"},review_metadata:{normalization:{approved:{fields:{issue_date:{status}},values:{issue_date:"2026-04-03"}}}}};
    assert.equal(api.archiveDate(row),status==="ambiguous"?"2026-12-13":"2026-04-03");
  }
});

test("Public transport archive groups use verified validity date without inventing service dates",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set,Intl};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  const record={state:"approved",document_type:"invoice",created_at:"2026-12-13T12:00:00Z",reviewed_data:{ticket_valid_from:"01.12.2026 00:00"},review_metadata:{classification:{profile:"public_transport_ticket"},normalization:{approved:{values:{ticket_valid_from:"2026-12-01T00:00"},fields:{ticket_valid_from:{status:"normalized"}},issues:[]}}}};
  assert.equal(api.archiveDate(record),"2026-12-01");
  assert.equal(record.reviewed_data.service_date,undefined);
  record.review_metadata.normalization.approved.fields.ticket_valid_from.status="ambiguous";
  assert.equal(api.archiveDate(record),"2026-12-13");
});

test("Standalone approved payments show their service icon and category title without changing physical profile",()=>{
  const vm=require("node:vm"),context={window:{},Date,Map,Set,Intl};
  vm.runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  const row={state:"approved",document_type:"invoice",reviewed_data:{supplier_name:"TAKSİDE POS",card_last4:"6437"},
    review_metadata:{classification:{profile:"payment_slip",expense_category:"taxi"},card_intelligence:{last4_status:"ai_source_evidence"}},
    organization_missing_fields:["vendor"]};
  assert.equal(api.label(row),"TAKSİDE POS · Taxi Payment · •••• 6437");
  assert.equal(api.info(row).icon,"Taxi");
  assert.equal(api.info(row).typeLabel,"Payment Slip");
  assert.equal(api.info(row).vendor,"Unassigned");
  for(const key of ["parent_document_id","financial_parent_id","financial_group_parent_id"]){
    const attached={...row,[key]:"parent"};
    assert.equal(api.label(attached),"Payment · •••• 6437");
    assert.equal(api.info(attached).icon,"Payment");
  }
  const hotel={...row,review_metadata:{...row.review_metadata,organization_overrides:{service:"hotel"}}};
  assert.equal(api.info(hotel).icon,"Hotel");
  assert.match(api.label(hotel),/Hotel Payment/);
  const unknown={...row,review_metadata:{classification:{profile:"payment_slip",expense_category:"unknown"}}};
  assert.equal(api.info(unknown).icon,"Payment");
  assert.equal(api.info({...row,state:"extracted"}).icon,"Payment");
  assert.match(read("site/documents-index.js"),/const icon=node\.__billyDocument\.icon/);
});

test("Saved document preview opens expanded with independent icon-only side controls",()=>{
  const preview=read("site/document-preview.js"),index=read("site/documents-index.js"),css=read("site/simple.css");
  assert.match(preview,/workspacePane\("source","Original document"\),data=workspacePane\("data","Extracted data"\),settings=workspacePane\("settings","Operator settings"\)/);
  assert.match(preview,/body.append\(source.pane,source.toggle,data.pane,settings.toggle,settings.pane\)/);
  assert.match(preview,/collapsedPanes.clear\(\)/);
  assert.match(preview,/if\(key==="data"\)return \{pane,content\}/);
  assert.match(preview,/pane.hidden=closed/);
  assert.match(preview,/toggle.append\(glyph\)/);
  assert.doesNotMatch(preview,/billy-preview-pane-title/);
  assert.match(preview,/content.hidden=closed/);
  assert.match(preview,/aria-expanded/);
  assert.match(preview,/source.content.append\(viewer\)/);
  assert.match(preview,/data.content.append\(details\)/);
  assert.match(preview,/settings.content.append\(financial\)/);
  assert.match(preview,/if\(request.can_update\)/);
  assert.match(preview,/refreshCollection\?\.\(record.id,request.state\)/);
  assert.match(index,/function refreshCollection\(id,collectionState\)/);
  assert.match(index,/applyCollectionLabel\(button,row.__billyRecord\)/);
  assert.match(css,/\.billy-preview-pane\[hidden\]/);
  assert.match(css,/\.billy-preview-pane-toggle\{display:grid;place-items:center;align-self:center/);
  assert.doesNotMatch(css,/\.billy-preview-pane.is-collapsed/);
  assert.match(css,/@media\(max-width:900px\)/);
});

test("Archive suppresses the warning after HQ marks an invoice not required, without changing matching state",()=>{
  const vm=require("node:vm"),window={};
  vm.runInNewContext(read("site/documents-index.js"),{window,globalThis:window});
  const api=window.BillyDocumentsIndex;
  const slip={state:"approved",payment_matching_state:"unmatched",review_metadata:{classification:{profile:"payment_slip"}}};
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"not_required"}),"");
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"received"}),"Payment needs matching");
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"unassessed"}),"Awaiting invoice");
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"to_request"}),"Invoice to request");
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"requested"}),"Invoice requested");
  assert.equal(api.collectionLabel({...slip,invoice_collection_state:"not_required",fiscal_assessment:{needs_verification:true}}),"");
  assert.equal(slip.payment_matching_state,"unmatched");
});


test("Financial relationship mutations refresh the open archive with canonical groups",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const simple=fs.readFileSync(path.join(__dirname,"../site/simple.js"),"utf8");
 const preview=fs.readFileSync(path.join(__dirname,"../site/document-preview.js"),"utf8");
 assert.match(simple,/addEventListener\("billy:financial-links-changed",\(\)=>\{\s*if\(body.dataset.billyScreen==="uploaded"\)void renderUploaded\(0,false,true\)/);
 assert.match(preview,/if\(outcome.linked===true\)window.dispatchEvent\(new CustomEvent\("billy:financial-links-changed"\)\)/);
 assert.equal((preview.match(/new CustomEvent\("billy:financial-links-changed"\)/g)||[]).length,5);
});


test("Approved organization date moves the archive month without pretending the upload date is a document date",()=>{
 const context={window:{},Date,Map,Set,Intl};
 require("node:vm").runInNewContext(read("site/documents-index.js"),context);
 const api=context.window.BillyDocumentsIndex;
 const row={state:"approved",document_type:"invoice",created_at:"2026-12-17T07:00:00Z",reviewed_data:{grand_total:"42,00"},review_metadata:{classification:{profile:"taxi_receipt"}}};
 assert.equal(api.documentDate(row),"");
 assert.equal(api.archiveDate(row),"2026-12-17");
 row.review_metadata.organization_overrides={document_date:"2026-11-30"};
 assert.equal(api.documentDate(row),"2026-11-30");
 assert.equal(api.archiveDate(row),"2026-11-30");
 assert.equal(row.reviewed_data.issue_date,undefined);
 assert.match(read("site/simple.js"),/"Uploaded "/);
 assert.match(read("site/document-preview.js"),/Date \(operator supplied\)/);
});

test("Pending timeline uses provisional extracted dates without rewriting approved archive semantics",()=>{
  const context={window:{},Date,Map,Set,Intl};
  require("node:vm").runInNewContext(read("site/documents-index.js"),context);
  const api=context.window.BillyDocumentsIndex;
  const row={id:"p",state:"extracted",document_type:"fuel_release",created_at:"2026-12-29T10:00:00Z",extracted_data:{delivery_date:"2026-12-08",issue_date:"2026-12-09"},review_metadata:{classification:{profile:"fuel_release"}}};
  assert.equal(api.archiveDate(row),"2026-12-29");assert.equal(api.documentDate(row),"");
  assert.equal(api.timelineDate(row),"2026-12-08");assert.equal(api.info(row).archiveDate,"2026-12-08");
  assert.match(api.dateLabel(row),/^Extracted date \(unverified\)/);
  assert.equal(api.recordStatus(row),"Awaiting approval");
  row.review_metadata.normalization={extracted:{fields:{delivery_date:{status:"ambiguous"}}}};
  assert.equal(api.timelineDate(row),"2026-12-29");assert.match(api.dateLabel(row),/^Uploaded /);
  const counts=api.ledgerCounts([{id:"a",state:"approved"},row,row,{id:"b",state:"extracted"}]);
  assert.equal(counts.total,3);assert.equal(counts.approved,1);assert.equal(counts.extracted,2);
});

test("Category navigation preserves the original circular icon grid on desktop and mobile",()=>{
  const css=read("site/simple.css");
  assert.match(css,/\.billy-hub-circle\{[^}]*width:106px;height:106px;[^}]*border-radius:50%/);
  assert.match(css,/\.billy-hub-app\{display:flex;flex-direction:column/);
  assert.match(css,/\.billy-hub-circle\{width:83px;height:83px\}/);
  assert.doesNotMatch(css,/#simpleUploaded\[data-billy-doc-view="Home"\] \.billy-hub-(?:grid|app|circle|symbol|label)/);
});

test("Original hub entrance animation is not restarted by archive pages or live counts",()=>{
  const vm=require("node:vm");
  class Node {
    constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.hidden=false;this.attrs={};this.className="";this.classList={add:c=>{this.className+=" "+c;}};this.listeners={};this.isConnected=true;}
    get childElementCount(){return this.children.length;}
    append(...nodes){for(const node of nodes){node.remove();node.parentElement=this;this.children.push(node);}}
    remove(){if(this.parentElement){const siblings=this.parentElement.children;siblings.splice(siblings.indexOf(this),1);this.parentElement=null;}}
    replaceChildren(...nodes){for(const n of this.children.slice())n.remove();this.append(...nodes);}
    before(node){node.remove();const p=this.parentElement;p.children.splice(p.children.indexOf(this),0,node);node.parentElement=p;}
    after(node){node.remove();const p=this.parentElement;p.children.splice(p.children.indexOf(this)+1,0,node);node.parentElement=p;}
    setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(k,v){this.listeners[k]=v;}
    querySelector(selector){return this.all().find(n=>selector.startsWith(".")&&n.className.split(" ").includes(selector.slice(1)))||null;}
    all(){return [this,...this.children.flatMap(n=>n.all())];}
    closest(){return section;}
  }
  const section=new Node("section"),heading=new Node("h1"),list=new Node("div"),toolbar=new Node("div");
  heading.className="simple-heading";section.append(heading,toolbar,list);
  let calls=0,count=50;const window={BillyDocumentsIndex:{ledgerCounts:()=>({total:count,approved:10,extracted:count-10,other:0})},BillyBackground:{renderBubbles:host=>{calls++;host.replaceChildren(new Node("button"));}},BillyOrganizer:{count:()=>0}};
  const document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t)};
  vm.runInNewContext(read("site/documents-hub.js"),{window,document,Date});
  const hub=window.BillyDocumentsHub,nav=[];
  hub.mount(list,toolbar);const state={mode:"Home",records:[],archiveStatus:"partial"};
  const navigate=m=>nav.push(m);
  hub.render(state,navigate);
  const grid=section.querySelector(".billy-hub-grid"),first=grid.children[0];
  assert.equal(grid.children.length,6);assert.equal(calls,1);
  count=100;hub.render(state,navigate);state.archiveStatus="complete";count=209;hub.render(state,navigate);
  assert.equal(section.querySelector(".billy-hub-grid"),grid);assert.equal(grid.children[0],first);assert.equal(calls,1);
  assert.equal(section.querySelector(".billy-archive-summary-copy").children[0].textContent,"209 cloud records");
  first.listeners.click();assert.deepEqual(nav,["All"]);
  hub.render({...state,mode:"All"},navigate);hub.render(state,navigate);
  assert.notEqual(section.querySelector(".billy-hub-grid"),grid);assert.equal(calls,2);
  const returned=section.querySelector(".billy-hub-grid");hub.resetHome();hub.render(state,navigate);
  assert.notEqual(section.querySelector(".billy-hub-grid"),returned);
  const css=read("site/simple.css");
  assert.match(css,/animation:billy-hub-appear \.28s ease both/);
  assert.match(css,/transform:translateY\(-3px\) scale\(1\.045\)/);
  assert.match(css,/transform \.25s cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.doesNotMatch(css,/#simpleUploaded\[data-billy-doc-view="Home"\]\{justify-content:/);
});
