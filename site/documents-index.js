/* Billy Uploaded Documents 2.0: virtual views over existing records. No extra copies or AI calls. */
(() => {
  "use strict";
  const categories={fuel:"Fuel",handling:"Handling",taxi:"Taxi",public_transport:"Public Transport",city_tax:"City Tax",catering:"Catering",hotel:"Hotel",pax_gifts:"Pax Gifts",parking:"Parking",crew_expenses:"Crew Expenses",aircraft_supplies:"Aircraft Supplies",other:"Other"};

  // Small inline stroke icons; no emoji, images, third-party dependencies or user HTML.
  // All definitions use the same 24x24 outline and inherit their parent's text color.
  const servicePaths={
    Fuel:['path:M4 21V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15','path:M4 21h14','path:M7 8h6v5H7z','path:M16 9h2l2 3v7a2 2 0 0 0 4 0v-5','path:M20 12l-2-3','path:M6 17h8'],
    Handling:['path:M3 16h16l2-3','path:M5 16V9h12v7','path:M7 9V6h8v3','circle:7 19 1.5','circle:17 19 1.5'],
    'Public Transport':['path:M5 4h14v14H5z','path:M5 11h14M12 4v7','circle:8 15 1','circle:16 15 1','path:M8 18l-3 4M16 18l3 4'],
    Taxi:['path:M5 17H3v-6l2-5h14l2 5v6h-2','path:M5 17h14','path:M3 11h18','circle:7 15 1','circle:17 15 1','path:M6 6l1-3h10l1 3'],
    Catering:['path:M3 19h18','path:M5 17a7 7 0 0 1 14 0','path:M12 10V8','circle:12 7 1'],
    Hotel:['path:M3 21V4h18v17','path:M7 8h3v3H7z','path:M14 8h3v3h-3z','path:M10 21v-6h4v6','path:M1 21h22'],
    'City Tax':['path:M3 21h18','path:M5 21V7l7-4 7 4v14','path:M9 10h1m4 0h1M9 14h1m4 0h1','path:M10 21v-4h4v4'],
    Parking:['path:M5 3h14v18H5z','path:M10 17V7h3a3 3 0 0 1 0 6h-3'],
    'Crew Expenses':['circle:12 8 3','path:M5 21v-2a7 7 0 0 1 14 0v2','path:M4 3h16'],
    'Aircraft Supplies':['path:M3 7l9-4 9 4v10l-9 4-9-4z','path:M3 7l9 4 9-4M12 11v10'],
    'Pax Gifts':['path:M3 10h18v11H3z','path:M2 7h20v3H2z','path:M12 7v14','path:M12 7c-8 0-8-6-4-6 2 0 4 3 4 6z','path:M12 7c8 0 8-6 4-6-2 0-4 3-4 6z'],
    Other:['circle:5 12 1','circle:12 12 1','circle:19 12 1'],
    Payment:['path:M3 6h18v13H3z','path:M3 10h18M6 16h5'],
    Receipt:['path:M5 3h14v18l-3-2-4 2-4-2-3 2z','path:M8 8h8','path:M8 12h6','path:M8 16h4'],
    Unassigned:['circle:12 12 9','path:M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-.8.7-1.7 1.2-1.7 2.7','path:M12 17h.01']
  };
  function serviceIcon(category){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("width","17");svg.setAttribute("height","17");
    svg.setAttribute("fill","none");svg.setAttribute("stroke","currentColor");
    svg.setAttribute("stroke-width","1.75");svg.setAttribute("stroke-linecap","round");
    svg.setAttribute("stroke-linejoin","round");svg.setAttribute("aria-hidden","true");
    svg.classList.add("billy-service-icon");
    for(const entry of servicePaths[category]||servicePaths.Unassigned){
      const [kind,definition]=entry.split(":",2);
      const shape=document.createElementNS("http://www.w3.org/2000/svg",kind==="circle"?"circle":"path");
      if(kind==="circle"){
        const [cx,cy,rad]=definition.split(" ");shape.setAttribute("cx",cx);shape.setAttribute("cy",cy);shape.setAttribute("r",rad);
      }else shape.setAttribute("d",definition);
      svg.append(shape);
    }
    return svg;
  }
  const modes=["All","Aircraft","Services","Airports","Vendors","Flights"];
  const state={mode:"Home",aircraft:null,flightAircraft:"",query:"",descending:true,records:[],host:null,list:null,navigation:null,archiveStatus:"loading",loadedAt:null,opened:new Set(),monthOpened:new Map(),monthLimits:new Map(),familyOpened:new Set(),flightOptions:null,selecting:false,selected:new Set(),deleting:false,selectionMessage:"",reload:null};
  const el=(tag,cls,content)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(content!==undefined)n.textContent=content;return n;};
  const text=value=>typeof value==="string"?value.trim():"";
  const value=(data,...paths)=>{for(const p of paths){const v=data?.[p];if(text(v))return text(v);}return "";};
  const registration=raw=>{const s=text(raw).normalize("NFKC").replace(/[‐‑‒–-―]/g,"-").toUpperCase();const match=s.match(/^YR[-\s]?([A-Z0-9]{3})$/);return match?"YR-"+match[1]:s;};
  // Future Skylegs integration can provide review_metadata.flight_context:
  // {skylegs_flight_id,flight_number,flight_date,departure_icao,arrival_icao,aircraft_registration}.
  // Never link unrelated invoices by aircraft, airport, or upload date alone.
  const isoFlightDate=raw=>{
    const match=text(raw).match(/^(\d{4}-\d{2}-\d{2})(?:T.*)?$/);
    if(!match)return "";
    const stamp=Date.parse(match[1]+"T00:00:00Z");
    return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===match[1]?match[1]:"";
  };
  // Approved document dates are authoritative; ambiguous/unapproved dates use upload day.
  const archiveDay=stamp=>{
    if(!Number.isFinite(stamp))return "";
    const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Bucharest",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(stamp);
    const part=key=>parts.find(p=>p.type===key)?.value||"";
    return part("year")+"-"+part("month")+"-"+part("day");
  };
  const documentDate=record=>{
    if(record.state==="approved"&&record.reviewed_data){
      const d=record.reviewed_data,m=record.review_metadata||{};
      const override=isoFlightDate(m.organization_overrides?.document_date);if(override)return override;
      const normalized=m.normalization?.approved||{};
      const keys=record.document_type==="fuel_release"?["delivery_date"]:m.classification?.profile==="payment_slip"?["issue_date","payment_date"]:m.classification?.profile==="public_transport_ticket"?["issue_date","service_date","ticket_valid_from"]:["issue_date","service_date","receipt_date","delivery_date"];
      for(const key of keys){
        const field=normalized.fields?.[key];
        if(field&&!["ok","normalized","unchanged"].includes(field.status))continue;
        if(normalized.issues?.some(i=>i.field_path===key&&i.requires_review!==false))continue;
        const day=isoFlightDate(value(normalized.values,key)||value(d,key));
        if(day)return day;
      }
    }
    return "";
  };
  const archiveDate=record=>documentDate(record)||archiveDay(Date.parse(record.created_at||""));
  // A provisional date aids browsing only; it is not an approved accounting date.
  function pendingDate(record){
    if(record.state!=="extracted"||!record.extracted_data)return "";
    const d=record.extracted_data,m=record.review_metadata||{},n=m.normalization?.extracted||{};
    const profile=m.classification?.profile;
    const keys=record.document_type==="fuel_release"?["delivery_date"]:profile==="payment_slip"?["issue_date","payment_date"]:profile==="public_transport_ticket"?["issue_date","service_date","ticket_valid_from"]:["issue_date","service_date","receipt_date","delivery_date"];
    for(const key of keys){
      const field=n.fields?.[key];
      if(field&&!["ok","normalized","unchanged"].includes(field.status))continue;
      if(n.issues?.some(i=>i.field_path===key&&i.requires_review!==false))continue;
      const day=isoFlightDate(value(n.values,key)||value(d,key));
      if(day)return day;
    }
    return "";
  }
  function timelineDate(record){return documentDate(record)||pendingDate(record)||archiveDate(record);}
  function dateLabel(record){
    const day=timelineDate(record);
    const prefix=documentDate(record)?"":pendingDate(record)?"Extracted date (unverified) · ":"Uploaded ";
    return day?prefix+new Date(day+"T00:00:00Z").toLocaleDateString(undefined,{timeZone:"UTC"}):"Date unknown";
  }
  function recordStatus(record){return record.state==="approved"?"Approved":record.state==="extracted"?"Awaiting approval":record.state==="rejected"?"Rejected":"Not approved";}
  function ledgerCounts(rows){
    const records=[...new Map(rows.filter(r=>r?.id).map(r=>[r.id,r])).values()];
    return {total:records.length,approved:records.filter(r=>r.state==="approved").length,extracted:records.filter(r=>r.state==="extracted").length,other:records.filter(r=>!["approved","extracted"].includes(r.state)).length};
  }
  const monthKey=day=>day?day.slice(0,7):"__undated__";
  function groupMonths(families,descending=true){
    const groups=new Map();
    for(const family of families){
      const key=monthKey(family.root.__billyDocument.archiveDate);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(family);
    }
    return [...groups.entries()].sort(([a],[b])=>a===b?0:a==="__undated__"?1:b==="__undated__"?-1:
      descending?b.localeCompare(a):a.localeCompare(b)).map(([key,items])=>({
        key,items:items.slice().sort((a,b)=>{
          const first=a.root.__billyDocument,second=b.root.__billyDocument;
          const byDay=(first.archiveDate||"").localeCompare(second.archiveDate||"")||first.date-second.date;
          return descending?-byDay:byDay;
        }),
        count:items.reduce((sum,f)=>sum+1+f.children.length,0)
      }));
  }
  const monthLabel=key=>key==="__undated__"?"Unknown date":
    new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(key+"-01T00:00:00Z"));
  const airportCatalog=()=>globalThis.BillyAirportIntelligence;
  const cleanAirportName=raw=>airportCatalog()?.sanitizeName?.(raw)??String(raw??"").replace(/[\u2013\u2014]/g,"-");
  const routeCode=raw=>{
    const a=airportCatalog()?.resolve(raw);
    return a?.status==="resolved"?(a.airport.icao||a.airport.iata||a.airport.key):cleanAirportName(raw).toUpperCase();
  };
  const flightContext=(record,d,m,norm,aircraft)=>{
    const ctx=m.flight_context||record.flight_context||{};
    if(record.state==="approved"&&ctx.source==="hq_confirmed_operational_inference"&&["mission","turnaround","leg"].includes(ctx.scope)){
      const mission=Array.isArray(ctx.mission_numbers)?ctx.mission_numbers.join(" / "):"";
      const route=Array.isArray(ctx.route)?ctx.route.map(l=>[l.from,l.to].filter(Boolean).join(" → ")).join(" / "):"";
      const key=ctx.scope==="leg"&&text(ctx.flight_id)?"id:"+ctx.flight_id:
        ctx.scope==="mission"&&text(ctx.mission_number)?"mission:"+ctx.mission_number+"|"+aircraft:
        ctx.scope==="turnaround"&&Array.isArray(ctx.leg_ids)&&ctx.leg_ids.length===2?"turnaround:"+ctx.leg_ids.join("|"):"";
      if(key)return {key,referenceKey:"",number:text(ctx.flight_number),date:isoFlightDate(ctx.service_date),
        from:text(ctx.departure_icao),to:text(ctx.arrival_icao),aircraft,scope:ctx.scope,mission,route};
    }
    const linked=m.flight_link||{};
    const flightId=text(ctx.skylegs_flight_id)||text(ctx.flight_id)||
      text(linked.skylegs_flight_id)||text(linked.flight_id);
    const rawNumber=text(ctx.flight_number)||text(linked.flight_number)||value(norm,"flight_number")||value(d,"flight_number");
    // A callsign is a browsing reference, not a confirmed link. Reject obvious
    // aircraft registrations and placeholder strings; preserve the actual designator.
    const normalizedNumber=text(rawNumber).normalize("NFKC").toUpperCase().replace(/\s+/g,"");
    const number=/^[A-Z0-9]{2,12}$/.test(normalizedNumber)&&/[0-9]/.test(normalizedNumber)&&!/^YR[A-Z0-9]{3}$/.test(normalizedNumber)?normalizedNumber:"";
    const date=isoFlightDate(text(ctx.flight_date)||text(ctx.departure_date)||
      value(norm,"flight_date","departure_date")||value(d,"flight_date","departure_date"));
    const from=routeCode(text(ctx.departure_icao)||value(norm,"departure_icao","origin_icao")||
      value(d,"departure_icao","origin_icao"));
    const to=routeCode(text(ctx.arrival_icao)||value(norm,"arrival_icao","destination_icao")||
      value(d,"arrival_icao","destination_icao"));
    // A flight number is recurring; a document date is not a flight date.
    // Until an explicit linked ID is present, require a real flight date
    // and registration to avoid grouping separate legs into one flight.
    const key=flightId?"id:"+flightId:
      number&&date&&aircraft!=="Unassigned"?"observed:"+number.toUpperCase()+"|"+date+"|"+aircraft:"";
    const referenceKey=number?"number:"+number:"";
    return {key,referenceKey,number,date,from,to,aircraft};
  };
  // Archive titles are a deterministic presentation of reviewed data. Never
  // spend an AI call or manufacture an airport/vendor/flight to name a record.
  function estimateTitle(record){
    const d=record.reviewed_data||record.extracted_data||{};
    const profile=record.review_metadata?.classification?.profile;
    const disclaimer=text(d.fiscal_disclaimer);
    if(profile!=="generic_document"||! /\bestimate\b/i.test(disclaimer)||! /\b(?:cannot|can not|must not|is not|does not constitute|should not)\b.{0,60}\b(?:final|fiscal|tax)?\s*invoice\b/i.test(disclaimer))return "";
    const type=/\bairport charges?\b/i.test(disclaimer)?"Airport Charge Estimate":"Estimate";
    return [type,text(d.service_reference)].filter(Boolean).join(" · ");
  }
  function attachedPayment(record){
    return Boolean(record.parent_document_id||record.financial_parent_id||record.financial_group_parent_id);
  }
  function awaitingInvoice(record){
    return record.state==="approved"&&record.payment_matching_state==="unmatched"&&
      record.review_metadata?.classification?.profile==="payment_slip"&&record.review_metadata?.financial_treatment?.kind!=="standalone_expense"&&!attachedPayment(record)&&!record.is_duplicate;
  }
  function collectionLabel(record){
    if(record?.state!=="approved"||record.is_duplicate||record.parent_document_id)return "";
    const state=record.invoice_collection_state;
    if(state==="to_request")return "Invoice to request";
    if(state==="requested")return "Invoice requested";
    // HQ explicitly waived invoice collection. Keep matching state intact, but do not show a collection warning.
    if(state==="not_required")return "";
    if(awaitingInvoice(record))return state==="received"?"Payment needs matching":"Awaiting invoice";
    if(state!=="unassessed"||record.supporting_parent_id)return "";
    const role=record.fiscal_assessment?.role;
    if(role==="delivery_evidence"||role==="non_final")return "Awaiting invoice";
    if(record.fiscal_assessment?.needs_verification)return "Invoice verification needed";
    return "";
  }
  function paymentService(record,service){
    return record.state==="approved"&&!attachedPayment(record)&&!["Unassigned","Other"].includes(service)&&
      Object.values(categories).includes(service)?service:"";
  }
  function archiveIcon(record,service){
    const profile=record.review_metadata?.classification?.profile;
    return ["payment_slip","pos_receipt"].includes(profile)?paymentService(record,service)||"Payment":
      profile==="public_transport_ticket"?"Public Transport":service;
  }
  function contextualTitle(record,{d,m,profile,typeLabel,vendor,identity,flight,service}){
    const tidy=raw=>text(raw).replace(/\s+/g," ").slice(0,120);
    const estimate=estimateTitle(record);
    if(estimate)return estimate;
    const name=tidy(vendor);
    const airport=identity?.icao||identity?.iata||"";
    if(profile==="payment_slip"||profile==="pos_receipt"){
      const last4=/^\d{4}$/.test(d.card_last4||"")&&
        ["ai_source_evidence","operator_confirmed"].includes(m.card_intelligence?.last4_status)?d.card_last4:"";
      const attached=attachedPayment(record);
      const category=paymentService(record,service);
      // A printed merchant may identify a slip without claiming a registered vendor alias.
      const merchant=name||tidy(value(d,"supplier_name","property_name","operator_name"));
      const label=m.financial_treatment?.kind==="standalone_expense"?[merchant,category||"Standalone expense"].filter(Boolean).join(" · "):attached?"Payment":category?[merchant,category+" Payment"].filter(Boolean).join(" · "):name?name+" · Payment":"Payment Slip";
      return [label,last4?"•••• "+last4:""].filter(Boolean).join(" · ");
    }
    const brand=tidy(d.commercial_brand);
    if(profile==="public_transport_ticket")return [name||"Public Transport",tidy(d.route_from),tidy(d.route_to)].filter(Boolean).join(" · ");
    if(profile==="taxi_receipt"&&brand&&!m.organization_overrides?.vendor)return [brand,"Taxi",airport].filter(Boolean).join(" · ");
    const aviation=["fuel_release","fuel_invoice","handling_invoice","aircraft_supplies_invoice","catering_bill"].includes(profile)||record.document_type==="fuel_release";
    const deliveryProvider=profile==="fuel_release"&&!m.organization_overrides?.vendor?tidy(d.fuel_service_operator||d.delivery_document_issuer):"";
    if(aviation&&airport)return [deliveryProvider||name||typeLabel,airport].join(" · ");
    if(deliveryProvider)return deliveryProvider;
    if(name)return name;
    if(profile==="generic_document")return [typeLabel,tidy(value(d,"service_reference","invoice_number")),tidy(value(d,"supplier_name","property_name","operator_name"))].filter(Boolean).join(" · ");
    if(aviation&&flight.number&&/^MYJ\s*\d{1,5}$/i.test(flight.number))return typeLabel+" · "+flight.number.replace(/\s+/g,"").toUpperCase();
    const reference=tidy(value(d,"release_number","invoice_number"));
    return reference?typeLabel+" · "+reference:typeLabel;
  }
  const info=record=>{
    const d=record.reviewed_data||record.extracted_data||{};
    const m=record.review_metadata||{};
    const classification=m.classification||{};
    const norm=m.normalization?.approved?.values||m.normalization?.extracted?.values||{};
    const overrides=m.organization_overrides||{};
    const aircraft=registration(text(overrides.aircraft)||value(norm,"aircraft_registration")||value(d,"aircraft_registration")||text(m.flight_context?.aircraft_registration));
    const category=(text(overrides.service)||text(classification.expense_category)).toLowerCase();
    const profile=text(classification.profile);
    const confirmed=record.state==="approved"&&m.flight_context?.source==="hq_confirmed_operational_inference"?m.flight_context:null;
    const airport=text(overrides.airport)||value(norm,"airport_icao")||value(d,"airport_icao","airport")||text(confirmed?.airport_icao);
    const result=record.airport_resolution;
    const local=airportCatalog()?.record(record);
    const rawIdentity=result?.status==="resolved"?(result.airport||airportCatalog()?.resolve(result.key||result.icao)?.airport):result?null:local?.airport||(local?.status==="missing"?airportCatalog()?.resolve(confirmed?.airport_icao)?.airport:null);
    const identity=rawIdentity?{...rawIdentity,name:cleanAirportName(rawIdentity.name)}:null;
    const airportStatus=result?.status||local?.status||"";
    const airportKey=identity?.key||(airportStatus==="conflict"||airportStatus==="ambiguous"||airportStatus==="needs_review"?"Airport needs review":cleanAirportName(airport).toUpperCase()||"Unassigned");
    const readVendor=value(d,"supplier_name","property_name","operator_name");
    const vendor=text(overrides.vendor)||
      (record.organization_missing_fields?.includes("vendor")?"":readVendor);
    const service=categories[category]||(!category&&profile==="fuel_release"?"Fuel":"Unassigned");
    const typeLabel=profile?profile.replaceAll("_"," ").replace(/\b\w/g,x=>x.toUpperCase()):(record.document_type==="fuel_release"?"Fuel Release":"Invoice");
    const date=Date.parse(record.created_at||"");
    const amount=typeof norm.grand_total==="number"&&Number.isFinite(norm.grand_total)?String(norm.grand_total):value(norm,"grand_total")||value(d,"grand_total");
    const currency=value(norm,"currency")||value(d,"currency");
    const flight=flightContext(record,d,m,norm,aircraft||"Unassigned");
    const title=contextualTitle(record,{d,m,profile,typeLabel,vendor,identity,flight,service});
    const search=[typeLabel,service,value(d,"ticket_reference"),value(d,"invoice_number","release_number","flight_number"),value(d,"service_reference"),value(d,"flight_reference"),value(d,"delivery_station_code"),value(d,"fuel_service_operator"),value(d,"delivery_document_issuer"),
      value(d,"supplier_tax_id","booking_reference"),value(d,"service_date","issue_date","delivery_date"),
      flight.number,confirmed?.flight_numbers?.join(" "),flight.date,flight.from,flight.to,flight.mission,flight.route,readVendor,value(d,"commercial_brand"),value(d,"invoice_issuer"),value(d,"pickup_city"),value(d,"dropoff_city"),airport,value(d,"airport"),value(d,"airport_icao"),
      identity?.icao,identity?.iata,identity?.name,identity?.country].join(" ");
    return {aircraft:aircraft||"Unassigned",service,airport:airportKey,airportIdentity:identity||null,
      vendor:vendor||"Unassigned",title,typeLabel,icon:archiveIcon(record,service),date:Number.isFinite(date)?date:0,archiveDate:timelineDate(record),
      amount:amount?(amount+" "+currency).trim():"",status:recordStatus(record),search,flight};
  };
  function selectionKey(node){return node.__billyRecordId||node;}
  function selectionCandidates(){
    return state.records.filter(n=>state.selected.has(selectionKey(n))&&n.__billyDeleteAction);
  }
  function updateSelection(){
    const active=state.selecting;
    if(state.list)state.list.dataset.selecting=String(active);
    for(const node of state.records){
      const check=node.__billySelectionCheck;if(!check)continue;
      check.hidden=!active;check.disabled=state.deleting||!node.__billyDeleteAction;
      check.checked=state.selected.has(selectionKey(node));
      node.classList.toggle("billy-archive-selected",active&&check.checked);
    }
    const bar=state.host?.querySelector(".billy-selection-bar");
    const toggle=state.host?.querySelector(".billy-selection-toggle");
    if(toggle){toggle.textContent=active?"Cancel":"Select";toggle.disabled=state.deleting;toggle.setAttribute("aria-pressed",String(active));}
    if(bar){
      bar.hidden=!active;
      const count=selectionCandidates().length;
      bar.querySelector(".billy-selection-count").textContent=count+" selected";
      const remove=bar.querySelector(".billy-selection-remove");
      remove.disabled=state.deleting||!count;
      remove.textContent=state.deleting?"Deleting…":"Delete selected";
      bar.querySelector(".billy-selection-note").textContent=state.selectionMessage||
        (state.records.some(n=>n.__billySelectionBlocked==="Protected HQ intake record")?"HQ intake records are protected from deletion.":"Select individual documents.");
    }
  }
  function clearSelection(){state.selecting=false;state.selected.clear();state.selectionMessage="";}
  function toggleSelection(node){
    if(!state.selecting||state.deleting||!node.__billyDeleteAction)return;
    const key=selectionKey(node);
    if(state.selected.has(key))state.selected.delete(key);else state.selected.add(key);
    state.selectionMessage="";updateSelection();
  }
  function bindSelection(node,button){
    if(!button||node.__billySelectionCheck)return;
    const check=el("input","billy-selection-check");
    check.type="checkbox";check.hidden=true;
    check.setAttribute("aria-label","Select "+(node.__billyDocument?.title||"document"));
    if(!node.__billyDeleteAction)check.title=node.__billySelectionBlocked||"Deletion unavailable";
    check.disabled=!node.__billyDeleteAction;
    check.addEventListener("change",()=>toggleSelection(node));
    // Capture before the existing preview/open-file handler; browsing remains unchanged.
    button.addEventListener("click",event=>{
      if(!state.selecting)return;
      event.preventDefault();event.stopImmediatePropagation();
      toggleSelection(node);
    },true);
    node.prepend(check);node.__billySelectionCheck=check;
  }
  async function deleteSelected(){
    if(!state.selecting||state.deleting)return;
    const chosen=selectionCandidates();
    if(!chosen.length)return;
    // Children first. The server still enforces ownership, protected intake
    // and existing physical-parent constraints. No group header is deletable.
    const byId=new Map(chosen.filter(n=>n.__billyRecordId).map(n=>[n.__billyRecordId,n]));
    const depth=n=>{let count=0,p=n.__billyRecord?.parent_document_id;const seen=new Set();
      while(p&&byId.has(p)&&!seen.has(p)){seen.add(p);count++;p=byId.get(p).__billyRecord?.parent_document_id;}return count;};
    chosen.sort((a,b)=>depth(b)-depth(a));
    const cloud=chosen.filter(n=>n.__billyDeleteAction.kind==="cloud").length;
    const message="Delete "+chosen.length+" selected document"+(chosen.length===1?"":"s")+"?\n\n"+
      chosen.map(n=>n.__billyDeleteAction.label).join("\n")+"\n\n"+
      (cloud?"Cloud deletion is permanent and cannot be undone. ":"")+
      (cloud<chosen.length?"Session entries will be removed; original device files are not deleted.":"");
    if(!window.confirm(message))return;
    state.deleting=true;updateSelection();
    const failures=[];let deleted=0;
    for(const node of chosen){
      try{await node.__billyDeleteAction.run();deleted++;}
      catch(error){failures.push(node.__billyDeleteAction.label+": "+(error.message||"Deletion failed"));}
    }
    state.deleting=false;clearSelection();
    const result=deleted+" removed"+(failures.length?"; "+failures.length+" failed: "+failures.join(" · "):".");
    try{if(state.reload)await state.reload();}catch{/* The completed actions remain authoritative. */}
    state.selectionMessage=result;
    const notice=state.host?.querySelector(".billy-selection-result");
    if(notice){notice.textContent=result;notice.hidden=false;}
    updateSelection();
  }
  function applyCollectionLabel(button,record){
    const collection=collectionLabel(record);
    const existing=button?.querySelector(".billy-doc-payment-copy");
    const name=button?.querySelector(".simple-document-name");
    if(existing){
      if(collection){
        const warning=existing.querySelector(".billy-doc-payment-warning");
        if(warning)warning.textContent=collection;
      }else if(name)existing.replaceWith(name);
    }else if(collection&&name){
      const copy=el("span","billy-doc-payment-copy");
      name.replaceWith(copy);
      copy.append(name,el("span","billy-doc-payment-warning",collection));
    }
  }
  function refreshCollection(id,collectionState){
    let changed=false;
    for(const row of state.records){
      if(row.__billyRecordId!==id||!row.__billyRecord)continue;
      row.__billyRecord.invoice_collection_state=collectionState;
      const button=row.matches("button")?row:row.querySelector(".simple-document-item");
      applyCollectionLabel(button,row.__billyRecord);changed=true;
    }
    if(changed)refresh();
  }
  function tag(node,record){
    node.dataset.docEntry="1";node.__billyDocument=info(record);
    const button=node.matches("button")?node:node.querySelector(".simple-document-item");
    node.__billyRecord=record;
    node.__billyRecordId=record.id||null;
    node.__billyParentId=record.parent_document_id||record.financial_parent_id||null;
    if(!node.__billyParentId)node.__billyParentId=record.financial_group_parent_id||record.supporting_parent_id||null;
    const profile=record.review_metadata?.classification?.profile;
    const icon=node.__billyDocument.icon;
    if(button)button.prepend(serviceIcon(icon));
    applyCollectionLabel(button,record);
    bindSelection(node,button);
    if(profile==="public_transport_ticket"&&record.state==="approved"){
      const norm=record.review_metadata?.normalization?.approved;
      const validity=isoFlightDate(value(norm?.values,"ticket_valid_from"));
      if(validity&&archiveDate(record)===validity&&!value(norm?.values,"issue_date","service_date")&&!value(record.reviewed_data,"issue_date","service_date")){
        const status=button?.querySelector(".simple-document-status");
        if(status)status.textContent="Approved · Valid from "+new Date(validity+"T00:00:00Z").toLocaleDateString(undefined,{timeZone:"UTC"});
      }
    }
  }
  function session(node,item){node.dataset.docEntry="1";node.__billyDocument={aircraft:"Unassigned",service:"Unassigned",airport:"Unassigned",vendor:"Unassigned",title:item.file.name,date:Date.now(),archiveDate:archiveDay(Date.now()),status:"Session",amount:"",flight:{key:"",number:"",date:"",from:"",to:"",aircraft:"Unassigned"}};bindSelection(node,node.querySelector(".simple-document-item"));}
  function label(record){return info(record).title;}
  function install(list){
    state.list=list;
    if(state.host?.isConnected)return;
    const host=el("div","billy-doc-toolbar");
    const intro=document.getElementById("simpleDocumentsIntro");
    const heading=list.parentElement?.querySelector(".simple-heading");
    if(intro&&heading){
      const help=el("button","billy-doc-info","i");
      help.type="button";help.title="About this archive";help.setAttribute("aria-label","About this archive");
      help.setAttribute("aria-expanded","false");
      help.addEventListener("click",()=>{intro.hidden=!intro.hidden;help.setAttribute("aria-expanded",String(!intro.hidden));});
      heading.append(help);intro.hidden=true;intro.classList.add("billy-doc-help");
    }
    const tabs=el("div","billy-doc-tabs");tabs.setAttribute("role","group");tabs.setAttribute("aria-label","Group documents");
    modes.forEach(mode=>{
      const b=el("button","billy-doc-tab",mode);b.type="button";b.dataset.mode=mode;b.setAttribute("aria-pressed",String(mode===state.mode));
      b.addEventListener("click",()=>navigate(mode));tabs.append(b);
    });
    const tools=el("div","billy-doc-tools");
    const search=el("input","billy-doc-search");search.type="search";search.placeholder="Search documents…";search.setAttribute("aria-label","Search documents");search.value=state.query;
    search.addEventListener("input",()=>{if(state.deleting)return;state.selected.clear();state.query=search.value;refresh();});
    const sort=el("button","billy-doc-sort","↓");sort.type="button";sort.title="Newest first";sort.setAttribute("aria-label","Toggle date sorting");
    sort.addEventListener("click",()=>{state.descending=!state.descending;refresh();});
    const flightAircraft=el("select","billy-doc-flight-aircraft");
    flightAircraft.setAttribute("aria-label","Filter flights by aircraft");
    flightAircraft.hidden=true;
    flightAircraft.addEventListener("change",()=>{state.flightAircraft=flightAircraft.value;refresh();});
    const select=el("button","billy-selection-toggle","Select");select.type="button";select.setAttribute("aria-pressed","false");
    select.addEventListener("click",()=>{if(state.deleting)return;if(state.selecting)clearSelection();else state.selecting=true;updateSelection();});
    const bar=el("div","billy-selection-bar");bar.hidden=true;
    const count=el("span","billy-selection-count","0 selected");
    const remove=el("button","billy-selection-remove","Delete selected");remove.type="button";remove.disabled=true;
    remove.addEventListener("click",deleteSelected);
    const note=el("span","billy-selection-note");bar.append(count,remove,note);
    const result=el("p","billy-selection-result");result.hidden=true;result.setAttribute("role","status");
    tools.append(search,flightAircraft,sort,select);host.append(tabs,tools,bar,result);list.before(host);state.host=host;
    window.BillyDocumentsHub?.mount(list,host);
  }
  // Build family units before applying any category filter or search: a child
  // must never be reclassified as a standalone airport/vendor/expense record.
  function groupFamilies(entries){
    const byId=new Map(entries.filter(node=>node.__billyRecordId)
      .map(node=>[node.__billyRecordId,node]));
    const families=new Map();
    const seenIds=new Set();
    for(const node of entries){
      // A refresh can briefly contain stale and freshly fetched DOM nodes for
      // the same record. Prefer the latest node and never render an ID twice.
      const recordId=node.__billyRecordId;
      if(recordId&&(seenIds.has(recordId)||byId.get(recordId)!==node))continue;
      if(recordId)seenIds.add(recordId);
      const parentId=node.__billyParentId;
      const parent=parentId?byId.get(parentId):null;
      const root=parent||node;
      const id=root.__billyRecordId||root;
      if(!families.has(id))families.set(id,{root,children:[],missingParent:false});
      if(parent)families.get(id).children.push(node);
      else if(parentId)families.get(id).missingParent=true;
    }
    return [...families.values()];
  }
  function decorateDuplicate(card,root){
    const record=root.__billyRecord;
    if(!record?.is_duplicate||!record.duplicate_of||record.parent_document_id)return card;
    const wrap=el("div","billy-duplicate-wrap");
    wrap.dataset.duplicateOf=record.duplicate_of;
    const badge=el("span","billy-duplicate-hint");
    badge.setAttribute("aria-label","Duplicate document");
    badge.title="Duplicate. Open this document to view the original.";
    const piggy=document.createElement("img");
    piggy.className="billy-duplicate-piggy";
    piggy.src="./piggybank-mark.svg";
    piggy.width=34;piggy.height=34;piggy.alt="";
    piggy.setAttribute("aria-hidden","true");
    const speech=el("span","billy-duplicate-speech","Duplicate");
    badge.append(piggy,speech);
    wrap.append(card,badge);
    return wrap;
  }
  // A virtual archive group has no record ID or deletion action of its own.
  // All original records remain individually accessible with their own actions.
  function familySummary(family){
    const {root,children,missingParent}=family;
    const record=root.__billyRecord||{},info=root.__billyDocument||{};
    const shared=record.shared_payment_group;
    const members=[root,...children];
    const isShared=Boolean(shared&&children.length===shared.expense_count);
    const count=members.length;
    return {title:missingParent?"Related document · parent unavailable":info.title||"Related documents",
      subtitle:isShared?shared.expense_count+" tickets · 1 shared payment":count+" related document"+(count===1?"":"s"),
      service:info.service||"Unassigned",isShared};
  }
  function familyMemberLabel(node,root,shared){
    const record=node.__billyRecord||{},info=node.__billyDocument||{},d=record.reviewed_data||record.extracted_data||{};
    const profile=record.review_metadata?.classification?.profile;
    if(profile==="payment_slip"||profile==="pos_receipt")return info.title||"Payment slip";
    const reference=profile==="public_transport_ticket"?value(d,"ticket_reference"):value(d,"release_number","invoice_number","receipt_number");
    if(shared&&profile==="public_transport_ticket")return ["Ticket",reference].filter(Boolean).join(" · ");
    if(node===root)return [info.typeLabel||"Document",reference].filter(Boolean).join(" · ");
    return info.title||info.typeLabel||"Document";
  }
  function familyCard(family){
    const {root,children,missingParent}=family;
    if(!children.length&&!missingParent){
      const name=root.querySelector?.(".simple-document-name");
      if(name&&root.__billyDocument?.title)name.textContent=root.__billyDocument.title;
      return decorateDuplicate(root,root);
    }
    const summary=familySummary(family),key=root.__billyRecordId;
    const shell=el("section","billy-doc-family billy-doc-family-group");
    shell.setAttribute("aria-label",summary.isShared?"Shared payment group":"Related documents");
    const header=el("button","billy-family-header");header.type="button";
    const copy=el("span","billy-family-copy");
    copy.append(el("span","billy-family-title",summary.title),el("span","billy-family-meta",summary.subtitle));
    if(root.__billyRecord)copy.append(el("span","billy-family-meta",recordStatus(root.__billyRecord)+" · "+dateLabel(root.__billyRecord)));
    const collection=collectionLabel(root.__billyRecord);
    if(collection)copy.append(el("span","billy-doc-payment-warning",collection));
    header.append(serviceIcon(summary.service),copy);
    const chevron=el("span","billy-family-chevron","›");chevron.setAttribute("aria-hidden","true");header.append(chevron);
    const nested=el("div","billy-doc-family-children billy-family-members");
    const members=[root,...children].sort((a,b)=>{
      const isPayment=n=>["payment_slip","pos_receipt"].includes(n.__billyRecord?.review_metadata?.classification?.profile);
      if(summary.isShared)return Number(isPayment(a))-Number(isPayment(b))||familyMemberLabel(a,root,true).localeCompare(familyMemberLabel(b,root,true));
      return Number(a!==root)-Number(b!==root);
    });
    for(const child of members){
      const line=el("div","billy-doc-family-child");
      const name=child.querySelector?.(".simple-document-name");
      if(name)name.textContent=familyMemberLabel(child,root,summary.isShared);
      line.append(child);nested.append(line);
    }
    const setExpanded=open=>{
      nested.hidden=!open;
      header.setAttribute("aria-expanded",String(open));
      if(key){if(open)state.familyOpened.add(key);else state.familyOpened.delete(key);}
    };
    setExpanded(Boolean(state.query.trim())||state.familyOpened.has(key));
    header.addEventListener("click",()=>setExpanded(nested.hidden));
    shell.append(header,nested);
    return decorateDuplicate(shell,root);
  }
  const MONTH_PAGE_SIZE=30;
  function monthSections(container,families,scope){
    const current=monthKey(archiveDay(Date.now()));
    for(const group of groupMonths(families,state.descending)){
      const id=scope+"|"+group.key,searching=Boolean(state.query.trim());
      const expanded=searching|| (state.monthOpened.has(id)?state.monthOpened.get(id):group.key===current);
      const section=el("section","billy-doc-group billy-doc-month");
      const header=el("button","billy-doc-group-title");header.type="button";
      header.setAttribute("aria-expanded",String(expanded));
      const count=el("span","billy-doc-count",String(group.count)+(state.archiveStatus!=="complete"?" loaded":""));
      count.title=group.count+" document record"+(group.count===1?"":"s")+", including attachments";
      header.append(el("span","",monthLabel(group.key)),count,el("span","billy-doc-chevron","›"));
      const content=el("div","billy-doc-group-content");content.hidden=!expanded;
      const renderItems=()=>{
        content.replaceChildren();
        const limit=searching?MONTH_PAGE_SIZE:state.monthLimits.get(id)||MONTH_PAGE_SIZE;
        const visible=Math.min(group.items.length,state.monthLimits.get(id)||limit);
        group.items.slice(0,visible).forEach(f=>content.append(familyCard(f)));
        if(visible<group.items.length){
          const more=el("button","simple-secondary-action","Show "+Math.min(MONTH_PAGE_SIZE,group.items.length-visible)+" more");
          more.type="button";
          more.addEventListener("click",()=>{state.monthLimits.set(id,visible+MONTH_PAGE_SIZE);renderItems();});
          content.append(more);
        }
      };
      if(expanded)renderItems();
      header.addEventListener("click",()=>{
        const open=content.hidden;
        state.monthOpened.set(id,open);content.hidden=!open;
        header.setAttribute("aria-expanded",String(open));
        if(open)renderItems();else content.replaceChildren();
      });
      section.append(header,content);container.append(section);
    }
  }
  function refresh(){
    const list=state.list;if(!list||!list.isConnected)return;
    updateSelection();
    const tabs=state.host.querySelectorAll("[data-mode]");
    tabs.forEach(t=>t.setAttribute("aria-pressed",String(t.dataset.mode===state.mode)));
    const sort=state.host.querySelector(".billy-doc-sort");sort.textContent=state.descending?"↓":"↑";sort.title=state.descending?"Newest first":"Oldest first";
    const families=groupFamilies(state.records);
    const flightSelect=state.host.querySelector(".billy-doc-flight-aircraft");
    if(flightSelect){
      flightSelect.hidden=state.mode!=="Flights";
      const options=["",...[...new Set(families.map(f=>f.root.__billyDocument?.aircraft||"Unassigned"))].sort((a,b)=>
        a==="Unassigned"?1:b==="Unassigned"?-1:a.localeCompare(b))];
      const signature=options.join("|");
      if(signature!==state.flightOptions){
        flightSelect.replaceChildren();
        for(const value of options){
          const option=el("option","",value||"All aircraft");
          option.value=value;flightSelect.append(option);
        }
        state.flightOptions=signature;
      }
      flightSelect.value=state.flightAircraft;
    }
    if(state.mode==="Attention"){
      list.replaceChildren();
      window.BillyDocumentsHub?.render(state,navigate);
      return;
    }
    const foldSearch=v=>String(v??"").normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase();
    const needle=foldSearch(state.query.trim());
    const searchedAirport=airportCatalog()?.resolve(state.query.trim())?.airport;
    const searchInput=state.host.querySelector(".billy-doc-search");
    if(searchInput)searchInput.placeholder=state.archiveStatus!=="complete"?"Search loaded documents…":"Search documents…";
    const filtered=families.filter(family=>{
      const nodes=[family.root,...family.children];
      if(!needle)return true;
      return nodes.some(node=>{
        const d=node.__billyDocument;if(!d)return false;
        if(searchedAirport&&d.airportIdentity?.id===searchedAirport.id)return true;
        return foldSearch([d.title,d.aircraft,d.service,d.airport,d.vendor,d.amount,d.status,d.search,d.archiveDate,monthLabel(monthKey(d.archiveDate))].join(" ")).includes(needle);
      });
    }).sort((a,b)=>state.descending?
      b.root.__billyDocument.date-a.root.__billyDocument.date:
      a.root.__billyDocument.date-b.root.__billyDocument.date);
    const knownAircraft=new Set(window.BillyDocumentsHub?.fleet?.map(a=>a.registration)||[]);
    const matching=state.mode==="Aircraft"&&state.aircraft
      ?filtered.filter(family=>{
        const aircraft=family.root.__billyDocument.aircraft;
        return state.aircraft==="Unassigned"?!knownAircraft.has(aircraft):aircraft===state.aircraft;
      }):state.mode==="Flights"&&state.flightAircraft
        ?filtered.filter(family=>family.root.__billyDocument.aircraft===state.flightAircraft):filtered;
    const groupKey=state.mode==="Aircraft"&&state.aircraft?"service":
      {Services:"service",Airports:"airport",Vendors:"vendor",Flights:"flight"}[state.mode];
    const fragment=document.createDocumentFragment();
    if(groupKey){
      const groups=new Map();
      matching.forEach(family=>{
        // Category is defined by the parent, never by its payment evidence.
        const key=groupKey==="flight"?(family.root.__billyDocument.flight?.key||family.root.__billyDocument.flight?.referenceKey||"__unlinked__"):
          (family.root.__billyDocument[groupKey]||"Unassigned");
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(family);
      });
      [...groups.keys()].sort((a,b)=>{
        if(a==="__unlinked__"||a==="Unassigned")return 1;
        if(b==="__unlinked__"||b==="Unassigned")return -1;
        if(groupKey==="flight"){
          const dateA=groups.get(a)[0].root.__billyDocument.flight?.date||"";
          const dateB=groups.get(b)[0].root.__billyDocument.flight?.date||"";
          return dateB.localeCompare(dateA)||a.localeCompare(b);
        }
        return a.localeCompare(b);
      }).forEach(key=>{
        const section=el("section","billy-doc-group");
        const groupId=groupKey+":"+key,expanded=Boolean(needle)||state.opened.has(groupId);
        const header=el("button","billy-doc-group-title");header.type="button";header.setAttribute("aria-expanded",String(expanded));
        const count=el("span","billy-doc-count",String(groups.get(key).reduce((n,f)=>n+1+f.children.length,0))+(state.archiveStatus!=="complete"?" loaded":"")),chevron=el("span","billy-doc-chevron","›");
        if(groupKey==="flight"){
          const flight=groups.get(key).map(f=>f.root.__billyDocument.flight)
            .find(f=>f?.number||f?.from||f?.to)||groups.get(key)[0].root.__billyDocument.flight;
          const copy=el("span","billy-doc-flight-copy");
          copy.append(el("strong","",key==="__unlinked__"?"Unassigned":
            flight.scope==="mission"?"Mission "+flight.mission:flight.scope==="turnaround"?"Turnaround"+(flight.mission?" · Mission "+flight.mission:""):flight.number?"Flight "+flight.number:"Linked flight"));
          if(key.startsWith("number:")){
            copy.append(el("small","","Flight number known · Flight link unconfirmed"));
          }else if(key!=="__unlinked__"){
            const details=[flight.date,flight.route||(flight.from&&flight.to?flight.from+" → "+flight.to:""),
              flight.aircraft!=="Unassigned"?flight.aircraft:""].filter(Boolean);
            if(details.length)copy.append(el("small","",details.join(" · ")));
          }
          header.append(copy,count,chevron);
        }else if(groupKey==="airport"){
          const airport=groups.get(key).map(f=>f.root.__billyDocument.airportIdentity).find(Boolean)||airportCatalog()?.resolve(key)?.airport;
          const copy=el("span","billy-doc-flight-copy");
          copy.append(el("strong","",airport?(airport.icao||airport.iata||airport.name)+(airport.icao&&airport.iata?" · "+airport.iata:""):key));
          if(airport)copy.append(el("small","",airport.name+" · "+airport.country));
          header.append(copy,count,chevron);
        }else{
          const name=el("span","",key);
          if(state.mode==="Services"||state.mode==="Aircraft")header.append(serviceIcon(key));
          header.append(name,count,chevron);
        }
        const content=el("div","billy-doc-group-content");content.hidden=!expanded;
        monthSections(content,groups.get(key),groupId);
        header.addEventListener("click",()=>{
          const open=content.hidden;content.hidden=!open;
          if(open)state.opened.add(groupId);else state.opened.delete(groupId);
          header.setAttribute("aria-expanded",String(open));
        });
        section.append(header,content);fragment.append(section);
      });
    }else if(state.mode==="All")monthSections(fragment,matching,"all");
    else matching.forEach(family=>fragment.append(familyCard(family)));
    const empty=el("p","billy-doc-no-results",state.query?"No matches.":"No documents in this view.");
    empty.hidden=matching.length>0;fragment.append(empty);
    list.replaceChildren(fragment);
    if(state.navigation)list.append(state.navigation);
    window.BillyDocumentsHub?.render(state,navigate);
  }
  function end(list,append=false,archiveStatus="complete"){
    if(!append)install(list);
    const nav=list.querySelector(".simple-documents-pagination");
    state.navigation=nav||null;
    state.archiveStatus=archiveStatus;state.loadedAt=Date.now();
    const incoming=[...list.querySelectorAll('[data-doc-entry="1"]')];
    const records=append?[...state.records,...incoming]:incoming;
    const unique=new Map();
    for(const node of records)unique.set(node.__billyRecordId||node,node);
    state.records=[...unique.values()];
    refresh();
  }
  function setArchiveStatus(status){state.archiveStatus=status;refresh();}
  function navigate(mode,aircraft=null){
    if(state.deleting)return;
    clearSelection();
    state.mode=["Home","Attention",...modes].includes(mode)?mode:"Home";
    state.aircraft=state.mode==="Aircraft"?aircraft:null;
    state.flightAircraft="";
    state.query="";
    state.opened.clear();state.monthOpened.clear();state.monthLimits.clear();
    const search=state.host?.querySelector(".billy-doc-search");
    if(search)search.value="";
    refresh();
    const stage=document.getElementById("workspaceStage");
    if(stage)stage.scrollTop=0;
  }
  function back(){
    if(state.mode==="Home")return false;
    if(state.mode==="Aircraft"&&state.aircraft)navigate("Aircraft");
    else navigate("Home");
    return true;
  }
  function start(list,preserveView=false,reload=null){
    clearSelection();state.reload=reload;
    // Do not repopulate a newly cleared archive with DOM nodes from its last
    // visit while the fresh cloud request is still in flight.
    state.records=[];
    state.navigation=null;state.archiveStatus="loading";state.loadedAt=null;
    state.flightOptions=null;
    // Opening the archive always starts at the hub, not the last drill-down.
    install(list);
    if(preserveView)refresh();else{window.BillyDocumentsHub?.resetHome?.();navigate("Home");}
  }
  function refreshOrganization(id,overrides){
    for(const row of state.records){
      if(row.__billyRecordId!==id||!row.__billyRecord)continue;
      const r=row.__billyRecord;
      r.review_metadata={...(r.review_metadata||{}),organization_overrides:overrides};
      if(Array.isArray(r.organization_missing_fields))
        r.organization_missing_fields=r.organization_missing_fields.filter(x=>!overrides[x]);
      const button=row.querySelector?.(".simple-document-item");
      const status=button?.querySelector(".simple-document-status");
      if(status&&overrides.document_date){const day=documentDate(r);if(day)status.textContent="Approved · "+new Date(day+"T00:00:00Z").toLocaleDateString(undefined,{timeZone:"UTC"});}
      row.__billyDocument=info(r);
      const name=row.querySelector?.(".simple-document-name");if(name)name.textContent=row.__billyDocument.title;
    }
    refresh();
  }
  // Update already-rendered archive rows after an alias has been confirmed;
  // backend resolves all historical and future records on the next page load.
  function rememberVendorAlias(source,canonical,vendorId){
    const key=raw=>text(raw).normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleUpperCase("ro-RO");
    if(!key(source)||!text(canonical))return;
    for(const row of state.records){
      const record=row.__billyRecord;
      if(!record||record.review_metadata?.organization_overrides?.vendor)continue;
      const doc=record.reviewed_data||record.extracted_data||{};
      const read=value(doc,"supplier_name","property_name","operator_name");
      if(key(read)!==key(source))continue;
      record.review_metadata={...(record.review_metadata||{}),organization_overrides:{
        ...(record.review_metadata?.organization_overrides||{}),
        vendor:canonical,...(vendorId?{vendor_id:vendorId}:{})
      }};
      if(Array.isArray(record.organization_missing_fields))
        record.organization_missing_fields=record.organization_missing_fields.filter(x=>x!=="vendor");
      row.__billyDocument=info(record);
      const name=row.querySelector?.(".simple-document-name");if(name)name.textContent=row.__billyDocument.title;
    }
    refresh();
  }
  window.BillyDocumentsIndex={tag,session,label,end,info,registration,navigate,back,start,serviceIcon,
    groupFamilies,groupMonths,archiveDate,documentDate,timelineDate,pendingDate,dateLabel,recordStatus,ledgerCounts,setArchiveStatus,monthLabel,familySummary,familyMemberLabel,refresh,refreshOrganization,refreshCollection,rememberVendorAlias,awaitingInvoice,collectionLabel};
})();
