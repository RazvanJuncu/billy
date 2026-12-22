/* Billy private document viewer: original when archived, structured fallback for legacy rows. */
(() => {
  "use strict";
  let overlay=null,previousFocus=null,originalUrl=null;
  const collapsedPanes=new Set();
  const linkedPreviewUrls=new Set();
  let linkedPdfLibrary=null;
  const node=(tag,cls,value)=>{
    const n=document.createElement(tag);
    if(cls)n.className=cls;
    if(value!==undefined)n.textContent=String(value);
    return n;
  };
  const name=key=>String(key).replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
  function display(value){
    if(value===null||value===undefined||value==="")return "";
    if(typeof value==="boolean")return value?"Yes":"No";
    if(Array.isArray(value))return value.map(v=>typeof v==="object"?JSON.stringify(v):String(v)).join(", ");
    if(typeof value==="object")return JSON.stringify(value);
    return String(value);
  }
  function addField(parent,label,value){
    const rendered=display(value);
    if(!rendered)return;
    const row=node("div","billy-preview-field");
    row.append(node("dt","",label),node("dd","",rendered));
    parent.append(row);
  }
  function exportJSON(record){
    const initial=record.extracted_data||null;
    const reviewed=record.reviewed_data||null;
    const changes=initial&&reviewed?Object.keys(reviewed).filter(key=>JSON.stringify(initial[key])!==JSON.stringify(reviewed[key]))
      .map(field_path=>({field_path,original:initial[field_path]??null,reviewed:reviewed[field_path]??null})):[];
    const content=JSON.stringify({
      schema_version:"0.7",approved:record.state==="approved",document_type:record.document_type,
      document:reviewed||initial,original_extraction:initial,changes_from_original:changes,
      original_validation_warnings:record.original_validation_warnings||[],
      review_metadata:record.review_metadata||{},
      review_validation_warnings:record.validation_warnings||[],
      evidence_regions:record.regions_data||[],
      model:record.model_name||null,record_id:record.id,source_sha256:record.source_sha256||null
    },null,2);
    const url=URL.createObjectURL(new Blob([content],{type:"application/json"}));
    const a=node("a");a.href=url;a.download="billy-"+record.id+".json";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function close(){
    if(!overlay)return;
    const closing=overlay;overlay=null;closing.remove();
    if(originalUrl){URL.revokeObjectURL(originalUrl);originalUrl=null;}
    for(const url of linkedPreviewUrls)URL.revokeObjectURL(url);
    linkedPreviewUrls.clear();
    document.removeEventListener("keydown",onKey);
    document.body.classList.remove("billy-preview-open");
    previousFocus?.focus?.();previousFocus=null;
  }
  function onKey(event){
    if(event.key==="Escape"){event.preventDefault();close();}
    if(event.key==="Tab"&&overlay){
      const focusable=[...overlay.querySelectorAll("button:not([disabled]),a[href],select:not([disabled]),input:not([disabled]),textarea:not([disabled]),iframe")].filter(el=>!el.closest("[hidden]")&&el.getClientRects().length);
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    }
  }
  // Small, real first-page previews from the same authorized archive as the full viewer.
  // Never publish document bytes or use an external thumbnail service.
  async function loadLinkedThumbnail(id,slot,shade){
    if(!id||overlay!==shade)return;
    let task=null;
    try{
      const {blob,mime}=await window.BillyOriginals.retrieve(id);
      if(overlay!==shade)return;
      if(mime==="application/pdf"){
        linkedPdfLibrary=linkedPdfLibrary||import("https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs").then(lib=>{
          lib.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs";
          return lib;
        }).catch(error=>{linkedPdfLibrary=null;throw error;});
        const lib=await linkedPdfLibrary;
        const bytes=new Uint8Array(await blob.arrayBuffer());
        if(overlay!==shade)return;
        task=lib.getDocument({data:bytes,isEvalSupported:false,enableScripting:false});
        const pdf=await task.promise;
        if(overlay!==shade)return;
        const page=await pdf.getPage(1),base=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(1,240/base.width,320/base.height)});
        const canvas=node("canvas","billy-preview-linked-media");
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        canvas.setAttribute("role","img");canvas.setAttribute("aria-label","First page of linked document");
        const ctx=canvas.getContext("2d",{alpha:false});
        if(!ctx)throw Error("Thumbnail unavailable");
        await page.render({canvasContext:ctx,viewport}).promise;
        if(overlay===shade)slot.replaceChildren(canvas);
      }else{
        const img=node("img","billy-preview-linked-media");
        img.alt="Linked document preview";
        const url=URL.createObjectURL(blob);linkedPreviewUrls.add(url);
        img.addEventListener("error",()=>{
          URL.revokeObjectURL(url);linkedPreviewUrls.delete(url);
          if(overlay===shade)slot.replaceChildren(node("span","billy-preview-linked-placeholder","Preview unavailable"));
        },{once:true});
        img.src=url;slot.replaceChildren(img);
      }
    }catch{
      if(overlay===shade)slot.replaceChildren(node("span","billy-preview-linked-placeholder","Preview unavailable"));
    }finally{if(task)try{await task.destroy();}catch{}}
  }
  function workspacePane(key,label){
    const pane=node("section","billy-preview-pane billy-preview-pane-"+key);
    const content=node("div","billy-preview-pane-content");
    content.id="billy-preview-pane-"+key;
    pane.append(content);
    if(key==="data")return {pane,content};
    const toggle=node("button","billy-preview-pane-toggle billy-preview-toggle-"+key);
    toggle.type="button";
    const glyph=node("span","billy-preview-pane-glyph");
    glyph.setAttribute("aria-hidden","true");
    toggle.append(glyph);
    toggle.setAttribute("aria-controls",content.id);
    const sync=()=>{
      const closed=collapsedPanes.has(key);
      pane.hidden=closed;
      content.hidden=closed;
      toggle.setAttribute("aria-expanded",String(!closed));
      const action=(closed?"Show ":"Hide ")+label;
      toggle.setAttribute("aria-label",action);
      toggle.title=action;
    };
    toggle.addEventListener("click",()=>{
      if(collapsedPanes.has(key))collapsedPanes.delete(key);else collapsedPanes.add(key);
      sync();
    });
    sync();
    return {pane,content,toggle};
  }
  function open(record){
    if(!record||!record.id)return;
    close();
    collapsedPanes.clear(); // Saved preview opens with both side panes expanded.
    previousFocus=document.activeElement;
    const doc=record.reviewed_data||record.extracted_data||{};
    const classification=record.review_metadata?.classification||{};
    const norm=record.review_metadata?.normalization?.approved?.values||record.review_metadata?.normalization?.extracted?.values||{};
    const title=window.BillyDocumentsIndex?.label?.(record)||(classification.profile||record.document_type||"Document").replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
    const shade=node("div","billy-preview-overlay");
    shade.addEventListener("click",event=>{if(event.target===shade)close();});
    const panel=node("section","billy-preview-panel");
    panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","true");
    panel.setAttribute("aria-label","Saved document preview");
    const header=node("header","billy-preview-header");
    const heading=node("div","billy-preview-heading");
    heading.append(node("h2","",title),node("span","billy-preview-state",record.state==="approved"?"✓ Approved":"Not approved"));
    const exit=node("button","billy-preview-close");exit.type="button";
    // SVG geometry keeps the X optically centered independent of the text font.
    const closeIcon=document.createElementNS("http://www.w3.org/2000/svg","svg");
    closeIcon.setAttribute("viewBox","0 0 24 24");closeIcon.setAttribute("width","18");
    closeIcon.setAttribute("height","18");closeIcon.setAttribute("fill","none");
    closeIcon.setAttribute("stroke","currentColor");closeIcon.setAttribute("stroke-width","2.25");
    closeIcon.setAttribute("stroke-linecap","round");closeIcon.setAttribute("aria-hidden","true");
    const cross=document.createElementNS("http://www.w3.org/2000/svg","path");
    cross.setAttribute("d","M6 6l12 12M18 6L6 18");closeIcon.append(cross);exit.append(closeIcon);
    exit.title="Close preview";exit.setAttribute("aria-label","Close preview");
    exit.addEventListener("click",close);header.append(heading,exit);
    const body=node("div","billy-preview-body billy-preview-workspace");
    const source=workspacePane("source","Original document"),data=workspacePane("data","Extracted data"),settings=workspacePane("settings","Operator settings");
    body.append(source.pane,source.toggle,data.pane,settings.toggle,settings.pane);
    settings.content.append(node("h3","billy-preview-section-title","Operator settings"));
    if(record.is_duplicate&&record.duplicate_of&&!record.parent_document_id){
      const duplicate=node("div","billy-preview-duplicate");
      const mark=node("img","billy-preview-duplicate-piggy");
      mark.src="./piggybank-mark.svg";mark.alt="";mark.width=28;mark.height=28;
      const copy=node("div","billy-preview-duplicate-copy");
      copy.append(node("strong","","Duplicate document"));
      copy.append(node("small","",
        record.duplicate_original_state==="approved"?
          "Another approved copy is the original.":
          "One copy is designated the original."));
      duplicate.append(mark,copy);
      if(record.duplicate_original_state==="approved"){
        const go=node("button","billy-preview-duplicate-open","Open original");
        go.type="button";
        go.addEventListener("click",async()=>{
          if(go.disabled)return;
          go.disabled=true;
          try{
            const api=window.BILLY_AUTH_CONFIG?.apiUrl;
            if(!api||!window.BillyAccounts?.active?.())throw Error("Sign in to view the original");
            const headers=await window.BillyAccounts.sessionHeaders();
            const reply=await fetch(api+"/api/vision/assistant-source?record_id="+
              encodeURIComponent(record.duplicate_of),{headers,cache:"no-store"});
            if(!reply.ok)throw Error("Original unavailable");
            const data=await reply.json();
            if(!data.record||data.record.id!==record.duplicate_of)
              throw Error("Original unavailable");
            if(overlay===shade)open(data.record);
          }catch(error){
            go.disabled=false;
            go.title=error?.message||"Original unavailable";
          }
        });
        duplicate.append(go);
      }
      data.content.append(duplicate);
    }
    const hasOriginal=record.state==="approved"&&record.has_original===true;
    const note=node("p","billy-preview-source-note",hasOriginal
      ?"Original archived securely."
      :"Saved data preview. Original PDF/photo is not archived.");
    // The archive row can predate a successful retry. Ask the authenticated
    // original endpoint for current availability instead of trusting a stale flag.
    if(record.state==="approved"){
      const viewer=node("section","billy-preview-original");
      const loading=node("p","billy-preview-original-loading","Loading original…");
      source.content.append(node("h3","billy-preview-section-title","Original document"));
      viewer.append(loading);source.content.append(viewer);
      // Fetch bytes with team authorization. Never create public URLs for private documents.
      let busy=false;
      const load=async()=>{
        if(busy||overlay!==shade)return;
        busy=true;viewer.replaceChildren(loading);loading.textContent="Loading original…";
        try{
          const {blob,mime}=await window.BillyOriginals.retrieve(record.id);
          if(overlay!==shade)return;
          if(originalUrl)URL.revokeObjectURL(originalUrl);
          const url=URL.createObjectURL(blob);originalUrl=url;
          const media=mime==="application/pdf"?node("iframe","billy-preview-pdf"):node("img","billy-preview-image");
          if(mime==="application/pdf"){
            media.title="Original PDF";
            media.setAttribute("loading","eager");
          }else media.alt="Original uploaded document";
          media.src=mime==="application/pdf"?url+"#view=Fit&navpanes=0":url;
          const direct=node("a","billy-preview-source-note","Open original");
          direct.href=url;direct.target="_blank";direct.rel="noopener noreferrer";
          // The direct link always opens the untouched archived bytes. Only the image preview is oriented.
          const geometry=window.BillyRegions;
          const rotation=geometry?.normalizeRotation(record.review_metadata?.preview_rotations?.[0])||0;
          let displayMedia=media;
          if(mime!=="application/pdf"&&rotation){
            try{
              await media.decode();
              if(overlay!==shade)return;
              displayMedia=geometry.orientedDrawable(media,media.naturalWidth,media.naturalHeight,rotation);
              displayMedia.className="billy-preview-image";
              displayMedia.setAttribute("role","img");
              displayMedia.setAttribute("aria-label","Upright document preview; original unchanged");
            }catch{displayMedia=media;}
          }
          if(overlay===shade)viewer.replaceChildren(displayMedia,direct);
          note.textContent="Original archived securely.";
        }catch{
          if(overlay===shade){
            loading.textContent="Original unavailable in preview.";
            const retry=node("button","simple-secondary-action","Retry preview");retry.type="button";retry.addEventListener("click",()=>void load());
            viewer.replaceChildren(loading,retry);
            note.textContent="Saved data preview. Original retrieval did not complete.";
          }
        }finally{busy=false;}
      };
      // Run after the overlay is mounted (open() assigns overlay near its end).
      Promise.resolve().then(load);
    }
    source.content.append(note);
    const documentLabel=item=>{
      const profile=item.review_metadata?.classification?.profile||item.document_type||"Document";
      const names={handling_invoice:"Handling Invoice",fuel_release:"Fuel Release",
        fuel_invoice:"Fuel Invoice",payment_slip:"Payment Slip",taxi_receipt:"Taxi Receipt",public_transport_ticket:"Public Transport Ticket",
        generic_invoice:"Invoice",pos_receipt:"Payment Slip"};
      return names[profile]||String(profile).replaceAll("_"," ").replace(/\b\w/g,char=>char.toUpperCase());
    };
    if(record.parent_document_id){
      const parent=record.nested_parent;
      const relation=node("section","billy-preview-nested");
      relation.append(node("h3","","Parent document"));
      if(parent){
        const openParent=node("button","billy-preview-nested-open",documentLabel(parent));
        openParent.type="button";
        openParent.addEventListener("click",()=>open(parent));
        relation.append(openParent);
      }else relation.append(node("p","billy-preview-source-note","Parent document unavailable"));
      data.content.append(relation);
    }
    if(Array.isArray(record.nested_children)&&record.nested_children.length){
      const children=node("section","billy-preview-nested");
      children.append(node("h3","","Attached documents"));
      for(const child of record.nested_children){
        const openChild=node("button","billy-preview-nested-open",documentLabel(child)+" · "+(child.state==="approved"?"Approved":"Needs review"));
        openChild.type="button";
        openChild.addEventListener("click",()=>open(child));
        children.append(openChild);
      }
      data.content.append(children);
    }
    // Financial link is distinct from the visual 'Attached documents' family.
    // Fetch only authorized links; the same POS must never add a second expense.
    if(record.state==="approved"){
      const financial=node("section","billy-preview-financial");
      financial.append(node("p","billy-preview-source-note","Loading document settings…"));
      settings.content.append(financial);
      void (async()=>{
        try{
          const api=window.BILLY_AUTH_CONFIG?.apiUrl;
          if(!api||!window.BillyAccounts?.active?.())throw Error("Sign in to view document settings");
          const headers=await window.BillyAccounts.sessionHeaders();
          const response=await fetch(api+"/api/vision/financial?record_id="+
            encodeURIComponent(record.id),{headers,cache:"no-store"});
          if(!response.ok)throw Error("Financial relationship lookup failed");
          let payload=await response.json();
          if(overlay!==shade||!Array.isArray(payload.links))return;
          // Backfill older approved independent pairs without another user action.
          // The server rechecks uniqueness, authorization and current coverage.
          if(!payload.links.length&&payload.suggested_link?.automatic_eligible===true){
            try{
              const attempt=await fetch(api+"/api/vision/financial-link",{
                method:"POST",headers:{"Content-Type":"application/json",...headers},
                body:JSON.stringify({auto_reconcile_record_id:record.id})
              });
              if(attempt.ok){
                const outcome=await attempt.json();
                if(outcome.linked===true)window.dispatchEvent(new CustomEvent("billy:financial-links-changed"));
                const fresh=await fetch(api+"/api/vision/financial?record_id="+encodeURIComponent(record.id),{headers,cache:"no-store"});
                if(fresh.ok){const next=await fresh.json();if(Array.isArray(next.links))payload=next;}
              }
            }catch{/* Keep the original suggestion available if reconciliation is temporarily unavailable. */}
          }
          if(overlay!==shade)return;
          financial.replaceChildren();
          if(record.review_metadata?.classification?.profile==="payment_slip"&&!record.parent_document_id){
            const row=node("div","billy-preview-financial-row");
            const copy=node("div","billy-preview-financial-copy");
            const current=record.review_metadata?.financial_treatment?.kind||"payment_evidence";
            copy.append(node("strong","","Financial treatment"),node("small","",current==="standalone_expense"?"Standalone expense":"Payment evidence"));
            row.append(copy);
            if(payload.can_correct_pos_treatment){
              const controls=node("div","billy-preview-financial-actions");
              const select=node("select","billy-preview-financial-action");
              for(const [key,label] of [["standalone_expense","Standalone expense"],["payment_evidence","Payment evidence"]]){
                const o=node("option","",label);o.value=key;select.append(o);
              }
              select.value=current;
              const cat=node("select","billy-preview-financial-action");
              for(const key of ["fuel","handling","taxi","public_transport","city_tax","catering","hotel","pax_gifts","parking","crew_expenses","aircraft_supplies","other"]){
                const o=node("option","",key.replaceAll("_"," "));o.value=key;cat.append(o);
              }
              cat.value=record.review_metadata.classification.expense_category||"other";
              const save=node("button","billy-preview-financial-action","Correct treatment");
              save.type="button";save.addEventListener("click",async()=>{
                const reason=window.prompt("Reason for this financial correction (audit required):");
                if(!reason||reason.trim().length<5)return;
                save.disabled=true;
                try{
                  const r=await fetch(api+"/api/vision/financial-review",{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify({record_id:record.id,financial_treatment:select.value,category:cat.value,reason})});
                  const result=await r.json();if(!r.ok||!result.saved)throw Error(result.detail||"Correction failed");
                  window.dispatchEvent(new CustomEvent("billy:financial-links-changed"));
                  copy.append(node("small","","Saved. Close and reopen the document to refresh."));
                }catch(e){copy.append(node("small","",e.message));}finally{save.disabled=false;}
              });controls.append(select,cat,save);row.append(controls);
            }
            financial.append(row);
          }
          const request=payload.invoice_request;
          if(request&&request.state!=="unavailable"){
            const strip=node("div","billy-preview-financial-row");
            const copy=node("div","billy-preview-financial-copy");
            const labels={unassessed:"Not assessed",to_request:"Invoice to request",requested:"Requested · awaiting invoice",received:"Invoice received",not_required:"No invoice required"};
            const currentStatus=node("small","billy-preview-collection-status",labels[request.state]||"Not assessed");
            copy.append(node("strong","","Invoice collection"),currentStatus);
            const roles={payment_evidence:"Payment evidence",delivery_evidence:"Delivery evidence",statement:"Supplier statement",non_final:"Non-final document",invoice_heading:"Invoice heading observed",receipt_heading:"Receipt heading observed",transport_ticket:"Transport ticket",unverified:"Fiscal purpose not verified"};
            const fiscal=request.fiscal_assessment;
            if(fiscal)copy.append(node("small","",roles[fiscal.role]||"Fiscal purpose not verified"));
            if(fiscal?.heading)copy.append(node("small","","Printed heading: "+fiscal.heading));
            if(fiscal?.reference_label)copy.append(node("small","","Printed reference label: "+fiscal.reference_label));
            if(fiscal?.reason)copy.append(node("small","",fiscal.reason));
            if(fiscal?.evidence_origin==="audit_visual_review")copy.append(node("small","","Source: separate visual audit of supplied document."));
            copy.append(node("small","","Independent of payment status. Marking requested records your follow-up; Billy does not send an email."));
            strip.append(copy);
            if(request.can_update){
              const controls=node("div","billy-preview-financial-actions");
              const select=node("select","billy-preview-financial-action");
              select.setAttribute("aria-label","Invoice collection status");
              for(const [value,title] of Object.entries(labels)){
                const option=node("option","",title);option.value=value;
                if(value==="unassessed")option.disabled=true;
                select.append(option);
              }
              select.value=request.state;
              const save=node("button","billy-preview-financial-action","Save");
              save.type="button";save.disabled=true;
              select.addEventListener("change",()=>{save.disabled=select.value===request.state||select.value==="unassessed";});
              const feedback=node("small","billy-preview-settings-feedback","");feedback.setAttribute("role","status");
              save.addEventListener("click",async()=>{
                if(select.value==="received"&&!window.confirm("Confirm that the required invoice has actually been received and verified?"))return;
                if(select.value==="to_request"&&!window.confirm("Confirm that an invoice is required and not already available in the source records?"))return;
                save.disabled=true;select.disabled=true;
                try{
                  const h=await window.BillyAccounts.sessionHeaders();
                  const r=await fetch(api+"/api/vision/invoice-request",{
                    method:"POST",headers:{"Content-Type":"application/json",...h},
                    body:JSON.stringify({document_id:record.id,state:select.value})
                  });
                  const result=await r.json();
                  if(!r.ok||result.saved!==true)throw Error(result.detail||"Invoice request update failed");
                  request.state=select.value;
                  record.invoice_collection_state=request.state;
                  window.BillyDocumentsIndex?.refreshCollection?.(record.id,request.state);
                  if(overlay===shade){currentStatus.textContent=labels[request.state];feedback.textContent="Saved";select.disabled=false;save.disabled=true;}
                  void window.BillyFinancial?.refresh?.();
                }catch(e){feedback.textContent=e.message||"Unable to save";save.disabled=false;select.disabled=false;}
              });
              controls.append(select,save,feedback);strip.append(controls);
            }
            financial.append(strip);
          }
          const linkedDocuments=node("section","billy-preview-linked-documents");
          if(payload.links.length){
            linkedDocuments.append(node("h3","billy-preview-section-title","Linked documents"));
            financial.append(linkedDocuments);
          }
          for(const link of payload.links){
            const isExpense=link.expense_document_id===record.id;
            const verified=link.payment_result==="confirmed";
            const related=link.related||{};
            const strip=node("article","billy-preview-linked-card");
            const summary=node("div","billy-preview-linked-summary");
            const thumb=node("div","billy-preview-linked-thumbnail");
            thumb.append(node("span","billy-preview-linked-placeholder",related.id?"Loading preview…":"Preview unavailable"));
            const label=node("div","billy-preview-financial-copy");
            const heading=isExpense?"Payment slip":"Linked invoice";
            label.append(node("strong","",heading));
            if(related.vendor)label.append(node("small","",related.vendor));
            summary.append(thumb,label);
            if(related.id)void loadLinkedThumbnail(related.id,thumb,shade);
            const currency=link.currency||"",amount=Number(link.amount_minor)/100;
            const amountText=Number.isFinite(amount)?amount.toFixed(2)+" "+currency:"";
            const digits=isExpense?related.card_last4:record.reviewed_data?.card_last4;
            const detail=[amountText,digits?"Card ••••"+digits:null,
              verified?"Transaction approved":"Transaction status not independently confirmed"]
              .filter(Boolean).join(" · ");
            label.append(node("small","",detail));
            if(link.match_method==="separate_uploads_auto")label.append(node("small","","Automatically matched · amount, merchant, location and date evidence"));
            if(!isExpense&&related.operational_context){
              const op=related.operational_context;
              const own=record.reviewed_data||{};
              const context=[!own.aircraft_registration&&op.aircraft_registration,!own.flight_number&&op.flight_number,
                !own.airport_icao&&!own.airport&&op.airport,op.mission_numbers?.length?"Mission "+op.mission_numbers.join(" / "):null,op.scope].filter(Boolean).join(" · ");
              if(context)label.append(node("small","","From linked bill: "+context));
            }
            const actions=node("div","billy-preview-financial-actions");
            if(related.id){
              const jump=node("button","billy-preview-financial-action billy-preview-linked-go","Go to document");
              jump.type="button";
              jump.addEventListener("click",async()=>{
                jump.disabled=true;
                try{
                  const h=await window.BillyAccounts.sessionHeaders();
                  const r=await fetch(api+"/api/vision/assistant-source?record_id="+
                    encodeURIComponent(related.id),{headers:h,cache:"no-store"});
                  if(!r.ok)throw Error("Source unavailable");
                  const result=await r.json();
                  if(!result.record||result.record.id!==related.id)throw Error("Source unavailable");
                  if(overlay===shade)open(result.record);
                }catch{jump.title="Could not open linked document";}
                finally{jump.disabled=false;}
              });
              actions.append(jump);
            }
            if(isExpense&&record.created_by===window.BillyAccounts?.userId?.()){
              const remove=node("button","billy-preview-financial-action","Unlink");
              remove.type="button";
              remove.addEventListener("click",async()=>{
                if(!window.confirm(link.match_method==="same_photo_shared"?"Unlink the entire shared payment group? The original documents remain saved.":"Unlink this payment evidence from the invoice? The original documents remain saved."))return;
                remove.disabled=true;
                try{
                  const h=await window.BillyAccounts.sessionHeaders();
                  const r=await fetch(api+"/api/vision/financial-unlink",{
                    method:"POST",headers:{"Content-Type":"application/json",...h},
                    body:JSON.stringify({link_id:link.id})
                  });
                  const result=await r.json();
                  if(!r.ok||result.unlinked!==true)throw Error(result.detail||"Unlink failed");
                  window.dispatchEvent(new CustomEvent("billy:financial-links-changed"));
                  if(overlay===shade)open(record);
                  void window.BillyFinancial?.refresh?.();
                }catch(e){remove.disabled=false;remove.title=e.message||"Unlink failed";}
              });
              actions.append(remove);
            }
            strip.append(summary,actions);linkedDocuments.append(strip);
          }
          if(!payload.links.length&&payload.suggested_link&&
              [payload.suggested_link.expense_document_id,payload.suggested_link.payment_document_id].includes(record.id)){
            const proposal=payload.suggested_link;
            const suggestion=node("div","billy-preview-financial-row");
            const text=node("div","billy-preview-financial-copy");
            text.append(node("strong","","Payment evidence available"));
            text.append(node("small","",
              (Number(proposal.amount_minor)/100).toFixed(2)+" "+proposal.currency+
              " · "+(proposal.relation==="separate_uploads"?
                "Separate uploads · "+(proposal.date_basis==="service_date"?"service date":proposal.date_basis==="explicit_payment_date"?"payment date":proposal.date_basis==="departure_date"?"departure date":"invoice date")+" matches · "+
                (proposal.vendor_basis==="legal_name_variant"?"possible legal-name variant":"matching vendor"):
                "Same photo, amount, currency and date")));
            const actions=node("div","billy-preview-financial-actions");
            const linkButton=node("button","billy-preview-financial-action","Link payment");
            linkButton.type="button";
            linkButton.addEventListener("click",async()=>{
              if(proposal.relation==="separate_uploads"&&!window.confirm("Link these separate documents? Verify the original bill and payment slip first."))return;
              linkButton.disabled=true;
              try{
                const h=await window.BillyAccounts.sessionHeaders();
                const r=await fetch(api+"/api/vision/financial-link",{
                  method:"POST",headers:{"Content-Type":"application/json",...h},
                  body:JSON.stringify({expense_document_id:proposal.expense_document_id,
                    payment_document_id:proposal.payment_document_id})
                });
                const result=await r.json();
                if(!r.ok||result.linked!==true)throw Error(result.detail||"Link failed");
                window.dispatchEvent(new CustomEvent("billy:financial-links-changed"));
                if(overlay===shade)open(record);
                void window.BillyFinancial?.refresh?.();
              }catch(e){linkButton.disabled=false;linkButton.title=e.message||"Link failed";}
            });
            if(proposal.relation==="separate_uploads"){
              const isExpense=proposal.expense_document_id===record.id;
              const counterpart=isExpense?proposal.payment_document_id:proposal.expense_document_id;
              const view=node("button","billy-preview-financial-action",isExpense?"Open slip":"Open invoice");
              view.type="button";
              view.addEventListener("click",async()=>{
                view.disabled=true;
                try{
                  const h=await window.BillyAccounts.sessionHeaders();
                  const r=await fetch(api+"/api/vision/assistant-source?record_id="+encodeURIComponent(counterpart),{headers:h,cache:"no-store"});
                  if(!r.ok)throw Error("Source unavailable");
                  const result=await r.json();
                  if(result.record&&overlay===shade)open(result.record);
                }catch{view.title="Could not open source";}
                finally{view.disabled=false;}
              });
              actions.append(view);
            }
            actions.append(linkButton);suggestion.append(text,actions);financial.append(suggestion);
          }
          const shared=payload.shared_payment_proposal;
          if(shared?.status==="proposal_only"&&Array.isArray(shared.allocations)){
            const strip=node("div","billy-preview-financial-row");
            const copy=node("div","billy-preview-financial-copy");
            const money=n=>(Number(n)/100).toFixed(2)+" "+shared.currency;
            copy.append(node("strong","","Shared payment candidate"));
            copy.append(node("small","",shared.allocations.length+" tickets · "+shared.allocations.map(a=>money(a.amount_minor)).join(" + ")+" = "+money(shared.payment_amount_minor)));
            copy.append(node("small","","Proposed allocation · payment settlement not independently confirmed"));
            const actions=node("div","billy-preview-financial-actions");
            const confirm=node("button","billy-preview-financial-action","Link shared payment");
            confirm.type="button";confirm.addEventListener("click",async()=>{
              confirm.disabled=true;
              try{
                const h=await window.BillyAccounts.sessionHeaders();
                const r=await fetch(api+"/api/vision/financial-link",{method:"POST",headers:{"Content-Type":"application/json",...h},body:JSON.stringify({shared_payment_document_id:shared.payment_document_id})});
                const result=await r.json();if(!r.ok||result.linked!==true)throw Error(result.detail||"Shared payment unavailable");
                window.dispatchEvent(new CustomEvent("billy:financial-links-changed"));
                if(overlay===shade)open(record);void window.BillyFinancial?.refresh?.();
              }catch(e){confirm.disabled=false;confirm.title=e.message||"Shared payment could not be linked";}
            });actions.append(confirm);strip.append(copy,actions);financial.append(strip);
          }
          if(!financial.childElementCount)financial.append(node("p","billy-preview-source-note","No collection or payment actions available for this document."));
          financial.hidden=false;
        }catch{
          if(overlay===shade){
            financial.hidden=false;financial.replaceChildren(
              node("span","billy-preview-financial-unavailable","Document settings unavailable. Reopen to retry."));
          }
        }
      })();
    }
    const brief=node("dl","billy-preview-primary");
    const confirmed=record.state==="approved"&&record.review_metadata?.flight_context?.source==="hq_confirmed_operational_inference"?record.review_metadata.flight_context:null;
    const sourceAircraft=norm.aircraft_registration||doc.aircraft_registration;
    addField(brief,sourceAircraft?"Aircraft":"Aircraft (registry)",sourceAircraft||confirmed?.aircraft_registration);
    const sourceAirport=record.review_metadata?.organization_overrides?.airport||norm.airport_icao||doc.airport_icao||doc.airport;
    addField(brief,confirmed?.airport_icao&&(!sourceAirport||record.airport_resolution?.source==="hq_confirmed_operational_inference")?"Airport (registry)":"Airport",
      record.airport_resolution?.status==="resolved" ? record.airport_resolution.icao :
      (sourceAirport||confirmed?.airport_icao));
    if(record.airport_resolution?.status==="conflict")
      addField(brief,"Airport check","Conflicting evidence — verify in Attention");
    addField(brief,"Vendor",doc.supplier_name||doc.property_name||doc.operator_name);
    addField(brief,"Document reference",doc.invoice_number||doc.release_number);
    addField(brief,doc.flight_number?"Flight":"Flight (registry)",doc.flight_number||confirmed?.flight_number);
    if(confirmed){
      addField(brief,"Confirmed operational scope",confirmed.scope);
      addField(brief,"Mission (registry)",confirmed.mission_numbers?.join(" / "));
      if(!confirmed.flight_number)addField(brief,"Callsigns (registry)",confirmed.flight_numbers?.join(" / "));
      addField(brief,"Route (registry)",confirmed.route?.map(leg=>leg.from+" → "+leg.to).join(" / "));
    }
    const organizedDate=record.review_metadata?.organization_overrides?.document_date;
    addField(brief,organizedDate?"Date (operator supplied)":"Date",organizedDate||norm.service_date||norm.issue_date||norm.delivery_date||doc.service_date||doc.issue_date||doc.delivery_date);
    if(!window.BillyDocumentsIndex?.documentDate?.(record))addField(brief,"Document date status","Missing — organize using operational records");
    addField(brief,"Amount",doc.grand_total?String(norm.grand_total??doc.grand_total)+(doc.currency?" "+(norm.currency||doc.currency):""):null);
    addField(brief,"Fuel quantity",doc.delivered_quantity||doc.fuel_quantity);
    addField(brief,"Fuel unit",doc.quantity_unit||doc.fuel_unit);
    if(record.state!=="approved")settings.content.append(node("p","billy-preview-source-note","Operator settings become available after approval."));
    data.content.append(brief);
    const details=node("section","billy-preview-details");
    details.append(node("h3","","Extracted fields"));
    const fields=node("dl","billy-preview-fields");
    for(const [key,val] of Object.entries(doc)){
      if(["regions","english_translations","entity_check_fields","lines","handwritten_entries","notes"].includes(key))continue;
      addField(fields,name(key),val);
    }
    if(fields.children.length)details.append(fields);
    if(Array.isArray(doc.lines)&&doc.lines.length){
      const h=node("h3","","Line items");details.append(h);
      for(const [index,line] of doc.lines.entries()){
        const section=node("dl","billy-preview-line");
        section.append(node("h4","",String(index+1)));
        for(const [key,val] of Object.entries(line||{}))addField(section,name(key),val);
        details.append(section);
      }
    }
    if(Array.isArray(doc.handwritten_entries)&&doc.handwritten_entries.length){
      details.append(node("h3","","Handwritten entries"));
      for(const item of doc.handwritten_entries){
        const section=node("dl","billy-preview-line");
        for(const [key,val] of Object.entries(item||{}))addField(section,name(key),val);
        details.append(section);
      }
    }
    if(Array.isArray(doc.notes)&&doc.notes.length){
      details.append(node("h3","","Notes"));
      const notes=node("ul","billy-preview-notes");
      doc.notes.filter(v=>display(v)).forEach(v=>notes.append(node("li","",v)));
      details.append(notes);
    }
    data.content.append(details);
    const footer=node("footer","billy-preview-footer");
    const download=node("button","billy-preview-export","↓  Export JSON");download.type="button";
    download.addEventListener("click",()=>exportJSON(record));
    footer.append(download);
    panel.append(header,body,footer);shade.append(panel);
    document.body.append(shade);
    document.body.classList.add("billy-preview-open");
    overlay=shade;document.addEventListener("keydown",onKey);exit.focus();
  }
  window.BillyDocumentPreview={open,close,exportJSON};
})();
