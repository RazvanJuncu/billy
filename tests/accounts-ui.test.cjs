const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const get=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const html=get("site/index.html"),accounts=get("site/accounts.js"),app=get("site/app.js");
test("accounts gate is shown before the workspace and fail-closed without config",()=>{
  assert.ok(html.indexOf('id="authGate"')<html.indexOf('id="studioApp"'));
  assert.match(html,/class="auth-locked"/);
  assert.match(accounts,/if\(!ready\|\|!window.supabase\?\.createClient\)/);
  assert.match(accounts,/setAttribute\("inert"/);
  assert.match(get("site/account-config.js"),/sb_publishable_/);
  assert.match(get("site/account-config.js"),/ookafdnvavohfopxfxpf\.supabase\.co/);
});
test("email signup, login, reset and membership owner approval are wired",()=>{
  for(const phrase of ["auth.signUp","auth.signInWithPassword","auth.resetPasswordForEmail",
    "auth.updateUser","auth.signOut","organization_join_requests","organization_memberships","billy:account-ready"]){
    assert.ok(accounts.includes(phrase),phrase);
  }
  assert.match(accounts,/role:"operator"/);
});
test("AI uses the bearer token and active team, not a key in browser",()=>{
  assert.match(accounts,/sessionHeaders:async/);
  assert.match(accounts,/X-Billy-Organization/);
  assert.match(app,/BillyAccounts.sessionHeaders/);
  assert.match(app,/document_type/);
  assert.match(html,/value="fuel_release"/);
});
test("camera, perspective, invoice, fuel release and review preserve source links",()=>{
  for(const name of ["scanOpenCamera","documentType","sourcePreview","scannerOverlay","accountPanel",
    "railCamera","filePicker","accountSubmit"]){
    assert.match(html,new RegExp('id="'+name+'"'));
  }
  assert.match(get("site/vision-review.js"),/handwritten_entries/);
  assert.match(get("site/vision-review.js"),/Submit corrections/);
  assert.match(get("site/sw.js"),/accounts.js/);
});


test("Pages build stamps matching HTML, release manifest and cache revision",()=>{
  const os=require("node:os"),{stampRelease}=require("../scripts/stamp-release.cjs");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"billy-release-"));
  try{
    fs.writeFileSync(path.join(dir,"index.html"),html);
    fs.writeFileSync(path.join(dir,"sw.js"),get("site/sw.js"));
    const sha="a".repeat(40);
    const build=stampRelease(dir,sha);
    const cacheRevision=get("site/sw.js").match(/const CACHE = "billydpi-orbit-v(\d+)[^"]*";/);
    assert.ok(cacheRevision&&Number(cacheRevision[1])>=162);
    assert.equal(build,cacheRevision[1]+":"+sha);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,"release.json"))).build,build);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,"release.json"))).minimum_vision,67);
    assert.ok(fs.readFileSync(path.join(dir,"index.html"),"utf8").includes('content="'+build+'"'));
    const sourceCache=get("site/sw.js").match(/const CACHE = "(billydpi-orbit-v\d+[^"]*)";/);
    assert.ok(sourceCache,"Source service worker must declare its release cache");
    const stampedCache=fs.readFileSync(path.join(dir,"sw.js"),"utf8").match(/const CACHE = "([^"]+)";/);
    assert.equal(stampedCache?.[1],sourceCache[1]+"-"+sha);
    assert.throws(()=>stampRelease(dir,"invalid"));
    assert.throws(()=>stampRelease(dir,sha));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
  const sw=get("site/sw.js");
  assert.match(sw,/pathname\.endsWith\("\/release\.json"\)\)return/);
  assert.doesNotMatch(sw,/"\.\/release\.json"/);
  assert.match(sw,/release-status\.js/);
  assert.match(get(".github/workflows/pages.yml"),/node scripts\/stamp-release\.cjs "\$GITHUB_SHA"/);
});
test("Release menu verifies current, outdated, offline, engine compatibility and safe reload",async()=>{
  const vm=require("node:vm"),source=get("site/release-status.js");
  const current="138:"+"a".repeat(40),next="139:"+"b".repeat(40);
  function harness({loaded=current,published=current,engine=67,offline=false,busy=false,confirm=true,workerError=false}={}){
    const nodes=new Map();
    function node(id){
      if(!nodes.has(id))nodes.set(id,{textContent:"",hidden:false,disabled:false,dataset:{},listeners:{},
        addEventListener(name,fn){this.listeners[name]=fn;}});
      return nodes.get(id);
    }
    let reloads=0,updates=0,requests=0;
    const context={document:{querySelector:()=>({content:loaded}),getElementById:node},
      window:{BillyApp:{checkVisionRelease:async()=>{if(engine===null)throw Error("offline");return engine;},isBusy:()=>busy},
        confirm:()=>confirm},
      navigator:{onLine:!offline,serviceWorker:{getRegistration:async()=>({update:async()=>{updates++;if(workerError)throw Error("offline");}})}},
      location:{reload(){reloads++;}},AbortSignal,Date,
      fetch:async(url,opts)=>{requests++;assert.match(url,/^\.\/release\.json\?check=/);assert.equal(opts.cache,"no-store");
        return {ok:true,json:async()=>({build:published,minimum_vision:67})};}};
    vm.runInNewContext(source,context);
    return {node,check:()=>node("billyCheckRelease").listeners.click(),apply:()=>node("billyApplyRelease").listeners.click(),
      counters:()=>({reloads,updates,requests})};
  }
  const ok=harness();await ok.check();
  assert.equal(ok.node("billyReleaseStatus").textContent,"Up to date");
  assert.equal(ok.node("billyVisionBuild").textContent,"v67");
  assert.equal(ok.node("billyApplyRelease").hidden,true);
  const ahead=harness({engine:68});await ahead.check();assert.equal(ahead.node("billyReleaseStatus").textContent,"Up to date");
  for(const [options,expected] of [[{offline:true},"Unable to verify published build"],[{engine:null},"Web current · Vision unverified"],
    [{engine:66},"Web current · Vision update required"],[{published:"garbage"},"Unable to verify published build"],
    [{loaded:"development"},"Unable to verify published build"]]){
    const h=harness(options);await h.check();assert.equal(h.node("billyReleaseStatus").textContent,expected);
    assert.equal(h.node("billyApplyRelease").hidden,true);
  }
  const update=harness({published:next});await update.check();
  assert.equal(update.node("billyApplyRelease").hidden,false);
  assert.equal(update.counters().reloads,0);
  await update.apply();assert.equal(update.counters().reloads,1);assert.equal(update.counters().updates,1);
  for(const options of [{busy:true},{confirm:false},{workerError:true}]){
    const h=harness({...options,published:next});await h.check();await h.apply();
    assert.equal(h.counters().reloads,0);
  }
});
test("Vision reports numeric deployment version only and uses the existing safe session endpoint",()=>{
  const vm=require("node:vm"),edge=get("supabase/functions/billy-vision/index.ts");
  const start=edge.indexOf("function visionDeploymentVersion("),end=edge.indexOf("const ORIGIN",start);
  assert.ok(start>0&&end>start);
  const ctx={Deno:{env:{get:()=> "abcdefghijklmnopqrst_5e69bcb8-6db7-4446-8672-092a87b8452e_67"}}};
  vm.runInNewContext(edge.slice(start,end)+"\nthis.version=visionDeploymentVersion;",ctx);
  assert.equal(ctx.version(),67);
  ctx.Deno.env.get=()=>"invalid";assert.equal(ctx.version(),null);
  assert.match(edge,/deployment_version:visionDeploymentVersion\(\)/);
  assert.match(app,/checkVisionRelease: async/);
  assert.match(app,/const address=apiAddress\(state\.api\|\|/);
});

test("Password recovery keeps the gate closed across initial session, sign-in and refresh events",async()=>{
  const vm=require("node:vm");
  const nodes=new Map(),storage=new Map(),events=[];
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{hidden:false,value:"",textContent:"",disabled:false,attrs:{},listeners:{},
      classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},
      addEventListener(k,v){this.listeners[k]=v;},replaceChildren(){},appendChild(){}});
    return nodes.get(id);
  };
  const session={access_token:"verified-test-token",user:{id:"user-1",email:"test@example.test"}};
  let callback,releaseUser,reads=0,updates=0,fail=true;
  const firstUser=new Promise(resolve=>{releaseUser=resolve;});
  const auth={onAuthStateChange(fn){callback=fn;},getUser:async()=>{reads++;return reads===1?firstUser:{data:{user:session.user}};},
    updateUser:async({password})=>{updates++;assert.equal(password,"newpassword123");return fail?{error:{message:"Try again"}}:{data:{user:session.user}};}};
  const membership=[{organization_id:"org",role:"reviewer",organizations:{id:"org",name:"Team"}}];
  const client={auth,from(){return {select(){return this;},eq(){return Promise.resolve({data:membership});}};}};
  const window={BILLY_AUTH_CONFIG:{url:"https://test.supabase.co",publishableKey:"publishable"},supabase:{createClient:()=>client},dispatchEvent(e){events.push(e.type);}};
  const ctx={window,document:{getElementById:node,body:{classList:{toggle(){}}},documentElement:{dataset:{}},addEventListener(){},createElement:()=>node("option")},
    sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    location:{hash:"",origin:"https://billy-dpi.pages.dev",pathname:"/"},URLSearchParams,
    Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type){this.type=type;}},
    setTimeout:fn=>{fn();},console};
  vm.runInNewContext(accounts,ctx);
  assert.equal(reads,1);
  callback("PASSWORD_RECOVERY",session);callback("INITIAL_SESSION",session);callback("SIGNED_IN",session);callback("TOKEN_REFRESHED",session);
  releaseUser({data:{user:session.user}});await new Promise(r=>setImmediate(r));
  assert.equal(node("gateHeading").textContent,"Choose a new password.");
  assert.equal(node("authGate").hidden,false);assert.equal(window.BillyAccounts.active(),false);
  assert.equal(events.includes("billy:account-ready"),false);
  node("accountPasswordInput").value="newpassword123";
  await node("accountForm").listeners.submit({preventDefault(){}});
  assert.equal(node("authGate").hidden,false);assert.equal(window.BillyAccounts.active(),false);
  fail=false;await node("accountForm").listeners.submit({preventDefault(){}});
  assert.equal(updates,2);assert.equal(node("authGate").hidden,true);assert.equal(window.BillyAccounts.active(),true);
  assert.equal(storage.has("billy-password-recovery-user"),false);
});

test("Password controls are masked by default and current-password verification uses Supabase directly",()=>{
  for(const id of ["accountPasswordInput","currentPassword","newPassword","confirmPassword"]){
    assert.match(html,new RegExp('id="'+id+'" type="password"'));
    assert.match(html,new RegExp('aria-controls="'+id+'" aria-pressed="false"'));
  }
  assert.match(html,/@supabase\/supabase-js@2\.102\.0\/dist/);
  assert.match(accounts,/client\.auth\.updateUser\(\{current_password:old,password:next\}\)/);
  assert.match(accounts,/verified\?\.user\?\.id!==owner/);
  assert.match(accounts,/next!==\$\("confirmPassword"\)\.value/);
  assert.match(accounts,/maskPassword\(id,true\)/);
  assert.match(accounts,/resetPasswordForEmail\(email,\{redirectTo:"https:\/\/billy-dpi\.pages\.dev\/reset-password\.html"\}\)/);
});
test("Dedicated recovery page verifies the one-time token before setting a new password, with no current password or persisted session",async()=>{
  const vm=require("node:vm"),source=get("site/reset-password.js");
  const nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,value:"",textContent:"",classList:{toggle(){}},addEventListener(k,v){this[k]=v;}});return nodes.get(id);};
  const calls=[];
  const client={auth:{verifyOtp:async args=>{calls.push(args.type);assert.equal(args.token_hash,"test-token");return {data:{session:{access_token:"verified"}}};},updateUser:async args=>{calls.push("update");assert.equal(args.password,"new-password-123");return {};},signOut:async()=>{calls.push("signout");}}};
  const window={BILLY_AUTH_CONFIG:{url:"https://test.supabase.co",publishableKey:"publishable"},supabase:{createClient:(u,k,options)=>{assert.equal(options.auth.persistSession,false);assert.equal(options.auth.detectSessionInUrl,false);return client;}}};
  const context={window,document:{getElementById:node},location:{hash:"#type=recovery&token_hash=test-token",pathname:"/reset-password.html"},history:{replaceState(){calls.push("clean-url");}},URLSearchParams};
  vm.runInNewContext(source,context);assert.equal(node("resetForm").hidden,false);
  assert.deepEqual(calls,["clean-url"]);
  node("resetNew").value="new-password-123";node("resetConfirm").value="new-password-123";
  await node("resetForm").submit({preventDefault(){}});
  assert.deepEqual(calls,["clean-url","recovery","update","signout"]);
  assert.equal(node("resetHeading").textContent,"Password updated.");
  assert.equal(node("resetForm").hidden,true);
  assert.equal(node("resetNew").value,"");
  assert.match(get("site/sw.js"),/reset-password/);
});
test("Default Supabase email uses the isolated implicit recovery session; ordinary sessions and expired links cannot update passwords",async()=>{
  const vm=require("node:vm"),source=get("site/reset-password.js");
  async function run(hash,{expired=false}={}){
    const nodes=new Map(),calls=[];
    const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,value:"",textContent:"",classList:{toggle(){}},addEventListener(k,v){this[k]=v;}});return nodes.get(id);};
    const client={auth:{
      setSession:async args=>{calls.push("setSession");assert.equal(args.access_token,"test-access");assert.equal(args.refresh_token,"test-refresh");return expired?{error:{message:"expired"}}:{data:{session:{access_token:"verified"}}};},
      updateUser:async args=>{calls.push("update");assert.equal(args.password,"new-password-123");return {};},
      signOut:async()=>{calls.push("signout");}
    }};
    const window={BILLY_AUTH_CONFIG:{url:"https://test.supabase.co",publishableKey:"publishable"},supabase:{createClient:(u,k,options)=>{assert.equal(options.auth.persistSession,false);assert.equal(options.auth.detectSessionInUrl,false);return client;}}};
    vm.runInNewContext(source,{window,document:{getElementById:node},location:{hash,pathname:"/reset-password.html"},history:{replaceState(){calls.push("clean-url");}},URLSearchParams});
    if(!node("resetForm").hidden){node("resetNew").value=node("resetConfirm").value="new-password-123";await node("resetForm").submit({preventDefault(){}});}
    return calls;
  }
  assert.deepEqual(await run("#type=recovery&access_token=test-access&refresh_token=test-refresh"),["clean-url","setSession","update","signout"]);
  assert.deepEqual(await run("#type=recovery&access_token=test-access&refresh_token=test-refresh",{expired:true}),["clean-url","setSession"]);
  assert.deepEqual(await run("#type=signup&access_token=test-access&refresh_token=test-refresh"),["clean-url"]);
  assert.deepEqual(await run(""),[]);
  assert.equal((accounts.match(/redirectTo:"https:\/\/billy-dpi\.pages\.dev\/reset-password\.html"/g)||[]).length,2);
});
