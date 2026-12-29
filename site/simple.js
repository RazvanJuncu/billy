/* BillyDPI / Progressive workflow, shared on phone, tablet and desktop.
   Each action reveals only the next functional action. Gemini extraction and
   reviewed fields may persist in Billy cloud; original files and Excel do not. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const body = document.body;
  const screens = ["home", "financial", "new", "uploaded", "edit", "type", "process", "review", "upload", "intake"];
  const names = {financial:"Financial",new:"New Document",uploaded:"Uploaded Documents",edit:"Edit Document",type:"Document Type",process:"Process Document",review:"Review Document",upload:"Upload Document",intake:"Upload Document"};
  const sessionFiles = [];
  let uploadedRenderVersion = 0;
  let activeFile = null;
  let resumedBackground=false;
  let approved = false;
  let pendingAutoProcess = false;
  let resumedHQ=false;
  let reviewAvailable = false;
  let reviewedType = null;
  let reviewedProfile = null;
  let lastClassification = null;
  let greetingSelected = false;
  const greetings = [
    ["Welcome back, {name}.", "Ready when you are."],
    ["Good to see you, {name}.", "Let's get something done."],
    ["Look who's back, back again.", "Your documents missed you."],
    ["Houston, we have a document.", "Consider it handled."],
    ["The paperwork strikes back.", "This time, we're ready."],
    ["Ctrl + Alt + Deliver.", "One clean workflow."],
    ["Welcome aboard, {name}.", "Ready for takeoff."],
    ["Another day, another document.", "Let's keep it simple."],
    ["Ready to roll, {name}?", "Start with a scan."],
    ["Back in business.", "Let's get straight to it."],
    ["Plot twist: paperwork is fun.", "Well, almost."],
    ["Your next document awaits.", "Take it from the top."],
    ["You had me at PDF.", "Let's get to work."],
    ["Great to have you back, {name}.", "Good things start here."],
    ["Paperwork? Not today.", "Let's make it effortless."],
    ["Cleared for paperwork.","Let's make it a smooth departure."],
    ["Good to have you aboard, {name}.","Billy has the details covered."],
    ["Paperwork, prepare for departure.","Destination: done."],
    ["A little less admin.","A little more flying."],
    ["Hello again, {name}.","What's on the manifest today?"],
    ["The runway is yours.","Ready for the next document."],
    ["Roger that.","Let's get this filed."],
    ["May the forms be with you.","Billy is on your side."],
    ["License to scan.","Your next mission awaits."],
    ["One does not simply file a receipt.","Unless one has Billy."],
    ["No time to file.","That's what Billy is for."],
    ["Mission: Possible.","One document at a time."],
    ["The fast and the filed.","Let's keep things moving."],
    ["A wild document appears.","Billy is ready."],
    ["All systems go, {name}.","Ready for the next scan."],
    ["Ground control to {name}.","Your documents are standing by."],
    ["Good to see you on the radar.","Let's keep things in order."],
    ["This is your captain speaking.","Paperwork is under control."],
    ["Cruising altitude achieved.","Time to sort the details."],
    ["No holding pattern today.","Let's get straight to it."],
    ["Stand by for brilliance.","Or at least very neat paperwork."],
    ["Back for another round, {name}?","You've come to the right place."],
    ["Make yourself at home.","The paperwork can sit with us."],
    ["Less typing. More living.","Let's get something done."],
    ["Your paperwork co-pilot is here.","You fly. I'll handle the paperwork."],
    ["You bring the receipts.","Billy brings the order."],
    ["Hello, paperwork enthusiast.","Just kidding. We know."],
    ["Everything in its place.","Well, that's the plan."],
    ["Let's get you airborne, {name}.","Leave the details to Billy."],
    ["Small scan. Big relief.","Ready when you are."]
  ];

  function chooseGreeting(firstName) {
    if (greetingSelected || !firstName) return;
    greetingSelected = true;
    const storageKey = "billydpi:last-greeting";
    let previous = -1;
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      if (Number.isInteger(saved) && saved >= 0 && saved < greetings.length) previous = saved;
    } catch {}
    const choice = previous < 0
      ? Math.floor(Math.random() * greetings.length)
      : (previous + 1 + Math.floor(Math.random() * (greetings.length - 1))) % greetings.length;
    try { window.localStorage.setItem(storageKey,String(choice)); } catch {}
    const [title,subtitle] = greetings[choice];
    $("simpleGreetingTitle").textContent = title.replaceAll("{name}",firstName);
    $("simpleGreetingSubtitle").textContent = subtitle;
  }

  function announce(message) {
    $("simpleFlowNotice").textContent = message || "";
    $("simpleFlowNotice").hidden = !message;
  }

  const manualProfiles=[
    "generic_invoice","fuel_release","fuel_invoice","handling_invoice","taxi_receipt","public_transport_ticket",
    "city_tax_receipt","catering_bill","hotel_bill","pax_gifts_receipt",
    "parking_receipt","crew_expense_receipt","aircraft_supplies_invoice",
    "other_expense","generic_receipt","payment_slip","supplier_statement","generic_document"
  ];
  const forcedCategories={
    fuel_release:"fuel",fuel_invoice:"fuel",handling_invoice:"handling",taxi_receipt:"taxi",public_transport_ticket:"public_transport",
    city_tax_receipt:"city_tax",catering_bill:"catering",hotel_bill:"hotel",
    pax_gifts_receipt:"pax_gifts",parking_receipt:"parking",
    crew_expense_receipt:"crew_expenses",aircraft_supplies_invoice:"aircraft_supplies",
    other_expense:"other"
  };
  function syncManualCategory(){
    const fixed=forcedCategories[$("simpleManualProfile").value];
    const category=$("simpleManualCategory");
    if(fixed)category.value=fixed;
    // A fixed profile cannot contradict its category, but generic profiles may
    // be associated with any expense category or no expense at all.
    category.disabled=Boolean(fixed);
  }
  function selectedDocumentType() {
    const value=$("documentType").value;
    return ["auto","invoice","fuel_release"].includes(value)?value:null;
  }
  function startAutomaticProcessing() {
    if(resumedBackground||resumedHQ){pendingAutoProcess=false;return;}
    if(!activeFile)return;
    $("documentType").value="auto";
    delete $("documentType").dataset.profileOverride;
    delete $("documentType").dataset.categoryOverride;
    pendingAutoProcess=true;
    showScreen("process");
    maybeStartProcessing();
  }
  function chooseManualProfile() {
    if(resumedBackground||resumedHQ){pendingAutoProcess=false;return;}
    if(!activeFile)return;
    const profile=$("simpleManualProfile").value;
    syncManualCategory();
    const category=$("simpleManualCategory").value;
    if(!manualProfiles.includes(profile))return;
    const select=$("documentType");
    select.value=profile==="fuel_release"?"fuel_release":"invoice";
    select.dataset.profileOverride=profile;
    select.dataset.categoryOverride=forcedCategories[profile]||category||"unknown";
    // Changing the profile intentionally starts a new extraction; prior results
    // remain unapproved and are never silently reused with the wrong layout.
    select.dispatchEvent(new Event("change",{bubbles:true}));
    const record=sessionFiles.find(item=>item.file===activeFile);
    if(record)record.documentType=profile;
    pendingAutoProcess=true;
    showScreen("process");
    maybeStartProcessing();
  }
  function showManualClassification(detail) {
    lastClassification=detail?.classification||null;
    const chosen=lastClassification?.profile;
    if(manualProfiles.includes(chosen))$("simpleManualProfile").value=chosen;
    else $("simpleManualProfile").value="generic_invoice";
    const category=lastClassification?.expense_category;
    const options=["fuel","handling","taxi","public_transport","city_tax","catering","hotel","pax_gifts","parking",
      "crew_expenses","aircraft_supplies","other","unknown"];
    $("simpleManualCategory").value=options.includes(category)?category:"unknown";
    syncManualCategory();
    const reason=typeof detail?.reason==="string"?detail.reason:"";
    $("simpleTypeReason").textContent=reason||
      "Billy could not classify this document confidently. Select a profile to continue.";
    showScreen("type");
  }

  function maybeStartProcessing() {
    if(resumedBackground||resumedHQ){pendingAutoProcess=false;return;}
    if (!pendingAutoProcess || body.dataset.billyScreen !== "process" ||
        !window.BillyApp?.isOnline() || window.BillyApp?.isBusy?.()) return;
    pendingAutoProcess = false;
    startProcessing();
  }

  function startProcessing() {
    if(resumedBackground||resumedHQ){pendingAutoProcess=false;return;}
    if (!activeFile || !selectedDocumentType()) { showScreen("new"); return; }
    if (!window.BillyApp?.isOnline()) { updateProcess(); return; }
    if (window.BillyApp?.isBusy?.()) return;
    const action = $("simpleRunProcess");
    if (action.disabled) return;
    pendingAutoProcess = false;
    reviewAvailable = false;
    reviewedType = null;
    reviewedProfile = null;
    action.disabled = true;
    $("scanButton").click();
  }

  function showScreen(name) {
    const previous=body.dataset.billyScreen;
    if(previous==="intake"&&name!=="intake"&&window.BillyRampIntake?.blocksNavigation?.())return;
    let next = screens.includes(name) ? name : "home";
    if (next === "process" && !selectedDocumentType()) next = activeFile ? "type" : "new";
    if (next === "type" && !activeFile) next = "new";
    // Leaving extraction must cancel any delayed auto-start.
    if (next !== "process") pendingAutoProcess = false;
    body.dataset.billyScreen = next;
    for (const section of screens) {
      const el = $("simple" + section.charAt(0).toUpperCase() + section.slice(1));
      if (el) el.hidden = section !== next;
    }
    $("simpleFlowHeader").hidden = next === "home";
    $("simpleFlowTitle").textContent = names[next] || "";
    window.BillyNested?.decorateTitle(next,$("simpleFlowTitle"));
    $("simpleReviewToUpload").hidden = !(next === "review" && approved);
    $("simpleReviewChangeProfile").hidden = next !== "review" || approved || resumedBackground;
    if (next === "edit") window.BillyWorkspace?.showView("capture");
    if (next === "type") window.BillyWorkspace?.showView("capture");
    if (next === "review") window.BillyWorkspace?.showView("review");
    if (next === "intake" || next === "process" || next === "upload" || next === "new" || next === "uploaded" || next === "home") {
      window.BillyWorkspace?.showView("capture");
    }
    announce("");
    if (next === "uploaded") {renderUploaded();void window.BillyBackground?.refresh?.();void window.BillyHQ?.refresh?.();}
    if (next === "financial") {
      if(previous!=="financial")window.BillyFinancial?.home?.();
      void window.BillyFinancial?.refresh?.();
    }
    if (next === "process") {
      updateProcess();
      if(!window.BillyApp?.isOnline() && window.BillyAccounts?.active?.())
        window.BillyApp?.connectVision?.();
    }
    if (next === "upload") updateUpload();
    $("workspaceStage").scrollTop = 0;
  }

  function updateProcess() {
    const state = window.BillyApp?.visionStatus?.() || {};
    const ready = Boolean(window.BillyApp?.isOnline());
    const action = $("simpleRunProcess");
    const type = selectedDocumentType();
    action.disabled = !ready || !type || Boolean(window.BillyApp?.isBusy?.());
    const profile=$("documentType").dataset.profileOverride;
    const label=profile?profile.replaceAll("_"," "):"Auto-detect";
    $("simpleSelectedType").textContent=label;
    $("simpleRetryVision").hidden = ready || Boolean(state.connecting);
    // Connection success is represented by the enabled Process button.
    // Show status copy only when a connection needs attention.
    $("simpleProcessStatus").hidden = ready;
    $("simpleProcessStatus").textContent = ready
      ? ""
      : state.connecting
        ? "Connecting to the AI engine…"
        : state.error
          ? "AI engine connection failed: " + state.error
          : "The AI engine is disconnected. Select Retry AI engine connection.";
  }

  function updateUpload() {
    const exportable = approved;
    $("simpleExportCsv").disabled = !exportable;
    $("simpleExportJson").disabled = !exportable;
    $("simpleUploadNote").textContent = exportable
      ? "Approved fields are saved to Billy cloud. The original is archived separately; company Excel is not updated."
      : "Review and approve the document before exporting.";
    // Preview and CSV use the same approved document summary and entry rows.
    // Never display an unapproved AI extraction as an Excel-ready result.
    const sheet=exportable?window.BillyReview?.getApprovedSpreadsheetData?.():null;
    window.BillyExcelPreview?.render($("simpleExcelPreview"),sheet);
    if(!window.BillyExcelPreview)$("simpleExcelPreview").hidden=true;
  }

  function recordFile(file, resume=false) {
    resumedBackground=resume===true;resumedHQ=false;
    window.BillyNested?.fileLoaded(file);
    window.BillyPdfSeparator?.fileLoaded?.(file);
    activeFile = file;
    approved = false;
    window.BillyOriginals?.reset?.();
    reviewAvailable = false;
    reviewedType = null;
    reviewedProfile = null;
    lastClassification = null;
    $("documentType").value = "auto";
    delete $("documentType").dataset.profileOverride;
    delete $("documentType").dataset.categoryOverride;
    let record = sessionFiles.find(record => record.file === file);
    if(resumedBackground){
      // A server-owned extraction is not a new local draft.
      if(record)sessionFiles.splice(sessionFiles.indexOf(record),1);
      pendingAutoProcess=false;
      $("simpleRunProcess").disabled=false;
      return;
    }
    if (!record) {
      record = {file, status:"Not processed", documentType:null};
      sessionFiles.unshift(record);
    } else {
      record.status = "Not processed";
      record.documentType = null;
    }
    // A previous PDF page prompt may have left the process action disabled.
    $("simpleRunProcess").disabled=false;
    // A durably extracted child is reviewed directly, never rescanned as a root.
    // The intake workflow replaces extraction at the capture boundary. Resume
    // of an already extracted HQ/attachment document never enters this path.
    if(window.BillyRampIntake?.capture?.(file,{
      legacy:()=>{if(activeFile===file)startAutomaticProcessing();},
      accepted:()=>{const index=sessionFiles.findIndex(item=>item.file===file);
        if(index>=0)sessionFiles.splice(index,1);}
    }))return;
    // No mandatory classification screen: process after scan/crop confirmation.
    startAutomaticProcessing();
  }

  // Development cleanup. Removing a session entry only forgets this browser's
  // current-session list. Deleting a cloud record is a permanent server action.
  function makeDocumentRow(button,action=null){
    const row=document.createElement("div");
    row.className="simple-document-row";
    row.append(button);
    row.__billyDeleteAction=action;
    return row;
  }
  async function renderUploaded(offset=0,append=false,preserveView=false,autoPages=0) {
    // Ignore an older archive request if a newer navigation/refresh has begun.
    const renderVersion=++uploadedRenderVersion;
    const scope=[window.BillyAccounts?.organizationId?.(),window.BillyAccounts?.userId?.()].join(":");
    const sameScope=()=>scope===[window.BillyAccounts?.organizationId?.(),window.BillyAccounts?.userId?.()].join(":");
    const list = append?document.createElement("div"):$("simpleDocumentsList");
    if(!append){
      list.replaceChildren();
      window.BillyDocumentsIndex?.start?.(list,preserveView,()=>renderUploaded(0,false,true));
      $("simpleDocumentsEmpty").hidden = sessionFiles.length > 0;
    }
    $("simpleDocumentsIntro").textContent = "Grouped by approved or provisional extracted document date; when no reliable date is available, upload date is labeled. Extracted dates and amounts are not approved. Records and pending jobs overlap and must not be added together.";
    for (const item of append?[]:sessionFiles) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "simple-document-item";
      const name = document.createElement("span");
      name.className = "simple-document-name";
      name.textContent = item.file.name;
      const status = document.createElement("span");
      status.className = "simple-document-status";
      status.textContent = item.status;
      button.append(name, status);
      button.addEventListener("click",() => {
        // Only genuine unprocessed drafts may enter capture again.
        if(item.status!=="Not processed")return;
        window.BillyApp?.openFile(item.file);
      });
      button.disabled=item.status!=="Not processed";
      const row=makeDocumentRow(button,{label:item.file.name,kind:"session",run:async()=>{
        const index=sessionFiles.indexOf(item);
        if(index<0)throw Error("Session entry is no longer available.");
        sessionFiles.splice(index,1);
      }});
      window.BillyDocumentsIndex?.session(row,item);
      list.appendChild(row);
    }
    const api = window.BILLY_AUTH_CONFIG?.apiUrl;
    if(!api || !window.BillyAccounts?.active?.()){
      window.BillyOrganizer?.clear?.();
      if(!append)window.BillyDocumentsIndex?.end(list,false,"unavailable");return;
    }
    const title=document.createElement("strong");
    title.className="simple-document-name";
    title.textContent="Team cloud records";
    if(!append)list.appendChild(title);
    try{
      const headers=await window.BillyAccounts.sessionHeaders();
      const reply=await fetch(api+"/api/vision/records?offset="+offset,{headers,cache:"no-store"});
      if(!reply.ok)throw Error("Team records could not be loaded");
      const result=await reply.json();
      if(renderVersion!==uploadedRenderVersion||body.dataset.billyScreen!=="uploaded"||!sameScope())return;
      if(!Array.isArray(result.records)||typeof result.has_more!=="boolean")throw Error("Invalid archive page.");
      const rows=result.records;
      const extra=Array.isArray(result.parent_records)?result.parent_records:[];
      const rowIds=new Set(rows.map(row=>row.id));
      const family=[...rows,...extra.filter(row=>row&&typeof row.id==="string"&&!rowIds.has(row.id))];
      const byId=new Map(family.map(row=>[row.id,row]));
      for(const record of family){
        record.nested_parent=byId.get(record.parent_document_id)||null;
        record.nested_children=family.filter(child=>child.parent_document_id===record.id);
      }
      if(!append)$("simpleDocumentsEmpty").hidden=sessionFiles.length>0 || family.length>0;
      if(!rows.length && offset===0) {
        const empty=document.createElement("p");
        empty.textContent="No cloud records yet. Extract and approve a document first.";
        list.appendChild(empty);
      }
      for(const record of family){
        if(!record || typeof record.id!=="string")continue;
        const button=document.createElement("button");
        button.type="button";
        button.className="simple-document-item";
        const name=document.createElement("span");
        name.className="simple-document-name";
        const archiveDay=window.BillyDocumentsIndex?.timelineDate?.(record)||window.BillyDocumentsIndex?.archiveDate?.(record);
        const date=archiveDay?new Date(archiveDay+"T00:00:00Z"):new Date(record.created_at);
        const when=Number.isNaN(date.valueOf())?"":date.toLocaleDateString(undefined,archiveDay?{timeZone:"UTC"}:undefined);
        name.textContent=window.BillyDocumentsIndex?.label(record)||
          ((record.document_type==="fuel_release"?"Fuel Release":"Invoice")+" · "+when);
        if(record.parent_document_id)button.classList.add("billy-nested-child");
        const status=document.createElement("span");
        status.className="simple-document-status";
        status.textContent=(window.BillyDocumentsIndex?.recordStatus?.(record)||(record.state==="approved"?"Approved":"Awaiting approval"))+
          (record.nested_children.length?" · "+record.nested_children.length+" attached":"")+
          (record.parent_document_id?" · Nested":"")+" · "+(window.BillyDocumentsIndex?.dateLabel?.(record)||"Uploaded "+when);
        status.dataset.state=record.state;
        button.append(name,status);
        if((record.state==="approved" && record.reviewed_data)||record.extracted_data){
          button.addEventListener("click",()=>window.BillyDocumentPreview?.open(record));
          button.title="Preview saved document data";
        }else{
          button.disabled=true;
          button.title="No saved document data is available.";
        }
        // Team members can view the shared ledger; only the creator can delete a record.
        const ownsRecord=record.created_by===window.BillyAccounts?.userId?.();
        const protectedIntake=Boolean(record.review_metadata?.intake_submission_id);
        const action=ownsRecord&&!protectedIntake?{label:name.textContent,kind:"cloud",run:async()=>{
          const latestHeaders=await window.BillyAccounts.sessionHeaders();
          const response=await fetch(api+"/api/vision/delete",{
            method:"POST",headers:{"Content-Type":"application/json",...latestHeaders},
            body:JSON.stringify({record_id:record.id})
          });
          const outcome=await response.json();
          if(!response.ok||outcome.deleted!==true)throw Error(outcome.detail||"Could not delete this record.");
        }}:null;
        const row=makeDocumentRow(button,action);
        row.__billySelectionBlocked=protectedIntake?"Protected HQ intake record":!ownsRecord?"Only the creator can delete this record":"";
        window.BillyDocumentsIndex?.tag(row,record);
        list.appendChild(row);
      }
      // Load additional pages cumulatively, keeping the active archive view and family groups.
      const navigation=document.createElement("div");
      navigation.className="simple-documents-pagination";
      const hasNext=result.has_more===true&&Number.isInteger(result.next_offset)&&result.next_offset>offset;
      if(hasNext){
        const older=document.createElement("button");
        older.type="button";older.className="simple-secondary-action";
        older.textContent="Load older records";
        older.addEventListener("click",async()=>{
          if(older.disabled)return;
          older.disabled=true;older.textContent="Loading older records…";
          try{await renderUploaded(result.next_offset,true);}
          finally{older.disabled=false;older.textContent="Load older records";}
        });
        navigation.appendChild(older);
      }
      if(navigation.children.length)list.appendChild(navigation);
      if(window.BillyDocumentsIndex)window.BillyDocumentsIndex.end(list,append,result.has_more? "partial":"complete");
      else if(append){
        const target=$("simpleDocumentsList");
        const previous=[...target.children].filter(node=>node.className!=="simple-documents-pagination");
        target.replaceChildren(...previous,...list.children);
      }
      // Fetch all approved unassigned root records independently of archive pagination.
      if(!append)void window.BillyOrganizer?.load?.();
      // Automatically complete normal-sized archives. Keep the existing manual
      // continuation when a larger archive or a network failure needs attention.
      if(window.BillyDocumentsIndex&&hasNext&&autoPages<9&&sameScope()&&renderVersion===uploadedRenderVersion){
        if(navigation.children[0]){navigation.children[0].disabled=true;navigation.children[0].textContent="Loading archive…";}
        await renderUploaded(result.next_offset,true,true,autoPages+1);
        if(navigation.children[0]){navigation.children[0].disabled=false;navigation.children[0].textContent="Load older records";}
      }
    }catch(error){
      if(renderVersion!==uploadedRenderVersion||body.dataset.billyScreen!=="uploaded"||!sameScope())return;
      if(append){
        $("simpleDocumentsIntro").textContent="Older records could not be loaded. Existing results are unchanged; try Load older records again.";
        window.BillyDocumentsIndex?.setArchiveStatus?.("partial");
        $("simpleDocumentsIntro").hidden=false;
        return;
      }
      const info=document.createElement("p");
      info.textContent="Cloud history unavailable. Check the AI engine connection and team membership.";
      list.appendChild(info);
      window.BillyDocumentsIndex?.end(list,false,"unavailable");
    }
  }

  function goBack() {
    const now = body.dataset.billyScreen;
    if(now==="intake"){if(!window.BillyRampIntake?.blocksNavigation?.())showScreen("home");return;}
    if(resumedHQ&&(now==="review"||now==="upload")){resumedHQ=false;showScreen("uploaded");return;}
    if(now==="uploaded"&&window.BillyDocumentsIndex?.back?.())return;
    if(now==="financial"&&window.BillyFinancial?.back?.())return;
    // Never return to the obsolete source-panel editor or extraction form.
    if (now === "process" && window.BillyApp?.isBusy?.()) {
      announce("Document processing is in progress. Document check will open automatically.");
      return;
    }
    if (now === "edit" || now === "type") showScreen("new");
    else if (now === "process" || now === "review") showScreen("type");
    else if (now === "upload") showScreen("review");
    else showScreen("home");
  }

  function startSnapCamera() {
    if (!window.BillyAccounts?.active?.()) return;
    // The phone starts in camera; captures accumulate in a local QuickScan session.
    if (window.BillyQuickScan?.begin) window.BillyQuickScan.begin();
    else window.BillyScanner?.startCamera?.();
  }

  // Intentionally transient: a refresh or relaunch returns to the one-button home.
  function toggleRevealedFunctions() {
    const revealed = body.classList.toggle("billy-functions-revealed");
    $("simpleRevealFunctions").textContent = revealed ? "Hide functions" : "Reveal functions";
    $("simpleRevealFunctions").setAttribute("aria-expanded", String(revealed));
  }

  function chooseSnapFile() {
    if (!window.BillyAccounts?.active?.()) return;
    // Dismiss the camera first; image imports continue through the shared crop editor.
    window.BillyScanner?.close?.();
    $("filePicker").click();
  }

  function bind(id, fn) {
    const el = $(id);
    if (!el) throw Error("BillyDPI control missing: " + id);
    el.addEventListener("click", fn);
  }
  bind("simpleHomeButton", () => showScreen("home"));
  bind("simpleBack", goBack);
  bind("simpleNewDocument", () => showScreen("new"));
  bind("simpleQuickSnap", startSnapCamera);
  bind("simpleRevealFunctions", toggleRevealedFunctions);
  bind("snapStartCamera", startSnapCamera);
  bind("snapLaunchUpload", chooseSnapFile);
  bind("snapCameraUpload", chooseSnapFile);
  bind("simpleUploadedDocuments", () => showScreen("uploaded"));
  bind("billyHomeFinancial", () => showScreen("financial"));
  bind("simpleCapture", () => $("scanOpenCamera").click());
  bind("simpleAddFiles", () => $("filePicker").click());
  bind("simpleContinue", startAutomaticProcessing);
  $("simpleManualProfile").addEventListener("change",syncManualCategory);
  bind("simpleUseManualProfile", chooseManualProfile);
  bind("simpleReviewChangeProfile", () => {
    if(resumedBackground||window.BillyApp?.isBusy?.())return;
    if(reviewedProfile){
      $("simpleManualProfile").value=reviewedProfile.profile;
      $("simpleManualCategory").value=reviewedProfile.expense_category;
    }
    syncManualCategory();
    $("simpleTypeReason").textContent="Change the profile or category, then Billy will re-read this document.";
    showScreen("type");
  });
  bind("simpleChangeType", () => {
    if (window.BillyApp?.isBusy?.()) {
      announce("Document processing is in progress. Document check will open automatically.");
      return;
    }
    showScreen("type");
  });
  bind("simpleRetryVision", () => {
    if(window.BillyAccounts?.active?.()) window.BillyApp?.connectVision?.();
    updateProcess();
  });
  bind("simpleRunProcess", startProcessing);
  bind("simpleExportCsv", () => window.BillyReview?.exportCSV());
  bind("simpleExportJson", () => window.BillyReview?.exportJSON());
  bind("simpleReviewAgain", () => showScreen("review"));
  bind("simpleReviewToUpload", () => { if (approved) showScreen("upload"); });
  bind("simpleNewFromUpload", () => {
    // After saving feedback, start the next document with one tap on a phone.
    if (document.documentElement.dataset.billyMobile === "1" && window.BillyQuickScan?.begin) {
      showScreen("home");
      window.BillyQuickScan.begin();
      return;
    }
    showScreen("new");
  });
  if (document.documentElement.dataset.billyMobile === "1") {
    const label = $("simpleNewFromUpload").querySelector("span");
    if (label) label.textContent = "Scan another";
  }

  const addArea = $("simpleNew");
  addArea.addEventListener("dragover",event => {
    event.preventDefault();
    addArea.classList.add("simple-dragging");
  });
  addArea.addEventListener("dragleave",() => addArea.classList.remove("simple-dragging"));
  addArea.addEventListener("drop",event => {
    event.preventDefault();
    addArea.classList.remove("simple-dragging");
    const file = event.dataTransfer?.files?.[0];
    if (file) window.BillyApp?.acceptFile(file);
  });

  window.addEventListener("billy:document-loaded",event => {
    if (event.detail?.file) recordFile(event.detail.file,event.detail.resume===true);
  });
  window.addEventListener("billy:ocr-ready",event => {
    resumedHQ=event.detail?.hqIntake===true;
    reviewAvailable = true;
    reviewedType = selectedDocumentType();
    reviewedProfile = event.detail?.classification||null;
    if (activeFile) {
      const rec = sessionFiles.find(item => item.file === activeFile);
      if(rec&&(resumedHQ||resumedBackground))sessionFiles.splice(sessionFiles.indexOf(rec),1);
      else if(rec)rec.status = "Extracted · pending review";
    }
    $("simpleRunProcess").disabled = false;
    showScreen("review");
    // The child has reached its real review state; only now remove the
    // nested loading surface. Never reveal the generic loader in between.
    window.BillyNested?.finishHandoff?.();
  });
  window.addEventListener("billy:classification-needs-review",event => {
    showManualClassification(event.detail);
    window.BillyNested?.finishHandoff?.();
  });
  window.addEventListener("billy:process-complete",() => {
    if(body.dataset.billyScreen==="process"){
      updateProcess();
      // Stage 3 nesting can load the primary during the classifier request.
      // Start it only after that request has released the busy lock.
      maybeStartProcessing();
    }
    // Handles unsuccessful extraction as well as a manual classification
    // fallback. The handoff may be closed only once the request completes.
    window.BillyNested?.finishHandoff?.();
  });
  window.addEventListener("billy:engine-updated",() => {
    if (body.dataset.billyScreen !== "process") return;
    updateProcess();
    maybeStartProcessing();
  });
  window.addEventListener("billy:document-revised",() => {
    approved = false;
    reviewAvailable = false;
    reviewedType = null;
    reviewedProfile = null;
    const rec = sessionFiles.find(item => item.file === activeFile);
    if (rec) rec.status = "Not processed";
    if (body.dataset.billyScreen === "review" || body.dataset.billyScreen === "upload") showScreen("type");
  });
  // A financial link is a display family change, not a physical attachment.
  // Refresh canonical archive relationships without navigating away from the preview.
  window.addEventListener("billy:financial-links-changed",()=>{
    if(body.dataset.billyScreen==="uploaded")void renderUploaded(0,false,true);
  });
  window.addEventListener("billy:account-ready",event => {
    chooseGreeting(String(event.detail?.firstName || "").trim().slice(0,32));
    if (body.dataset.billyScreen === "process") updateProcess();
    if (body.dataset.billyScreen === "uploaded") void renderUploaded(0,false,true);
  });
  window.addEventListener("billy:document-approved",(event) => {
    const approvedFile=activeFile;
    const approvalId=event.detail?.approvalId;
    approved = true;
    const rec = sessionFiles.find(item => item.file === activeFile);
    if(rec&&approvalId)sessionFiles.splice(sessionFiles.indexOf(rec),1);
    else if(rec)rec.status = "Approved in pilot";
    showScreen("upload");
    if(event.detail?.originalArchive==="stored"){window.dispatchEvent(new CustomEvent("billy:original-archived",{detail:{recordId:approvalId}}));}
    else if(event.detail?.originalArchive==="pending"){void window.BillyHQ?.refresh?.();}
    else if(approvedFile&&approvalId)void window.BillyOriginals?.save(approvalId,approvedFile,reviewedProfile);
  });

  showScreen("home");
  if (window.BillyAccounts?.active?.()) {
    chooseGreeting(String(window.BillyAccounts.firstName?.() || "").trim().slice(0,32));
  }
  window.BillySimple = {showScreen, getState:() => ({
    screen:body.dataset.billyScreen, sessionFiles:sessionFiles.length, approved, documentType:selectedDocumentType(), classification:reviewedProfile
  })};
})();
