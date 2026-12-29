/* Temporary Skylegs adapter. No raw workbook, client details, crew identities,
   remarks, or workbook formulas are transmitted. Permanent leg IDs are server-owned. */
(function(root){
  "use strict";
  const col=s=>[...s].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
  const cell=(row,c)=>String(row[col(c)]??"").trim();
  const normalized=s=>String(s??"").replace(/\s+/g," ").trim().toLowerCase();
  const header1={A:"ATL number",B:"Mission Number",C:"Status",D:"Aircraft",E:"Callsign",F:"Category",G:"Scheduled departure",I:"Estimated departure",N:"Estimated arrival",T:"Actual date",U:"Actual departure",Y:"Actual arrival",AQ:"Passengers",BJ:"Fuel",DI:"Handler"};
  const header2={G:"Date",H:"OBT (utc)",I:"Date",J:"OBT (utc)",K:"TOT (utc)",L:"ICAO",N:"ICAO",P:"LDT (utc)",Q:"IBT (utc)",U:"OBT (utc)",V:"TOT (utc)",W:"ICAO",Y:"ICAO",AA:"LDT (utc)",AB:"IBT (utc)",AQ:"Scheduled",AR:"Actual",BM:"Uplift",BN:"Density",BT:"Uplift",BU:"Density",BX:"Fuel type",BY:"Fuel unit",BZ:"Fuel uplift unit",DI:"Departure",DJ:"Arrival"};
  function date(raw){
    if(!raw)return null;
    let iso=null;
    if(/^\d{4,5}(?:\.\d+)?$/.test(raw)){
      const serial=Number(raw);
      if(serial<36526||serial>=73416)throw Error("Excel date outside supported range.");
      iso=new Date(Date.UTC(1899,11,30)+Math.floor(serial)*86400000).toISOString().slice(0,10);
    }else if(/^\d{4}-\d{2}-\d{2}$/.test(raw))iso=raw;
    else{
      const m=raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
      if(m)iso=m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");
    }
    const t=iso&&new Date(iso+"T00:00:00Z");
    if(!iso||!t||!Number.isFinite(t.getTime())||t.toISOString().slice(0,10)!==iso||iso<"2000-01-01"||iso>"2100-12-31")throw Error("Unrecognized calendar date.");
    return iso;
  }
  function clock(raw){
    if(!raw)return null;
    const m=raw.match(/^(\d{1,2}):([0-5]\d)(?::00)?$/);
    if(!m||Number(m[1])>23)throw Error("Expected an explicit UTC clock time.");
    return m[1].padStart(2,"0")+":"+m[2];
  }
  function num(raw,integer=false){
    if(raw==="")return null;
    if(!/^\d+(?:[.,]\d+)?$/.test(raw))throw Error("Invalid nonnegative numeric value.");
    const n=Number(raw.replace(",","."));
    if(!Number.isFinite(n)||n>1e8||integer&&(!Number.isInteger(n)||n>1000))throw Error("Numeric value outside supported range.");
    return n;
  }
  function str(raw,max=160){
    if(!raw)return null;
    if(raw.length>max||/[\u0000-\u001f<>]/.test(raw))throw Error("Invalid text value.");
    return raw;
  }
  function ident(raw,pattern,optional=false){
    if(!raw&&optional)return null;
    const s=raw.toUpperCase();
    if(!pattern.test(s))throw Error("Invalid or missing flight identity.");
    return s;
  }
  function legKey(r){return JSON.stringify([r.mission_number,r.flight_number,r.aircraft_registration,r.departure_icao,r.arrival_icao,r.scheduled_date,r.scheduled_obt]);}
  function parseRows(rows){
    if(!Array.isArray(rows)||rows.length<3||rows.length>2004)throw Error("Export must contain two header rows and 1–2,000 flight legs.");
    for(const [c,v] of Object.entries(header1))if(normalized(cell(rows[0],c))!==normalized(v))throw Error("Unexpected Skylegs header "+c+"1. Use Flights list (XLS), with UTC and post-flight data enabled.");
    for(const [c,v] of Object.entries(header2))if(normalized(cell(rows[1],c))!==normalized(v))throw Error("Unexpected Skylegs header "+c+"2. Copy both header rows and all columns.");
    const result=[],keys=new Set();
    for(let i=2;i<rows.length;i++){
      const row=rows[i],get=c=>cell(row,c);
      if(!get("B")&&!get("C")&&!get("D")&&(/^(?:total|average)$/i.test(get("A"))||!row.some(v=>String(v??"").trim())))continue;
      try{
        const r={
          atl_number:ident(get("A"),/^[A-Z0-9-]{1,32}$/,true),
          mission_number:ident(get("B"),/^[A-Z0-9-]{1,32}$/),
          status:ident(get("C"),/^(?:READY|OPEN|DELAYED|ACTIVE|TERMINATED|COMPLETED|CANCELLED|CANCELED|CHANGED)$/).replace(/^CANCELED$/, "CANCELLED"),
          aircraft_registration:ident(get("D"),/^[A-Z0-9-]{2,12}$/),
          flight_number:ident(get("E"),/^[A-Z0-9]{2,12}$/),category:str(get("F"),80),
          scheduled_date:date(get("G")),scheduled_obt:clock(get("H")),
          estimated_date:date(get("I")),estimated_obt:clock(get("J")),estimated_tot:clock(get("K")),
          departure_icao:ident(get("L"),/^[A-Z]{4}$/),arrival_icao:ident(get("N"),/^[A-Z]{4}$/),
          estimated_ldt:clock(get("P")),estimated_ibt:clock(get("Q")),
          actual_date:date(get("T")),actual_obt:clock(get("U")),actual_tot:clock(get("V")),
          actual_departure_icao:ident(get("W"),/^[A-Z]{4}$/,true),
          actual_arrival_icao:ident(get("Y"),/^[A-Z]{4}$/,true),
          actual_ldt:clock(get("AA")),actual_ibt:clock(get("AB")),
          scheduled_pax:num(get("AQ"),true),actual_pax:num(get("AR"),true),
          departure_uplift:num(get("BM")),departure_density:num(get("BN")),
          arrival_uplift:num(get("BT")),arrival_density:num(get("BU")),
          fuel_type:str(get("BX"),40),fuel_unit:str(get("BY"),20),uplift_unit:str(get("BZ"),20),
          departure_handler:str(get("DI")),arrival_handler:str(get("DJ"))
        };
        if(!r.scheduled_date||!r.scheduled_obt)throw Error("Missing scheduled departure.");
        const k=legKey(r);
        if(keys.has(k))throw Error("Duplicate provisional leg identity.");
        keys.add(k);result.push(r);
      }catch(e){throw Error("Row "+(i+1)+": "+e.message);}
    }
    if(!result.length)throw Error("No flight rows found.");
    return result;
  }
  // Excel clipboard TSV: quoted cells can contain line breaks and escaped quotes.
  function pasteRows(text){
    if(typeof text!=="string"||text.length>5e6)throw Error("Pasted export is too large.");
    const rows=[];let row=[],value="",quoted=false,afterQuote=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(quoted){
        if(c==='"'&&text[i+1]==='"'){value+='"';i++;}
        else if(c==='"'){quoted=false;afterQuote=true;}
        else value+=c;
      }else if(c==='"'&&!value&&!afterQuote)quoted=true;
      else if(c==='\t'){row.push(value);value="";afterQuote=false;}
      else if(c==='\n'||c==='\r'){
        if(c==='\r'&&text[i+1]==='\n')i++;
        row.push(value);rows.push(row);row=[];value="";afterQuote=false;
      }else{
        if(afterQuote)throw Error("Malformed quoted clipboard cell.");
        value+=c;
      }
    }
    if(quoted)throw Error("Unclosed quoted clipboard cell.");
    if(row.length||value)rows.push([...row,value]);
    return rows;
  }
  // Small, bounded OOXML reader, no external scripts or workbook execution.
  // Read only the fixed Skylegs single worksheet and shared string table.
  async function workbookRows(buffer){
    const bytes=new Uint8Array(buffer);
    if(bytes.length<22||bytes.length>5e6)throw Error("Choose an XLSX export under 5 MB.");
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    let e=-1;
    for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){e=i;break;}
    if(e<0||u16(e+4)||u16(e+6)||u16(e+8)!==u16(e+10))throw Error("Not a supported single-disk XLSX file.");
    const count=u16(e+10),centralSize=u32(e+12),centralOffset=u32(e+16);
    if(!count||count>256||centralOffset+centralSize!==e)throw Error("Unsupported XLSX directory.");
    const entries=new Map(),decoder=new TextDecoder("utf-8",{fatal:true});let at=centralOffset;
    for(let j=0;j<count;j++){
      if(at+46>e||u32(at)!==0x02014b50)throw Error("Invalid XLSX directory.");
      const flags=u16(at+8),method=u16(at+10),compressed=u32(at+20),size=u32(at+24),nameLen=u16(at+28),extraLen=u16(at+30),commentLen=u16(at+32),offset=u32(at+42);
      const end=at+46+nameLen+extraLen+commentLen;
      if(end>e||flags&1||offset+30>centralOffset||size>12e6)throw Error("Unsupported XLSX entry.");
      const name=decoder.decode(bytes.slice(at+46,at+46+nameLen));
      if(entries.has(name))throw Error("Duplicate XLSX entry.");
      entries.set(name,{method,compressed,size,offset,name});at=end;
    }
    if(at!==e||[...entries.keys()].filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length!==1)throw Error("Expected one flight worksheet.");
    async function xml(name,optional=false){
      const x=entries.get(name);
      if(!x&&optional)return null;
      if(!x||u32(x.offset)!==0x04034b50)throw Error("Missing or invalid workbook part.");
      const o=x.offset,nameLen=u16(o+26),extraLen=u16(o+28),start=o+30+nameLen+extraLen;
      if(start+x.compressed>centralOffset||decoder.decode(bytes.slice(o+30,o+30+nameLen))!==name||u16(o+8)!==x.method)throw Error("Invalid workbook part boundaries.");
      let raw;
      if(x.method===0)raw=bytes.slice(start,start+x.compressed);
      else if(x.method===8&&typeof DecompressionStream==="function"){
        const reader=new Blob([bytes.slice(start,start+x.compressed)]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        const chunks=[];let length=0;
        try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>x.size||length>12e6)throw Error("Workbook decompression limit exceeded.");chunks.push(value);}}
        finally{await reader.cancel().catch(()=>{});}
        raw=new Uint8Array(length);let off=0;for(const c of chunks){raw.set(c,off);off+=c.length;}
      }else throw Error("Workbook compression unavailable; paste the table instead.");
      if(raw.length!==x.size)throw Error("Workbook part size mismatch.");
      const text=decoder.decode(raw);
      if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("Workbook XML declarations are unsupported.");
      const doc=new DOMParser().parseFromString(text,"application/xml");
      if(doc.getElementsByTagName("parsererror").length)throw Error("Invalid workbook XML.");
      return doc;
    }
    const nodes=(n,tag)=>Array.from(n?.getElementsByTagNameNS("*",tag)||[]);
    const wb=await xml("xl/workbook.xml");
    if(nodes(wb,"sheet").length!==1||nodes(wb,"workbookPr").some(n=>["1","true"].includes(n.getAttribute("date1904"))))throw Error("Unsupported workbook calendar or sheet count.");
    const shared=await xml("xl/sharedStrings.xml",true);
    const strings=nodes(shared,"si").map(n=>nodes(n,"t").map(t=>t.textContent).join(""));
    const sheet=await xml("xl/worksheets/sheet1.xml");
    const rows=[];
    for(const r of nodes(sheet,"row")){
      const index=Number(r.getAttribute("r"))-1;
      if(!Number.isInteger(index)||index<0||index>=2004||rows[index])throw Error("Unexpected workbook row.");
      const row=[];
      for(const c of nodes(r,"c")){
        const ref=c.getAttribute("r")?.match(/^([A-Z]{1,3})(\d+)$/);
        if(!ref||Number(ref[2])!==index+1||col(ref[1])>=512)throw Error("Invalid workbook cell reference.");
        const ci=col(ref[1]);if(row[ci]!==undefined)throw Error("Duplicate workbook cell.");
        const v=nodes(c,"v")[0]?.textContent??"",t=c.getAttribute("t");
        // Formulas and cached formula values are not trusted as operational data.
        if(nodes(c,"f").length){row[ci]="";continue;}
        if(t==="s"){
          if(!/^\d+$/.test(v)||strings[Number(v)]===undefined)throw Error("Invalid shared string.");
          row[ci]=strings[Number(v)];
        }else row[ci]=t==="inlineStr"?nodes(c,"t").map(n=>n.textContent).join(""):v;
      }
      rows[index]=row;
    }
    return Array.from({length:rows.length},(_,i)=>rows[i]||[]);
  }
  const api={parseRows,pasteRows,workbookRows,legKey};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  if(!root?.document)return;
  root.BillyFlightImport=api;
  const $=id=>root.document.getElementById(id);
  const panel=$("billyFlightImport"),file=$("billyFlightFile"),paste=$("billyFlightPaste"),preview=$("billyFlightPreview"),feedback=$("billyFlightFeedback"),commit=$("billyFlightCommit"),read=$("billyFlightRead"),summary=$("billyFlightSummary");
  if(!panel||!file||!paste||!preview||!feedback||!commit||!read||!summary)return;
  let parsed=null,previewToken=null,scope=null,epoch=0,busy=false;
  function clear(){epoch++;parsed=null;previewToken=null;file.value="";paste.value="";preview.replaceChildren();feedback.textContent="";summary.textContent="";commit.disabled=true;busy=false;read.disabled=false;file.disabled=false;paste.disabled=false;}
  function invalidate(){parsed=null;previewToken=null;preview.replaceChildren();commit.disabled=true;}
  function showRows(rows,plan){
    parsed=rows;preview.replaceChildren();
    const d=root.document,head=d.createElement("p");
    const dates=rows.map(r=>r.scheduled_date).sort(),aircraft=new Set(rows.map(r=>r.aircraft_registration));
    head.textContent=rows.length+" flight legs · "+aircraft.size+" aircraft · "+dates[0]+" to "+dates.at(-1)+" UTC";
    preview.append(head);
    const summary=d.createElement("p");summary.textContent=`${plan.inserted} new · ${plan.updated} updates · ${plan.unchanged} unchanged · ${plan.revisions.length} schedule revisions · ${plan.absent.length} existing legs not in export (retained)`;preview.append(summary);
    for(const entry of [...plan.revisions,...plan.absent]){const detail=d.createElement("p");detail.textContent=entry.label;preview.append(detail);}
    previewToken=plan.preview_token;
    const table=d.createElement("table"),thead=d.createElement("thead"),tr=d.createElement("tr");
    for(const label of ["Flight","Aircraft","Route","Scheduled UTC","Status"]){const th=d.createElement("th");th.textContent=label;tr.append(th);}
    thead.append(tr);table.append(thead);const body=d.createElement("tbody");
    for(const r of rows.slice(0,12)){
      const tr=d.createElement("tr");
      for(const value of [r.flight_number,r.aircraft_registration,r.departure_icao+" → "+r.arrival_icao,r.scheduled_date+" "+r.scheduled_obt,r.status]){const td=d.createElement("td");td.textContent=value;tr.append(td);}
      body.append(tr);
    }
    table.append(body);preview.append(table);
    const note=d.createElement("p");note.textContent="Showing "+Math.min(12,rows.length)+" of "+rows.length+". No passenger names, crew identities or remarks will be sent.";preview.append(note);
    commit.disabled=false;
  }
  async function request(method,body){
    const expectedScope=scope,expectedEpoch=epoch;
    const headers=await root.BillyAccounts.sessionHeaders();
    if(expectedEpoch!==epoch||expectedScope!==scope||headers["X-Billy-Organization"]!==expectedScope)throw Error("Workspace changed. Reopen import.");
    const res=await fetch(root.BILLY_AUTH_CONFIG.apiUrl+"/api/vision/flight-registry",{method,headers:{...headers,"Content-Type":"application/json"},cache:"no-store",...(body?{body:JSON.stringify(body)}:{})});
    const result=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(result.detail||"Flight registry unavailable.");
    return result;
  }
  async function load(){
    const token=epoch;
    try{const r=await request("GET");if(token!==epoch)return;
      summary.textContent=r.manual_enabled===false?"Manual feed disabled.":(r.last_import?r.last_import.row_count+" legs in last import · "+r.last_import.imported_at.slice(0,10):"No imports yet.");
      if(r.manual_enabled===false){read.disabled=true;file.disabled=true;paste.disabled=true;invalidate();}
    }catch(e){if(token===epoch)summary.textContent=e.message;}
  }
  root.addEventListener("billy:account-ready",event=>{
    clear();scope=event.detail?.organizationId??null;
    panel.hidden=!scope||!["owner","reviewer"].includes(event.detail?.role);
    if(!panel.hidden&&panel.open)void load();
  });
  const clearAccount=()=>{clear();scope=null;panel.hidden=true;panel.open=false;};
  root.addEventListener("billy:account-cleared",clearAccount);
  root.addEventListener("billy:auth-resolved",()=>{if(!root.BillyAccounts?.active?.())clearAccount();});
  panel.addEventListener("toggle",()=>{if(panel.open&&scope&&!panel.hidden)void load();});
  file.addEventListener("change",()=>{paste.value="";invalidate();feedback.textContent="";});
  paste.addEventListener("input",()=>{file.value="";invalidate();feedback.textContent="";});
  read.addEventListener("click",async()=>{
    if(busy||!scope)return;invalidate();busy=true;read.disabled=true;file.disabled=true;paste.disabled=true;const token=epoch;
    try{
      const rows=file.files?.[0]?await workbookRows(await file.files[0].arrayBuffer()):pasteRows(paste.value);
      if(token!==epoch)return;const parsedRows=parseRows(rows);const plan=await request("POST",{rows:parsedRows,preview:true});if(token!==epoch)return;if(plan.status!=="preview"||!plan.preview_token)throw Error(plan.reason||"Server preview unavailable.");showRows(parsedRows,plan);feedback.textContent="Server preview ready. Confirm to import; absent legs are retained.";
    }catch(e){if(token===epoch)feedback.textContent=e.message;}
    finally{if(token===epoch){busy=false;read.disabled=false;file.disabled=false;paste.disabled=false;}}
  });
  commit.addEventListener("click",async()=>{
    if(busy||!parsed||!scope)return;busy=true;commit.disabled=true;read.disabled=true;file.disabled=true;paste.disabled=true;const token=epoch;
    try{
      const r=await request("POST",{rows:parsed,preview_token:previewToken});if(token!==epoch)return;
      if(r.status!=="imported")throw Error(r.reason||"Import rejected.");
      feedback.textContent=r.inserted+" added · "+r.updated+" updated · "+r.unchanged+" unchanged · "+r.registry_count+" registry legs";
      parsed=null;previewToken=null;file.value="";paste.value="";preview.replaceChildren();void load();
    }catch(e){if(token===epoch){feedback.textContent=e.message;invalidate();}}
    finally{if(token===epoch){busy=false;read.disabled=false;file.disabled=false;paste.disabled=false;}}
  });
})(typeof window!=="undefined"?window:globalThis);
