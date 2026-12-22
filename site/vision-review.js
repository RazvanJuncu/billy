/* Billy Vision review: editable invoice with explicit approval. */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const invoiceFieldKeys = [["supplier_name","Supplier"],["supplier_tax_id","Supplier tax ID"],["customer_name","Customer"],["customer_tax_id","Customer tax ID"],["supplier_email","Supplier email"],["invoice_number","Invoice #"],["issue_date","Issue date"],["due_date","Due date"],["payment_date","Payment date"],["currency","Currency"],["subtotal","Subtotal"],["vat_total","VAT total"],["tax_rate","VAT rate"],["vat_summary_treatment","Printed VAT classification"],["vat_excluded_base","Excluded VAT base"],["grand_total","Grand total"]];
const paymentEvidenceFields=[
  ["payment_date","Payment date"],["payment_method","Payment method"],["payment_amount","Amount paid / debited"],["payment_evidence","Printed payment evidence"],["invoice_issuer","Invoice issuer"],["issuer_tax_id","Issuer tax ID"],["commercial_brand","Brand"],["card_last4","Card ending"],
  ["card_brand","Card brand"],["transaction_reference","Payment reference"],
  ["transaction_status","Payment outcome"],["transaction_type","Transaction type"],["authorization_code","Authorization code"],["transaction_time","Transaction time (local)"],["terminal_id","Terminal ID"],["merchant_identifier","Merchant identifier"],["bank_reference","Bank reference"],["pos_transaction_number","POS transaction number"],["fiscal_disclaimer","Printed fiscal disclaimer"]
];
// Layouts share existing review, approval, evidence and CSV infrastructure.
const receiptFields=[
  ["supplier_name","Vendor"],["invoice_number","Receipt reference"],
  ["issue_date","Date"],["currency","Currency"],["grand_total","Amount"]
];
const invoiceProfiles={
  generic_invoice:{title:"Invoice",fields:[...invoiceFieldKeys,["gratuity_offer","Printed gratuity option"]],entries:"Invoice line items"},
  fuel_invoice:{title:"Fuel Invoice",fields:[...invoiceFieldKeys,
    ["aircraft_registration","Registration"],["flight_number","Flight"],["airport_icao","Airport (ICAO)"],
    ["service_date","Delivery date"],["fuel_quantity","Fuel quantity"],["fuel_unit","Fuel unit"],
    ["fuel_density","Fuel density"]],entries:"Fuel / invoice line items"},
  handling_invoice:{title:"Handling Invoice",fields:[...invoiceFieldKeys,
    ["merchant_city","City"],["merchant_postcode","Postal code"],["aircraft_mtow","Printed MTOW"],["aircraft_reported_weight","Reported weight"],["aircraft_registration","Registration"],["flight_number","Flight"],
    ["airport_icao","Airport (ICAO)"],["service_date","Service date"],["aircraft_type","Aircraft type"],["service_reference","Handling reference"],["arrival_airport","Inbound origin"],["departure_destination","Outbound destination"],["arrival_flight_number","Inbound callsign"],["departure_flight_number","Outbound callsign"],["arrival_datetime","Arrival (printed time)"],["departure_datetime","Departure (printed time)"],["arrival_pax","Arrival PAX"],["departure_pax","Departure PAX"],["outstanding_balance","Outstanding balance"]],entries:"Handling charges"},
  taxi_receipt:{title:"Taxi Receipt",fields:[...receiptFields,
    ["service_date","Travel date"],["route_from","From"],["route_to","To"],["pickup_city","Pickup city"],["dropoff_city","Drop-off city"],["pickup_country","Pickup country (printed)"],["dropoff_country","Drop-off country (printed)"],
    ["payment_method","Payment method"],["merchant_city","Merchant city"],["merchant_postcode","Postcode"],["merchant_country","Country (printed)"],["licensing_municipality","Licensing municipality"],["trip_departure_time","Departure (local)"],["trip_arrival_time","Arrival (local)"],["trip_distance_km","Trip distance (km)"],["trip_duration_minutes","Printed trip duration (minutes)"],["tax_rate","VAT rate"],["subtotal","Net total"],["vat_total","VAT total"]],entries:"Transport charges"},
  public_transport_ticket:{title:"Public Transport Ticket",fields:[...receiptFields,["ticket_reference","Ticket reference"],["route_from","From"],["route_to","To"],["route_via","Via"],["ticket_valid_from","Valid from (local)"],["ticket_valid_until","Valid until (local)"],["travel_class","Travel class"],["fare_type","Fare type"],["transport_mode","Transport mode"],["journey_type","Journey type"],["tax_rate","VAT rate"]],entries:"Travel fares"},
  city_tax_receipt:{title:"City Tax",fields:[...receiptFields,
    ["property_name","Property"],["guest_name","Guest"],["stay_start","Stay from"],
    ["stay_end","Stay to"],["night_count","Taxable nights"],["tax_rate","Tax rate"]],entries:"Tourist tax charges"},
  catering_bill:{title:"Catering",fields:[...invoiceFieldKeys,
    ["service_date","Service date"],["delivery_location","Delivery location"],
    ["flight_number","Flight"],["aircraft_registration","Registration"],
    ["service_reference","Service reference"],["meal_count","Meal count"],["gratuity_offer","Printed gratuity option"]],entries:"Catering items"},
  hotel_bill:{title:"Hotel",fields:[...invoiceFieldKeys,
    ["guest_name","Guest"],["check_in_date","Check-in"],["check_out_date","Check-out"],
    ["number_of_nights","Nights"],["booking_reference","Booking #"],
    ["property_city","City"]],entries:"Accommodation charges"},
  pax_gifts_receipt:{title:"Passenger Gifts",fields:[...receiptFields,
    ["service_date","Purchase date"],["gift_description","Gift description"],
    ["item_count","Number of items"],["aircraft_registration","Registration"],
    ["flight_number","Flight"]],entries:"Gift purchases"},
  parking_receipt:{title:"Parking",fields:[...receiptFields,
    ["parking_location","Parking location"],["parking_start","Start"],
    ["parking_end","End"],["vehicle_registration","Vehicle"],
    ["service_date","Parking date"]],entries:"Parking charges"},
  crew_expense_receipt:{title:"Crew Expenses",fields:[...receiptFields,
    ["service_date","Expense date"],["expense_purpose","Purpose"],
    ["crew_member","Crew member"],["aircraft_registration","Registration"],
    ["flight_number","Flight"],["payment_method","Payment method"],["gratuity_offer","Printed gratuity option"]],entries:"Crew purchases"},
  aircraft_supplies_invoice:{title:"Aircraft Supplies",fields:[...invoiceFieldKeys,
    ["aircraft_registration","Registration"],["part_number","Part number"],
    ["purchase_order_number","Purchase order"],["service_date","Purchase date"]],entries:"Supply line items"},
  other_expense:{title:"Other Expense",fields:[...receiptFields,
    ["service_date","Expense date"],["expense_purpose","Purpose"],
    ["payment_method","Payment method"]],entries:"Other charges"},
  generic_receipt:{title:"Receipt",fields:[...receiptFields,["gratuity_offer","Printed gratuity option"]],entries:"Receipt items"},
  payment_slip:{title:"Payment Slip",fields:[
    ["supplier_name","Merchant"],["merchant_city","Merchant city"],["merchant_postcode","Postcode"],["merchant_country","Country (printed)"],["merchant_identifier","Merchant identifier"],
    ["issue_date","Transaction date"],["transaction_time","Transaction time (local)"],["currency","Currency"],["grand_total","Amount"],["authorization_code","Authorization code"],["terminal_id","Terminal ID"]],entries:"Payment details"},
  supplier_statement:{title:"Supplier Statement",fields:invoiceFieldKeys,entries:"Statement entries"},
  generic_document:{title:"Document",fields:[...receiptFields,["service_reference","Supporting reference"],["aircraft_registration","Registration"],["aircraft_type","Aircraft type"],["airport_icao","Airport"],["service_date","Service date"],["arrival_datetime","Arrival (printed time)"],["departure_datetime","Departure (printed time)"],["aircraft_mtow","Printed MTOW"],["aircraft_reported_weight","Reported weight"]],entries:"Document rows"}
};
const invoiceLineKeys = [["description","Description"],["quantity","Quantity"],["unit_price","Unit price"],["net_amount","Net"],["gross_amount","Gross (incl. VAT)"],["vat_rate","VAT rate / treatment"],["vat_amount","VAT"]];
const fuelFieldKeys = [["release_number","Release #"],["meter_sequence_number","Meter sequence number"],["meter_identifier","Meter identifier"],["merchant_city","Supplier city"],["merchant_postcode","Supplier postcode"],["merchant_country","Supplier country"],["delivered_volume_basis","Printed volume basis"],["supplier_name","Fuel supplier"],["supplier_tax_id","Supplier VAT / tax ID"],["fuel_service_operator","Fuel service provider"],["fuel_service_operator_tax_id","Fuel service provider VAT / tax ID"],["delivery_document_issuer","Delivery document issuer"],["delivery_document_issuer_tax_id","Issuer VAT / tax ID"],["customer_name","Customer / billed party"],["aircraft_operator_name","Aircraft operator (printed)"],["delivery_station_code","Printed station code"],["flight_reference","Printed flight reference"],["parking_stand","Parking stand"],["meter_difference","Printed meter difference"],["meter_difference_unit","Meter difference unit"],["fueling_requested_time","Fuelling requested (local)"],["fueling_arrival_time","Fuelling arrival (local)"],["fueling_start_time","Fuelling start (local)"],["fueling_end_time","Fuelling finish (local)"],["operator_name","Operator"],["airport","Airport"],["aircraft_registration","Registration"],["flight_number","Flight"],["delivery_date","Delivery date"],["fuel_type","Fuel type"],["requested_quantity","Requested fuel"],["delivered_quantity","Delivered fuel"],["quantity_unit","Unit"],["truck_identifier","Truck"],["fueler_name","Fueler"],["receiver_name","Receiver"],["meter_start","Meter start"],["meter_finish","Meter finish"],["fuel_density","Fuel density (unit)"],["density_temperature","Density reference temperature"],["fuel_temperature","Fuel temperature"],["delivered_volume_temperature","Delivered volume reference temperature"],["reported_quantity","Reference quantity"],["reported_quantity_unit","Reference quantity unit"],["reported_quantity_temperature","Reference quantity temperature"],["aircraft_type","Aircraft type"],["batch_number","Batch number"],["departure_airport","Departure airport"],["destination","Destination"],["fuel_quantity_words","Fuel quantity in words"]];
const handwritingKeys = [["label","Original field label"],["transcription","Raw handwriting"],["legibility","Legibility"],["interpreted_as","Interpreted as"]];
const translatedHandwritingKeys = [
  ["label","Original field label"],["english_label","Label (English)"],
  ["transcription","Raw handwriting"],["english_translation","English meaning"],
  ["legibility","Legibility"],["interpreted_as","Interpreted as"]
];
let fieldKeys=invoiceFieldKeys,lineKeys=invoiceLineKeys,documentType="invoice",extractId="",getHeaders=null,classification=null,profileTitle="Invoice",entryTitle="Invoice line items";

let original=null,draft=null,sha="",api="",approved=false,approveButton=null,notice=null,exportPanel=null,auditMeta=null,approvalResult=null;
const node=(tag,cls="",content)=>{const e=document.createElement(tag);e.className=cls;if(content!==undefined)e.textContent=content;return e;};
const textbox=(value,onUpdate,cls="review-input",path=null)=>{const e=node("input",cls);e.type="text";e.value=value??"";e.autocomplete="off";if(path)e.dataset.evidencePath=path;e.addEventListener("input",()=>{onUpdate(e.value||null);dirty();});return e;};
function dirty(){approved=false;if(approveButton){approveButton.disabled=false;approveButton.textContent="Approve document";}if(notice)notice.textContent="Changes not submitted. Verify the values against the original.";if(exportPanel)exportPanel.hidden=true;const meter=document.querySelector(".review-meter-check");if(meter&&documentType==="fuel_release"){meter.textContent=localMeterCheck(draft);meter.hidden=!meter.textContent;}}
// Compact and detailed review must edit the same approval draft even when
// the detailed profile does not render a particular field as an input.
function setReviewDraftField(path,value){
  if(!draft||approved||typeof path!=="string"||(value!==null&&typeof value!=="string"))return false;
  const nested=path.match(/^(lines|handwritten_entries)\[(\d+)\]\.([a-z_]+)$/);
  if(nested){
    const group=documentType==="fuel_release"?"handwritten_entries":"lines";
    const allowed=documentType==="fuel_release"?translatedHandwritingKeys:invoiceLineKeys;
    const i=Number(nested[2]);
    if(nested[1]!==group||!Number.isSafeInteger(i)||i>= (draft[group]||[]).length||!allowed.some(([key])=>key===nested[3]))return false;
    draft[group][i][nested[3]]=value;
  }else{
    const allowed=documentType==="fuel_release"?fuelFieldKeys:[...invoiceFieldKeys,...paymentEvidenceFields,...Object.values(invoiceProfiles).flatMap(p=>p.fields)];
    if(!allowed.some(([key])=>key===path))return false;
    draft[path]=value;
  }
  dirty();
  return true;
}
function download(text,name,mime){const u=URL.createObjectURL(new Blob([text],{type:mime}));const a=node("a");a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function escapeCell(value){const s=String(value??"");const dangerous=/^\s*[=+@]/.test(s) || (/^\s*-/.test(s) && !/^\s*-\d+(?:[.,]\d+)?\s*$/.test(s));const safe=dangerous?"'"+s:s;return '"'+safe.replaceAll('"','""')+'"';}
// Presentation-only conservative fallback for pre-normalization records.
 // Do not modify the original extraction or user-entered draft values.
function displayRegistration(raw,canonical=null){
  const backed=canonical?.values?.aircraft_registration;
  if(typeof backed==="string"&&/^YR-[A-Z0-9]{3}$/.test(backed))return backed;
  if(typeof raw!=="string")return raw;
  const text=raw.normalize("NFKC").replace(/[\u2010-\u2015]/g,"-").trim().toUpperCase();
  const match=text.match(/^YR[-\s]?([A-Z0-9]{3})$/);
  return match?"YR-"+match[1]:raw;
}
function getApprovedSpreadsheetData(){
  if(!approved||!draft)return null;
  // These fallbacks also keep independent CSV preview helpers self-contained.
  const reportProfile=typeof classification!=="undefined"?classification:null;
  const reportEntryTitle=typeof entryTitle!=="undefined"?entryTitle:"Invoice line items";
  const canonical=typeof approvalResult!=="undefined"?approvalResult?.normalized_data||null:null;
  const canonicalValues=canonical?.values||{};
  // Document-level metadata describes ONE document. Never repeat it once for
  // every handwritten field / invoice line: the preview is a report, not a JOIN.
  const details=fieldKeys
    .filter(([key])=>draft[key]!==null&&draft[key]!==undefined&&String(draft[key]).trim()!=="")
    .map(([key,label])=>({key,label,value:
      key==="aircraft_registration"?displayRegistration(draft[key],canonical):
      Object.prototype.hasOwnProperty.call(canonicalValues,key)?canonicalValues[key]:draft[key]}));
  const treatment=typeof approvalResult!=="undefined"?approvalResult?.review_metadata?.financial_treatment?.kind:null;
  if(treatment)details.push({key:"financial_treatment",label:"Financial treatment (HQ confirmed)",value:treatment.replaceAll("_"," ")});
  const op=typeof approvalResult!=="undefined"?approvalResult?.review_metadata?.flight_context:null;
  if(op?.source==="hq_confirmed_operational_inference"){
    const rows=[["scope","Operational scope",op.scope],["aircraft_registration","Aircraft",op.aircraft_registration],
      ["airport_icao","Airport",op.airport_icao],["flight_number","Flight",op.flight_numbers?.join(" / ")],
      ["mission_number","Mission",op.mission_numbers?.join(" / ")],["service_date","Movement date",op.service_date],
      ["route","Route",op.route?.map(l=>l.from+" → "+l.to).join(" / ")]];
    for(const [key,label,value] of rows)if(value)details.push({key:"registry_"+key,label:label+" (confirmed registry)",value});
  }
  // Free-text notes are part of the approved extraction, not disposable extras.
  if(Array.isArray(draft.notes))draft.notes.forEach((value,index)=>{
    if(value!==null&&value!==undefined&&String(value).trim()!=="")
      details.push({key:"notes["+index+"]",label:"Note "+(index+1),value});
  });
  const sourceRows=documentType==="fuel_release"?draft.handwritten_entries:draft.lines;
  const columns=lineKeys.map(([key,label])=>({key,label}));
  const rows=(Array.isArray(sourceRows)?sourceRows:[]).map((item,index)=>
    columns.map(column=>{
      const normalized=canonical?.line_items?.[index]?.values?.[column.key];
      return normalized===undefined?(item?.[column.key]??""):
        typeof normalized==="object"&&normalized!==null?normalized.value:normalized;
    }));
  const entries={
    title:documentType==="fuel_release"?"Handwritten entries":reportEntryTitle,
    columns,rows
  };
  if(reportProfile){
    details.unshift({key:"expense_category",label:"Expense category",value:String(reportProfile.expense_category||"unknown").replaceAll("_"," ")});
    details.unshift({key:"extraction_profile",label:"Document profile",value:String(reportProfile.profile||"unknown").replaceAll("_"," ")});
  }
  return {documentType,details,entries};
}
function exportCSV(){
  const sheet=getApprovedSpreadsheetData();
  if(!sheet)return;
  // A single CSV has one worksheet: separate the document summary and its
  // individual entries with explicit headings. No repeated document metadata.
  const table=[
    ["Document details"],["Field","Value"],
    ...sheet.details.map(field=>[field.label,field.value]),
    [],
    [sheet.entries.title],
    sheet.entries.columns.map(column=>column.label),
    ...sheet.entries.rows
  ];
  const issues=(typeof approvalResult!=="undefined"?approvalResult?.normalized_data?.issues:null)||[];
  if(issues.length)table.push([],["Normalization exceptions"],["Field","Reason"],
    ...issues.map(issue=>[issue.field_path,issue.message]));
  download("\ufeff"+table.map(row=>row.map(escapeCell).join(",")).join("\r\n")+"\r\n",
    "billy-approved.csv","text/csv;charset=utf-8");
}
function auditChanges(){
  return Object.keys(draft||{}).filter(key=>JSON.stringify(original?.[key])!==JSON.stringify(draft[key]))
    .map(field_path=>({field_path,original:original?.[field_path]??null,reviewed:draft[field_path]??null}));
}
function exportRawJSON(){
  if(!original)return;
  download(JSON.stringify({
    schema_version:"0.7",approved:false,review_status:"unverified_gemini_output",
    document_type:documentType,source_sha256:sha,extraction_id:extractId,
    model:auditMeta?.model||null,classification:auditMeta?.classification||null,document:original,
    normalized_data:auditMeta?.normalized_data||null,
    semantic_corrections:auditMeta?.semantic_corrections||[],
    fleet_assessment:auditMeta?.fleet_assessment||null,
    confidence_arbitration:auditMeta?.confidence_arbitration||null,
    original_validation_warnings:auditMeta?.warnings||[],
    translation:auditMeta?.translation||null,
    evidence_regions:auditMeta?.regions||[]
  },null,2),"billy-original-ai-unverified.json","application/json");
}
function exportJSON(){
  if(!approved)return;
  download(JSON.stringify({
    schema_version:"0.7",approved:true,document_type:documentType,
    classification:approvalResult?.review_metadata?.classification||auditMeta?.classification||null,
    financial_treatment:approvalResult?.review_metadata?.financial_treatment||null,
    category_review:approvalResult?.review_metadata?.category_review||null,document:draft,original_extraction:original,
    normalized_data:approvalResult?.normalized_data||null,
    operational_context:approvalResult?.review_metadata?.flight_context||null,
    semantic_corrections:auditMeta?.semantic_corrections||[],
    fleet_assessment:auditMeta?.fleet_assessment||null,
    confidence_arbitration:auditMeta?.confidence_arbitration||null,
    changes_from_original:auditChanges(),
    original_validation_warnings:auditMeta?.warnings||[],
    review_validation_warnings:approvalResult?.validation_warnings||[],
    translation:auditMeta?.translation||null,
    evidence_regions:auditMeta?.regions||[],
    ramp_review:window.BillyReview?.rampAudit?.()||null,
    
    model:auditMeta?.model||null,approval_id:approvalResult?.approval_id||null,
    source_sha256:sha
  },null,2),"billy-approved.json","application/json");
}
function localMeterCheck(doc){
  const parseMeter=value=>{
    const raw=String(value??"").trim();
    if(!/^\d+$/.test(raw)&&!/^\d{1,3}(?:[ ,.]\d{3})+$/.test(raw))return null;
    const number=Number(raw.replace(/[ , .]/g,""));
    return Number.isSafeInteger(number)&&number>=0?number:null;
  };
  const start=parseMeter(doc?.meter_start),finish=parseMeter(doc?.meter_finish);
  if(!doc?.meter_start&&!doc?.meter_finish)return "No meter readings supplied. Verify the source manually if it contains meter values.";
  if(start===null||finish===null)return "Meter readings incomplete or not numeric. Verify the source manually.";
  if(finish<start)return "Meter finish is less than start. Check rollover or transcription.";
  const difference=finish-start;
  const raw=String(doc.delivered_quantity??"").trim();
  const quantity=/^\d{1,3}(?:,\d{3})+$/.test(raw)?Number(raw.replace(/,/g,"")):Number(raw.replace(/\s*(?:GAL|GALLONS|LITRES|LITERS|LTR|L)$/i,"").trim().replace(",","."));
  if(!Number.isFinite(quantity)||!raw)return "Meter difference: "+difference+". Delivered quantity missing or unreadable.";
  return Math.abs(difference-quantity)<=0.01
    ? "" // A passing check stays silent; arithmetic is not OCR proof.
    : "METER MISMATCH: "+difference+" calculated from readings vs "+doc.delivered_quantity+" delivered. Needs verification.";
}
function render(result,endpoint,authHeaders,sourceFile=null){
 documentType=result?.document_type||"invoice";
 const source=documentType==="fuel_release"?result?.fuel_release:result?.invoice;
 if(!source||!result.extraction_id||!result.source_sha256)throw Error("Incomplete extraction.");
 classification=result.classification||null;
 const selected=invoiceProfiles[classification?.profile]||invoiceProfiles.generic_invoice;
 profileTitle=documentType==="fuel_release"?"Fuel Release":selected.title;
 entryTitle=selected.entries;
 fieldKeys=documentType==="fuel_release"?fuelFieldKeys:[
   ...selected.fields,
   ...paymentEvidenceFields.filter(([key])=>!selected.fields.some(([existing])=>existing===key))
 ];
 lineKeys=documentType==="fuel_release"?
   (source.handwritten_entries||[]).some(row=>row.english_label||row.english_translation)?
     translatedHandwritingKeys:handwritingKeys
   :invoiceLineKeys;
 original=structuredClone(source);draft=structuredClone(source);sha=result.source_sha256;
 extractId=result.extraction_id;api=endpoint;getHeaders=authHeaders;approved=false;approvalResult=null;
 auditMeta={model:result.model||null,classification:structuredClone(classification),warnings:structuredClone(result.validation_warnings||[]),regions:structuredClone(result.regions||[]),translation:structuredClone(result.translation||null),normalized_data:structuredClone(result.normalized_data||null),semantic_corrections:structuredClone(result.semantic_corrections||[]),fleet_assessment:structuredClone(result.fleet_assessment||null),confidence_arbitration:structuredClone(result.confidence_arbitration||null)};
 const root=$("formattedOutput");root.replaceChildren();root.hidden=false;root.classList.add("vision-review");
 const title=node("div","review-intro");
 title.append(node("span","review-eyebrow","BILLYDPI / VERIFIED DOCUMENT WORKFLOW"),node("h3","review-title","Review "+profileTitle),node("p","review-note",classification?"Category: "+String(classification.expense_category||"unknown").replaceAll("_"," ")+
  ". Verify against the source.":"Verify and correct the extracted fields."));
 root.appendChild(title);
 if(auditMeta?.translation?.status==="translated"){
   const lang=String(auditMeta.translation.source_language||"unknown").toUpperCase();
   root.appendChild(node("p","review-translation-note",
     "Descriptions translated from "+lang+" to English. Original text retained for verification."));
 }
 const rawButton=node("button","review-export-button secondary review-raw-export","Download original AI engine JSON (unverified)");
 rawButton.type="button";rawButton.addEventListener("click",exportRawJSON);
 root.appendChild(rawButton);
 const flaggedPaths=new Set((result.regions||[]).filter(region=>region?.visual_clarity!=="clear").map(region=>region.field_path));
 // Keep raw OCR warnings in auditMeta; source-only label uncertainty is
 // displayed as evidence, never as a mandatory business-field correction.
 const sourceMetadataOnly=path=>documentType==="fuel_release"&&path==="delivered_volume_basis";
 const sourceNote=w=>documentType==="fuel_release"&&/^Needs verification: delivered_volume_basis has .* source evidence(?: \(|\.)/i.test(String(w));
 const rawWarnings=(result.validation_warnings||[]).filter(w=>!/^Meter arithmetic matches \(/i.test(String(w)));
 const warnings=rawWarnings.filter(w=>!sourceNote(w));
 const sourceNotes=rawWarnings.filter(sourceNote);
 const warn=node("div","review-warnings");
 warn.append(node("strong","",warnings.length?warnings.length+" initial AI warnings require review":"No initial validation warnings detected"),node("p","",warnings.join(" · ")||"This does not prove that extraction is correct. Check each field."));
 if(sourceNotes.length)warn.appendChild(node("p","","Source evidence only (non-blocking): printed volume label may be partially illegible. Exact wording is not verified; original evidence is retained."));
 root.appendChild(warn);
 const grid=node("div","review-grid");
 fieldKeys.forEach(pair=>{
   const label=node("label","review-field");
   const displayed=pair[0]==="aircraft_registration"?
     displayRegistration(draft[pair[0]],auditMeta?.normalized_data):draft[pair[0]];
   const input=textbox(displayed,v=>{draft[pair[0]]=v;},"review-input",pair[0]);
   if(pair[0]==="aircraft_registration"&&String(displayed??"")!==String(draft[pair[0]]??""))
     input.title="Original OCR: "+String(draft[pair[0]]);
   label.append(node("span","review-field-name",pair[1]),input);
   if(sourceMetadataOnly(pair[0])&&flaggedPaths.has(pair[0]))
     label.appendChild(node("span","review-field-name","Source transcription uncertain · not required for approval"));
   else if(flaggedPaths.has(pair[0])||documentType==="fuel_release"&&["meter_start","meter_finish","delivered_quantity"].includes(pair[0]))
     label.appendChild(node("span","review-field-alert","Needs verification against the original"));
   grid.appendChild(label);
 });root.appendChild(grid);
 const meterNote=node("p","review-meter-check","");
 if(documentType==="fuel_release"){meterNote.textContent=localMeterCheck(draft);meterNote.hidden=!meterNote.textContent;root.appendChild(meterNote);}

 const heading=node("div","review-list-header");heading.appendChild(node("strong","",documentType==="fuel_release"?"Handwritten fields":entryTitle));const add=node("button","review-add-line",documentType==="fuel_release"?"+ Add handwritten field":"+ Add line");add.type="button";heading.appendChild(add);root.appendChild(heading);
 const scroll=node("div","review-table-scroll");const table=node("table","review-items");const head=node("thead");const hrow=node("tr");lineKeys.forEach(x=>hrow.appendChild(node("th","",x[1])));hrow.appendChild(node("th","",""));head.appendChild(hrow);table.appendChild(head);
 const body=node("tbody");table.appendChild(body);scroll.appendChild(table);root.appendChild(scroll);
 function paint(){
   body.replaceChildren();
   (documentType==="fuel_release"?draft.handwritten_entries:draft.lines).forEach((line,index)=>{
     const tr=node("tr");
     lineKeys.forEach(pair=>{
       const td=node("td");
       if(pair[0]==="interpreted_as"){
         const select=node("select","review-input review-numeric");
         const none=node("option","","No interpretation");none.value="";select.appendChild(none);
         for(const [key,name] of fuelFieldKeys){
           const opt=node("option","",name);opt.value=key;select.appendChild(opt);
         }
         select.value=line.interpreted_as||"";
         select.addEventListener("change",()=>{line.interpreted_as=select.value||null;dirty();});
         td.appendChild(select);
       }else if(pair[0]==="legibility"){
         const select=node("select","review-input review-numeric");
         for(const value of ["clear","uncertain","illegible"]){
           const opt=node("option","",value);opt.value=value;select.appendChild(opt);
         }
         select.value=line.legibility||"uncertain";
         select.dataset.evidencePath=(documentType==="fuel_release"?"handwritten_entries":"lines")+"["+index+"]."+pair[0];
         select.addEventListener("change",()=>{line.legibility=select.value;dirty();});
         td.appendChild(select);
       }else td.appendChild(textbox(line[pair[0]],v=>{line[pair[0]]=v;},pair[0]==="description"||pair[0]==="transcription"?"review-input review-description":"review-input review-numeric",(documentType==="fuel_release"?"handwritten_entries":"lines")+"["+index+"]."+pair[0]));
       tr.appendChild(td);
     });
     const td=node("td");const remove=node("button","line-remove","×");remove.type="button";remove.setAttribute("aria-label","Remove line "+(index+1));remove.addEventListener("click",()=>{(documentType==="fuel_release"?draft.handwritten_entries:draft.lines).splice(index,1);dirty();paint();});td.appendChild(remove);tr.appendChild(td);body.appendChild(tr);
   });
   if(!(documentType==="fuel_release"?draft.handwritten_entries:draft.lines).length){const tr=node("tr");const td=node("td","empty-items","No fields found. Add them manually if needed.");td.colSpan=lineKeys.length+1;tr.appendChild(td);body.appendChild(tr);}
 }
 add.addEventListener("click",()=>{const items=documentType==="fuel_release"?draft.handwritten_entries:draft.lines;if(items.length>=100)return;const blank={};lineKeys.forEach(k=>blank[k[0]]=null);if(documentType==="fuel_release"){blank.label="Additional field";blank.legibility="uncertain";}items.push(blank);dirty();paint();});paint();
 const footer=node("section","review-approval");
 const cloudReview = api.includes("/functions/v1/billy-vision");
 footer.appendChild(node("p","review-confirm-label","By clicking Submit corrections, I confirm I checked every value and unclear handwritten entry against the original document. " +
   (cloudReview ? "Approved values are stored in your team's private Billy cloud records." : "Corrections are saved to this team's local pilot feedback memory.")));
 // Operator approval stores the document's reviewed values, not training crops.
 approveButton=node("button","review-approve","Approve document");
 approveButton.type="button";approveButton.disabled=false;
 let distinctResolution=null,distinctResolutionSnapshot=null;
 async function submitReview(){
   if(approved)return;
   if(distinctResolutionSnapshot!==JSON.stringify(draft))distinctResolution=null;
   // Ramp verification flow is a mandatory gate when active.
   if(typeof window.BillyReview?.canApprove==="function"&&!window.BillyReview.canApprove())return;
   approveButton.disabled=true;
   approveButton.textContent="Saving corrections…";
   try{
     const response=await fetch(api+"/api/vision/approve",{
       method:"POST",
       headers:{"Content-Type":"application/json",...await getHeaders()},
       body:JSON.stringify({
         extraction_id:extractId,document_type:documentType,document:draft,confirmed:true,
         operational_decision:window.BillyReview?.rampAudit?.()?.operational_decision,
         payment_pair_expense_id:window.BillyReview?.rampAudit?.()?.payment_pair_expense_id,
         ...(distinctResolution?{pos_distinct_resolution:distinctResolution}:{}),
         financial_treatment:window.BillyReview?.rampAudit?.()?.financial_treatment,
         reviewed_category:window.BillyReview?.rampAudit?.()?.reviewed_category,
          organization_document_date:window.BillyReview?.rampAudit?.()?.organization_document_date,
         not_on_document:window.BillyReview?.rampAudit?.()?.not_on_document||[],
         manual_confirmations:window.BillyReview?.rampAudit?.()?.manual_confirmations||[],
          confidence_engine:window.BillyReview?.rampAudit?.()?.confidence_engine||null
       })
     });
     const resultBody=await response.json();
     if(!response.ok){
       distinctResolution=null;
       if(resultBody.code==="pos_reconciliation_required"&&resultBody.candidates?.length){
         const list=resultBody.candidates.map(c=>[c.vendor,c.date,c.reference,c.id].filter(Boolean).join(" · ")).join("\n");
         if(window.confirm("Possible overlapping expenses:\n"+list+"\n\nOnly continue if you have compared the originals and ALL listed records are genuinely distinct expenses. Otherwise cancel and reconcile in Archive.")){
           const reason=window.prompt("Record why these are separate expenses (required audit):");
           if(reason&&reason.trim().length>=5){distinctResolution={record_ids:resultBody.candidates.map(c=>c.id),reason};distinctResolutionSnapshot=JSON.stringify(draft);}
         }
       }
       throw Error(distinctResolution?"Distinct expense confirmation recorded for retry. Click Approve again to save it.":resultBody.detail||"Approval was not saved");
     }
     approved=true;approvalResult=resultBody;
     if(resultBody.financial_linking==="confirmation_pending")window.alert("Document approved, but the selected link could not be saved. Open Financial → Payments to review the match.");
     if(resultBody.review_metadata?.classification)classification=resultBody.review_metadata.classification;
     approveButton.textContent="Submitted · record "+resultBody.approval_id;
     notice.textContent=resultBody.original_archive==="stored"?"Approved and archived. Company Excel is not updated.":resultBody.original_archive==="pending"?"Approved. Original archive can be retried from pending documents.":"Approved values saved. Original archival follows separately; company Excel is not updated.";
     exports.hidden=false;
     root.querySelectorAll(".review-grid input, .review-items input, .review-items select, .review-add-line, .line-remove").forEach(el=>{el.disabled=true;});
     window.dispatchEvent(new CustomEvent("billy:document-approved",{
       detail:{approvalId:resultBody.approval_id,documentType,originalArchive:resultBody.original_archive}
     }));
   }catch(error){
     approveButton.textContent="Approve document";
     approveButton.disabled=false;
     notice.textContent="Submission failed: "+(error.message||"Unknown error");
     window.dispatchEvent(new CustomEvent("billy:approval-failed",{
       detail:{message:"Submission failed: "+(error.message||"Unknown error")}
     }));
   }
 }
 approveButton.addEventListener("click",submitReview);
 footer.appendChild(approveButton);
 notice=node("p","review-approval-note","Review the highlighted regions and fields before submitting.");
 footer.appendChild(notice);
 const exports=node("div","review-export");exports.hidden=true;exportPanel=exports;
 const csv=node("button","review-export-button","↓ Excel-compatible CSV");csv.type="button";csv.addEventListener("click",exportCSV);
 const json=node("button","review-export-button secondary","↓ Approved JSON");json.type="button";json.addEventListener("click",exportJSON);
 exports.append(csv,json);footer.appendChild(exports);root.appendChild(footer);
 if(window.BillyRegions?.mount){
   window.BillyRegions.mount({
     root, file:sourceFile, regions:result.regions||[], rotations:result.preview_rotations||[],
     agreement:result.historical_field_agreement||{}
   });
 }
}
window.BillyReview={render,exportCSV,exportJSON,exportRawJSON,
  getApprovedSpreadsheetData,displayRegistration,setReviewDraftField};
})();
