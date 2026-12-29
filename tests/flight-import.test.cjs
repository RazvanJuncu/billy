const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {parseRows,pasteRows,legKey}=require("../site/flight-import.js");
const col=s=>[...s].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
const row=values=>{const r=Array(116).fill("");for(const [c,v] of Object.entries(values))r[col(c)]=v;return r;};
const headers=[
 row({A:"ATL number",B:"Mission Number",C:"Status",D:"Aircraft",E:"Callsign",F:"Category",G:"Scheduled departure",I:"Estimated departure",N:"Estimated arrival",T:"Actual date",U:"Actual departure",Y:"Actual arrival",AQ:"Passengers",BJ:"Fuel",DI:"Handler"}),
 row({G:"Date",H:"OBT\n(utc)",I:"Date",J:"OBT\n(utc)",K:"TOT\n(utc)",L:"ICAO",N:"ICAO",P:"LDT\n(utc)",Q:"IBT\n(utc)",U:"OBT\n(utc)",V:"TOT\n(utc)",W:"ICAO",Y:"ICAO",AA:"LDT\n(utc)",AB:"IBT\n(utc)",AQ:"Scheduled",AR:"Actual",BM:"Uplift",BN:"Density",BT:"Uplift",BU:"Density",BX:"Fuel type",BY:"Fuel unit",BZ:"Fuel uplift unit",DI:"Departure",DJ:"Arrival"})
];
const leg=(more={})=>row({A:"100",B:"9999",C:"COMPLETED",D:"YR-ABC",E:"TST001",F:"COM",G:"46364.5",H:"12:00",I:"46364.5",J:"12:00",K:"12:05",L:"AAAA",N:"BBBB",P:"13:00",Q:"13:05",T:"46364.5",U:"12:01",V:"12:06",W:"AAAA",Y:"BBBB",AA:"13:02",AB:"13:08",AQ:"2",AR:"0",BM:"100",BN:"0.8",BX:"jet",BY:"kg",BZ:"l",DI:"TEST HANDLER",DJ:"TEST ARRIVAL",AM:"DO NOT STORE CREW",CY:"DO NOT STORE REMARKS",...more});
test("Actual two-level Skylegs layout maps selected fields; no personal data, no false zeroes",()=>{
 const [a,b]=parseRows([...headers,leg(),leg({H:"16:00",AR:"",T:"",A:"",C:"READY",U:"",V:"",Y:"",AA:"",AB:"",BM:"",DI:""}),row({A:"Total",AQ:"2"}),row({A:"Average",AQ:"1"})]);
 assert.equal(a.scheduled_date,"2026-12-08");
 assert.equal(a.actual_pax,0);
 assert.equal(b.actual_pax,null);
 assert.equal(b.departure_handler,null);
 assert.equal(b.actual_date,null);
 assert.equal(a.departure_uplift,100);
 assert.equal(a.uplift_unit,"l");
 assert.equal(a.fuel_unit,"kg");
 assert.equal(a.departure_handler,"TEST HANDLER");
 assert.equal(a.arrival_handler,"TEST ARRIVAL");
 assert.notEqual(legKey(a),legKey(b));
 assert.equal(a.mission_number,b.mission_number);
 assert.doesNotMatch(JSON.stringify(a),/DO NOT STORE/);
});
test("Clipboard TSV handles quoted multiline headers and literal quoted values",()=>{
 const data=[...headers,leg({DJ:'TEST "HANDLER"'})];
 const tsv=data.map(r=>r.map(v=>/[\r\n\t"]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join("\t")).join("\r\n");
 assert.equal(parseRows(pasteRows(tsv))[0].arrival_handler,'TEST "HANDLER"');
 assert.throws(()=>pasteRows('"unterminated'),/Unclosed/);
});
test("Reject schema drift, malformed dates, local time zones and duplicate legs",()=>{
 assert.throws(()=>parseRows([headers[0],row({G:"Date"}),leg()]),/header/);
 assert.throws(()=>parseRows([...headers,leg({G:"31/02/2026"})]),/date/);
 assert.throws(()=>parseRows([...headers,leg({H:"12:00+01:00"})]),/UTC/);
 assert.throws(()=>parseRows([...headers,leg(),leg()]),/Duplicate/);
 assert.throws(()=>parseRows([...headers,leg({AR:"-1"})]),/numeric/);
});
test("Endpoint rejects unknown keys and untrusted identity; requires HQ, service-only RPC",()=>{
 const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
 const start=edge.indexOf("function validateManualFlightRows("),end=edge.indexOf("async function flightRegistry(",start);
 const validate=vm.runInNewContext(edge.slice(start,end)+"\n;validateManualFlightRows");
 const [valid]=parseRows([...headers,leg()]);
 assert.equal(validate({rows:[valid]})[0].actual_pax,0);
 assert.throws(()=>validate({rows:[{...valid,passenger_name:"private"}]}),/Invalid/);
 assert.throws(()=>validate({rows:[{...valid,scheduled_date:"2026-02-31"}]}),/Invalid/);
 assert.throws(()=>validate({rows:[valid,valid]}),/duplicate/);
 assert.throws(()=>validate({rows:[valid],organization_id:"other"}),/Expected/);
 const route=edge.slice(end,edge.indexOf("async function handleVisionRequest",end));
 assert.match(route,/!\["owner","reviewer"\]\.includes\(principal\.role\)/);
 assert.match(route,/p_org:principal\.organization_id,p_actor:principal\.user_id,p_rows:rows/);
 const migration=fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261217120000_flight_registry.sql"),"utf8");
 assert.match(migration,/enable row level security/g);
 assert.match(migration,/security invoker set search_path=''/);
 assert.match(migration,/revoke all on function public\.billy_ingest_manual_flights\(uuid,uuid,jsonb\) from public,anon,authenticated/);
 assert.match(migration,/pg_advisory_xact_lock/);
 assert.match(migration,/unique\(organization_id,provisional_key\)/);
 assert.match(migration,/manual_enabled/);
 assert.match(migration,/would downgrade a completed flight/);
 assert.match(migration,/not\(f\.provisional_key=any\(keys\)\)/);
 assert.doesNotMatch(migration,/delete from public\.billy_flight_registry/i);
});

test("Recurring export accepts Skylegs cancellation spelling and CHANGED without treating either as completed",()=>{
 const [a,b]=parseRows([...headers,leg({C:"CANCELED"}),leg({C:"CHANGED",H:"16:00"})]);
 assert.equal(a.status,"CANCELLED");assert.equal(b.status,"CHANGED");
 const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
 const start=edge.indexOf("function validateManualFlightRows("),end=edge.indexOf("async function flightRegistry(",start);
 const validate=vm.runInNewContext(edge.slice(start,end)+"\n;validateManualFlightRows");
 assert.equal(validate({rows:[a,b],preview:true})[1].status,"CHANGED");
 assert.throws(()=>validate({rows:[a],preview:true,preview_token:"a".repeat(32)}),/Expected/);
 assert.throws(()=>validate({rows:[a],preview_token:"bad"}),/Expected/);
 assert.equal(validate({rows:[a],preview_token:"a".repeat(32)})[0].status,"CANCELLED");
});
