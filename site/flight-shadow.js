/* Flight shadow audit. Read-only, HQ scoped, never persists proposals. */
(()=>{
"use strict";
const $=id=>document.getElementById(id);
const panel=$("billyFlightShadow"),month=$("billyFlightShadowMonth"),run=$("billyFlightShadowRun"),feedback=$("billyFlightShadowFeedback"),results=$("billyFlightShadowResults");
if(!panel||!month||!run||!feedback||!results)return;
const create=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const labels={strong_candidate:"Strong proposal",review_candidate:"Review candidate",ambiguous:"Ambiguous",unmatched:"Unmatched",insufficient:"Insufficient evidence"};
let epoch=0,controller=null;
function reset(){epoch++;controller?.abort();controller=null;results.replaceChildren();feedback.textContent="";run.disabled=false;}
function render(rows,legCount){
  results.replaceChildren();
  const counts={};for(const r of rows)counts[r.status]=(counts[r.status]||0)+1;
  const overview=create("div","billy-flight-shadow-overview");
  overview.append(create("strong","",rows.length+" document records · "+rows.filter(r=>r.parent_document_id).length+" attachments · "+legCount+" registry legs"));
  overview.append(create("p","","Existing context conflicts: "+rows.filter(r=>r.assignment_conflicts?.length).length));
  overview.append(create("p","",Object.entries(labels).map(([k,v])=>v+": "+(counts[k]||0)).join(" · ")));
  results.append(overview);
  const rank={strong_candidate:0,review_candidate:1,ambiguous:2,unmatched:3,insufficient:4};
  for(const r of [...rows].sort((a,b)=>(rank[a.status]??9)-(rank[b.status]??9))){
    const item=create("details","billy-flight-shadow-item"),summary=create("summary");
    summary.append(create("strong","",r.reference||r.evidence?.profile||"Document"),create("span","",labels[r.status]||r.status));
    item.append(summary);
    item.append(create("p","",[r.evidence?.aircraft,r.evidence?.day,r.evidence?.profile,r.state,r.parent_document_id?"Attachment":null].filter(Boolean).join(" · ")));
    item.append(create("p","",r.reason||""));
    for(const c of r.assignment_conflicts||[])item.append(create("p","","Existing "+c.field+": "+c.existing+" · document: "+c.document+" · verify before changing."));
    for(const c of r.candidates||[]){
      const candidate=create("div","billy-flight-shadow-candidate");
      candidate.append(create("strong","",(c.scope||c.kind)+(c.mission?" "+c.mission:"")+" · score "+c.score+(c.strong?" · supported":"")));
      for(const l of c.legs||[]){
        candidate.append(create("p","",[l.number,l.mission?"Mission "+l.mission:null,l.aircraft,l.from+" → "+l.to,l.side,l.local?l.local.day+" "+l.local.clock+" LT":l.utc_day+" "+l.utc_clock+" UTC",l.difference_minutes!=null?"Δ "+l.difference_minutes+" min":""].filter(Boolean).join(" · ")));
      }
      candidate.append(create("small","","Evidence: "+(c.evidence||[]).join(", ")));
      if(c.warnings?.length)candidate.append(create("p","","Review: "+c.warnings.join(", ")));
      item.append(candidate);
    }
    results.append(item);
  }
}
month.value=new Date().toISOString().slice(0,7);
window.addEventListener("billy:account-ready",reset);
window.addEventListener("billy:account-cleared",reset);
window.addEventListener("billy:auth-resolved",()=>{if(!window.BillyAccounts?.active?.())reset();});
month.addEventListener("change",reset);
run.addEventListener("click",async()=>{
  reset();const token=epoch,org=window.BillyAccounts?.organizationId?.(),selected=month.value;
  if(!org||!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(selected)){feedback.textContent="Select a valid month in an approved workspace.";return;}
  controller=new AbortController();const signal=controller.signal;run.disabled=true;
  const rows=[];let legCount=null;
  try{
    for(let offset=0;offset<1000;offset+=50){
      const headers=await window.BillyAccounts.sessionHeaders();
      if(token!==epoch||org!==window.BillyAccounts.organizationId()||headers["X-Billy-Organization"]!==org)return;
      const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/flight-shadow?month="+encodeURIComponent(selected)+"&offset="+offset,{headers,cache:"no-store",signal});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(data.detail||"Flight audit unavailable.");
      if(token!==epoch||org!==window.BillyAccounts.organizationId())return;
      if(data.mode!=="shadow"||data.month!==selected||data.offset!==offset||!Array.isArray(data.rows)||data.rows.length>50)throw Error("Invalid shadow audit response.");
      if(legCount!==null&&legCount!==data.registry_legs)throw Error("Flight registry changed during audit. Run it again.");
      legCount=data.registry_legs;rows.push(...data.rows);
      feedback.textContent="Read "+rows.length+" documents…";
      if(!data.has_more){
        render(rows,legCount);feedback.textContent="Shadow audit complete. No assignments were changed.";return;
      }
      if(data.rows.length!==50)throw Error("Incomplete audit page.");
    }
    throw Error("Audit exceeds the 1,000-document UI limit.");
  }catch(e){if(token===epoch&&e.name!=="AbortError"){results.replaceChildren();feedback.textContent=e.message;}}
  finally{if(token===epoch){run.disabled=false;controller=null;}}
});
})();
