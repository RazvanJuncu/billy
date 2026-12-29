/* HQ pending root documents. Staged originals are retrieved only when an
   authorized reviewer selects a ready job. No extraction runs in this view. */
(()=>{
  "use strict";
  let generation=0,timer=null,opening=false,jobsSnapshot=[],snapshotScope=null,queueState="loading";
  const recovery=new Map();
  let recovering=false;
  const root=()=>document.getElementById("simpleHQPending");
  const reviewCopy=value=>String(value||"").replace(/\bHQ must inspect the original\b/g,"The original needs review").replace(/\bHQ must inspect boundaries\b/g,"Document boundaries need review").replace(/\bHQ must inspect\b/g,"Manual review required").replace(/\bHQ (?:layout )?inspection\b/g,"manual inspection").replace(/\bHQ reviewer\b/g,"Reviewer").replace(/\bHQ intake\b/g,"Document upload").replace(/\bHQ\s+/g,"");

  const currentScope=()=>[window.BillyAccounts?.organizationId?.(),window.BillyAccounts?.userId?.()].join(":");
  const visible=()=>document.body.dataset.billyScreen==="uploaded"&&!document.hidden&&window.BillyApp?.supportsHQReview?.()===true&&window.BillyAccounts?.active?.();
  const bubbleJobs=()=>visible()&&snapshotScope===currentScope()?jobsSnapshot:[];
  function stageText(job){
    if(job.archive_pending)return job.archive_failed?"Approved · archive needs attention":"Approved · archiving automatically";
    const children=jobsSnapshot.filter(j=>j.nested_parent_id===job.id);
    if(job.status==="ready"&&children.some(j=>["queued","running"].includes(j.status)))return "Processing attachments";
    if(job.status==="ready"&&children.some(j=>["failed","needs_type"].includes(j.status)))return "Attachment needs attention";
    if(job.nested_parent_id&&job.status==="ready"&&jobsSnapshot.some(p=>p.id===job.nested_parent_id))return "Extracted · approve parent first";
    return {queued:"Queued",running:"Processing",ready:"Ready for review",needs_type:"Needs attention",failed:"Processing failed"}[job.status]||"Pending";
  }
  function publish(jobs){jobsSnapshot=jobs;snapshotScope=currentScope();window.BillyBackground?.updateBubbles?.();}
  const status=()=>visible()&&snapshotScope===currentScope()?queueState:"loading";
  async function loadQueue(fetchPage,isCurrent){
    const unique=new Map();
    let offset=0;
    for(let page=0;page<20;page++){
      const data=await fetchPage(offset?"?offset="+offset:"");
      if(!isCurrent())return null;
      if(!data.can_review)return {jobs:[],complete:true,can_review:false};
      if(!Array.isArray(data.jobs))throw Error("Invalid queue response.");
      for(const job of data.jobs)if(typeof job?.id==="string")unique.set(job.id,job);
      if(!data.has_more)return {jobs:[...unique.values()],complete:true,can_review:true};
      // Older backends only expose has_more; show the result as partial.
      if(!Number.isInteger(data.next_offset)||data.next_offset<=offset)return {jobs:[...unique.values()],complete:false,can_review:true};
      offset=data.next_offset;
    }
    return {jobs:[...unique.values()],complete:false,can_review:true};
  }
  const el=(tag,label,cls)=>{const n=document.createElement(tag);if(label!=null)n.textContent=label;if(cls)n.className=cls;return n;};
  const button=(label,fn)=>{const n=el("button",label,"simple-secondary-action");n.type="button";n.addEventListener("click",fn);return n;};
  async function get(query="",body=null){
    const headers=await window.BillyAccounts.sessionHeaders();
    const res=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/intake"+query,{headers:body?{...headers,"Content-Type":"application/json"}:headers,cache:"no-store",...(body?{method:"POST",body:JSON.stringify(body)}:{})});
    const result=await res.json();
    if(!res.ok)throw Error(reviewCopy(result.detail)||"Pending documents unavailable.");
    return result;
  }
  async function archive(job,message,scope){
    message.textContent="Finishing original archive…";
    const headers=await window.BillyAccounts.sessionHeaders();
    if(scope!==currentScope())throw Error("Account changed.");
    const response=await fetch(window.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/original?record_id="+encodeURIComponent(job.id)+"&staged=1",{method:"POST",headers,cache:"no-store"});
    const result=await response.json();
    if(!response.ok||result.stored!==true)throw Error(reviewCopy(result.detail)||"Could not archive original. Retry.");
    if(scope!==currentScope())return;
    message.textContent="Original archived";
    publish(jobsSnapshot.filter(j=>j.id!==job.id));
    window.dispatchEvent(new CustomEvent("billy:original-archived",{detail:{recordId:job.id}}));
  }
  // Retry boundedly in an active HQ session as well as the scheduled server worker.
  async function recover(jobs,scope){
    if(recovering||scope!==currentScope())return;
    const job=jobs.find(j=>j.archive_pending&&(recovery.get(scope+":"+j.id)?.attempts||0)<3&&
      (recovery.get(scope+":"+j.id)?.next||0)<=Date.now());
    if(!job)return;
    const key=scope+":"+job.id,attempts=(recovery.get(key)?.attempts||0)+1;
    recovery.set(key,{attempts,next:Date.now()+Math.min(60000,10000*attempts)});
    recovering=true;
    try{await archive(job,{textContent:""},scope);recovery.delete(key);}
    catch{if(scope===currentScope()&&attempts>=3)publish(jobsSnapshot.map(j=>j.id===job.id?{...j,archive_failed:true}:j));}
    finally{recovering=false;}
  }
  async function open(job,control,message){
    if(opening||!visible())return;
    opening=true;clearTimeout(timer);control.disabled=true;
    const scope=currentScope(),version=++generation;
    try{
      if(job.archive_pending){if(recovering)return;await archive(job,message,scope);recovery.delete(scope+":"+job.id);return;}
      const data=await get("?job_id="+encodeURIComponent(job.id));
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(data.done)return;
      if(data.job_id!==job.id||data.result?.extraction_id!==job.id||data.result?.hq_intake!==true)
        throw Error("Pending document identity mismatch.");
      if(data.approved){await archive(job,message,scope);return;}
      const bytes=Uint8Array.from(atob(data.source_b64||""),c=>c.charCodeAt(0));
      if(!bytes.length)throw Error("Original unavailable.");
      const file=new File([bytes],data.filename,{type:data.source_mime});
      if(!window.BillyApp?.resumeExtraction?.(file,data.result))
        throw Error("Finish the current scan before opening this review.");
    }catch(error){if(scope===currentScope()&&visible())message.textContent=error.message||"Unable to open review.";}
    finally{opening=false;control.disabled=false;if(visible()&&scope===currentScope())timer=setTimeout(()=>void refresh(),10000);}
  }
  async function attention(job,control,message){
    if(opening||!visible())return;
    opening=true;clearTimeout(timer);control.disabled=true;
    const scope=currentScope(),version=++generation;
    try{
      const data=await get("?job_id="+encodeURIComponent(job.id)+"&attention=1");
      if(version!==generation||scope!==currentScope()||!visible())return;
      if(data.job_id!==job.id)throw Error("Document identity mismatch.");
      const bytes=Uint8Array.from(atob(data.source_b64||""),c=>c.charCodeAt(0));
      if(!bytes.length)throw Error("Original unavailable.");
      const url=URL.createObjectURL(new Blob([bytes],{type:data.source_mime}));
      const overlay=el("dialog");overlay.setAttribute("aria-label","Inspect original document");
      const heading=el("h2",data.filename);overlay.append(heading);
      const preview=el(data.source_mime==="application/pdf"?"iframe":"img");
      preview.src=url;preview.setAttribute("title","Original document");preview.style.cssText="display:block;width:min(78vw,680px);height:auto;max-height:58vh;object-fit:contain;";if(data.source_mime==="application/pdf")preview.style.height="55vh";
      overlay.append(preview,el("p",reviewCopy(data.attention_reason)||"Inspect the original before retrying."));
      const status=el("p");status.setAttribute("role","status");
      const close=button("Close",()=>overlay.close());overlay.append(status,close);
      const submit=async body=>{
        if(scope!==currentScope())return;
        try{await get("?job_id="+encodeURIComponent(job.id)+"&attention=1",body);overlay.close();}
        catch(e){status.textContent=e.message;}
      };
      if(Number.isInteger(data.pdf_manual_page_count)&&data.pdf_manual_page_count>=2&&data.pdf_manual_page_count<=30){
        const count=data.pdf_manual_page_count,cuts=new Set();
        overlay.classList.add("billy-multi-panel");
        overlay.style.cssText="width:min(980px,96vw);max-width:96vw;max-height:94dvh;padding:18px;overflow:auto;box-sizing:border-box";
        heading.textContent="Document structure";
        const editor=el("section","","billy-multi-content");
        editor.style.cssText="padding:0;gap:12px;overflow:visible";
        editor.append(el("p",data.filename+" · "+count+" pages","billy-multi-hint"),
          el("p","Keep pages from the same document together. Add a split only between separate documents. Inspect each page for physical attachments.","billy-multi-hint"));
        const list=el("div");list.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px";
        const cards=[],boundaries=[];
        for(let i=1;i<=count;i++){
          const card=el("div","","billy-multi-row");card.style.cssText="display:flex;flex-direction:column;align-items:stretch;gap:8px;min-width:0";
          const title=el("strong","PDF page "+i);const canvas=el("canvas");
          canvas.setAttribute("aria-label","Preview of PDF page "+i);canvas.style.cssText="width:100%;height:auto;background:#292c30;border-radius:4px;display:none";
          const link=el("a","View page "+i);link.href=url+"#page="+i;link.target="_blank";link.rel="noopener noreferrer";link.style.color="inherit";
          const groupLabel=el("span","","billy-multi-hint");card.append(title,canvas,link,groupLabel);
          if(i<count){
            const split=button("Split after page "+i,()=>{if(busy)return;cuts.has(i)?cuts.delete(i):cuts.add(i);render();});
            split.classList.add("billy-multi-add");boundaries.push({i,split});card.append(split);
          }
          cards.push({canvas,groupLabel});list.append(card);
        }
        let busy=false;
        const label=el("label");label.style.cssText="display:flex;align-items:flex-start;gap:8px;font-size:13px";
        const checked=el("input");checked.type="checkbox";
        label.append(checked,el("span","I reviewed all pages, confirmed the grouping and found no separate papers physically attached to a page."));
        const summary=el("strong"),previewStatus=el("p","","billy-multi-hint");previewStatus.setAttribute("role","status");
        const confirm=button("Confirm structure and process",async()=>{
          if(busy||!checked.checked)return;
          busy=true;close.disabled=true;render();
          try{await submit({action:"group_pdf",groups:groups(),confirmed:true,no_physical_overlays:true});}
          finally{busy=false;close.disabled=false;if(overlay.isConnected)render();}
        });
        confirm.classList.add("billy-multi-use");
        const groups=()=>{const result=[];let first=1;for(let i=1;i<=count;i++)if(i===count||cuts.has(i)){result.push({first_page:first,last_page:i});first=i+1;}return result;};
        function render(){
          const g=groups();
          summary.textContent=g.length+" document"+(g.length===1?"":"s")+" · "+count+" pages";
          cards.forEach((card,i)=>{card.groupLabel.textContent="Document "+(1+g.findIndex(x=>i+1>=x.first_page&&i+1<=x.last_page));});
          for(const {i,split} of boundaries){split.disabled=busy;split.setAttribute("aria-pressed",String(cuts.has(i)));split.textContent=cuts.has(i)?"Join with next page":"Split after page "+i;split.style.setProperty("background",cuts.has(i)?"#ededed":"#2c2f32","important");split.style.setProperty("color",cuts.has(i)?"#17191b":"#f4f4f4","important");}
          checked.disabled=busy;confirm.disabled=busy||!checked.checked;confirm.textContent=busy?"Submitting…":"Confirm structure and process";
        }
        checked.addEventListener("change",render);editor.append(summary,list,previewStatus,label,confirm);preview.after(editor);render();
        overlay.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
        // Keep the original PDF viewer and page links usable if previews fail.
        let loading=null,closed=false;
        overlay.addEventListener("close",()=>{closed=true;if(loading)void loading.destroy().catch(()=>{});},{once:true});
        void (async()=>{
          try{
            const lib=await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs");
            if(closed)return;
            lib.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs";
            loading=lib.getDocument({data:bytes.slice(),isEvalSupported:false,enableScripting:false});
            const pdf=await loading.promise;
            if(pdf.numPages!==count)throw Error("Page count mismatch.");
            for(let i=1;i<=count&&!closed;i++){
              const page=await pdf.getPage(i),base=page.getViewport({scale:1}),v=page.getViewport({scale:Math.min(1,420/Math.max(base.width,base.height))});
              const canvas=cards[i-1].canvas;canvas.width=Math.max(1,Math.floor(v.width));canvas.height=Math.max(1,Math.floor(v.height));
              await page.render({canvasContext:canvas.getContext("2d"),viewport:v}).promise;
              canvas.style.display="block";page.cleanup();
            }
          }catch{if(!closed)previewStatus.textContent="Page thumbnails unavailable. Use the original PDF and page links to inspect each page.";}
          finally{if(loading&&!closed){try{await loading.destroy();}catch{}loading=null;}}
        })();
      }else if(data.status==="failed")overlay.append(button("Retry processing",()=>void submit({action:"retry"})));
      if(data.attention_kind==="layout"&&data.classification?.multiple_documents_visible===true&&["image/jpeg","image/png"].includes(data.source_mime)){
        // Keep the HQ split contract unchanged: all boxes are in original-image
        // coordinates (0–1000), and no extraction starts until explicit confirmation.
        const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
        const keys=["x1","y1","x2","y2"],minimum=80;
        const valid=b=>b&&keys.every(k=>Number.isFinite(b[k])&&b[k]>=0&&b[k]<=1000)&&b.x2-b.x1>=minimum&&b.y2-b.y1>=minimum;
        let boxes=(Array.isArray(data.classification.documents)?data.classification.documents:[]).slice(0,4)
          .map(b=>({...b,...Object.fromEntries(keys.map(k=>[k,b[k]==null?NaN:Math.round(Number(b[k]))]))})).filter(valid);
        let selected=boxes.length?0:-1,mode=boxes.length?"select":"draw",zoom=1,drag=null,busy=false;
        const past=[],future=[];
        const snapshot=()=>boxes.map(b=>({...b}));
        const remember=before=>{past.push(before);if(past.length>40)past.shift();future.length=0;};
        const restore=(from,to)=>{
          if(drag||busy||!from.length)return;
          to.push(snapshot());boxes=from.pop();selected=boxes.length?Math.min(Math.max(0,selected),boxes.length-1):-1;
          mode=boxes.length?"select":"draw";render();
        };
        const editor=el("section","", "billy-multi-content");
        editor.style.cssText="padding:0;gap:12px;overflow:visible";
        overlay.classList.add("billy-multi-panel");
        overlay.style.cssText="width:min(1100px,96vw);max-width:96vw;max-height:94dvh;padding:18px;overflow:auto;box-sizing:border-box";
        heading.textContent="Document boundaries";
        const detail=el("p",data.filename,"billy-multi-hint");detail.style.textAlign="left";
        heading.after(detail);
        const toolbar=el("div");
        toolbar.style.cssText="display:flex;flex-wrap:wrap;align-items:center;gap:6px";
        const tool=(label,fn)=>{const b=button(label,fn);b.classList.add("billy-multi-add");return b;};
        const setMode=m=>{if(drag||busy)return;mode=m;render();};
        const select=tool("Select",()=>setMode("select"));
        const draw=tool("+ Draw paper",()=>setMode("draw"));
        const pan=tool("Pan",()=>setMode("pan"));
        const undo=tool("Undo",()=>restore(past,future)),redo=tool("Redo",()=>restore(future,past));
        const zoomOut=tool("−",()=>changeZoom(-.25)),zoomIn=tool("+",()=>changeZoom(.25)),fit=tool("Fit",()=>{zoom=1;sizeScene();render();});
        zoomOut.setAttribute("aria-label","Zoom out");zoomIn.setAttribute("aria-label","Zoom in");
        const zoomText=el("span","100%","billy-multi-hint");
        toolbar.append(select,draw,pan,undo,redo,zoomOut,zoomText,zoomIn,fit);
        const workspace=el("div");
        workspace.style.cssText="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start";
        const viewport=el("div");
        viewport.style.cssText="flex:3 1 420px;min-width:0;height:min(56dvh,620px);min-height:180px;overflow:auto;padding:12px;box-sizing:border-box;background:#292c30;border-radius:9px;overscroll-behavior:contain;touch-action:none";
        const scene=el("div","","billy-multi-scene");
        scene.style.cssText="position:relative;display:block;width:max-content;max-width:none;margin:auto;touch-action:none;user-select:none";
        preview.replaceWith(editor);scene.append(preview);viewport.append(scene);
        preview.draggable=false;preview.classList.add("billy-multi-image");
        preview.style.cssText="display:block;width:auto;height:auto;max-width:none;max-height:none;pointer-events:none";
        preview.alt="Original photo for document separation";
        const side=el("div");side.style.cssText="flex:1 1 180px;min-width:0;display:grid;gap:8px";
        const count=el("strong"),list=el("div","","billy-multi-list");
        const hint=el("p","","billy-multi-hint");hint.style.textAlign="left";
        const warning=el("p","","billy-multi-hint");warning.style.cssText="text-align:left;color:#f0c879;margin:0";warning.setAttribute("role","status");
        const confirm=button("Confirm boundaries and process",async()=>{
          if(busy||drag||boxes.length<2||!boxes.every(valid))return;
          busy=true;close.disabled=true;render();
          try{await submit({action:"split_photo",boxes:snapshot(),confirmed:true});}
          finally{busy=false;close.disabled=false;if(overlay.isConnected)render();}
        });
        confirm.classList.add("billy-multi-use");
        side.append(count,list,hint,warning);workspace.append(viewport,side);
        editor.append(toolbar,workspace,confirm);
        // Keep request errors and Close after the editor.
        const sizeScene=()=>{
          if(!preview.naturalWidth||!preview.naturalHeight)return;
          const ratio=Math.min(Math.max(1,viewport.clientWidth-24)/preview.naturalWidth,Math.max(1,viewport.clientHeight-24)/preview.naturalHeight);
          preview.style.width=Math.max(1,Math.round(preview.naturalWidth*ratio*zoom))+"px";
        };
        function changeZoom(delta){if(drag||busy)return;zoom=clamp(zoom+delta,1,3);sizeScene();render();}
        const observer=typeof ResizeObserver==="function"?new ResizeObserver(sizeScene):null;
        observer?.observe(viewport);
        preview.addEventListener("load",()=>{sizeScene();render();});
        if(preview.complete)sizeScene();
        const point=e=>{
          const r=preview.getBoundingClientRect();
          return {x:Math.round(clamp((e.clientX-r.left)/Math.max(1,r.width)*1000,0,1000)),y:Math.round(clamp((e.clientY-r.top)/Math.max(1,r.height)*1000,0,1000))};
        };
        const position=(node,b)=>Object.assign(node.style,{left:b.x1/10+"%",top:b.y1/10+"%",width:(b.x2-b.x1)/10+"%",height:(b.y2-b.y1)/10+"%"});
        const intersect=(a,b)=>Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1))*Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
        const overlap=()=>boxes.some((b,i)=>boxes.slice(i+1).some(a=>intersect(a,b)>0));
        const remove=i=>{
          if(busy||drag)return;
          remember(snapshot());boxes.splice(i,1);selected=boxes.length?Math.min(i,boxes.length-1):-1;
          if(!boxes.length)mode="draw";render();
        };
        function paint(){
          scene.querySelectorAll("[data-paper-boundary]").forEach(n=>n.remove());
          boxes.forEach((b,i)=>{
            const rect=el("div","","billy-multi-rect");rect.dataset.paperBoundary=String(i);
            const active=i===selected;
            rect.style.cssText="border:2px solid "+(active?"#61d9aa":"#d4d7da")+";background:transparent;cursor:"+(mode==="draw"?"crosshair":mode==="pan"?"grab":"move")+";z-index:"+(active?2:1);
            position(rect,b);
            const label=el("span",String(i+1),"billy-multi-rect-label");
            if(active)label.style.background="#61d9aa";
            rect.append(label);
            if(active&&mode==="select")for(const edge of ["nw","n","ne","w","e","sw","s","se"]){
              const handle=el("span","","billy-multi-handle");
              handle.dataset.handle=edge;handle.setAttribute("aria-hidden","true");
              const horizontal=edge.includes("w")?"left:-7px":edge.includes("e")?"right:-7px":"left:calc(50% - 7px)";
              const vertical=edge.includes("n")?"top:-7px":edge.includes("s")?"bottom:-7px":"top:calc(50% - 7px)";
              const cursor=edge==="n"||edge==="s"?"ns-resize":edge==="w"||edge==="e"?"ew-resize":edge==="nw"||edge==="se"?"nwse-resize":"nesw-resize";
              handle.style.cssText="width:14px;height:14px;box-sizing:border-box;background:#61d9aa;border:2px solid #17191b;border-radius:3px;cursor:"+cursor+";"+horizontal+";"+vertical;
              rect.append(handle);
            }
            scene.append(rect);
          });
        }
        function render(){
          paint();list.replaceChildren();
          count.textContent=boxes.length+" / 4 papers";
          boxes.forEach((b,i)=>{
            const row=el("div","","billy-multi-row");
            if(i===selected)row.style.background="#303b37";
            const pick=tool("Paper "+(i+1),()=>{if(!busy&&!drag){selected=i;mode="select";render();list.querySelectorAll("button")[i*2]?.focus();}});
            pick.setAttribute("aria-pressed",String(i===selected));pick.style.flex="1";pick.style.textAlign="left";
            const del=el("button","×","billy-multi-remove");del.type="button";del.setAttribute("aria-label","Remove paper "+(i+1));del.addEventListener("click",()=>remove(i));
            pick.addEventListener("keydown",e=>{
              if(busy||drag||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
              e.preventDefault();const before=snapshot(),step=10;
              const dx=e.key==="ArrowLeft"?-step:e.key==="ArrowRight"?step:0;
              const dy=e.key==="ArrowUp"?-step:e.key==="ArrowDown"?step:0;
              if(e.shiftKey){b.x2=clamp(b.x2+dx,b.x1+minimum,1000);b.y2=clamp(b.y2+dy,b.y1+minimum,1000);}
              else{const x=clamp(dx,-b.x1,1000-b.x2),y=clamp(dy,-b.y1,1000-b.y2);b.x1+=x;b.x2+=x;b.y1+=y;b.y2+=y;}
              if(keys.some(k=>b[k]!==before[i][k]))remember(before);
              render();list.querySelectorAll("button")[i*2]?.focus();
            });
            pick.disabled=del.disabled=busy;row.append(pick,del);list.append(row);
          });
          for(const [b,m] of [[select,"select"],[draw,"draw"],[pan,"pan"]]){
            b.setAttribute("aria-pressed",String(mode===m));b.style.setProperty("background",mode===m?"#ededed":"#2c2f32","important");b.style.setProperty("color",mode===m?"#161718":"#f4f4f4","important");
            b.disabled=busy||(m==="draw"&&boxes.length>=4);
          }
          scene.style.cursor=mode==="draw"?"crosshair":mode==="pan"?"grab":"default";
          viewport.style.cursor=mode==="pan"?"grab":"";
          hint.textContent=mode==="draw"?"Drag from one corner of a paper to the opposite corner.":mode==="pan"?"Drag to move around the photo.":"Select a paper, then drag to move or resize it. Arrow keys move; Shift + arrows resize.";
          warning.textContent=overlap()?"Some paper boundaries overlap. Adjust them if possible before processing.":boxes.length<2?"Draw at least two complete papers.":"Check that each paper is fully inside its own box.";
          undo.disabled=busy||!past.length;redo.disabled=busy||!future.length;
          zoomIn.disabled=busy||zoom>=3;zoomOut.disabled=fit.disabled=busy||zoom<=1;
          zoomText.textContent=Math.round(zoom*100)+"%";
          confirm.disabled=busy||!!drag||boxes.length<2||!boxes.every(valid)||!preview.naturalWidth;
          confirm.textContent=busy?"Submitting…":"Confirm boundaries and process";
        }
        viewport.addEventListener("pointerdown",e=>{
          if(busy||drag||e.button!==0||!preview.naturalWidth)return;
          if(mode==="pan"){
            e.preventDefault();drag={kind:"pan",id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
          }else{
            if(!scene.contains(e.target))return;
            const p=point(e),before=snapshot();
            if(mode==="draw"){
              if(boxes.length>=4)return;
              boxes.push({label:"Paper",x1:p.x,y1:p.y,x2:p.x,y2:p.y});selected=boxes.length-1;
              drag={kind:"draw",id:e.pointerId,p,before,index:selected};
            }else{
              const target=e.target.closest("[data-paper-boundary]");
              if(!target){selected=-1;render();return;}
              selected=Number(target.dataset.paperBoundary);
              drag={kind:e.target.dataset.handle||"move",id:e.pointerId,p,before,index:selected};
            }
            e.preventDefault();render();
          }
          viewport.setPointerCapture(e.pointerId);
        });
        viewport.addEventListener("pointermove",e=>{
          if(!drag||drag.id!==e.pointerId)return;
          if(drag.kind==="pan"){
            viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;return;
          }
          const p=point(e),dx=p.x-drag.p.x,dy=p.y-drag.p.y,i=drag.index;
          if(drag.kind==="draw"){
            Object.assign(boxes[i],{x1:Math.min(p.x,drag.p.x),x2:Math.max(p.x,drag.p.x),y1:Math.min(p.y,drag.p.y),y2:Math.max(p.y,drag.p.y)});
          }else{
            const b=drag.before[i],n={...b};
            if(drag.kind==="move"){
              const x=clamp(dx,-b.x1,1000-b.x2),y=clamp(dy,-b.y1,1000-b.y2);n.x1+=x;n.x2+=x;n.y1+=y;n.y2+=y;
            }else{
              if(drag.kind.includes("w"))n.x1=clamp(b.x1+dx,0,b.x2-minimum);
              if(drag.kind.includes("e"))n.x2=clamp(b.x2+dx,b.x1+minimum,1000);
              if(drag.kind.includes("n"))n.y1=clamp(b.y1+dy,0,b.y2-minimum);
              if(drag.kind.includes("s"))n.y2=clamp(b.y2+dy,b.y1+minimum,1000);
            }
            boxes[i]=n;
          }
          const rect=scene.querySelector('[data-paper-boundary="'+i+'"]');if(rect)position(rect,boxes[i]);
        });
        const finish=(e,cancelled)=>{
          if(!drag||drag.id!==e.pointerId)return;
          const d=drag;drag=null;
          if(d.kind!=="pan"){
            if(cancelled||!valid(boxes[d.index])){boxes=d.before;selected=boxes.length?Math.min(d.index,boxes.length-1):-1;}
            else if(d.kind==="draw"||keys.some(k=>boxes[d.index][k]!==d.before[d.index][k])){
              remember(d.before);if(d.kind==="draw")mode="select";
            }
          }
          if(viewport.hasPointerCapture(e.pointerId))viewport.releasePointerCapture(e.pointerId);
          render();
        };
        viewport.addEventListener("pointerup",e=>finish(e,false));
        viewport.addEventListener("pointercancel",e=>finish(e,true));
        viewport.addEventListener("lostpointercapture",e=>finish(e,true));
        overlay.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
        overlay.addEventListener("close",()=>observer?.disconnect(),{once:true});
        render();
      }
      if(data.attention_kind==="classification"&&data.classification?.multiple_documents_visible===false){
        const profiles=document.getElementById("simpleManualProfile").cloneNode(true);
        profiles.removeAttribute("id");profiles.setAttribute("aria-label","Document profile");
        const categories=document.getElementById("simpleManualCategory").cloneNode(true);
        categories.removeAttribute("id");categories.setAttribute("aria-label","Expense category");
        if(data.classification.profile)profiles.value=data.classification.profile;
        if(!profiles.value)profiles.selectedIndex=0;
        if(data.classification.expense_category)categories.value=data.classification.expense_category;
        overlay.append(profiles,categories,button("Confirm single document and process",()=>{
          if(window.confirm("I confirm this file contains one document only."))
            void submit({action:"classify",profile:profiles.value,category:categories.value,confirmed:true});
        }));
      }
      overlay.addEventListener("close",()=>{URL.revokeObjectURL(url);overlay.remove();opening=false;control.disabled=false;void refresh();},{once:true});
      document.body.append(overlay);overlay.showModal();
      return;
    }catch(error){if(scope===currentScope()&&visible())message.textContent=error.message||"Unable to inspect original.";}
    opening=false;control.disabled=false;if(visible())timer=setTimeout(()=>void refresh(),10000);
  }
  function queueSummary(jobs){
    const active=jobs.filter(j=>!["done","split"].includes(j.status));
    return {active,review:active.filter(j=>j.status==="ready"&&!j.archive_pending).length,
      archive:active.filter(j=>j.archive_pending).length,
      working:active.filter(j=>["queued","running"].includes(j.status)).length,
      attention:active.filter(j=>["needs_type","failed"].includes(j.status)).length};
  }
  function render(jobs,more){
    // The existing header processing strip is the single source of queue UI.
    const panel=root();panel.replaceChildren();panel.hidden=true;
    publish(queueSummary(jobs).active.map(job=>({...job,archive_failed:job.archive_pending&&(recovery.get(currentScope()+":"+job.id)?.attempts||0)>=3,attention_reason:reviewCopy(job.attention_reason)})));
  }
  function openBubble(job,control,message){
    if(!bubbleJobs().some(j=>j.id===job.id&&j.status===job.status))return;
    if(job.status==="ready")return open(job,control,message);
    if(["needs_type","failed"].includes(job.status))return attention(job,control,message);
  }
  async function refresh(){
    clearTimeout(timer);
    const panel=root();if(!panel)return;
    if(!visible()){generation++;queueState="loading";panel.hidden=true;panel.replaceChildren();publish([]);return;}
    if(opening)return;
    const version=++generation,scope=currentScope();
    try{
      const data=await loadQueue(get,()=>version===generation&&scope===currentScope()&&visible());
      if(!data||version!==generation||scope!==currentScope()||!visible())return;
      if(!data.can_review){queueState="complete";panel.hidden=true;panel.replaceChildren();publish([]);return;}
      const jobs=Array.isArray(data.jobs)?data.jobs:[];
      queueState=data.complete?"complete":"partial";
      render(jobs,!data.complete);
      void recover(jobs,scope);
    }catch(error){
      if(version!==generation||scope!==currentScope()||!visible())return;
      queueState="stale";snapshotScope=currentScope();window.BillyBackground?.updateBubbles?.();
      panel.hidden=false;panel.replaceChildren(el("p","Pending documents unavailable. "+error.message,"simple-subline"),button("Retry",()=>void refresh()));
    }finally{if(version===generation&&visible())timer=setTimeout(()=>void refresh(),10000);}
  }
  window.addEventListener("billy:account-ready",()=>{generation++;opening=false;recovery.clear();queueState="loading";publish([]);void refresh();});
  window.addEventListener("billy:engine-updated",()=>void refresh());
  window.addEventListener("billy:original-archived",()=>void refresh());
  document.addEventListener("visibilitychange",()=>void refresh());
  window.BillyHQ={refresh,bubbleJobs,stageText,openBubble,status,loadQueue,queueSummary};
})();
