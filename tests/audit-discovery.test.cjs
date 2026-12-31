const test=require("node:test"),assert=require("node:assert/strict");
const bridge=require("../tools/jetread-audit-bridge.user.js");
const H="a".repeat(64),now="2026-12-31T12:00:00.000Z";
const row=(id,over={})=>({id,document_date:"2026-12-10",status:"reviewed",...over});
const scan=(rows,baseline=null,previous=null)=>bridge.discoveryReport(rows,"2026-12","2026-12-29",baseline,previous,now);
test("discovery includes all undated and unreviewed records, and recent timestamps across date scopes",()=>{
 const d=scan([row("dated"),row("undated",{document_date:null}),row("old",{document_date:"2026-11-02",uploaded_at:"2026-12-30T12:00:00Z"}),row("pending",{document_date:"2026-11-02",status:"pending"}),row("excluded",{document_date:"2026-11-01"}),row("bad",{document_date:"2026-12-99",updated_at:"2026-12-30T12:00:00"})]);
 assert.equal(d.all_count,6);assert.equal(d.dated_month_count,1);assert.equal(d.undated_count,2);assert.equal(d.recent_count,1);assert.equal(d.unreviewed_count,1);
 assert.deepEqual(d.records.map(x=>x.record.id),["dated","undated","old","pending","bad"]);
 assert.deepEqual(d.field_coverage.uploaded_at,{present:1,valid:1,recent:1});
 assert.deepEqual(d.field_coverage.updated_at,{present:1,valid:0,recent:0});
 assert.equal(d.schema,"billy-audit-discovery/1");
 assert.notEqual(d.schema,"billy-audit-bridge/1");
});
test("timestamp evidence requires timezone and valid calendar date, does not assume missing fields",()=>{
 assert.equal(bridge.timestamp("2026-12-30T23:59:00+02:00"),"2026-12-30T21:59:00.000Z");
 assert.equal(bridge.timestamp("2026-02-31T00:00:00Z"),null);
 assert.equal(bridge.timestamp("2026-12-30"),null);
 assert.equal(scan([row("a")]).field_coverage.uploaded_at.present,0);
});
test("historical hashes are explicitly unverified and only eligible candidates are rehashed",()=>{
 const a=row("same"),b=row("changed"),baseline={schema:"billy-audit-bridge/1",month:"2026-12",records:[a,b].map(record=>({record,source:{state:"retrieved",sha256:H,bytes:100,mime:"image/jpeg"}}))};
 const d=scan([a,{...b,vendor:"changed"},row("new"),row("undated",{document_date:null})],baseline);
 assert.equal(d.records[0].source.state,"historical_only");
 assert.equal(d.records[1].metadata_state,"changed");
 assert.deepEqual(bridge.discoveryHashCandidates(d).map(x=>x.record.id),["changed","new","undated"]);
 assert.equal(d.records[2].metadata_state,"absent_from_month_baseline");
});
test("successive discovery separates new IDs, missing IDs and changed metadata",()=>{
 const old=scan([row("a"),row("removed")]);
 const next=scan([row("a",{vendor:"edited"}),row("new",{document_date:"2026-11-03"})],null,old);
 assert.equal(next.records[0].metadata_state,"changed");
 assert.equal(next.records[1].metadata_state,"new_inventory_id");
 assert.deepEqual(next.absent_previous_ids,["removed"]);
 assert.equal(next.records[1].reasons.includes("new_inventory_id"),true);
});
test("discovery whitelist never exports raw extra fields and rejects duplicate or malformed IDs",()=>{
 const d=scan([row("a",{access_token:"secret",unexpected_private_field:"secret",uploaded_at:"2026-12-30T12:00:00Z"})]);
 assert.equal(JSON.stringify(d).includes("secret"),false);
 assert.throws(()=>scan([row("a"),row("a")]),/repeated/);
 assert.throws(()=>scan([row("../bad")]),/invalid/i);
});
