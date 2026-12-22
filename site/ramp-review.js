/* Billy ramp review: compact, exception-first verification.
   Green means no outstanding review task, NOT a calibrated OCR confidence.
   Original image and full editable review remain available on demand. */
(() => {
  "use strict";
  const originalRender=window.BillyReview?.render;
  if(typeof originalRender!=="function")return;
  const $=id=>document.getElementById(id);
  let disposeActiveCrop=null;
  const create=(tag,cls="",value)=>{
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(value!==undefined)el.textContent=value;
    return el;
  };
  // Concise operational readings in the default view; retain the complete
  // server explanations in native, keyboard-accessible disclosure details.
  function operationalCheckSummary(check){
    const id=String(check?.id||""),a=check?.invoice,b=check?.estimate;
    if(id==="family_arrival_clock"||id==="family_departure_clock"){
      const label=id==="family_arrival_clock"?"Arrival":"Departure";
      const clocks=[a?.clock,b?.clock].filter(Boolean).join(" / ");
      const delta=check.difference_minutes;
      return {label,value:clocks+(Number.isFinite(delta)&&delta!==0?" · Δ"+delta+" min":Number.isFinite(delta)&&delta===0?" · Same clock":""),
        tone:delta!==0?"attention":a?.zone&&a.zone===b?.zone&&a.localized&&b.localized?"proposed":"neutral"};
    }
    if(id==="family_aircraft_type")return {label:"Aircraft type",value:a===b?String(a||"")+" · Match":[a,b].filter(Boolean).join(" / "),tone:check.status==="consistent_reading"?"proposed":"attention"};
    if(id==="family_weight_missing_comparator")return {label:"Weight",value:"Insufficient data",tone:"neutral"};
    if(id.startsWith("family_weight_"))return {label:"Weight",value:[a?.raw,b?.raw].filter(Boolean).join(" / ")+(Number.isFinite(check.difference_kg)&&check.difference_kg!==0?" · Δ"+check.difference_kg+" kg":""),tone:check.status==="consistent_reading"?"proposed":"attention"};
    if(id==="family_operator_prefix")return {label:"Operator prefix",value:String(b||"")+(check.status==="consistent_reading"?" · Agrees":""),tone:check.status==="consistent_reading"?"neutral":"attention"};
    return null;
  }
  const invoiceFields={
    supplier_name:"Supplier",supplier_tax_id:"Supplier tax ID",invoice_issuer:"Invoice issuer",issuer_tax_id:"Issuer tax ID",commercial_brand:"Brand",
    customer_name:"Customer",customer_tax_id:"Customer tax ID",supplier_email:"Supplier email",invoice_number:"Invoice number",
    issue_date:"Issue date",due_date:"Due date",payment_date:"Payment date",currency:"Currency",
    subtotal:"Subtotal",vat_total:"Tax",tax_rate:"VAT rate",vat_summary_treatment:"Printed VAT classification",vat_excluded_base:"Excluded VAT base",grand_total:"Grand total",
    payment_method:"Payment method",payment_amount:"Amount paid / debited",payment_evidence:"Printed payment evidence",card_last4:"Card ending",
    card_brand:"Card brand",transaction_reference:"Payment reference",
    transaction_status:"Payment outcome",transaction_type:"Transaction type",authorization_code:"Authorization code",transaction_time:"Transaction time (local)",terminal_id:"Terminal ID",merchant_identifier:"Merchant identifier",bank_reference:"Bank reference",pos_transaction_number:"POS transaction number",fiscal_disclaimer:"Printed fiscal disclaimer"
  };
  // Category-specific fields are visible only when present, or when truly
  // required to process that expense. Optional context must not turn yellow.
  const profileFields={
    fuel_invoice:{aircraft_registration:"Registration",flight_number:"Flight",airport_icao:"Airport",
      service_date:"Delivery date",fuel_quantity:"Fuel volume",fuel_unit:"Fuel unit",fuel_density:"Fuel density"},
    handling_invoice:{merchant_city:"City",merchant_postcode:"Postal code",aircraft_mtow:"Printed MTOW",aircraft_reported_weight:"Reported weight",aircraft_registration:"Registration",flight_number:"Flight",airport_icao:"Airport",service_date:"Service date",aircraft_type:"Aircraft type",service_reference:"Handling reference",arrival_airport:"Inbound origin",departure_destination:"Outbound destination",arrival_flight_number:"Inbound callsign",departure_flight_number:"Outbound callsign",arrival_datetime:"Arrival (printed time)",departure_datetime:"Departure (printed time)",arrival_pax:"Arrival PAX",departure_pax:"Departure PAX",outstanding_balance:"Outstanding balance"},
    taxi_receipt:{service_date:"Travel date",route_from:"From",route_to:"To",pickup_city:"Pickup city",dropoff_city:"Drop-off city",pickup_country:"Pickup country (printed)",dropoff_country:"Drop-off country (printed)",payment_method:"Payment method",merchant_city:"Merchant city",merchant_postcode:"Postcode",merchant_country:"Country (printed)",licensing_municipality:"Licensing municipality",trip_departure_time:"Departure (local)",trip_arrival_time:"Arrival (local)",trip_distance_km:"Trip distance (km)",trip_duration_minutes:"Printed trip duration (minutes)",tax_rate:"VAT rate"},
    city_tax_receipt:{property_name:"Property",guest_name:"Guest",stay_start:"Stay from",
      stay_end:"Stay to",night_count:"Taxable nights",tax_rate:"Tax rate"},
    catering_bill:{service_date:"Service date",delivery_location:"Delivery location",
      flight_number:"Flight",aircraft_registration:"Registration",service_reference:"Service reference",meal_count:"Meals",gratuity_offer:"Printed gratuity option"},
    hotel_bill:{guest_name:"Guest",check_in_date:"Check-in",check_out_date:"Check-out",
      number_of_nights:"Nights",booking_reference:"Booking #",property_city:"City"},
    pax_gifts_receipt:{service_date:"Purchase date",gift_description:"Gift description",
      item_count:"Items",aircraft_registration:"Registration",flight_number:"Flight"},
    parking_receipt:{parking_location:"Parking location",parking_start:"Start",parking_end:"End",
      vehicle_registration:"Vehicle",service_date:"Parking date"},
    crew_expense_receipt:{service_date:"Expense date",expense_purpose:"Purpose",
      crew_member:"Crew member",aircraft_registration:"Registration",
      flight_number:"Flight",payment_method:"Payment method",gratuity_offer:"Printed gratuity option"},
    aircraft_supplies_invoice:{aircraft_registration:"Registration",part_number:"Part number",
      purchase_order_number:"Purchase order",service_date:"Purchase date"},
    public_transport_ticket:{ticket_reference:"Ticket reference",route_from:"From",route_to:"To",route_via:"Via",ticket_valid_from:"Valid from (local)",ticket_valid_until:"Valid until (local)",travel_class:"Travel class",fare_type:"Fare type",transport_mode:"Transport mode",journey_type:"Journey type",tax_rate:"VAT rate",pickup_city:"Origin city",dropoff_city:"Destination city",pickup_country:"Origin country (printed)",dropoff_country:"Destination country (printed)"},
    other_expense:{service_date:"Expense date",expense_purpose:"Purpose",payment_method:"Payment method"},
    generic_invoice:{gratuity_offer:"Printed gratuity option"},generic_receipt:{gratuity_offer:"Printed gratuity option"},
    generic_document:{service_reference:"Supporting reference",aircraft_registration:"Registration",aircraft_type:"Aircraft type",airport_icao:"Airport",service_date:"Service date",arrival_datetime:"Arrival (printed time)",departure_datetime:"Departure (printed time)",aircraft_mtow:"Printed MTOW",aircraft_reported_weight:"Reported weight"},
    payment_slip:{supplier_name:"Merchant",issue_date:"Transaction date",transaction_time:"Transaction time (local)",authorization_code:"Authorization code",transaction_reference:"Transaction reference",terminal_id:"Terminal ID",merchant_city:"Merchant city",merchant_postcode:"Postcode",merchant_country:"Country (printed)",merchant_identifier:"Merchant identifier"}
  };
  const requiredByProfile={
    fuel_invoice:["supplier_name","grand_total","fuel_quantity","fuel_unit","airport_icao"],
    handling_invoice:["supplier_name","grand_total","invoice_number","airport_icao"],
    taxi_receipt:["grand_total","supplier_name"],
    public_transport_ticket:["grand_total","supplier_name","ticket_reference"],
    city_tax_receipt:["grand_total"],
    catering_bill:["supplier_name","grand_total"],
    hotel_bill:["supplier_name","grand_total"],
    pax_gifts_receipt:["grand_total"],
    parking_receipt:["grand_total"],
    crew_expense_receipt:["grand_total"],
    aircraft_supplies_invoice:["supplier_name","grand_total","invoice_number"],
    other_expense:["grand_total"],
    generic_receipt:["grand_total"],
    payment_slip:["grand_total","supplier_name","currency","issue_date","transaction_time","authorization_code"],
    supplier_statement:["supplier_name"],
    generic_document:[]
  };
  const fuelFields={
    release_number:"Release number",meter_sequence_number:"Meter sequence number",meter_identifier:"Meter identifier",supplier_name:"Supplier",supplier_tax_id:"Supplier VAT / tax ID",fuel_service_operator:"Fuel service provider",fuel_service_operator_tax_id:"Fuel service provider VAT / tax ID",delivery_document_issuer:"Delivery document issuer",delivery_document_issuer_tax_id:"Issuer VAT / tax ID",customer_name:"Customer / billed party",aircraft_operator_name:"Aircraft operator (printed)",delivery_station_code:"Printed station code",flight_reference:"Printed flight reference",parking_stand:"Parking stand",
    merchant_city:"Supplier city",merchant_postcode:"Supplier postcode",merchant_country:"Supplier country",delivered_volume_basis:"Printed volume basis",meter_difference:"Printed meter difference",meter_difference_unit:"Meter difference unit",fueling_requested_time:"Fuelling requested (local)",fueling_arrival_time:"Fuelling arrival (local)",fueling_start_time:"Fuelling start (local)",fueling_end_time:"Fuelling finish (local)",
    operator_name:"Operator",airport:"Airport",aircraft_registration:"Registration",
    flight_number:"Flight",delivery_date:"Date",fuel_type:"Fuel type",
    requested_quantity:"Requested quantity",delivered_quantity:"Delivered quantity",
    quantity_unit:"Unit",truck_identifier:"Truck",fueler_name:"Fueler",
    receiver_name:"Receiver",meter_start:"Meter start",meter_finish:"Meter finish",
    fuel_density:"Fuel density (unit)",density_temperature:"Density reference temperature",fuel_temperature:"Fuel temperature",
    delivered_volume_temperature:"Delivered volume reference temperature",reported_quantity:"Reference quantity",reported_quantity_unit:"Reference quantity unit",
    reported_quantity_temperature:"Reference quantity temperature",aircraft_type:"Aircraft type",batch_number:"Batch number",
    departure_airport:"Departure airport",destination:"Destination",fuel_quantity_words:"Fuel quantity in words"
  };
  const required={
    invoice:["invoice_number","supplier_name","grand_total"],
    fuel_release:["aircraft_registration","delivered_quantity","quantity_unit","delivery_date","airport"]
  };
  const highRisk=new Set(["grand_total","payment_amount","invoice_number","delivered_quantity","meter_start","meter_finish","aircraft_registration","card_last4","transaction_status"]);
  const severity={green:0,yellow:1,red:2};
  // External checks run autonomously on the backend during extraction.
  const labelFor=(path,type,doc,profile="generic_invoice")=>{
    if(path.includes("[")){
      const match=path.match(/^(lines|handwritten_entries)\[(\d+)\]\.(\w+)$/);
      if(match){
        const name=match[1]==="lines"?"Line":"Handwriting";
        const row=doc[match[1]]?.[Number(match[2])];
        return name+" "+(Number(match[2])+1)+" · "+
          (match[3]==="transcription"?(row?.label||"Transcription"):match[3]==="gross_amount"?"Gross (incl. VAT)":match[3]==="vat_rate"?"VAT rate / treatment":match[3].replaceAll("_"," "));
      }
    }
    return (type==="invoice"?{...invoiceFields,...(profileFields[profile]||{})}:fuelFields)[path]||path.replaceAll("_"," ");
  };
  const valueAt=(doc,path)=>{
    const match=path.match(/^(lines|handwritten_entries)\[(\d+)\]\.(\w+)$/);
    return match?doc[match[1]]?.[Number(match[2])]?.[match[3]]:doc[path];
  };
  const setAt=(doc,path,value)=>{
    const match=path.match(/^(lines|handwritten_entries)\[(\d+)\]\.(\w+)$/);
    if(match)doc[match[1]][Number(match[2])][match[3]]=value;
    else doc[path]=value;
  };
  const substantive=value=>value!==null&&value!==undefined&&String(value).trim()!=="";
  // An operational overlay is never a transcription or an approval draft edit.
  function registryFields(context,doc,type,touched,normalized,overrides={}){
    const fields={};
    if(!context)return fields;
    const airport=type==="fuel_release"?"airport":"airport_icao";
    const candidates={flight_number:context.flight_number,aircraft_registration:context.aircraft_registration,
      [airport]:context.airport_icao};
    for(const [path,value] of Object.entries(candidates)){
      if(!substantive(value)||substantive(doc[path])||touched.has(path)||(substantive(normalized?.[path])&&String(normalized[path])!==String(value)))continue;
      if(path===airport&&(substantive(doc.airport)||substantive(doc.airport_icao)||(substantive(normalized?.airport_icao)&&normalized.airport_icao!==value)||substantive(overrides.airport)))continue;
      if(path==="aircraft_registration"&&substantive(overrides.aircraft))continue;
      fields[path]=value;
    }
    return fields;
  }
  // Source transcription is audit evidence, not an operational value.
  // Keep the registry explicit: optional business fields are NOT exempt.
  const sourceMetadataFields={fuel_release:new Set(["delivered_volume_basis"])};
  const sourceMetadataOnly=(type,path)=>sourceMetadataFields[type]?.has(path)===true;
  const sourceMetadataWarning=(type,path,line)=>sourceMetadataOnly(type,path)&&
    String(line).startsWith("Needs verification: "+path+" has ")&&
    / source evidence(?: \(|\.)/i.test(String(line));
  const fieldsFor=(doc,type,profile="generic_invoice")=>{
    const items=[];
    const labels=type==="invoice"?{...invoiceFields,...(profileFields[profile]||{})}:fuelFields;
    const needed=type==="invoice"?(requiredByProfile[profile]||required.invoice):required.fuel_release;
    for(const key of Object.keys(labels)){
      // The compact review only exposes relevant fields for its profile.
      if(sourceMetadataOnly(type,key))continue;
      if(substantive(doc[key])||needed.includes(key))items.push(key);
    }
    const array=type==="invoice"?"lines":"handwritten_entries";
    const keys=type==="invoice"?["description","quantity","unit_price","net_amount","gross_amount","vat_rate","vat_amount"]:["transcription"];
    (doc[array]||[]).forEach((row,i)=>{
      for(const key of keys)if(substantive(row[key]))
        items.push(array+"["+i+"]."+key);
    });
    return items;
  };
  // Confidence Engine v1: risk flags, NOT a statistically calibrated
  // probability. Green means no active flag, not guaranteed correctness.
  const canonicalArbitrationUnit=raw=>/^(?:kg|kilograms?|kilogrammes?)$/i.test(String(raw??"").trim())?"kg":null;
  function warningTargetsField(line,path){
    const targeted=line.match(/^Needs verification:\s*([a-z_]+(?:\[\d+\]\.[a-z_]+)?)\s+(?:has |—)/i);
    if(targeted)return targeted[1].toLowerCase()===path.toLowerCase();
    const cross=line.match(/^Cross-check discrepancy:\s*(.*?)\s+—/i);
    if(cross)return cross[1].split(",").some(p=>p.trim()===path);
    const text=line.toLowerCase();
    const boundary=c=>!c||!/[\w[\]]/.test(c);
    const contains=value=>{
      const needle=value.toLowerCase();
      for(let i=text.indexOf(needle);i>=0;i=text.indexOf(needle,i+1)){
        if(boundary(text[i-1])&&boundary(text[i+needle.length]))return true;
      }
      return false;
    };
    return contains(path)||contains(path.replaceAll("_"," "));
  }
  function classification(path,doc,type,regions,warnings,profile="generic_invoice",originalSourceText=null) {
    const value=valueAt(doc,path);
    const important=highRisk.has(path)||(profile==="fuel_invoice"&&path==="fuel_quantity")||
      (type==="fuel_release"&&["fuel_density","reported_quantity","reported_quantity_unit","fuel_quantity_words"].includes(path));
    if(!substantive(value))return {
      level:important?"red":"yellow",
      reason:"No value extracted. Verify the source, or choose Not on document if this field is absent.",
      signal:important?"missing_critical":"missing_value"
    };
    let level="green",reason="No issue flagged by the first AI pass. Still review before final approval.",
      signal="no_flag";
    if(profile==="payment_slip"&&path==="transaction_status"&&/^(?:débit|debit)$/i.test(String(value).trim())){
      level="yellow";reason="Legacy extraction: debit is a transaction type, not proof of payment. Reprocess or verify the actual outcome.";signal="payment_outcome_needs_operator";
    }
    const matches=regions.filter(region=>region.field_path===path);
    if(matches.length){
      for(const region of matches){
        const q=region.visual_clarity;
        const risk=q==="unreadable"||q==="ambiguous"?"red":
          q==="slight_uncertainty"||q==="unassessed"||!q?"yellow":"green";
        if(severity[risk]>severity[level]){
          level=risk;reason=region.visual_reason||"Source text needs verification.";
          signal=q==="unreadable"?"source_unreadable":
            q==="ambiguous"?"source_ambiguous":
            q==="slight_uncertainty"?"source_slight_uncertainty":"source_unassessed";
        }
        // Alternative numeric readings remain significant even if the model
        // describes the primary reading as visually clear.
        const normalized=v=>{
          const text=String(v??"").normalize("NFKC").toUpperCase();
          // Keep punctuation for numeric readings: 12.5 is not 125.
          return /^(meter_start|meter_finish|delivered_quantity|requested_quantity|grand_total|subtotal|vat_total)$/.test(path)
            ?text.replace(/\s+/g,""):text.replace(/[^A-Z0-9]/g,"");
        };
        // The region alternatives refer to ORIGINAL source text. When a display
        // field is translated, comparing Romanian source alternatives to its
        // English value would invent a false competing reading.
        const chosen=normalized(originalSourceText??value);
        const alternate=(region.alternate_readings||[]).find(a=>{
          const other=normalized(a);
          if(!other||other===chosen)return false;
          // A single optional prefix (e.g. M04569 vs 04569) is formatting,
          // not a competing reading of the handwritten number.
          if(chosen.endsWith(other)&&chosen.length-other.length<=1)return false;
          if(other.endsWith(chosen)&&other.length-chosen.length<=1)return false;
          return true;
        });
        if(alternate&&severity.yellow>severity[level]){
          level="yellow";
          reason="AI also considered '"+String(alternate).slice(0,90)+"'. Verify the original writing.";
          signal="competing_reading";
        }
      }
    }else if(important){
      level="yellow";reason="No localized visual evidence is available. Verify this value.";
      signal="missing_visual_evidence";
    }else{
      signal="no_evidence_low_risk";
    }
    if(path==="card_last4"){
      const digits=String(value||"").trim();
      const clearSource=matches.some(region=>{
        if(region.visual_clarity!=="clear"||
           (region.alternate_readings||[]).length)return false;
        const observed=String(region.transcription||"").trim();
        const tokens=observed.match(/\d+/g)||[];
        return tokens.length===1&&tokens[0]===digits&&
          /(?:[•●*xX#]{2,}|\b(?:card|visa|mastercard|maestro|amex|revolut|carte)\b)/i.test(observed)&&!/\b(?:terminal|merchant|reference|authorization|authorisation|auth|aid)\b/i.test(observed);
      });
      if(!clearSource&&severity.yellow>severity[level]){
        level="yellow";
        signal="card_identity_needs_operator";
        reason="Card digits have no clear masked-card source evidence. Confirm the original before assigning a card.";
      }
    }
    for(const warning of warnings) {
      const line=String(warning);
      // A correct arithmetic equality is a useful *consistency check*, not
      // an uncertainty warning. It is NOT grounds by itself to mark all
      // three fuel meter/quantity readings yellow; independent visual
      // ambiguity, alternatives or missing evidence still keep them flagged.
      if(/^Meter arithmetic matches \(/i.test(line))continue;
      const related=warningTargetsField(line,path)||
        (["meter_start","meter_finish","delivered_quantity"].includes(path)&&
          /^(?:Meter mismatch|Meter finish is less than start|Only one meter reading|Meter difference is )/i.test(line))||
        (path==="quantity_unit"&&/Fuel quantity unit missing or unreadable/i.test(line))||
        (path==="grand_total"&&/total not found/i.test(line));
      if(!related)continue;
      const risk=/mismatch|invalid|missing|unreadable/i.test(line)?"red":"yellow";
      if(severity[risk]>=severity[level]){
        level=risk;reason=line;signal="validation_warning";
      }
    }
    return {level,reason,signal};
  }
  // The backend sends only a field decision, never equations, amounts or audit
  // evidence. A mathematical green is not an operator confirmation.
  function applyMathematicalPromotion(entry,allowed,normalizationIssue,externalCheck){
    if(!allowed||entry.level!=="yellow"||normalizationIssue||externalCheck||
      !["source_slight_uncertainty","validation_warning"].includes(entry.signal))return entry;
    return {level:"green",signal:"mathematical_corroboration",reason:"No outstanding verification issue."};
  }
  function invalidateMathematicalPromotions(state,originalDecisions){
    for(const [path,entry] of state){
      if(["mathematical_corroboration","unit_corroboration","unit_reading_corroboration"].includes(entry.signal)&&entry.level==="green")
        state.set(path,{...originalDecisions.get(path)});
    }
  }
  function mount(result,endpoint,getHeaders,sourceFile){
    const root=$("formattedOutput");
    const type=result.document_type;
    const profile=result.classification?.profile||"generic_invoice";
    const source=type==="fuel_release"?result.fuel_release:result.invoice;
    if(!source||!sourceFile||!endpoint.includes("/functions/v1/billy-vision"))return;
    const doc=structuredClone(source);
    const regions=Array.isArray(result.regions)?result.regions:[];
    const warnings=Array.isArray(result.validation_warnings)?result.validation_warnings:[];
    const externalChecks=Array.isArray(result.external_checks?.checks)?result.external_checks.checks:[];
    const normalizedData=result.normalized_data||null;
    const airportPath=type==="fuel_release"?"airport":["handling_invoice","fuel_invoice"].includes(profile)?"airport_icao":null;
    // Previously extracted records may lack server-side suggestions. Use
    // the same catalog locally; the operator must still confirm the value.
    const suggestedAirport=path=>{
      if(!airportPath||path!==airportPath||substantive(valueAt(doc,path)))return null;
      const issue=normalizedData?.issues?.find(i=>i.field_path===path&&i.code==="station_conflict");
      if(issue)return null;
      return normalizedData?.fields?.[path]?.airport_candidate||
        window.BillyAirportIntelligence?.supplierAirportCandidate?.(doc)||null;
    };
    const group=result.hq_intake===true?result.related_group:null;
    const groupBlocked=!!group&&(result.parent_document_id?!group.parent_approved:!group.ready);
    const fleetAssessment=result.fleet_assessment||null;
    const fuelUnitCorrection=(result.semantic_corrections||[]).find(c=>c.reason==="fuel_unit_corroboration");
    const arbitration=new Map((result.confidence_arbitration?.decisions||[]).map(d=>[d.field_path,d]));
    const normalizationIssues=Array.isArray(normalizedData?.issues)?normalizedData.issues.filter(issue=>issue.requires_review!==false):[];
    const paths=fieldsFor(doc,type,profile);
    // Written fuel quantity is auxiliary evidence only when the server has
    // established independent numeric reconciliation and found no contradiction.
    if(type==="fuel_release"&&normalizedData?.fuel?.written_quantity_review_optional===true&&
      !normalizationIssues.some(i=>i.field_path==="fuel_quantity_words")&&
      !warnings.some(w=>warningTargetsField(String(w),"fuel_quantity_words"))){
      for(let i=paths.length-1;i>=0;i--){
        const p=paths[i],m=p.match(/^handwritten_entries\[(\d+)\]\.transcription$/);
        if(p==="fuel_quantity_words"||m&&doc.handwritten_entries?.[Number(m[1])]?.interpreted_as==="fuel_quantity_words")paths.splice(i,1);
      }
    }
    // Keep an explicit semantic conflict blocking; only uncertainty about
    // the literal printed label is informational, even on legacy extractions.
    for(const path of sourceMetadataFields[type]||[]){
      if(normalizationIssues.some(i=>i.field_path===path)||
        externalChecks.some(c=>c.field_path===path)||
        warnings.some(w=>warningTargetsField(String(w),path)&&!sourceMetadataWarning(type,path,w))){
        if(!paths.includes(path))paths.push(path);
      }
    }
    for(const issue of normalizationIssues){
      const labels=type==="invoice"?{...invoiceFields,...(profileFields[profile]||{})}:fuelFields;
      const row=type==="invoice"&&issue.field_path.match(/^lines\[(\d+)\]\.(description|quantity|unit_price|net_amount|gross_amount|vat_rate|vat_amount)$/);
      if(["reprocess_regression","line_amount_missing"].includes(issue.code)&&
         (Object.hasOwn(labels,issue.field_path)||(row&&doc.lines?.[Number(row[1])]))&&!paths.includes(issue.field_path))paths.push(issue.field_path);
    }
    if(type==="invoice")for(const key of ["payment_amount","payment_method","payment_evidence"]){if(!paths.includes(key)&&warnings.some(w=>warningTargetsField(String(w),key)))paths.push(key);}
    if(fleetAssessment?.status==="needs_review"&&!paths.includes("aircraft_registration"))paths.push("aircraft_registration");
    // Currency is critical for financial inventory even when a receipt did not
    // print it. Surface missing currency for correction rather than burying it.
    if(type==="fuel_release")for(const issue of normalizationIssues){if(Object.hasOwn(fuelFields,issue.field_path)&&!paths.includes(issue.field_path))paths.push(issue.field_path);}
    if(normalizationIssues.some(issue=>issue.field_path==="currency")&&!paths.includes("currency"))
      paths.push("currency");
    const translation=result.translation||null;
    const englishPairs=Array.isArray(translation?.translations)?translation.translations:[];
    const translatedPaths=new Map(englishPairs.map(pair=>[pair.field_path,pair]));
    const promotedPaths=new Set(Array.isArray(result.confidence_promotions)?result.confidence_promotions:[]);
    const originalDecisions=new Map();
    const state=new Map(paths.map(path=>{
      const translated=translatedPaths.get(path);
      const entry=classification(path,doc,type,regions,warnings,profile,
        typeof translated?.source_text==="string"?translated.source_text:null);
      // A public identity that prompted a lookup remains an operator task.
      // Search can offer a suggestion, never certify the OCR transcription.
      const normalizationIssue=normalizationIssues.find(issue=>issue.field_path===path);
      if(normalizationIssue&&entry.level==="green"){
        entry.level="yellow";
        entry.signal="normalization_needs_review";
        entry.reason=normalizationIssue.message||"Standardized value is ambiguous; verify the original.";
      }
      const check=externalChecks.find(item=>item.field_path===path);
      if(check&&entry.level==="green"){
        entry.level="yellow";
        entry.signal="external_identity_needs_confirmation";
        entry.reason="Entity identity needs double-check. Compare the document with the public sources.";
      }
      if(path==="aircraft_registration"&&fleetAssessment?.status==="corrected"&&!normalizationIssue&&!check&&
        !warnings.some(w=>String(w).includes("aircraft_registration")||/aircraft registration/i.test(String(w)))){
        entry.level="green";entry.signal="fleet_corroboration";
        entry.reason="Automatically resolved against the fleet: "+fleetAssessment.original+" → "+fleetAssessment.value+
          ". Unique one-character match corroborated by aircraft type "+fleetAssessment.observed_type+".";
      }
      if(entry.level==="green"&&entry.signal==="no_flag"&&regions.some(r=>r.field_path===path&&r.visual_clarity==="clear"&&!(r.alternate_readings||[]).length))entry.signal="visual_match";
      if(type==="fuel_release"&&path==="fuel_density"&&entry.level==="green"&&normalizedData?.fields?.fuel_density?.requires_review===false){
        entry.signal="raw_density_reading";entry.reason="Density number transcribed. No explicit unit on the source; standardized mass conversion remains unavailable.";
      }
      if(type==="fuel_release"&&path==="fuel_quantity_words"&&entry.level==="green"&&normalizedData?.fuel?.written_quantity_status==="consistent")entry.signal="written_quantity_match";
      originalDecisions.set(path,{...entry});
      if(path==="reported_quantity_unit"&&fuelUnitCorrection&&!normalizationIssue&&!check&&!warnings.some(w=>String(w).includes(path)))
        return [path,{level:"green",signal:"unit_corroboration",reason:"Automatically resolved by compatible fuel measurement evidence."}];
      const decision=arbitration.get(path);
      if(decision?.signal==="unit_reading_corroboration"&&canonicalArbitrationUnit(valueAt(doc,path))===decision.value&&entry.level==="yellow"&&!normalizationIssue&&!check&&!warnings.some(w=>warningTargetsField(String(w),path)))
        return [path,{level:"green",signal:decision.signal,reason:"The visual kg reading is corroborated by the meter, written quantity and numerical mass pattern. Physical conversion remains unverified."}];
      return [path,applyMathematicalPromotion(entry,promotedPaths.has(path),normalizationIssue,check)];
    }));
    // Snapshot the initial AI decisions; operator verification is the final review step.
    const initialState=new Map([...state].map(([path,entry])=>[path,{
      level:entry.level,signal:entry.signal||"unclassified"
    }]));
    const humanReviewed=new Set(),notOnDocument=new Set();
    const verificationPlan=result.review_verification;
    const pendingPaths=new Set([...(verificationPlan?.date_paths||[]),...(verificationPlan?.entity_paths||[])]);
    const pendingFallback=new Map();
    for(const p of pendingPaths){
      if(!state.has(p))continue;
      const entry=state.get(p);
      if(entry.level==="blue")continue;
      pendingFallback.set(p,{...entry});
      state.set(p,{level:"pending",signal:"review_time_pending",reason:"Billy is checking this field. You can verify it manually now."});
    }
    const verifiedDuringReview=new Map(),touched=new Set();
    let reviewActive=true,approvalStarted=false,documentEdited=false,verificationPending=false;
    const controller=verificationPlan?new AbortController():null;
    let busy=false;
    let selected=null,editMode=false,documentDateOverride=null;
    const cropper=window.BillyQuickVerifyCrop?.create(sourceFile,page=>window.BillyRegions?.rotationFor(page)||0)||null;
    function refreshRotatedCrop(event){
      if(!selected||!substantive(valueAt(doc,selected)))return;
      const region=regions.find(item=>item.field_path===selected&&window.BillyQuickVerifyCrop?.validRegion(item));
      if(region?.page===event.detail?.page&&cropper)void cropper.show(region,sourceCrop);
    }
    root.addEventListener?.("billy-preview-rotation",refreshRotatedCrop);
    disposeActiveCrop=()=>{reviewActive=false;controller?.abort();cropper?.dispose();root.removeEventListener?.("billy-preview-rotation",refreshRotatedCrop);};
    // The original detailed UI remains functional, but is hidden by default.
    const advanced=create("section","ramp-advanced");
    advanced.hidden=true;
    while(root.firstChild)advanced.appendChild(root.firstChild);
    const evidence=create("section","ramp-evidence");
    evidence.hidden=true;
    const visual=advanced.querySelector(".review-visual");
    if(visual){
      evidence.appendChild(visual);
      const heading=visual.querySelector(".review-visual-heading");
      const pages=visual.querySelector(".review-evidence-pages");
      const scroller=visual.querySelector(".review-preview-scroll");
      const status=visual.querySelector(".review-preview-status");
      const editor=visual.querySelector(".review-evidence-editor");
      const caption=visual.querySelector(".review-evidence-legend");
      const legend=visual.querySelector(".review-risk-legend");
      const regions=visual.querySelector(".review-region-list");
      if(heading&&pages&&scroller&&status&&editor&&caption&&legend&&regions){
        visual.dataset.viewer="compact";
        visual.dataset.highlights="false";
        visual.dataset.zoom="fit";
        const toolbar=create("div","ramp-viewer-toolbar");
        const title=create("span","ramp-viewer-title","Original document");
        const tools=create("div","ramp-viewer-tools");
        const highlights=create("button","ramp-viewer-control","Highlights");
        highlights.type="button";
        highlights.setAttribute("aria-pressed","false");
        highlights.title="Show estimated evidence regions (legibility, not accuracy)";
        highlights.addEventListener("click",()=>{
          const show=visual.dataset.highlights!=="true";
          visual.dataset.highlights=String(show);
          highlights.setAttribute("aria-pressed",String(show));
        });
        const zoom=create("button","ramp-viewer-control","Fit");
        zoom.type="button";
        zoom.setAttribute("aria-label","Toggle fit width and 150% zoom");
        zoom.setAttribute("aria-pressed","false");
        zoom.addEventListener("click",()=>{
          const enlarged=visual.dataset.zoom==="fit";
          visual.dataset.zoom=enlarged?"enlarged":"fit";
          zoom.textContent=enlarged?"150%":"Fit";
          zoom.setAttribute("aria-pressed",String(enlarged));
          scroller.scrollLeft=0;
        });
        tools.append(pages,zoom,highlights);
        const rotate=visual.querySelector(".review-rotate-control");
        if(rotate)tools.append(rotate);
        toolbar.append(title,tools);
        const diagnostics=create("details","ramp-viewer-diagnostics");
        diagnostics.open=false;
        diagnostics.append(create("summary","","Evidence details"),regions);
        // Keep the Jar's existing disclaimer as the single visible explanation.
        // These nodes belong to the legacy viewer; omit them only in this drawer.
        visual.replaceChildren(toolbar,scroller,status,editor,diagnostics);
      }
    }
    const compact=create("section","ramp-ui");
    // The full original is optional context, not another review step.
    const workspace=create("div","ramp-review-workspace");
    workspace.dataset.sourceOpen="false";
    evidence.id="ramp-original-drawer";
    evidence.setAttribute("aria-label","Original document");
    const toggleEvidence=create("button","ramp-source-handle");
    toggleEvidence.type="button";
    toggleEvidence.setAttribute("aria-controls",evidence.id);
    const grip=create("span","ramp-source-grip");
    grip.setAttribute("aria-hidden","true");
    toggleEvidence.append(grip);
    let sourceOpen=false;
    const setSourceOpen=open=>{
      sourceOpen=Boolean(open);
      evidence.hidden=!sourceOpen;
      workspace.dataset.sourceOpen=String(sourceOpen);
      toggleEvidence.setAttribute("aria-expanded",String(sourceOpen));
      const label=sourceOpen?"Hide original document":"Show original document and colored regions";
      toggleEvidence.title=label;
      toggleEvidence.setAttribute("aria-label",label);
      scheduleSourceHandleLayout();
    };
    // Pointer drag snaps the drawer open or closed. A click (including
    // keyboard activation) remains the accessible equivalent.
    let drag=null,suppressClick=false;
    toggleEvidence.addEventListener("pointerdown",event=>{
      if(event.button!==undefined&&event.button!==0)return;
      if(drag)return;
      suppressClick=false;
      drag={id:event.pointerId,x:event.clientX,y:event.clientY};
      toggleEvidence.setPointerCapture?.(event.pointerId);
    });
    toggleEvidence.addEventListener("pointerup",event=>{
      if(!drag||drag.id!==event.pointerId)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      const mobile=window.matchMedia?.("(max-width: 900px)")?.matches===true;
      const along=mobile?dy:dx,cross=mobile?dx:dy;
      drag=null;
      if(Math.abs(along)>=24&&Math.abs(along)>=Math.abs(cross)){
        suppressClick=true;
        setSourceOpen(along>0);
        event.preventDefault?.();
      }
    });
    const cancelDrag=()=>{drag=null;suppressClick=false;};
    toggleEvidence.addEventListener("pointercancel",cancelDrag);
    toggleEvidence.addEventListener("lostpointercapture",()=>{drag=null;});
    toggleEvidence.addEventListener("click",event=>{
      if(suppressClick&&event.detail!==0){suppressClick=false;return;}
      suppressClick=false;
      setSourceOpen(!sourceOpen);
    });
    workspace.append(evidence,toggleEvidence,compact);
    root.append(workspace,advanced);
    const intro=create("div","ramp-header");
    intro.append(
      create("h3","ramp-heading","Document check"),
      create("p","ramp-intro","Grey = checking. Yellow/red = needs attention. Blue ✓ = operator-checked. Green = no flagged issue, not proof of accuracy.")
    );
    compact.append(intro);
    const attachmentRefresh=[];
    const relationships=create("section","ramp-attachment-group ramp-relationship-list");
    relationships.setAttribute("aria-label","Document relationships");
    if(group){
      const section=relationships;
      const fmtMoney=x=>Number.isFinite(x?.amount)&&x.currency?
        new Intl.NumberFormat(undefined,{style:"currency",currency:x.currency}).format(x.amount):"Amount unverified";
      for(const child of group.children||[]){
        if(result.parent_document_id&&child.id!==result.extraction_id)continue;
        const p=child.payment,i=child.invoice;
        const row=create("details","ramp-attachment-row ramp-relationship");
        const header=create("summary","ramp-attachment-header ramp-relationship-header");
        const titleBlock=create("span","ramp-relationship-title-block");
        const name=result.parent_document_id?"Attached to invoice":p?.profile==="payment_slip"?"Attached payment slip":
          p?"Attached "+(p.profile||"document").replaceAll("_"," "):"Attachment "+child.slot;
        titleBlock.append(create("span","ramp-attachment-title",name));
        header.append(titleBlock);
        const amountText=create("span","ramp-attachment-amount",p?fmtMoney(p):"");
        if(p)header.append(amountText);
        row.append(header);
        const status={proposed:"Payment match proposed",conflict:"Payment evidence conflicts",needs_review:"Payment match needs review",
          multiple_candidates:"Multiple possible payments",not_applicable:"Separate attachment"};
        const dateUnresolved=p?.profile==="payment_slip"&&(!p.issue_date||!i?.issue_date);
        const statusText=!p?String(child.status||"pending").replaceAll("_"," "):
          child.candidate==="needs_review"&&dateUnresolved?(p.suggested_date?"Confirm payment date · "+p.suggested_date:"Payment date needs confirmation"):
          status[child.candidate]||"Review attachment";
        const detail=[p?.card_last4?"Card •••• "+p.card_last4:null,p?.card_directory_match?.holder_label?"Directory: "+p.card_directory_match.holder_label:null,i?.registration,i?.flight].filter(Boolean).join(" · ");
        const shortCard=create("span","ramp-relationship-subtitle",[p?.card_last4?"•••• "+p.card_last4:null,p?.card_directory_match?.holder_label||null].filter(Boolean).join(" · "));
        shortCard.hidden=!shortCard.textContent;
        titleBlock.append(shortCard);
        const meta=create("div","ramp-attachment-meta ramp-relationship-content");
        const contextText=create("span","ramp-attachment-context",detail);
        contextText.hidden=!detail;
        meta.append(contextText);
        const tone=child.candidate==="conflict"?"conflict":child.candidate==="proposed"?"proposed":
          ["needs_review","multiple_candidates"].includes(child.candidate)?"attention":"neutral";
        const indicator=create("span","ramp-attachment-status ramp-attachment-"+tone,statusText);
        const statusBox=create("span","ramp-relationship-status-box");
        statusBox.append(indicator);
        header.append(statusBox);
        // The server candidate describes the saved extraction, not unsaved
        // edits. Project the current receipt draft into this read-only header.
        // Never promote a draft to a confirmed payment match.
        if(result.parent_document_id&&child.id===result.extraction_id&&p?.profile==="payment_slip"){
          attachmentRefresh.push(()=>{
            const card=/^\d{4}$/.test(String(doc.card_last4??""))?String(doc.card_last4):null;
            const text=[card?"Card •••• "+card:null,card===p?.card_directory_match?.last4?"Directory: "+p.card_directory_match.holder_label:null,i?.registration,i?.flight].filter(Boolean).join(" · ");
            contextText.textContent=text;contextText.hidden=!text;
            shortCard.textContent=[card?"•••• "+card:null,card&&card===p?.card_directory_match?.last4?p.card_directory_match.holder_label:null].filter(Boolean).join(" · ");
            shortCard.hidden=!shortCard.textContent;
            const changed=path=>String(doc[path]??"")!==String(source[path]??"");
            const amountChanged=["grand_total","payment_amount","currency"].some(changed);
            amountText.textContent=amountChanged?"Amount edited · pending approval":fmtMoney(p);
            const datePaths=["issue_date","payment_date"].filter(path=>paths.includes(path));
            const datesConfirmed=datePaths.length>0&&datePaths.every(path=>
              humanReviewed.has(path)&&!notOnDocument.has(path)&&/^\d{4}-\d{2}-\d{2}$/.test(String(doc[path]??"")));
            const paymentEdited=["card_last4","issue_date","payment_date","grand_total","payment_amount","currency","transaction_status","transaction_type","supplier_name","transaction_reference","authorization_code"].some(changed);
            indicator.textContent=child.candidate==="conflict"?(paymentEdited?"Payment conflict · edits pending approval":statusText):
              dateUnresolved&&datesConfirmed?"Date confirmed · pending approval":
              paymentEdited&&dateUnresolved?"Payment date needs confirmation":
              paymentEdited?"Payment details edited · pending approval":statusText;
            indicator.className="ramp-attachment-status ramp-attachment-"+(paymentEdited||dateUnresolved&&datesConfirmed?"attention":tone);
          });
        }
        row.append(meta);section.append(row);
      }
    }
    const paymentSuggestion=result.payment_suggestion;
    let paymentPairId=null;
    const treatmentRequired=result.hq_intake===true&&profile==="payment_slip"&&!result.parent_document_id;
    let financialTreatment="";
    const paymentFields=["supplier_name","grand_total","currency","issue_date","payment_date","card_last4",
      "transaction_reference","pos_transaction_number","transaction_status","transaction_type","authorization_code",
      "aircraft_registration","flight_number","airport_icao","airport","merchant_country","merchant_city"];
    const paymentEdited=()=>paymentFields.some(k=>String(doc[k]??"").trim()!==String(source[k]??"").trim());
    if(result.hq_intake===true&&profile==="payment_slip"&&paymentSuggestion){
      const panel=create("section","ramp-attachment-row ramp-assist");
      panel.append(create("strong","","Payment pairing"));
      const status=create("p","ramp-assist-status");
      status.setAttribute("role","status");panel.append(status);
      const candidate=paymentSuggestion.status==="proposed";
      const details=create("div","ramp-assist-values");
      const op=paymentSuggestion.operational_context||{};
      if(candidate){
        const amount=(paymentSuggestion.amount_minor/100).toFixed(2)+" "+paymentSuggestion.currency;
        details.append(create("p","",[paymentSuggestion.vendor,paymentSuggestion.reference,amount,paymentSuggestion.expense_date].filter(Boolean).join(" · ")));
        const context=[op.aircraft_registration,op.flight_number||op.flight_numbers?.join(" / "),op.airport,op.mission_numbers?.join(" / ")].filter(Boolean).join(" · ");
        if(context)details.append(create("p","ramp-assist-inferred","From approved invoice: "+context));
      }
      if(paymentSuggestion.card)details.append(create("p","","Card •••• "+paymentSuggestion.card.last4+" · Directory: "+paymentSuggestion.card.holder_label));
      panel.append(details);
      const button=create("button","ramp-assist-button","Confirm pairing on approval");
      button.type="button";
      button.addEventListener("click",()=>{
        if(paymentEdited()||approvalStarted||busy)return;
        paymentPairId=paymentPairId?null:paymentSuggestion.expense_document_id;paint();
      });
      if(candidate)panel.append(button,create("p","ramp-assist-note","Compare the originals. The payment slip is evidence, not a second expense. The link is saved only after approval."));
      relationships.append(panel);
      attachmentRefresh.push(()=>{
        panel.hidden=treatmentRequired&&financialTreatment!=="payment_evidence";
        const stale=paymentEdited()||panel.hidden;
        if(stale)paymentPairId=null;
        button.disabled=stale||approvalStarted||busy;
        button.textContent=paymentPairId?"Remove pairing selection":"Confirm pairing on approval";
        details.hidden=stale;
        status.textContent=stale?"Evidence edited · pairing requires a fresh review":paymentPairId?"Pairing confirmed for approval":
          candidate?"Matching approved invoice · confirm explicitly":paymentSuggestion.status==="unavailable"?"Payment matching unavailable":"No unique invoice match · review in Financial after approval";
      });
    }
    const operational=result.operational_shadow;
    let operationalDecision=null,operationalSaving=false;
    let registryOverlay={},registryAccept=null,registryClear=null;
    const inferred=path=>registryOverlay[path];
    const reviewValue=path=>inferred(path)??valueAt(doc,path);
    const reviewState=path=>inferred(path)?{level:operationalDecision?"registry-confirmed":"registry-suggested",reason:
      operationalDecision?"Registry-derived · confirmed for approval, not OCR.":"Registry-derived · suggested, not OCR. Accept explicitly to save on approval."}:state.get(path);
    const reviewPaths=()=>[...new Set([...paths,...Object.keys(registryOverlay)])];
    const clearRegistryEditor=()=>{if(selected&&inferred(selected)){selected=null;editMode=false;detail.hidden=true;}};

    const operationalFields=["aircraft_registration","flight_number","mission_number","airport","airport_icao","arrival_airport","departure_destination","service_date","delivery_date","issue_date","payment_date","arrival_datetime","departure_datetime","arrival_flight_number","departure_flight_number","arrival_pax","departure_pax","supplier_name","commercial_brand","invoice_issuer"];
    const operationalEdited=()=>!!documentDateOverride||operationalFields.some(k=>String(doc[k]??"").trim()!==String(source[k]??"").trim());
    if(result.hq_intake===true&&(profile!=="payment_slip"||treatmentRequired)&&operational?.mode==="assisted"&&operational.version==="0.3"){
      const panel=create("section","ramp-attachment-row ramp-assist");
      panel.setAttribute("aria-label","Operational suggestion");
      const heading=create("strong","","Operational suggestion");
      const status=create("p","ramp-assist-status");
      status.setAttribute("role","status");
      const summary=create("div","ramp-operational-summary ramp-assist-values");
      const details=create("details","ramp-operational-details");
      details.append(create("summary","","Matching details"));
      const detailsBody=create("div","ramp-operational-explanations");
      details.append(detailsBody);
      const actions=create("div","ramp-assist-actions");
      const candidates=operational.candidates||[];
      let chosen=operational.prefill?0:null,correcting=false,rejected=operational.rejected===true,notice="",prefillDismissed=false;
      const selectable=["strong_candidate","review_candidate","ambiguous"].includes(operational.status);
      const reasons={aircraft:"Aircraft agrees",airport:"Airport agrees",handler:"Handler agrees",movement_date:"Movement date agrees",
        movement_time:"Movement times agree",service_date:"Service date agrees",delivery_date:"Delivery date agrees",
        printed_flight_number:"Printed flight number agrees",printed_mission_number:"Printed mission agrees",
        printed_route:"Printed route agrees",passenger_count:"Passenger count agrees",consecutive_same_airport_legs:"Consecutive legs at the same airport",
        multiple_legs_same_mission:"Legs belong to the same mission",issue_date:"Invoice date only",payment_date:"Payment date only"};
      const button=(label,fn)=>{const b=create("button","ramp-assist-button",label);b.type="button";b.addEventListener("click",()=>{if(!approvalStarted&&!busy&&!operationalSaving&&!operationalEdited())fn();});actions.append(b);return b;};
      const route=c=>(c?.context?.route||[]).map(l=>l.from+" → "+l.to).join(" / ");
      const describe=c=>[c.scope==="turnaround"?"Turnaround":c.scope==="mission"?"Mission":"Leg",
        c.context?.mission_numbers?.join(" / "),c.context?.flight_numbers?.join(" / "),route(c)].filter(Boolean).join(" · ");
      const line=(label,value)=>{if(!value)return;const item=create("div","ramp-operational-line");
        item.append(create("span","ramp-operational-label",label),create("span","ramp-operational-value ramp-assist-inferred",value));summary.append(item);};
      const select=create("select","ramp-assist-select");
      select.setAttribute("aria-label","Select operational candidate");
      const empty=create("option","","Choose a candidate");empty.value="";select.append(empty);
      candidates.forEach((c,i)=>{const o=create("option","",describe(c));o.value=String(i);o.disabled=!c.selectable;select.append(o);});
      select.addEventListener("change",()=>{if(approvalStarted||busy||operationalSaving||operationalEdited())return;clearRegistryEditor();chosen=select.value===""?null:Number(select.value);operationalDecision=null;notice="";paint();});
      const refresh=()=>{
        panel.hidden=treatmentRequired&&financialTreatment!=="standalone_expense";
        const stale=operationalEdited()||panel.hidden;
        if(stale){chosen=null;operationalDecision=null;prefillDismissed=true;}
        const active=selectable&&!stale&&!rejected&&!operationalSaving&&!approvalStarted&&!busy;
        const candidate=chosen!==null?candidates[chosen]:["review_candidate","strong_candidate"].includes(operational.status)&&!correcting?candidates[0]:null;
        const previousOverlay=registryOverlay;
        registryOverlay=!stale&&!rejected&&!operationalSaving&&candidate?.selectable&&
          (operationalDecision||(!prefillDismissed&&operational.prefill&&!correcting&&chosen===0))?
          registryFields(candidate.context,doc,type,touched,normalizedData?.values,result.organization_overrides):{};
        if(selected&&previousOverlay[selected]!==registryOverlay[selected]&&(previousOverlay[selected]||registryOverlay[selected])){
          selected=null;editMode=false;detail.hidden=true;
        }
        registryAccept=()=>{if(!active||!candidate?.selectable)return;
          clearRegistryEditor();const index=chosen??0;
          chosen=index;operationalDecision={action:correcting?"correct":"accept",candidate_index:index,proposal_token:operational.proposal_token,confirmed:true};
          notice="";paint();
        };
        registryClear=()=>{clearRegistryEditor();operationalDecision=null;chosen=null;correcting=false;prefillDismissed=true;notice="";paint();};
        status.textContent=stale?"Saved evidence changed · reopen to recalculate":rejected?"Suggestion rejected · no assignment":
          operationalSaving?"Saving rejection…":operationalDecision?"Confirmed for approval · not yet saved":
          operational.status==="conflicting"?"Conflicting evidence · manual review required":
          operational.status==="ambiguous"?"Multiple candidates · choose explicitly":
          operational.prefill&&!prefillDismissed?"Suggested fields · confirm before approval":
          operational.status==="strong_candidate"?"Possible match · confirm explicitly":
          operational.status==="review_candidate"?"Possible match · check before accepting":operational.reason||"No suggestion.";
        if(notice)status.textContent+=" · "+notice;
        summary.replaceChildren();actions.replaceChildren();detailsBody.replaceChildren();
        if(!stale&&!rejected&&candidate){
          const c=candidate.context||{};
          line("Scope",candidate.scope==="turnaround"?"Turnaround":candidate.scope==="mission"?"Mission":"Flight leg");
          line("Mission",c.mission_numbers?.join(" / "));line("Flight",c.flight_numbers?.join(" / "));
          line("Aircraft",c.aircraft_registration);line("Airport",c.airport_icao);line("Route",route(candidate));
          line("Service date (registry)",c.service_date);
          const why=(candidate.evidence||[]).map(k=>reasons[k]).filter(Boolean);
          if(why.length)summary.append(create("p","ramp-assist-reasons",why.join(" · ")));
        }
        if(!stale){
          for(const conflict of operational.assignment_conflicts||[])detailsBody.append(create("p","","Existing "+conflict.field+": "+conflict.existing+" · document: "+conflict.document));
          for(const c of candidates){
            detailsBody.append(create("strong","",describe(c)+" · score "+c.score),
              create("p","",(c.evidence||[]).join(", ")));
            for(const l of c.legs||[])detailsBody.append(create("p","",[l.side,l.from+" → "+l.to,l.local?.day,l.local?.clock,l.difference_minutes!=null?"Δ "+l.difference_minutes+" min":""].filter(Boolean).join(" · ")));
            if(c.warnings?.length)detailsBody.append(create("p","","Review: "+c.warnings.join(", ")));
          }
        }
        if(active){
          if(correcting||operational.status==="ambiguous"){select.value=chosen===null?"":String(chosen);actions.append(select);}
          if(!operationalDecision&&candidate?.selectable){
            button(correcting?"Confirm correction":"Accept suggestion",registryAccept);
          }
          if(!correcting&&candidates.length)button("Correct",()=>{clearRegistryEditor();correcting=true;chosen=null;operationalDecision=null;prefillDismissed=true;notice="Choose an alternative, or reject and correct source fields if not listed.";paint();});
          if(operationalDecision||correcting||Object.keys(registryOverlay).length)button("Clear selection",registryClear);
          if(candidates.length)if(!treatmentRequired)button("Reject",async()=>{
            clearRegistryEditor();operationalDecision=null;chosen=null;prefillDismissed=true;operationalSaving=true;notice="";paint();
            try{
              const response=await fetch(endpoint+"/api/vision/flight-assist-reject",{method:"POST",
                headers:{"Content-Type":"application/json",...await getHeaders()},
                body:JSON.stringify({extraction_id:result.extraction_id,action:"reject",confirmed:true,proposal_token:operational.proposal_token})});
              const body=await response.json();if(!response.ok||body.saved!==true)throw Error(body.detail||"Rejection not saved");
              rejected=true;
            }catch(e){notice=e.message||"Rejection not saved";}
            finally{operationalSaving=false;paint();}
          });
        }
        if(!stale&&!rejected&&operational.status==="conflicting")summary.append(create("p","ramp-assist-reasons","Check the original and Skylegs. Correct the document evidence manually; no suggestion will be applied."));
        details.hidden=stale||!detailsBody.childElementCount;
      };
      panel.append(heading,status,summary,actions,details,create("p","ramp-assist-note","Registry inference, not OCR. Accepted context is saved only when you approve the document."));
      relationships.append(panel);
      attachmentRefresh.push(refresh);
    }
    else if(operational?.mode==="shadow"){
      const row=create("details","ramp-attachment-row ramp-relationship");
      const header=create("summary","ramp-attachment-header ramp-relationship-header");
      header.append(create("span","ramp-attachment-title","Operational evidence · read only"));
      const status=create("span","ramp-attachment-status",String(operational.status||"unknown").replaceAll("_"," "));
      header.append(status);row.append(header);
      const content=create("div","ramp-relationship-content");
      content.append(create("p","ramp-attachment-context",operational.reason||"No automatic assignment."));
      for(const conflict of operational.assignment_conflicts||[])
        content.append(create("p","ramp-attachment-context","Existing "+conflict.field+": "+conflict.existing+" · document: "+conflict.document));
      for(const candidate of operational.candidates||[]){
        content.append(create("strong","",(candidate.scope||candidate.kind)+" · score "+candidate.score));
        for(const leg of candidate.legs||[])
          content.append(create("p","ramp-attachment-context",[leg.number,leg.mission?"Mission "+leg.mission:null,leg.aircraft,leg.from+" → "+leg.to,leg.utc_day].filter(Boolean).join(" · ")));
        content.append(create("p","ramp-attachment-context","Evidence: "+(candidate.evidence||[]).join(", ")));
        if(candidate.warnings?.length)content.append(create("p","ramp-attachment-context","Review: "+candidate.warnings.join(", ")));
      }
      content.append(create("p","ramp-attachment-context","Based on saved document evidence, not an extracted field or approved assignment."));
      row.append(content);relationships.append(row);
      attachmentRefresh.push(()=>{
        const edited=["aircraft_registration","flight_number","mission_number","airport","airport_icao","arrival_airport","departure_destination","service_date","delivery_date","issue_date","payment_date","arrival_datetime","departure_datetime","arrival_flight_number","departure_flight_number","arrival_pax","departure_pax","supplier_name","commercial_brand","invoice_issuer"].some(k=>String(doc[k]??"")!==String(source[k]??""));
        content.hidden=edited;
        status.textContent=edited?"Saved evidence changed · reopen to recalculate":String(operational.status||"unknown").replaceAll("_"," ");
      });
    }
    const receiptPayment=result.receipt_payment_context,receiptTax=result.receipt_tax_context;
    if(receiptPayment||receiptTax){
      const ctx=create("details","ramp-attachment-row ramp-relationship");
      const header=create("summary","ramp-attachment-header ramp-relationship-header");
      header.append(create("span","ramp-attachment-title",receiptPayment&&receiptTax?"Payment & VAT details":receiptPayment?"Payment details":"VAT details"));
      const status=create("span","ramp-attachment-status","");
      status.hidden=true;
      header.append(status);ctx.append(header);
      const content=create("div","ramp-relationship-content");
      const fmt=(minor,currency)=>Number.isSafeInteger(minor)&&/^[A-Z]{3}$/.test(currency||"")?
        new Intl.NumberFormat(undefined,{style:"currency",currency}).format(minor/100):"Unverified";
      const summary=create("div","ramp-operational-summary");
      const line=(label,value)=>{const item=create("div","ramp-operational-line");
        item.append(create("span","ramp-operational-label",label),create("span","ramp-operational-value",value));summary.append(item);};
      if(receiptPayment){
        const p=receiptPayment;
        line("Printed bill",fmt(p.document_total_minor,p.currency));
        line("POS amount",fmt(p.payment_total_minor,p.currency));
        if(p.gratuity)line(p.gratuity.status==="printed_option_matches"?"Printed tip option matches":"Unverified difference",
          fmt(p.gratuity.amount_minor,p.currency)+" · "+p.gratuity.rate_percent+"%");
        else if(p.difference_minor!==0)line("Difference",fmt(p.difference_minor,p.currency));
        line("Payment match",p.status==="conflict"?"Conflict":p.status==="proposed"?"Proposed · confirm":"Needs review");
        if(p.payment_date_raw)line("POS date",p.payment_date_normalized||p.payment_date_raw+" · verify format");
        for(const hint of p.context_suggestions||[])line(hint.field_path==="payment_date"?"Suggested payment date":"Suggested merchant city",String(hint.value)+" · from POS");
      }
      if(receiptTax){
        line("Reported VAT",fmt(receiptTax.reported_vat_minor,receiptTax.currency));
        line("VAT treatment",receiptTax.status==="source_supported"?"Printed VAT inclusion corroborated":"Equal subtotal and total · verify VAT inclusion");
        if(receiptTax.net_base_minor!==null)line("Calculated pre-tax amount",fmt(receiptTax.net_base_minor,receiptTax.currency));
      }
      content.append(summary,create("p","ramp-attachment-context","Read-only evidence from saved extraction. Confirm against the originals; this does not change the bill total, approve a payment, or add an expense."));
      ctx.append(content);relationships.append(ctx);
      attachmentRefresh.push(()=>{
        const edited=["grand_total","subtotal","vat_total","vat_summary_treatment","gratuity_offer","payment_amount","currency","supplier_name","commercial_brand","merchant_city","issue_date","payment_date","payment_method","transaction_type","transaction_status"].some(k=>String(doc[k]??"")!==String(source[k]??""))||JSON.stringify(doc.lines||[])!==JSON.stringify(source.lines||[]);
        content.hidden=edited;
        status.hidden=!edited;
        status.textContent=edited?"Saved evidence changed · reopen to recalculate":"";
      });
    }
    for(const estimate of result.supporting_estimates||[]){
      const row=create("details","ramp-attachment-row ramp-relationship");
      const header=create("summary","ramp-attachment-header ramp-relationship-header");
      const titleBlock=create("span","ramp-relationship-title-block");
      titleBlock.append(create("span","ramp-attachment-title","Airport estimate"));
      const checks=estimate.operational_checks||[];
      const advisory=checks.filter(c=>c.status==="advisory").length,incomplete=checks.filter(c=>c.status==="inconclusive").length;
      const observations=[advisory?advisory+" advisor"+(advisory===1?"y":"ies"):null,incomplete?incomplete+" incomplete":null].filter(Boolean).join(" · ");
      const sub=create("span","ramp-relationship-subtitle",["Non-expense",observations].filter(Boolean).join(" · "));
      titleBlock.append(sub);header.append(titleBlock);
      if(Number.isFinite(estimate.amount)&&/^[A-Z]{3}$/.test(estimate.currency||""))
        header.append(create("span","ramp-attachment-amount",new Intl.NumberFormat(undefined,{style:"currency",currency:estimate.currency}).format(estimate.amount)));
      const estimateStatus=create("span","ramp-relationship-status-box");
      estimateStatus.append(create("span","ramp-attachment-status ramp-attachment-"+(estimate.status==="proposed"?"proposed":"attention"),estimate.status==="proposed"?"Match proposed":"Needs review"));
      header.append(estimateStatus);
      const content=create("div","ramp-relationship-content");
      if(estimate.reference)content.append(create("p","ramp-attachment-context","Reference · "+estimate.reference));
      content.append(create("p","ramp-attachment-context",estimate.status==="proposed"?
        "Matches "+estimate.line_description+" on the handling invoice. Supporting evidence only; not a separate expense.":
        estimate.date_suggestions&&estimate.line_description?"Matches "+estimate.line_description+" in amount and context. Confirm date "+(estimate.date_suggestions.service_date||estimate.date_suggestions.issue_date)+" before reconciliation; not a separate expense.":
        "Same uploaded PDF. Reconciliation needs review; estimate is not a separate expense."));
      if(checks.length){
        const summary=create("div","ramp-operational-summary");
        summary.setAttribute("aria-label","Operational checks");
        for(const check of checks){
          const item=operationalCheckSummary(check);
          if(!item||check.id==="family_operator_prefix"&&check.status==="consistent_reading")continue;
          const line=create("div","ramp-operational-line");
          line.append(create("span","ramp-operational-label",item.label),
            create("span","ramp-operational-value ramp-attachment-"+item.tone,item.value));
          summary.append(line);
        }
        if(summary.childElementCount)content.append(summary);
        const details=create("details","ramp-operational-details");
        details.append(create("summary","","Verification details · "+checks.length+" checks"));
        const explanations=create("div","ramp-operational-explanations");
        for(const check of checks)if(check.message)explanations.append(create("p","",check.message));
        details.append(explanations);content.append(details);
      }
      row.append(header,content);relationships.append(row);
    }
    if(relationships.childElementCount)compact.append(relationships);
    if(externalChecks.length)compact.append(create("p","ramp-external-summary",
      "Billy checked "+externalChecks.length+" unclear public reference(s) online. Review original and sources where needed."));
    // Category is accounting context, independent of the extraction schema.
    const categoryOptions=[["fuel","Fuel"],["handling","Handling"],["taxi","Taxi"],["public_transport","Public transport"],["city_tax","City tax"],["catering","Catering"],["hotel","Hotel"],["pax_gifts","PAX gifts"],["parking","Parking"],["crew_expenses","Crew expenses"],["aircraft_supplies","Aircraft supplies"],["other","Other"],["unknown","Unassigned"]];
    const attachedPayment=profile==="payment_slip"&&!!result.parent_document_id;
    const categoryAllowed=!!result.classification&&type==="invoice"&&!attachedPayment&&!["supplier_statement","generic_document"].includes(profile);
    const suggestedCategory=profile==="public_transport_ticket"&&result.classification?.expense_category==="other"?"public_transport":categoryOptions.some(([key])=>key===result.classification?.expense_category)?result.classification.expense_category:"unknown";
    let reviewedCategory=categoryAllowed?(profile==="payment_slip"?"":suggestedCategory):null;
    let categorySelect=null;
    if(treatmentRequired){
      const wrapper=create("div","ramp-category-row");
      const label=create("label","ramp-category-label","Financial treatment");label.htmlFor="rampFinancialTreatment";
      const select=create("select","ramp-category-select");select.id="rampFinancialTreatment";
      for(const [value,name] of [["","Choose financial treatment"],["standalone_expense","Standalone expense"],["payment_evidence","Payment evidence"]]){
        const option=create("option","",name);option.value=value;select.append(option);
      }
      select.addEventListener("change",()=>{financialTreatment=select.value;paymentPairId=null;operationalDecision=null;paint();});
      wrapper.append(label,select);compact.append(wrapper);
      attachmentRefresh.push(()=>{select.disabled=busy||approvalStarted;});
    }
    if(result.classification){
      const title=profile.replaceAll("_"," ").replace(/\b\w/g,letter=>letter.toUpperCase());
      compact.append(create("p","ramp-profile",categoryAllowed||attachedPayment?title:title+" · "+suggestedCategory.replaceAll("_"," ")));
    }
    if(categoryAllowed){
      const wrapper=create("div","ramp-category-row");
      const label=create("label","ramp-category-label","Expense category");
      label.htmlFor="rampExpenseCategory";
      categorySelect=create("select","ramp-category-select");
      categorySelect.id="rampExpenseCategory";
      if(profile==="payment_slip"){
        const placeholder=create("option","","Select category · suggested: "+(categoryOptions.find(([key])=>key===suggestedCategory)?.[1]||"Unassigned"));
        placeholder.value="";placeholder.disabled=true;categorySelect.append(placeholder);
      }
      for(const [key,name] of categoryOptions){
        const option=create("option","",name);option.value=key;categorySelect.append(option);
      }
      categorySelect.value=reviewedCategory;
      categorySelect.required=true;
      categorySelect.addEventListener("change",()=>{reviewedCategory=categorySelect.value;paint();});
      wrapper.append(label,categorySelect);
      compact.append(wrapper);
    }
    // Successful translations remain visible in each field's original/English
    // detail and in the audit metadata, not as a global warning banner.
    if(translation?.status==="not_applied"&&
      !["en","und"].includes(translation.source_language)){
      compact.append(create("p","ramp-translation-note",
        "Detected "+String(translation.source_language).toUpperCase()+
        " source text. No verified English translations were extracted; review the original."));
    }
    const jar=create("div","ramp-jar");
    jar.setAttribute("role","group");
    jar.setAttribute("aria-label","Document fields. Select a yellow or red segment to verify it.");
    if(result.classification?.integrated_payment_sections)compact.append(create("p","ramp-profile","Integrated receipt and POS payment evidence · one expense"));
    compact.append(jar);
    const progress=create("div","ramp-verification-progress");progress.hidden=true;
    const progressCopy=create("div","ramp-verification-copy");progressCopy.setAttribute("role","status");
    const progressTrack=create("div","ramp-verification-track");progressTrack.setAttribute("role","progressbar");progressTrack.setAttribute("aria-label","Independent verification in progress");
    progressTrack.append(create("span","ramp-verification-line"));progress.append(progressCopy,progressTrack);compact.append(progress);
    const detail=create("section","ramp-field-detail");
    detail.hidden=true;
    const fieldTitle=create("h4","ramp-field-title");
    const sourceTitle=create("p","ramp-source-caption","Original source · AI-estimated area");
    const sourceCrop=create("div","ramp-source-crop");
    const currentCaption=create("p","ramp-value-caption","BILLY EXTRACTED");
    const currentValue=create("div","ramp-current-value");
    const reason=create("p","ramp-reason");
    const normalizedHint=create("p","ramp-normalized-hint");
    normalizedHint.hidden=true;
    const fieldInput=create("input","ramp-field-input");
    fieldInput.type="text";fieldInput.autocomplete="off";fieldInput.hidden=true;
    const calendarMode=create("button","ramp-link","Use calendar");
    calendarMode.type="button";calendarMode.hidden=true;
    const fieldButtons=create("div","ramp-detail-actions");
    const fieldConfirm=create("button","ramp-confirm","Correct");
    const fieldEdit=create("button","ramp-edit","Edit");
    fieldConfirm.type=fieldEdit.type="button";
    const fieldNotPresent=create("button","ramp-not-present","Not on document");
    fieldNotPresent.type="button";
    const fieldCancel=create("button","ramp-close","Close");
    fieldCancel.type="button";
    const onlinePanel=create("section","ramp-online-panel");
    onlinePanel.hidden=true;
    const minorActions=create("div","ramp-minor-actions");
    const inspectOriginal=create("button","ramp-inspect-original","View full document");
    inspectOriginal.type="button";
    minorActions.append(fieldNotPresent,inspectOriginal,fieldCancel);
    fieldButtons.append(fieldConfirm,fieldEdit);
    detail.append(fieldTitle,sourceTitle,sourceCrop,currentCaption,
      currentValue,fieldInput,calendarMode,reason,normalizedHint,onlinePanel,fieldButtons,minorActions);
    compact.append(detail);
    // One desktop viewport anchor in both layouts. The document rail changes
    // only the horizontal coordinate; Jar height and selection never set Y.
    const resultScroller=root.closest?.(".result-body");
    let sourceFrame=null;
    function layoutSourceHandle(){
      sourceFrame=null;
      if(!reviewActive)return;
      const bounds=resultScroller?.getBoundingClientRect?.();
      const viewport=window.innerWidth||0;
      const gutter=Boolean(bounds&&viewport>=901);
      toggleEvidence.dataset.gutter=String(gutter);
      if(!gutter){
        toggleEvidence.dataset.inView="true";
        toggleEvidence.style.left="";
        return;
      }
      const top=Math.max(bounds.top,0),bottom=Math.min(bounds.bottom,window.innerHeight);
      toggleEvidence.dataset.inView=String(bottom-top>=44);
      const rail=sourceOpen?evidence.getBoundingClientRect?.():null;
      const left=rail&&rail.width>0?rail.right+10:bounds.left-30;
      toggleEvidence.style.left=Math.max(4,left)+"px";
    }
    function scheduleSourceHandleLayout(){
      if(sourceFrame!==null)return;
      if(typeof window.requestAnimationFrame==="function")sourceFrame=window.requestAnimationFrame(layoutSourceHandle);
      else layoutSourceHandle();
    }
    const sourceObserver=typeof ResizeObserver==="function"?new ResizeObserver(scheduleSourceHandleLayout):null;
    if(resultScroller)sourceObserver?.observe(resultScroller);
    sourceObserver?.observe(workspace);
    window.addEventListener("scroll",scheduleSourceHandleLayout,true);
    window.addEventListener("resize",scheduleSourceHandleLayout);
    const previousDispose=disposeActiveCrop;
    disposeActiveCrop=()=>{
      previousDispose?.();
      sourceObserver?.disconnect();
      window.removeEventListener?.("scroll",scheduleSourceHandleLayout,true);
      window.removeEventListener?.("resize",scheduleSourceHandleLayout);
      if(sourceFrame!==null)window.cancelAnimationFrame?.(sourceFrame);
      sourceFrame=null;
    };
    setSourceOpen(false);
    const feedback=create("p","ramp-feedback");
    feedback.setAttribute("role","status");feedback.setAttribute("aria-live","polite");
    compact.append(feedback);
    const controls=create("div","ramp-actions");
    const finish=create("button","ramp-primary","Approve & continue");
    finish.type="button";
    controls.append(finish);
    compact.append(controls);

    const localInput=path=>[...advanced.querySelectorAll("[data-evidence-path]")]
      .find(el=>el.dataset.evidencePath===path);
    let syncing=false;
    const markChanged=(path,value)=>{
      if(!paths.includes(path)) {
        paths.push(path);
        state.set(path,{level:"yellow",reason:"New field requires operator confirmation."});
      }
      touched.add(path);
      if(String(valueAt(doc,path)??"")!==String(value??"")){
        documentEdited=true;
        invalidateMathematicalPromotions(state,originalDecisions);
        if(path==="issue_date"&&normalizedData?.fields?.due_date?.resolution==="same_page_invoice_date_order_and_chronology"&&state.has("due_date")&&!humanReviewed.has("due_date"))
          state.set("due_date",{level:"yellow",signal:"normalization_needs_review",reason:"Invoice issue date changed. Confirm the due date and its date format."});
        for(const [p,entry] of verifiedDuringReview)if(!humanReviewed.has(p))state.set(p,{...entry});
        verifiedDuringReview.clear();
      }
      setAt(doc,path,value);
      humanReviewed.delete(path);
      notOnDocument.delete(path);
      state.set(path,{level:"yellow",reason:"Updated by operator; confirm to verify."});
    };
    const saveValue=(path,value)=>{
      const el=localInput(path);
      // The approval draft is authoritative, not the presence of a hidden input.
      // Keep the expanded form synchronized where a matching control exists.
      if(window.BillyReview.setReviewDraftField?.(path,value)!==true){
        reason.hidden=false;reason.textContent="Unable to save this field. Reopen the review and try again.";
        return false;
      }
      if(el)el.value=value??"";
      markChanged(path,value);
      return true;
    };
    const syncFromEvidence=event=>{
      if(syncing)return;
      const el=event.target;
      const path=el?.dataset?.evidencePath;
      if(!path||(!paths.includes(path)&&!Object.hasOwn(doc,path)))return;
      markChanged(path,el.value||null);
      paint();
    };
    advanced.addEventListener("input",syncFromEvidence);
    advanced.addEventListener("change",syncFromEvidence);
    // Adding/removing rows changes the dependency graph. Restore original
    // uncertainty rather than using a proof bound to the old row indexes.
    advanced.addEventListener("click",event=>{
      if(event.target?.closest?.(".review-approve")&&readyToApprove())approvalStarted=true;
      if(!event.target?.closest?.(".review-add-line, .line-remove"))return;
      invalidateMathematicalPromotions(state,originalDecisions);
      documentEdited=true;
      for(const [p,entry] of verifiedDuringReview)if(!humanReviewed.has(p))state.set(p,{...entry});
      verifiedDuringReview.clear();
      paint();
    },true);
    const riskCounts=()=>{
      const count={green:0,blue:0,yellow:0,red:0,pending:0};
      for(const path of paths)count[state.get(path).level]++;
      return count;
    };
    // Blue means explicitly verified by the operator; no AI recheck is required.
    const allResolved=()=>paths.length>0&&(!treatmentRequired||!!financialTreatment)&&(!categoryAllowed||!!reviewedCategory)&&(financialTreatment!=="standalone_expense"||reviewedCategory!=="unknown")&&paths.every(path=>{const entry=state.get(path);return entry.level==="green"||entry.level==="blue"||
        (operationalDecision&&inferred(path)&&["missing_value","missing_critical"].includes(entry.signal));});
    // Preserve all client confirmations only as metadata. They are not OCR confidence.
    const readyToApprove=()=>!busy&&!operationalSaving&&allResolved()&&!groupBlocked;
    window.BillyReview.canApprove=readyToApprove;
    window.BillyReview.rampAudit=()=>({
      ...(treatmentRequired?{financial_treatment:financialTreatment}:{}),
      operational_decision:operationalEdited()?null:operationalDecision,
      payment_pair_expense_id:paymentEdited()?null:paymentPairId,
      ai_recheck_count:0, // No post-confirmation AI review; deferred checks have their own backend audit.
      confidence_engine:{
        version:"1.0",
        field_reviews:paths.slice(0,180).map(field_path=>{
          const initial=initialState.get(field_path);
          const before=valueAt(source,field_path);
          const after=valueAt(doc,field_path);
          const action=notOnDocument.has(field_path)?"absent":
            String(before??"")!==String(after??"")?"corrected":
            humanReviewed.has(field_path)?"confirmed":"unreviewed";
          return {
            field_path,initial_level:initial?.level||"new",
            initial_signal:initial?.signal||"new_field",
            final_level:state.get(field_path)?.level||"unknown",action
          };
        })
      },
      ...(categoryAllowed&&reviewedCategory?{reviewed_category:reviewedCategory}:{}),
      ...(documentDateOverride?{organization_document_date:documentDateOverride}:{}),
      manual_confirmations:[...humanReviewed],
      ambiguity_acknowledgements:[],
      not_on_document:[...notOnDocument],
      final_field_states:paths.map(field_path=>({
        field_path,
        status:notOnDocument.has(field_path)?"not_on_document":state.get(field_path)?.level||"unknown",
        basis:state.get(field_path)?.reason||""
      })),
      final_approval_gate:readyToApprove()?"passed":"not_passed",
      ai_assessment_not_a_calibrated_confidence:true
    });
    // The Lid is an operational view of the same draft, not a second total.
    const lidTone=path=>{
      if(inferred(path))return operationalDecision?"registry-confirmed":"registry-suggested";
      const level=state.get(path)?.level;
      if(level==="red"||level==="yellow")return level;
      if(level==="pending")return "yellow";
      return substantive(valueAt(doc,path))?"lid-neutral":"yellow";
    };
    const lidValue=path=>{
      if(inferred(path))return inferred(path);
      const raw=valueAt(doc,path),f=normalizedData?.fields?.[path];
      return substantive(raw)&&f&&String(raw).trim()===String(f.raw??"").trim()&&
        ["ok","normalized","unchanged"].includes(f.status)&&f.value!=null?f.value:raw;
    };
    const lidDate=()=>{
      if(documentDateOverride)return {value:documentDateOverride,tone:"lid-neutral"};
      const keys=type==="fuel_release"?["delivery_date"]:profile==="payment_slip"?["issue_date","payment_date"]:profile==="public_transport_ticket"?["issue_date","service_date","ticket_valid_from"]:["issue_date","service_date","receipt_date","delivery_date"];
      for(const path of keys){
        if(!substantive(valueAt(doc,path)))continue;
        const day=isoDate(String(lidValue(path)??"").split("T")[0]);
        const tone=lidTone(path);
        return {value:day||String(valueAt(doc,path)),tone:tone==="lid-neutral"&&!day?"yellow":tone};
      }
      return {value:"",tone:"yellow"};
    };
    const openLidField=path=>{
      if(!state.has(path))state.set(path,classification(path,doc,type,regions,warnings,profile));
      openEditor(path);
    };
    function paintLid(){
      const lid=create("div","ramp-lid");
      lid.setAttribute("role","group");lid.setAttribute("aria-label","Operational document fields");
      const date=lidDate(),amount=lidValue("grand_total"),currency=lidValue("currency");
      const moneyTone=type==="fuel_release"?"lid-neutral":lidTone("grand_total")!=="lid-neutral"?lidTone("grand_total"):lidTone("currency");
      const cells=[
        ["aircraft_registration","Aircraft","Aircraft",lidValue("aircraft_registration"),lidTone("aircraft_registration"),()=>openLidField("aircraft_registration")],
        ["flight_number","Flight number","Flights",lidValue("flight_number"),lidTone("flight_number"),()=>openLidField("flight_number")],
        ["document_date","Document date","Calendar",date.value,date.tone,openLidDate],
        ["grand_total","Final amount","Money",type==="fuel_release"?"N/A":substantive(amount)?[amount,currency].filter(substantive).join(" "):"",moneyTone,
          type==="fuel_release"?null:()=>openLidField(substantive(amount)&&lidTone("grand_total")==="lid-neutral"&&lidTone("currency")!=="lid-neutral"?"currency":"grand_total")]
      ];
      for(const [path,label,glyph,value,tone,action] of cells){
        const button=create("button","ramp-segment ramp-lid-field ramp-"+tone);
        button.type="button";button.dataset.lidField=path;
        const display=substantive(value)?String(value):"—";
        button.setAttribute("title",label+": "+display);
        button.setAttribute("aria-label",label+": "+display+(inferred(path)?", "+reviewState(path).reason:tone==="lid-neutral"?"":", needs attention"));
        button.setAttribute("aria-pressed",String(selected===path||path==="document_date"&&selected==="__lid_document_date"));
        const symbol=window.BillyDocumentsHub?.icon?.(glyph,"ramp-lid-icon")||create("span","ramp-lid-icon",({"Aircraft":"✈","Flights":"↗","Calendar":"▦","Money":"¤"})[glyph]);
        symbol.setAttribute("aria-hidden","true");
        button.append(symbol,create("span","ramp-lid-value",display));
        if(inferred(path))button.append(create("span","ramp-registry-label",operationalDecision?"Registry ✓":"Registry"));
        if(action)button.addEventListener("click",action);else button.disabled=true;
        lid.append(button);
      }
      jar.append(lid);
    }
    function paint(){
      for(const refresh of attachmentRefresh)refresh();
      jar.replaceChildren();
      paintLid();
      let index=0;
      for(const path of reviewPaths()){
        const item=reviewState(path),button=create("button","ramp-segment ramp-"+item.level);
        button.type="button";
        button.setAttribute("aria-label",labelFor(path,type,doc,profile)+": "+
          (item.level==="blue"?"checked by operator":item.level)+". "+item.reason);
        button.setAttribute("title",labelFor(path,type,doc,profile)+" · "+item.reason);
        button.setAttribute("aria-pressed",String(selected===path));
        button.dataset.fieldPath=path;
        index++;
        if(inferred(path)){button.append(create("span","ramp-registry-label",labelFor(path,type,doc,profile)),create("span","ramp-registry-value",inferred(path)));}
        else if(item.level==="blue"){
          const icon=create("span","ramp-segment-check","✓");
          icon.setAttribute("aria-hidden","true");
          button.append(icon);
        }else if(item.level==="pending"){const ring=create("span","ramp-pending-ring");ring.setAttribute("aria-hidden","true");button.append(ring);}
        else button.append(create("span","ramp-segment-number",String(index).padStart(2,"0")));
        button.addEventListener("click",()=>openEditor(path));
        jar.append(button);
      }
      const totals=riskCounts();
      const pending=totals.pending;
      progress.hidden=!verificationPending||pending===0;
      progressCopy.textContent="Checking "+pending+" field"+(pending===1?"":"s")+" · Review can continue";
      const needsReview=paths.map(path=>[path,state.get(path)]).filter(([path,value])=>
        (value.level==="red"||value.level==="yellow")&&!humanReviewed.has(path)&&!(operationalDecision&&inferred(path)&&["missing_value","missing_critical"].includes(value.signal)));
      // Each flagged field is explicitly resolved by the operator; no second model call.
      finish.hidden=!readyToApprove();
      finish.disabled=busy;
      if(categorySelect){categorySelect.disabled=busy||approvalStarted;categorySelect.classList.toggle("ramp-category-pending",!reviewedCategory);}
      if(busy)feedback.textContent="Saving approved document…";
      else if(groupBlocked)feedback.textContent=result.parent_document_id?"Approve and archive the parent first.":"Resolve attachment processing before approval; reopen this review.";
      else if(treatmentRequired&&!financialTreatment)feedback.textContent="Select financial treatment before approval.";
      else if(categoryAllowed&&!reviewedCategory)feedback.textContent="Select an expense category (or Unassigned) before approval.";
      else if(needsReview.length)
        feedback.textContent="Verify "+needsReview.length+" highlighted field(s), then approve.";
      else if(pending)feedback.textContent="You can check the grey fields yourself or continue when Billy finishes.";
      else feedback.textContent="Review complete. Operator-verified fields are blue. Ready to approve.";
    }
    const isFuelDate=path=>type==="fuel_release"&&path==="delivery_date";
    const dateOnlyPaths=new Set(["issue_date","payment_date","due_date","delivery_date","service_date","document_date","check_in_date","check_out_date","stay_start","stay_end"]);
    const isCalendarDate=path=>path==="__lid_document_date"||isFuelDate(path)||dateOnlyPaths.has(path)&&(
      (profile==="payment_slip"&&["issue_date","payment_date"].includes(path))||normalizationIssues.some(issue=>issue.field_path===path));
    const suggestedCalendarDate=path=>{
      const canonical=normalizedData?.fields?.[path];
      return isCalendarDate(path)&&String(valueAt(doc,path)??"").trim()===canonical?.raw?
        isoDate(canonical.suggested_value):"";
    };
    const isoDate=raw=>{
      const m=String(raw??"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if(!m||+m[1]<1900||+m[1]>2100)return "";
      const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
      return d.getUTCFullYear()===+m[1]&&d.getUTCMonth()+1===+m[2]&&d.getUTCDate()===+m[3]?m[0]:"";
    };
    // This parser is for an explicit human entry, never ambiguous OCR.
    const calendarEntry=raw=>{
      const text=String(raw??"").trim();
      const dotted=text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      return isoDate(dotted?dotted[3]+"-"+dotted[2].padStart(2,"0")+"-"+dotted[1].padStart(2,"0"):text);
    };
    const dateEditorMode=(native,value)=>{
      fieldInput.type=native?"date":"text";
      fieldInput.min=native?"1900-01-01":"";fieldInput.max=native?"2100-12-31":"";
      fieldInput.placeholder=native?"":"DD.MM.YYYY or YYYY-MM-DD";
      fieldInput.value=value||"";
      fieldInput.setAttribute("aria-label",native?"Confirm calendar date":"Confirm date (DD.MM.YYYY or YYYY-MM-DD)");
      calendarMode.textContent=native?"Type date instead":"Use calendar";
    };
    calendarMode.addEventListener("click",()=>{
      if(!editMode||!selected||!isCalendarDate(selected))return;
      const native=fieldInput.type!=="date",value=calendarEntry(fieldInput.value);
      dateEditorMode(native,value);
      reason.hidden=false;reason.textContent=native?"Select the actual calendar date shown on the document.":"Enter the actual date as DD.MM.YYYY or YYYY-MM-DD.";
      fieldInput.focus();
    });
    function setEditMode(enabled){
      editMode=enabled;
      calendarMode.hidden=!(enabled&&isCalendarDate(selected));
      if(enabled&&isCalendarDate(selected)){
        const raw=valueAt(doc,selected);
        const canonical=normalizedData?.fields?.[selected];
        dateEditorMode(true,isoDate(raw)||suggestedCalendarDate(selected)||(String(raw??"").trim()===canonical?.raw?isoDate(canonical.value):""));
        reason.hidden=false;reason.textContent="Original reading: "+(raw||"not available")+". Select the actual calendar date shown on the document.";
      }else if(!enabled){fieldInput.type="text";fieldInput.min="";fieldInput.max="";fieldInput.placeholder="";fieldInput.value=valueAt(doc,selected)??"";fieldInput.setAttribute("aria-label","Field value");}
      else if(selected===airportPath){fieldInput.type="text";fieldInput.value=valueAt(doc,selected)||suggestedAirport(selected)?.icao||"";fieldInput.setAttribute("aria-label","Airport ICAO or IATA code");}
      
      const missing=!substantive(valueAt(doc,selected));
      fieldInput.hidden=!enabled;
      currentValue.hidden=enabled||missing;
      currentCaption.hidden=enabled||missing;
      fieldConfirm.textContent=enabled?(isCalendarDate(selected)?"Confirm date":missing?"Save value":"Save correction"):missing?"Enter value":suggestedCalendarDate(selected)?"Confirm "+suggestedCalendarDate(selected):"Correct";
      fieldConfirm.disabled=!enabled&&!missing&&!substantive(valueAt(doc,selected));
      fieldEdit.textContent=enabled?"Cancel edit":missing?"Not on document":"Edit";
      if(enabled)fieldInput.focus();
      else fieldConfirm.focus();
    }
    function openLidDate(){
      if(busy||approvalStarted)return;
      selected="__lid_document_date";editMode=true;
      detail.className="ramp-field-detail";
      fieldTitle.textContent="Document date";
      onlinePanel.replaceChildren();onlinePanel.hidden=true;
      cropper?.cancel();sourceCrop.replaceChildren();sourceCrop.hidden=true;sourceTitle.hidden=true;
      currentValue.hidden=true;currentCaption.hidden=true;normalizedHint.hidden=true;
      reason.hidden=false;reason.textContent="Enter the actual document date from the source or operational records. This does not change the extracted date or payment evidence.";
      fieldNotPresent.hidden=true;fieldEdit.hidden=true;fieldInput.hidden=false;
      calendarMode.hidden=false;dateEditorMode(true,isoDate(lidDate().value));
      fieldConfirm.disabled=false;fieldConfirm.textContent="Confirm date";
      inspectOriginal.textContent="View document";
      detail.hidden=false;paint();fieldInput.focus();detail.scrollIntoView?.({block:"nearest",behavior:"smooth"});
    }
    function closeEditor(){
      selected=null;editMode=false;
      onlinePanel.replaceChildren();
      onlinePanel.hidden=true;
      cropper?.cancel();
      sourceCrop.replaceChildren();
      detail.hidden=true;paint();
    }
    function nextAttention(afterPath){
      // Keep the user's place: next unresolved segment, wrapping if needed.
      const i=paths.indexOf(afterPath);
      const ordered=[...paths.slice(i+1),...paths.slice(0,i+1)];
      const next=ordered.find(path=>{
        const entry=state.get(path);
        return entry&&(entry.level==="yellow"||entry.level==="red")&&!humanReviewed.has(path)&&!(operationalDecision&&inferred(path)&&["missing_value","missing_critical"].includes(entry.signal));
      });
      if(next){openEditor(next);return;}
      closeEditor();
      if(!finish.hidden){
        feedback.textContent="Ready for approval";
        finish.focus();
      }
    }
    function openEditor(path){
      if(busy||approvalStarted||(!state.has(path)&&!inferred(path)))return;
      selected=path;
      if(inferred(path)){
        editMode=false;detail.className="ramp-field-detail ramp-registry-detail";
        fieldTitle.textContent=labelFor(path,type,doc,profile);
        currentCaption.textContent=operationalDecision?"REGISTRY · CONFIRMED":"REGISTRY · SUGGESTED";
        currentCaption.hidden=false;currentValue.hidden=false;currentValue.textContent=reviewValue(path);
        fieldInput.type="text";fieldInput.value=reviewValue(path);fieldInput.hidden=true;
        sourceTitle.hidden=true;sourceCrop.hidden=true;cropper?.cancel();sourceCrop.replaceChildren();
        onlinePanel.hidden=true;onlinePanel.replaceChildren();normalizedHint.hidden=true;calendarMode.hidden=true;
        reason.hidden=false;reason.textContent=reviewState(path).reason;
        fieldConfirm.disabled=false;fieldConfirm.textContent=operationalDecision?"Done":"Accept suggestion";
        fieldEdit.hidden=false;fieldEdit.textContent="Edit source value";fieldNotPresent.hidden=true;
        inspectOriginal.textContent="View document";detail.hidden=false;paint();
        detail.scrollIntoView?.({block:"nearest",behavior:"smooth"});return;
      }
      currentCaption.textContent="BILLY EXTRACTED";
      fieldEdit.hidden=false;
      const entry=state.get(path);
      const missing=!substantive(valueAt(doc,path));
      detail.className=missing?"ramp-field-detail ramp-missing":"ramp-field-detail";
      onlinePanel.replaceChildren();
      onlinePanel.hidden=true;
      if(path==="aircraft_registration"&&fleetAssessment&&["needs_review","corrected"].includes(fleetAssessment.status)){
        onlinePanel.hidden=false;
        onlinePanel.append(create("p","ramp-online-status","Billy · Fleet Intelligence"));
        if(fleetAssessment.status==="corrected"){
          onlinePanel.append(create("p","ramp-online-description","Automatically resolved: "+fleetAssessment.original+" → "+fleetAssessment.value+" · "+fleetAssessment.observed_type));
        }else{
          onlinePanel.append(create("p","ramp-online-description","Select the aircraft supported by the document. An external aircraft can be confirmed using the manual editor."));
          const picker=create("select","ramp-field-input");
          picker.setAttribute("aria-label","Fleet aircraft");
          const placeholder=create("option","","Select aircraft");placeholder.value="";picker.append(placeholder);
          for(const aircraft of fleetAssessment.fleet||[]){
            const option=create("option","",aircraft.registration+" · "+aircraft.type);option.value=aircraft.registration;picker.append(option);
          }
          picker.value=fleetAssessment.suggested_registration||"";
          const selectButton=create("button","ramp-confirm","Confirm aircraft");selectButton.type="button";selectButton.disabled=!picker.value;
          picker.addEventListener("change",()=>{selectButton.disabled=!picker.value;});
          selectButton.addEventListener("click",()=>{
            if(selected!==path||!picker.value)return;
            if(!saveValue(path,picker.value))return;
            humanReviewed.add(path);
            state.set(path,{level:"blue",reason:"Aircraft selected and verified by operator."});nextAttention(path);
          });
          onlinePanel.append(picker,selectButton);
        }
      }
      const publicCheck=externalChecks.find(item=>item.field_path===path);
      if(publicCheck){
        onlinePanel.hidden=false;
        const message=publicCheck.status==="possible_match"&&publicCheck.suggested_name?
          "Possible public match: "+publicCheck.suggested_name:
          publicCheck.status==="conflicting"?"Multiple plausible public identities.":
          publicCheck.status==="unavailable"?"Online lookup unavailable.":
          "Identity not confirmed from public sources.";
        onlinePanel.append(create("p","ramp-online-status","Billy · External Double-Check"));
        onlinePanel.append(create("p","ramp-online-description",message));
        if(publicCheck.airport_icao)onlinePanel.append(create("p","ramp-online-description","Airport code: "+publicCheck.airport_icao));
        if(publicCheck.explanation)onlinePanel.append(create("p","ramp-online-description",String(publicCheck.explanation).slice(0,230)));
        const sources=create("div","ramp-online-sources");
        for(const source of (Array.isArray(publicCheck.sources)?publicCheck.sources:[]).slice(0,4)){
          try{
            const u=new URL(source.url);
            if(u.protocol!=="https:")continue;
            const a=create("a","ramp-online-link",String(source.title||"Public source").slice(0,95));
            a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";sources.append(a);
          }catch{}
        }
        onlinePanel.append(sources);
        if(typeof publicCheck.search_suggestions==="string"&&publicCheck.search_suggestions){
          const widget=create("iframe","ramp-search-suggestions");
          widget.title="Google Search suggestions";
          widget.setAttribute("sandbox","allow-popups allow-popups-to-escape-sandbox");
          widget.setAttribute("referrerpolicy","no-referrer");
          widget.srcdoc=publicCheck.search_suggestions;onlinePanel.append(widget);
        }
        onlinePanel.append(create("p","ramp-online-disclaimer",
          "Public sources are suggestions, not proof of wording printed on this document. Billy never fills this field automatically."));
      }
      fieldTitle.textContent=labelFor(path,type,doc,profile)+(missing?" · Missing":"");
      const originalValue=valueAt(doc,path);
      fieldInput.value=originalValue??"";
      const displayed=path==="aircraft_registration"?
        (window.BillyReview?.displayRegistration?.(originalValue,normalizedData)??originalValue):
        path==="merchant_city"&&normalizedData?.fields?.merchant_city?.resolution==="french_postal_locality"&&
          normalizedData.fields.merchant_city.raw===String(originalValue??"").trim()?normalizedData.fields.merchant_city.value:originalValue;
      currentValue.textContent=missing?"":String(displayed);
      fieldNotPresent.textContent=notOnDocument.has(path)?"Not on document ✓":"Not on document";
      fieldNotPresent.hidden=missing;
      inspectOriginal.textContent=missing?"View document":"View full document";
      sourceTitle.hidden=missing;
      sourceCrop.hidden=missing;
      reason.hidden=missing;
      const pair=translatedPaths.get(path);
      reason.textContent=entry.reason+(pair?
        " Original ("+String(translation.source_language||"source").toUpperCase()+
        "): "+pair.source_text+". English result: "+pair.english_text+".":"");
      const dateProof=(result.semantic_corrections||[]).find(c=>c.field_path===path&&c.reason==="same_day_fuel_date_order"&&c.value===originalValue);
      const canonical=normalizedData?.fields?.[path];
      const canShow=canonical&&canonical.value!==null&&canonical.value!==undefined&&
        String(valueAt(doc,path)??"").trim()===canonical.raw&&
        String(canonical.value)!==canonical.raw;
      normalizedHint.hidden=!canShow;
      normalizedHint.textContent=canShow?(path==="aircraft_registration"&&String(displayed)===String(canonical.value)?
        "Original OCR: "+canonical.raw:"Inventory format: "+String(canonical.value)+
        (canonical.unit?" "+canonical.unit:"")):"";
      const routePrefix=path==="route_from"?"pickup":path==="route_to"?"dropoff":null;
      if(routePrefix&&String(valueAt(doc,path)??"")===String(originalValue??"")){
        const routeValues=normalizedData?.values||{};
        const airport=[routeValues[routePrefix+"_airport_icao"],routeValues[routePrefix+"_airport_iata"],routeValues[routePrefix+"_airport_country"]].filter(Boolean);
        if(airport.length){normalizedHint.hidden=false;normalizedHint.textContent=airport.join(" · ")+" - airport catalog match from printed route.";}
      }
      if(path===airportPath&&!valueAt(doc,path)){
        const candidate=suggestedAirport(path);
        normalizedHint.hidden=false;
        normalizedHint.textContent=candidate?"Suggested delivery airport: "+candidate.icao+" / "+candidate.iata+" · Confirm from source or operational records.":"Enter the actual service airport (ICAO or IATA), or mark Not on document if unknown.";
      }
      if(path==="release_number"&&canonical?.suggested_value&&!valueAt(doc,path)){
        normalizedHint.hidden=false;normalizedHint.textContent="Suggested release reference: "+canonical.suggested_value+" · Printed meter sequence; confirm before using it as the document reference.";
      }
      if(path==="merchant_city"&&canonical?.resolution==="french_postal_locality"&&String(originalValue??"").trim()===canonical.raw){
        normalizedHint.hidden=false;normalizedHint.textContent="Printed postal locality: "+canonical.postal_locality+".";
      }
      if(path.endsWith(".vat_rate")&&canonical?.value==="excluded"){
        normalizedHint.hidden=false;normalizedHint.textContent="VAT excluded · full invoice base and printed tax cells reconcile. Original reading: "+canonical.raw;
      }
      if(path.endsWith(".vat_rate")&&canonical?.value==="exempt"){
        normalizedHint.hidden=false;normalizedHint.textContent="VAT exempt · not a zero-rated supply. Original reading: "+canonical.raw;
      }
      if(path.endsWith(".vat_rate")&&canonical?.resolution==="tax_column_and_invoice_arithmetic"){
        normalizedHint.hidden=false;normalizedHint.textContent="VAT rate "+canonical.value+"% · corroborated by the printed column and invoice totals.";
      }
      if(canonical?.tax_id_suggestion_source==="independent_visual_read"&&canonical.suggested_value&&String(originalValue??"")===canonical.raw){
        normalizedHint.hidden=false;normalizedHint.textContent="Independent visual reread suggests "+canonical.suggested_value+". Confirm the actual printed number using Edit.";
      }
      if(canonical?.tax_id_checksum_candidates?.length&&String(originalValue??"")===canonical.raw){
        normalizedHint.hidden=false;normalizedHint.textContent+=(normalizedHint.textContent?" · ":"")+"Checksum-valid alternatives (not verified): "+canonical.tax_id_checksum_candidates.join(", ")+". Compare with the original.";
      }
      if(canonical?.tax_id_public_candidate&&String(originalValue??"")===canonical.raw){
        normalizedHint.hidden=false;normalizedHint.textContent+=(normalizedHint.textContent?" · ":"")+"Public company sources suggest "+canonical.tax_id_public_candidate+" (not proof of the printed number).";
      }
      if(canonical?.regression_previous_value){normalizedHint.hidden=false;normalizedHint.textContent+=(normalizedHint.textContent?" · ":"")+"Previous localized reading: "+canonical.regression_previous_value+". "+(canonical.regression_visual_candidate?"New crop suggests "+canonical.regression_visual_candidate+". ":"")+"Verify against the original; prior OCR is not proof.";}
      if(canonical?.suggestion_source==="semantic_interpretation"&&String(valueAt(doc,path)??"").trim()===canonical.raw&&canonical.suggested_value!=null){
        normalizedHint.hidden=false;
        normalizedHint.textContent="Suggested interpretation: "+String(canonical.suggested_value)+" · Original: "+canonical.raw+" · Verify before confirming.";
      }
      const suggestedDate=suggestedCalendarDate(path);
      if(suggestedDate){normalizedHint.hidden=false;normalizedHint.textContent="Suggested calendar date: "+suggestedDate+" · Confirm or edit to resolve the date order.";}
      if(dateProof){normalizedHint.hidden=false;normalizedHint.textContent="Original OCR: "+dateProof.original+" · Date order resolved using scan day "+dateProof.reference_day+"."; }
      if(canonical?.airport_identity&&String(originalValue??"").trim()===canonical.raw){
        const a=canonical.airport_identity;
        normalizedHint.hidden=false;normalizedHint.textContent=[a.icao,a.iata,String(a.name??"").replace(/[\u2013\u2014]/g,"-")].filter(Boolean).join(" · ")+" - catalog identity, not proof of OCR.";
      }
      const region=regions.find(item=>item.field_path===path&&
        window.BillyQuickVerifyCrop?.validRegion(item));
      sourceTitle.textContent=region?
        "Original source · page "+region.page+" · AI-estimated area":
        "Original source · location unavailable";
      if(missing){
        // No source value: a blank crop/placeholder adds noise and implies evidence.
        cropper?.cancel();
        sourceCrop.replaceChildren();
      }else if(cropper)void cropper.show(region,sourceCrop);
      else {
        sourceCrop.replaceChildren(
          create("p","ramp-crop-status","Source crop unavailable · inspect the original document."));
      }
      detail.hidden=false;
      setEditMode(false);
      paint();
      detail.scrollIntoView?.({block:"nearest",behavior:"smooth"});
    }
    fieldCancel.addEventListener("click",closeEditor);
    inspectOriginal.addEventListener("click",()=>{
      setSourceOpen(true);
      if(window.matchMedia?.("(max-width: 900px)")?.matches)evidence.scrollIntoView?.({block:"nearest",behavior:"smooth"});
    });
    fieldEdit.addEventListener("click",()=>{
      if(!selected)return;
      if(inferred(selected)){
        // Editing is an explicit source correction, never an implicit acceptance.
        const path=selected;registryClear?.();openLidField(path);setEditMode(true);return;
      }
      if(!editMode&&!substantive(valueAt(doc,selected))){
        // Missing fields are a two-choice decision, with no disabled Correct.
        fieldNotPresent.click();
        return;
      }
      if(editMode)fieldInput.value=valueAt(doc,selected)??"";
      setEditMode(!editMode);
    });
    fieldNotPresent.addEventListener("click",()=>{
      if(!selected)return;
      const path=selected;
      if(isCalendarDate(path)&&substantive(valueAt(doc,path))&&
        !window.confirm("A date was read on this document. Only mark it absent if no date actually appears. Remove the date?"))return;
      // "Absent" is an operator assertion, never an AI reading or a guessed empty value.
      if(!saveValue(path,null))return;
      notOnDocument.add(path);
      humanReviewed.add(path);
      state.set(path,{level:"blue",reason:"Operator confirmed absent on the source document. AI did not read a value."});
      nextAttention(path);
    });
    fieldInput.addEventListener("keydown",event=>{
      if(event.key==="Enter"){event.preventDefault();fieldConfirm.click();}
      if(event.key==="Escape"){event.preventDefault();fieldCancel.click();}
    });
    fieldConfirm.addEventListener("click",()=>{
      if(!selected)return;
      if(inferred(selected)){if(operationalDecision)closeEditor();else registryAccept?.();return;}
      if(selected==="__lid_document_date"){
        const day=calendarEntry(fieldInput.value);
        if(!day){reason.hidden=false;reason.textContent="Enter a valid calendar date.";fieldInput.focus();return;}
        documentDateOverride=day;closeEditor();return;
      }
      if(!editMode&&!substantive(valueAt(doc,selected))){
        setEditMode(true); // Enter value, then save through the same button.
        return;
      }
      const path=selected;
      const entered=editMode?fieldInput.value.trim():suggestedCalendarDate(path)||String(valueAt(doc,path)??"").trim();
      const value=editMode&&isCalendarDate(path)?calendarEntry(entered):entered;
      if(path==="aircraft_registration"&&fleetAssessment?.status==="needs_review"&&!editMode){
        reason.hidden=false;reason.textContent="Select a fleet aircraft above, or use Edit to explicitly verify an external registration.";
        return;
      }
      if(!value){
        if(isCalendarDate(path)){
          if(fieldInput.type==="date")dateEditorMode(false,"");
          reason.hidden=false;reason.textContent="Select a valid calendar date before confirming. Type DD.MM.YYYY or YYYY-MM-DD.";fieldInput.focus();
        }
        else feedback.textContent="Enter a value using Edit, or mark it Not on document.";
        return;
      }
      if(["flight_number","arrival_flight_number","departure_flight_number"].includes(path)&&/^YR[-\s]?[A-Z]{3}$/i.test(value.normalize("NFKC").replace(/[\u2010-\u2015]/g,"-"))){
        reason.hidden=false;
        reason.textContent="This is an aircraft registration, not a flight number. Enter the actual flight number, or choose Not on document.";
        return;
      }
      // A fuel delivery date must be a real calendar date, not just a
      // confirmed transcription, when normalization could not resolve it.
      if(isCalendarDate(path)&&(
        normalizationIssues.some(issue=>issue.field_path===path)||editMode)){
        if(!isoDate(value)){
          if(!editMode)setEditMode(true);
          reason.hidden=false;
          reason.textContent="Original reading: "+String(valueAt(doc,path)??"")+". Select a valid calendar date before confirming.";
          return;
        }
      }
      const before=valueAt(doc,path);
      const current=state.get(path);
      const changed=value!==String(before??"");
      if(changed&&!saveValue(path,value))return;
      humanReviewed.add(path);
      state.set(path,{level:"blue",reason:changed?
        "Corrected and verified by operator.":"Confirmed by operator; visual AI agreement is not claimed."});
      nextAttention(path);
    });
    finish.addEventListener("click",()=>{
      if(!readyToApprove())return;
      const oldButton=advanced.querySelector(".review-approve");
      if(!oldButton){feedback.textContent="Approval control is unavailable.";return;}
      approvalStarted=true;
      finish.disabled=true;
      oldButton.click();
      // Existing approval routine emits billy:document-approved after the server confirms.
      // A failed request leaves the operator here with the complete advanced error.
    });

    window.addEventListener("billy:approval-failed",event=>{
      const message=String(event.detail?.message||"Approval failed.");
      approvalStarted=false;
      paint();feedback.textContent=message;
    });
    // A separate request starts only after the review has been rendered.
    // It may fail, be interrupted, or finish after approval; none of those
    // cases may replace a human decision or block a manually resolved field.
    async function verifyWhileReviewing(){
      if(!verificationPlan||!reviewActive)return;
      verificationPending=true;paint();
      try{
        const form=new FormData();
        form.set("file",sourceFile,sourceFile.name);
        form.set("extraction_id",result.extraction_id);
        const headers=await getHeaders();
        if(!reviewActive||approvalStarted||controller.signal.aborted)return;
        const response=await fetch(endpoint+"/api/vision/review-verification",{method:"POST",body:form,headers,signal:controller.signal});
        const data=await response.json();
        if(!response.ok||data.status!=="complete"||!reviewActive||approvalStarted||!root.contains(compact))return;
        const plannedDates=new Set(verificationPlan.date_paths||[]),plannedEntities=new Set(verificationPlan.entity_paths||[]);
        for(const p of data.confirmed_paths||[]){
          if(!plannedDates.has(p)||!state.has(p)||touched.has(p)||humanReviewed.has(p)||documentEdited||selected===p||
            String(valueAt(doc,p)??"")!==String(valueAt(source,p)??""))continue;
          verifiedDuringReview.set(p,{...(pendingFallback.get(p)||state.get(p))});
          state.set(p,{level:"green",signal:"review_time_date_verified",reason:"No outstanding verification issue."});
        }
        for(const suggestion of data.date_suggestions||[]){
          const p=suggestion.field_path;
          if(!plannedDates.has(p)||!state.has(p)||touched.has(p)||humanReviewed.has(p)||typeof suggestion.verified_date!=="string")continue;
          const previous=pendingFallback.get(p)||state.get(p);
          const message="Independent date reading: "+suggestion.verified_date+". Compare both readings with the original.";
          state.set(p,{level:previous.level==="red"?"red":"yellow",signal:"review_time_date_conflict",reason:message});
          if(selected===p&&!editMode)reason.textContent=message;
        }
        for(const check of data.external_checks?.checks||[]){
          if(!plannedEntities.has(check.field_path)||touched.has(check.field_path)||humanReviewed.has(check.field_path))continue;
          externalChecks.push(check);
        }
      }catch{/* Original flags remain; human verification is always available. */}
      finally{
        verificationPending=false;
        if(reviewActive&&!approvalStarted&&root.contains(compact)){
          for(const [p,entry] of pendingFallback)if(state.get(p)?.level==="pending"){
            state.set(p,{...entry});
            if(selected===p&&!editMode)reason.textContent=entry.reason;
          }
          paint();
        }
      }
    }
    paint();
    if(verificationPlan)void verifyWhileReviewing();
  }
  window.BillyReview.render=function(result,endpoint,getHeaders,sourceFile){
    if(disposeActiveCrop){disposeActiveCrop();disposeActiveCrop=null;}
    window.BillyReview.canApprove=null;
    window.BillyReview.rampAudit=null;
    originalRender(result,endpoint,getHeaders,sourceFile);
    mount(result,endpoint,getHeaders,sourceFile);
  };
})();
