const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const edge=fs.readFileSync(path.join(__dirname,"../supabase/functions/billy-vision/index.ts"),"utf8");
const start=edge.indexOf("function flightShadowZone("),end=edge.indexOf("function flightShadowEvidence(",start);
assert.ok(start>0&&end>start);
const {flightShadowLegs:legs,flightShadowMatch:match,flightShadowLocal:local}=vm.runInNewContext(edge.slice(start,end)+"\n;({flightShadowLegs,flightShadowMatch,flightShadowLocal})");
const leg=(id,from,to,obt,ibt,more={})=>({id,mission_number:"2802",flight_number:"MYJ802",aircraft_registration:"YR-WHO",departure_icao:from,arrival_icao:to,scheduled_date:"2026-12-08",scheduled_obt:obt,operational_data:{status:"COMPLETED",actual_date:"2026-12-08",actual_obt:obt,actual_ibt:ibt,actual_departure_icao:from,actual_arrival_icao:to,departure_handler:from==="LOWW"?"VIENNA AIRPORT FBO":"OTHER",arrival_handler:to==="LOWW"?"VIENNA AIRPORT FBO":"OTHER",actual_pax:2,...more}});
const a=leg("a","LRBS","LOWW","08:17","10:17"),b=leg("b","LOWW","LIRQ","15:55","17:20");
const e={profile:"handling_invoice",day:"2026-12-08",day_source:"service_date",day_strength:"service",aircraft:"YR-WHO",flight:null,arrival_number:null,departure_number:null,airport:null,airport_conflict:false,handlers:["VIENNA AIRPORT FBO"],arrival_time:{day:"2026-12-08",clock:"11:14",basis:"LT"},departure_time:{day:"2026-12-08",clock:"16:56",basis:"LT"},arrival_pax:null,departure_pax:null,blocked:null};
test("053 fixture yields one strong turnaround, preserving both independent leg identities",()=>{
 const r=match(e,legs([a,b]));
 assert.equal(r.status,"strong_candidate");
 assert.equal(r.candidates[0].kind,"turnaround");
 assert.equal(r.candidates[0].legs[0].id,"a");
 assert.equal(r.candidates[0].legs[1].id,"b");
 assert.equal(r.candidates[0].legs[0].difference_minutes,3);
 assert.equal(r.candidates[0].legs[1].difference_minutes,1);
 assert.equal(r.candidates[0].ground_minutes,338);
 assert.equal(r.candidates.filter(c=>c.strong).length,1);
});
test("Actual local timezone, midnight rollover and DST are compared without assuming UTC equals LT",()=>{
 assert.equal(local(Date.parse("2026-07-08T10:00:00Z"),"LOWW").clock,"12:00");
 assert.equal(local(Date.parse("2026-12-08T10:00:00Z"),"LOWW").clock,"11:00");
 assert.equal(local(Date.parse("2026-12-08T10:00:00Z"),"ZZZZ"),null);
 const overnight=legs([leg("n","LRBS","LOWW","23:10","00:40")])[0];
 assert.equal(overnight.arrival.utc_day,"2026-12-09");
 assert.equal(overnight.arrival.local.clock,"01:40");
});
test("Contradictory time or PAX never yields a strong turnaround",()=>{
 assert.notEqual(match({...e,arrival_time:{...e.arrival_time,clock:"14:30"}},legs([a,b])).status,"strong_candidate");
 const r=match({...e,arrival_pax:3},legs([a,b]));
 assert.notEqual(r.status,"strong_candidate");
 assert.ok(r.candidates.some(c=>c.warnings.includes("passenger_count_differs")));
});
test("No pairing across intervening completed flights or scheduled-only legs",()=>{
 const c=leg("c","LOWW","EDDF","12:00","13:00");
 assert.notEqual(match(e,legs([a,c,b])).status,"strong_candidate");
 assert.notEqual(match(e,legs([a,{...b,operational_data:{...b.operational_data,status:"READY"}}])).status,"strong_candidate");
});
test("Repeated flight number can establish a mission but not a leg, and weak date stays advisory",()=>{
 const r=match({...e,arrival_time:null,departure_time:null,flight:"MYJ802",airport:"LOWW"},legs([a,b]));
 assert.equal(r.status,"strong_candidate");
 assert.equal(r.candidates[0].scope,"mission");
 assert.equal(r.candidates[0].legs.length,2);
 const w=match({...e,arrival_time:null,departure_time:null,day_source:"issue_date",day_strength:"weak"},legs([a]));
 assert.equal(w.status,"review_candidate");
});
test("Missing or conflicting identity and payment slips abstain",()=>{
 assert.equal(match({...e,aircraft:null},legs([a,b])).status,"insufficient");
 assert.equal(match({...e,airport_conflict:true},legs([a,b])).status,"insufficient");
 assert.equal(match({...e,blocked:"Payment slip"},legs([a,b])).status,"insufficient");
 assert.equal(match({...e,aircraft:"YR-DSR"},legs([a,b])).status,"unmatched");
});
test("Audit endpoint reads only scoped HQ records and flight data; never writes assignments",()=>{
 const route=edge.slice(edge.indexOf("async function flightShadowAudit("),edge.indexOf("async function handleVisionRequest("));
 assert.match(route,/!\["owner","reviewer"\]\.includes\(principal\.role\)/);
 assert.match(route,/organization_id:"eq\."\+principal\.organization_id/);
 assert.match(route,/created_at,parent_document_id,extracted_data/);
 assert.doesNotMatch(route,/parent_document_id:"is.null"/);
 assert.match(route,/mode:"shadow"/);
 assert.doesNotMatch(route,/database\(principal,"(?:POST|PATCH|DELETE)"/);
 assert.match(edge,/suffix==="\/api\/vision\/flight-shadow"\)return await flightShadowAudit/);
 const html=fs.readFileSync(path.join(__dirname,"../site/index.html"),"utf8");
 assert.match(html,/id="billyFlightShadowRun"/);
 const ui=fs.readFileSync(path.join(__dirname,"../site/flight-shadow.js"),"utf8");
 assert.match(ui,/textContent/);
 assert.doesNotMatch(ui,/innerHTML|localStorage|sessionStorage/);
});

test("Different missions sharing a callsign remain ambiguous",()=>{
 const r=match({...e,arrival_time:null,departure_time:null,flight:"MYJ802",airport:"LOWW"},legs([a,{...b,mission_number:"OTHER"}]));
 assert.equal(r.status,"ambiguous");
});
test("Weak issue date may find a delayed leg but never establish a strong match",()=>{
 const evidence={...e,arrival_time:null,departure_time:null,flight:"MYJ802",airport:"LOWW",day:"2026-12-10",day_strength:"weak",day_source:"issue_date"};
 const r=match(evidence,legs([a]));
 assert.equal(r.status,"review_candidate");
 assert.ok(r.candidates[0].warnings.includes("document_date_after_service"));
 assert.equal(match({...evidence,flight:null},legs([a])).status,"unmatched");
});
test("Explicit route mismatch and conflicting existing operator context prohibit strong proposals",()=>{
 const r=match({...e,arrival_time:null,departure_time:null,airport:"LOWW",flight:"MYJ802",arrival_origin:"EGLL"},legs([a]));
 assert.notEqual(r.status,"strong_candidate");
 assert.ok(r.candidates[0].warnings.includes("printed_route_conflicts"));
 const c=match({...e,assignment_conflicts:[{field:"aircraft",existing:"TEST-A",document:"TEST-B"}]},legs([a,b]));
 assert.equal(c.status,"insufficient");
 assert.equal(c.assignment_conflicts.length,1);
});
test("Legacy inbound number does not exclude distinct explicit outbound number",()=>{
 const outbound={...b,flight_number:"TEST99"};
 const r=match({...e,flight:"MYJ802",arrival_number:"MYJ802",departure_number:"TEST99"},legs([a,outbound]));
 assert.equal(r.status,"strong_candidate");
 assert.equal(r.candidates[0].scope,"turnaround");
});
test("Review sidecar is HQ scoped and read-only; client invalidates it on edits",()=>{
 const route=edge.slice(edge.indexOf("async function loadFlightShadowLegs("),edge.indexOf("async function handleVisionRequest("));
 assert.match(route,/organization_id:"eq."\+principal.organization_id/);
 assert.match(route,/!\["owner","reviewer"\].includes\(principal.role\)/);
 assert.doesNotMatch(route,/database\(principal,"(?:POST|PATCH|DELETE)"/);
 assert.match(edge,/flightShadowReview\(principal,record\)/);
 const ui=fs.readFileSync(path.join(__dirname,"../site/ramp-review.js"),"utf8");
 assert.match(ui,/result.operational_shadow/);
 assert.match(ui,/Saved evidence changed · reopen to recalculate/);
});
