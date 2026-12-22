const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const source=read("supabase/functions/billy-vision/index.ts");
const schema=read("supabase/migrations/202611140900_financial_linking_p0.sql");
const preview=read("site/document-preview.js");
const finance=read("site/financial.js");
const home=read("site/index.html");
const principal={organization_id:"team-1",user_id:"operator-1"};
const id=(n)=>n.repeat(8)+"-"+n.repeat(4)+"-4"+n.repeat(3)+"-8"+n.repeat(3)+"-"+n.repeat(12);
const INVOICE=id("a"),PAYMENT=id("b"),PAYMENT2=id("c");
function record(ref,profile,amount="367.20",currency="EUR",day="2026-11-09",parent=null){
  return {
    id:ref,organization_id:"team-1",created_by:"operator-1",state:"approved",
    parent_document_id:parent,relationship_type:parent?"attached_document":null,
    document_type:"invoice",source_sha256:"f".repeat(64),
    reviewed_data:{supplier_name:"Bacau Airport",invoice_number:profile==="payment_slip"?null:"AA-10",
      grand_total:amount,currency,issue_date:day,
      transaction_status:null,card_last4:null},
    review_metadata:{classification:{profile,expense_category:"handling"},
      normalization:{approved:{values:{grand_total:Number(amount),
        currency,issue_date:day},fields:{}}}}
  };
}
function mount(){
  const start=source.indexOf("// Financial Linking Engine P0:");
  const end=source.indexOf("async function listRecords(",start);
  assert.ok(start>0&&end>start);
  const sandbox={
    assistantMoney:r=>{const x=r.review_metadata?.normalization?.approved?.values||{};
      return typeof x.grand_total==="number"&&x.currency?
        {currency:x.currency,minor:Math.round(x.grand_total*100)}:null;},
    canonicalDate:raw=>({status:"ok",value:raw}),
    assistantRecordDate:r=>({date:r.review_metadata?.normalization?.approved?.values?.issue_date}),
    assistantValue:(r,k)=>k==="vendor"?r.reviewed_data.supplier_name:"",
    vendorKey:raw=>String(raw||"").trim().toUpperCase(),
    database:async()=>{throw Error("No fake DB installed");},
  };
  const headingHelper=source.slice(source.indexOf("function commercialReceiptHeading("),source.indexOf("function italianDomesticVatChecksum("));
  vm.runInNewContext(headingHelper+source.slice(start,end)+
    "\nthis.match=samePhotoCandidate;this.reconcile=reconcileSamePhoto;"+
    "this.trend=financialTrend;this.status=financialTransactionStatus;"+
    "this.batchPairs=uniquePhotoPairs;this.batchReconcile=reconcilePhotoBatch;"+
    "this.crossCandidate=crossPhotoCandidate;this.crossSuggestions=crossPhotoSuggestions;this.independent=reconcileIndependentPayment;",sandbox);
  return sandbox;
}
test("P0 Payment Slip 1.1 extracts only masked last four, transaction status and reference",()=>{
  assert.match(source,/payment_slip:\["card_last4","card_brand","transaction_reference"/);
  assert.match(source,/payment_method/);
  assert.match(source,/doc\[k\]=masked&&\/\^\\d\{4\}\$\/.test\(masked\)\?masked:null/);
  assert.match(source,/never infer successful payment/i);
});
test("Unique same-photo exact amount, currency and date matches but does not imply paid",()=>{
  const x=mount(),parent=record(INVOICE,"handling_invoice");
  const slip=record(PAYMENT,"payment_slip","367.20","EUR","2026-11-09",INVOICE);
  const r=x.match(parent,slip);
  assert.equal(r.currency,"EUR");
  assert.equal(r.amount_minor,36720);
  assert.equal(r.payment_result,"unverified");
  assert.equal(r.evidence.same_photo,true);
  assert.equal(x.match(parent,{...slip,parent_document_id:null}),null);
  assert.equal(x.match(parent,{...slip,reviewed_data:{...slip.reviewed_data,issue_date:"2026-11-10"},
    review_metadata:{...slip.review_metadata,normalization:{approved:{values:{
      grand_total:367.20,currency:"EUR",issue_date:"2026-11-10"}}}}}),null);
  const other=record(PAYMENT,"payment_slip","367.20","RON","2026-11-09",INVOICE);
  assert.equal(x.match(parent,other),null);
  const wrong=record(PAYMENT,"payment_slip","367.21","EUR","2026-11-09",INVOICE);
  assert.equal(x.match(parent,wrong),null);
  const declined=record(PAYMENT,"payment_slip","367.20","EUR","2026-11-09",INVOICE);
  declined.reviewed_data.transaction_status="DECLINED";
  assert.equal(x.match(parent,declined),null);
  slip.reviewed_data.transaction_status="Approved";
  assert.equal(x.match(parent,slip).payment_result,"confirmed");
  assert.equal(x.match(record(INVOICE,"fuel_release"),slip),null);
});
test("Reconciliation waits for approved child; repeat is idempotent; user unlink stays unlinked",async()=>{
  const x=mount(),parent=record(INVOICE,"handling_invoice"),
    child=record(PAYMENT,"payment_slip","367.20","EUR","2026-11-09",INVOICE);
  const rows=[parent,child],links=[];
  x.database=async (p,method,table,q,body)=>{
    assert.equal(p.organization_id,"team-1");
    if(table==="document_records"){
      let matches=rows;
      if(q.id)matches=matches.filter(y=>y.id===q.id.slice(3));
      if(q.parent_document_id)matches=matches.filter(y=>y.parent_document_id===q.parent_document_id.slice(3));
      return matches;
    }
    if(table==="billy_financial_links"&&method==="GET")
      return links.filter(l=>l.payment_document_id===q.payment_document_id.slice(3));
    if(table==="billy_financial_links"&&method==="POST"){
      const item={...body,id:"link-1"};links.push(item);return [item];
    }
    throw Error("Unexpected backend call "+table);
  };
  child.state="extracted";
  assert.notEqual(await x.reconcile(principal,child.id),"linked");
  child.state="approved";
  assert.equal(await x.reconcile(principal,child.id),"linked");
  assert.equal(await x.reconcile(principal,child.id),"already_linked");
  assert.equal(links.length,1);
  links[0].state="revoked";
  assert.equal(await x.reconcile(principal,child.id),"operator_unlinked");
  assert.equal(links.length,1);
  const child2=record(PAYMENT2,"payment_slip","367.20","EUR","2026-11-09",INVOICE);
  rows.push(child2);
  assert.equal(await x.reconcile(principal,child2.id),"needs_review");
});
test("Approved expense trend never double-counts nested slips, duplicate documents or currencies",()=>{
  const x=mount(),invoice=record(INVOICE,"handling_invoice"),slip=record(PAYMENT,"payment_slip",
    "367.20","EUR","2026-11-09",INVOICE);
  const duplicate=record(id("d"),"handling_invoice");
  const usd=record(id("e"),"handling_invoice","100.00","USD");
  usd.source_sha256="e".repeat(64);
  const data=x.trend([invoice,slip,duplicate,usd],"2026-11-14");
  const eur=data.groups.find(x=>x.currency==="EUR");
  assert.equal(eur.total_minor,36720);
  assert.equal(eur.documents,1);
  assert.equal(data.duplicate_records_excluded,1);
  assert.equal(data.groups.find(x=>x.currency==="USD").total_minor,10000);
  assert.equal(data.groups.length,2);
});
test("Four Bacău approvals of the same scan count once despite OCR euro formatting",()=>{
  const x=mount();
  const originals=["367,20","367,20€","367.20 EUR","367,20 "].map((raw,i)=>{
    const item=record(id(String(i+1)),"handling_invoice","367.20","EUR","2026-11-09");
    item.reviewed_data.grand_total=raw;
    item.reviewed_data.invoice_number=null;
    item.reviewed_data.supplier_name="R. A. Aeroportul International George Enescu Bacau";
    item.source_sha256="a".repeat(64);
    return item;
  });
  const city=record(id("e"),"city_tax_receipt","12.00","EUR","2026-10-22");
  city.source_sha256="b".repeat(64);
  const result=x.trend([...originals,city],"2026-11-14");
  const eur=result.groups.find(g=>g.currency==="EUR");
  assert.equal(eur.total_minor,37920,"Same source + normalized money is one expense");
  assert.equal(eur.documents,2);
  assert.equal(result.duplicate_records_excluded,3);
  // Two separate invoices on one photograph with distinct invoice numbers
  // remain two distinct financial records.
  const distinct=record(id("f"),"handling_invoice","367.20","EUR","2026-11-09");
  distinct.source_sha256="a".repeat(64);
  distinct.reviewed_data.supplier_name=originals[0].reviewed_data.supplier_name;
  distinct.reviewed_data.invoice_number="OTHER-10";
  const expanded=x.trend([...originals,distinct,city],"2026-11-14");
  assert.equal(expanded.groups.find(g=>g.currency==="EUR").total_minor,74640);
  assert.equal(expanded.duplicate_records_excluded,3);
});
test("Financial links are separate from physical nesting and always auditable",()=>{
  assert.match(schema,/create table if not exists public\.billy_financial_links/);
  assert.match(schema,/billy_financial_active_payment_unique/);
  assert.match(schema,/financial_links_distinct_documents/);
  assert.match(schema,/create table if not exists public\.billy_financial_link_events/);
  assert.match(schema,/event_type in \('linked','unlinked','deleted'\)/);
  assert.match(schema,/alter table public\.billy_financial_links enable row level security/);
  assert.match(schema,/revoke all on public\.billy_financial_links/);
  assert.match(schema,/financial links can only be revoked/i);
  assert.match(source,/reconcileSamePhoto\(principal,source\.id\)/);
  assert.match(source,/async function financialUnlink\(req,principal\)/);
  assert.match(source,/async function financialLink\(req,principal\)/);
  assert.match(source,/async function financialSuggestion\(principal,recordId\)/);
  assert.match(source,/Only the document owner can unlink its payment/);
});
test("Financial UI shows only approved backend money and permits evidence open/unlink",()=>{
  assert.doesNotMatch(home,/billyFinancialMiniChart/);
  assert.match(home,/simpleFinancial/);
  assert.match(home,/id="billyHomeFinancial" class="simple-choice"/);
  assert.doesNotMatch(home,/billyFinancialMiniCurrency/);
  assert.match(finance,/\/api\/vision\/financial"/);
  assert.match(finance,/window\.BillyAccounts\.sessionHeaders\(\)/);
  assert.match(finance,/No approved expenses for this period/);
  assert.doesNotMatch(finance,/const demo|illustrativeData|fakeSpend/);
  assert.match(preview,/api\+"\/api\/vision\/financial\?record_id="/);
  assert.match(preview,/api\+"\/api\/vision\/financial-unlink"/);
  assert.match(preview,/Linked documents/);
  assert.match(preview,/Go to document/);
  assert.match(preview,/BillyOriginals\.retrieve\(id\)/);
  assert.match(preview,/pdf\.getPage\(1\)/);
  assert.match(preview,/Transaction status not independently confirmed/);
  assert.match(preview,/result\.record\.id!==related\.id/);
  assert.match(preview,/Open slip/);
  assert.match(preview,/Link payment/);
});

test("Stage 3B.1 matches independent uploads only with exact monetary, date and vendor evidence",()=>{
  const x=mount();
  const invoice=record(INVOICE,"handling_invoice");
  const slip=record(PAYMENT,"payment_slip");
  slip.source_sha256="b".repeat(64);
  const match=x.crossCandidate(invoice,slip);
  assert.ok(match);
  assert.equal(match.evidence.same_photo,false);
  assert.equal(match.evidence.unique_candidate,true);
  assert.equal(match.payment_result,"unverified");
  assert.equal(match.currency,"EUR");
  assert.equal(match.amount_minor,36720);
  assert.equal(match.owner_id,"operator-1");
  assert.equal(match.evidence.operator_confirmed_relation,false);
  assert.equal(x.crossCandidate(invoice,{...slip,source_sha256:invoice.source_sha256}),null,
    "Copies of a photo cannot masquerade as separate sources");
  assert.equal(x.crossCandidate(invoice,{...slip,parent_document_id:INVOICE}),null);
  const wrongDate=record(PAYMENT,"payment_slip","367.20","EUR","2026-11-10");
  wrongDate.source_sha256="b".repeat(64);
  assert.equal(x.crossCandidate(invoice,wrongDate),null);
  const wrongVendor=record(PAYMENT,"payment_slip");
  wrongVendor.source_sha256="b".repeat(64);
  wrongVendor.reviewed_data.supplier_name="Another vendor";
  assert.equal(x.crossCandidate(invoice,wrongVendor),null);
  const wrongMoney=record(PAYMENT,"payment_slip","367.21");
  wrongMoney.source_sha256="b".repeat(64);
  assert.equal(x.crossCandidate(invoice,wrongMoney),null);
  const failed=record(PAYMENT,"payment_slip");
  failed.source_sha256="b".repeat(64);
  failed.reviewed_data.transaction_status="DECLINED";
  assert.equal(x.crossCandidate(invoice,failed),null);
});
test("Cross-photo matcher rejects ambiguous invoices, duplicated slips, active links and revoked pairs",()=>{
  const x=mount();
  const invoice=record(INVOICE,"handling_invoice");
  const slip=record(PAYMENT,"payment_slip");
  slip.source_sha256="b".repeat(64);
  assert.equal(x.crossSuggestions([invoice],[slip],[]).length,1);
  assert.equal(x.crossSuggestions([invoice],[slip],
    [{expense_document_id:INVOICE,payment_document_id:PAYMENT}]).length,0);
  assert.equal(x.crossSuggestions([invoice],[slip],[],
    [{expense_document_id:INVOICE,payment_document_id:PAYMENT}]).length,0);
  const copyInvoice=record(id("d"),"handling_invoice");
  copyInvoice.source_sha256="d".repeat(64);
  const copySlip=record(PAYMENT2,"payment_slip");
  copySlip.source_sha256="c".repeat(64);
  assert.equal(x.crossSuggestions([invoice,copyInvoice],[slip],[]).length,0,
    "One POS cannot be silently assigned to one of two plausible invoices");
  assert.equal(x.crossSuggestions([invoice],[slip,copySlip],[]).length,0,
    "Two plausible slips cannot both be attached to one invoice");
  slip.reviewed_data.transaction_status="Approved";
  assert.equal(x.crossCandidate(invoice,slip).payment_result,"confirmed");
});
test("Cross-photo matching exposes owner or authorized HQ suggestions and revalidates explicit links",()=>{
  const backend=read("supabase/functions/billy-vision/index.ts");
  assert.match(backend,/match_suggestions:safeSuggestions/);
  assert.match(backend,/\.filter\(row=>row\.owner_id===principal\.user_id\|\|canReviewIntake\(principal\)\)/);
  assert.match(backend,/const snapshot=await crossPhotoSnapshot\(principal\)/);
  assert.match(backend,/if\(!proposal\)return error\("No unique, verifiable payment match/);
  assert.match(backend,/Only the uploading operator or authorized HQ reviewer may link this payment/);
  assert.match(backend,/match_method:"operator_verified"/);
  assert.match(backend,/state:"eq.revoked"/);
  assert.doesNotMatch(backend,/autoLinkCrossPhoto\(/);
});
test("Billy Payments presents inline pair evidence, source previews and explicit confirm",()=>{
  const finance=read("site/financial.js");
  const css=read("site/financial.css");
  assert.match(finance,/function renderUnmatchedPayments\(/);
  assert.match(finance,/Potential invoice/);
  assert.match(finance,/Review match/);
  assert.match(finance,/View invoice/);
  assert.match(finance,/View slip/);
  assert.match(finance,/window\.confirm\("Associate this POS slip/);
  assert.match(finance,/\/api\/vision\/financial-link/);
  assert.match(finance,/await refresh\(\)/);
  assert.match(css,/\.billy-financial-proposal\{/);
  assert.match(read("site/index.html"),/financial\.js\?v=2\.3\.2/);
});

test("Independent papers match only a unique same-date, same-amount, same-merchant payment; expense is counted once",()=>{
  const x=mount(),receipt=record(INVOICE,"taxi_receipt","26.30","EUR","2026-12-01"),slip=record(PAYMENT,"payment_slip","26.30","EUR","2026-12-01");
  receipt.reviewed_data.supplier_name="Brison Taxi";slip.reviewed_data.supplier_name="BRISON TAXI";
  const pairs=x.batchPairs([receipt,slip]);
  assert.equal(pairs.length,1);
  assert.equal(pairs[0].proof.amount_minor,2630);
  assert.equal(pairs[0].proof.payment_result,"unverified");
  assert.equal(pairs[0].proof.evidence.physical_relation,"same_photo_separate_papers");
  assert.equal(x.trend([receipt,slip],"2026-12-13").groups[0].total_minor,2630);
  const extra={...slip,id:PAYMENT2};
  assert.equal(x.batchPairs([receipt,slip,extra]).length,0);
  assert.equal(x.batchPairs([receipt,{...slip,reviewed_data:{...slip.reviewed_data,supplier_name:"Another Taxi"}}]).length,0);
  assert.equal(x.batchPairs([receipt,{...slip,reviewed_data:{...slip.reviewed_data,transaction_status:"DECLINED"}}]).length,0);
});
test("Photo batch reconciliation waits for every paper and retains operator unlinks",async()=>{
  const x=mount(),receipt=record(INVOICE,"taxi_receipt","26.30","EUR","2026-12-01"),slip=record(PAYMENT,"payment_slip","26.30","EUR","2026-12-01");
  const batch=id("d"),rows=[receipt,slip],links=[];
  x.database=async (p,method,table,q,body)=>{
    assert.equal(q.organization_id||body.organization_id,q.organization_id?"eq.team-1":"team-1");
    if(table==="billy_intake_jobs"){
      if(q.id==="eq."+batch)return [{id:batch,source_mime:"image/jpeg",status:"split"}];
      if(q.batch_id==="eq."+batch)return rows.map(r=>({id:r.id}));
      return [{id:receipt.id,batch_id:batch}];
    }
    if(table==="document_records")return rows;
    if(table==="billy_financial_links"&&method==="GET")return links;
    if(table==="billy_financial_links"&&method==="POST"){links.push({...body,id:"link-1"});return [links[0]];}
    throw Error("Unexpected DB call");
  };
  slip.state="extracted";
  assert.equal(await x.batchReconcile(principal,receipt.id),"pending_batch");
  assert.equal(links.length,0);
  slip.state="approved";
  assert.equal(await x.batchReconcile(principal,slip.id),"linked");
  assert.equal(links.length,1);
  links[0].state="revoked";
  await x.batchReconcile(principal,receipt.id);
  assert.equal(links.length,1);
});

test("Shared ticket payment proposal preserves two separate expenses and never claims settlement",()=>{
  const x=mount();
  const fn=vm.runInNewContext(source.slice(source.indexOf("function sharedTicketPaymentCandidate("),source.indexOf("function uniquePhotoPairs("))+"\nsharedTicketPaymentCandidate",{financialProfile:r=>r.review_metadata.classification.profile,assistantMoney:x.assistantMoney,financialDay:r=>r.reviewed_data.issue_date,financialTransactionStatus:x.status});
  const ticket=(id,ref)=>{const r=record(id,"public_transport_ticket","34.00","CHF");Object.assign(r.reviewed_data,{ticket_reference:ref,route_from:"Airport",route_to:"Town",supplier_name:"Rail Company"});r.review_metadata.normalization.approved.values.ticket_valid_from="2026-11-09T00:00";return r;};
  const a=ticket("a","100001"),b=ticket("b","100002"),p=record("p","payment_slip","68.00","CHF");
  const proposal=fn([a,b,p]);assert.equal(proposal.status,"proposal_only");assert.equal(proposal.payment_result,"unverified");assert.equal(proposal.allocations.length,2);assert.equal(proposal.allocations[0].amount_minor,3400);
  assert.equal(fn([a,ticket("b","100001"),p]),null);
  assert.equal(fn([a,b,record("p","payment_slip","67.00","CHF")]),null);
  assert.equal(fn([a,b,record("p","payment_slip","68.00","EUR")]),null);
  p.reviewed_data.transaction_status="DECLINED";assert.equal(fn([a,b,p]),null);
});
test("Shared payment writes use one atomic RPC and preserve one-to-one exclusivity",()=>{
  const migration=read("supabase/migrations/202612131600_shared_ticket_payments.sql");
  assert.match(migration,/where state='active' and match_method<>'same_photo_shared'/);
  assert.match(migration,/used\+new.amount_minor>cap/);
  assert.match(migration,/total<>private.billy_financial_amount_minor\(payment.review_metadata\)/);
  assert.match(migration,/revoke all on function public.billy_link_shared_tickets\(uuid,uuid,uuid\) from public,anon,authenticated/);
  assert.match(source,/rpc\/billy_link_shared_tickets/);
  assert.match(source,/financial_group_parent_id/);
});


test("Romanian approved transaction wording confirms a reviewed POS payment, without accepting refunds or bare debit",()=>{
 const x=mount(),parent=record(INVOICE,"handling_invoice","1691.07","EUR","2026-12-02"),child=record(PAYMENT,"payment_slip","1691.07","EUR","2026-12-02",INVOICE);
 for(const status of ["Tranzactie Aprobata","Tranzacție Aprobată"]){
  child.reviewed_data.transaction_status=status;
  assert.equal(x.match(parent,child).payment_result,"confirmed");
 }
 child.reviewed_data.transaction_type="REFUND";
 assert.equal(x.match(parent,child),null);
 child.reviewed_data.transaction_type="Vanzare";
 child.reviewed_data.transaction_status="DEBIT";
 assert.equal(x.match(parent,child).payment_result,"unverified");
});


test("Independent POS matches a unique bill on the service date and a narrow legal-name variant",()=>{
  const x=mount(),invoice=record(INVOICE,"handling_invoice","1247.16","EUR","2026-11-26"),
    slip=record(PAYMENT,"payment_slip","1247.16","EUR","2026-12-02");
  slip.source_sha256="b".repeat(64);
  invoice.reviewed_data.supplier_name="Jet Aviation Services GmbH";
  invoice.reviewed_data.service_date="2026-12-02";
  invoice.review_metadata.normalization.approved.values.service_date="2026-12-02";
  slip.reviewed_data.supplier_name="Jet Aviation";
  slip.reviewed_data.transaction_status="Approved";
  const match=x.crossCandidate(invoice,slip);
  assert.equal(match.date_basis,"service_date");
  assert.equal(match.vendor_basis,"legal_name_variant");
  assert.equal(match.amount_minor,124716);
  assert.equal(match.evidence.operator_confirmed_relation,false);
  assert.equal(match.payment_result,"confirmed");
  assert.equal(x.crossSuggestions([invoice],[slip],[]).length,1);
  const duplicate={...invoice,id:id("d"),source_sha256:"d".repeat(64)};
  assert.equal(x.crossSuggestions([invoice,duplicate],[slip],[]).length,0);
  slip.reviewed_data.supplier_name="Jet Aviation Services AG";
  assert.equal(x.crossCandidate(invoice,slip),null);
  slip.reviewed_data.supplier_name="Jet Aviation Munich";
  assert.equal(x.crossCandidate(invoice,slip),null);
  slip.reviewed_data.supplier_name="Jet Aviation";
  invoice.reviewed_data.payment_date="2026-12-03";
  assert.equal(x.crossCandidate(invoice,slip),null);
  delete invoice.reviewed_data.payment_date;
  slip.review_metadata.normalization.approved.fields.issue_date={status:"ambiguous"};
  assert.equal(x.crossCandidate(invoice,slip),null);
});
function departurePaymentFixture(){
  const bill=record(INVOICE,"handling_invoice","1930.71","EUR","2026-12-08");
  const slip=record(PAYMENT,"payment_slip","1930.71","EUR","2026-12-09");
  slip.source_sha256="b".repeat(64);
  Object.assign(bill.reviewed_data,{supplier_name:"JETSET AVIATION",merchant_city:"Spata",
    merchant_country:"Greece",issue_date:"08/12/2026",service_date:"2026-12-08",
    arrival_datetime:"08/12/2026",departure_datetime:"09/12/2026"});
  Object.assign(bill.review_metadata.normalization.approved.values,{service_date:"2026-12-08",
    arrival_datetime:"08/12/2026",departure_datetime:"09/12/2026"});
  Object.assign(slip.reviewed_data,{supplier_name:"JETSET AVIATION E.E.",merchant_city:"SPATA",
    merchant_country:"GRC",transaction_status:"APPROVED",card_last4:"2212",
    transaction_reference:"634309368332",authorization_code:"323630"});
  return {bill,slip};
}
test("Independent handling payment on the actual departure date is automatically eligible",()=>{
  const x=mount(),{bill,slip}=departurePaymentFixture();
  const match=x.crossCandidate(bill,slip);
  assert.equal(match.date_basis,"departure_date");
  assert.equal(match.vendor_basis,"legal_name_variant");
  assert.equal(match.expense_date,"2026-12-08");
  assert.equal(match.payment_date,"2026-12-09");
  assert.equal(match.evidence.date_equal,false);
  assert.equal(match.automatic_eligible,true);
  assert.equal(match.payment_result,"confirmed");
  assert.equal(match.amount_minor,193071);
  assert.equal(x.crossSuggestions([bill],[slip],[])[0].automatic_eligible,true);
  assert.equal(x.crossSuggestions([bill],[slip],[{expense_document_id:bill.id,payment_document_id:slip.id}]).length,0);
  assert.equal(x.crossSuggestions([bill],[slip],[],[{expense_document_id:bill.id,payment_document_id:slip.id}]).length,0);
  const duplicate={...slip,id:PAYMENT2,source_sha256:"c".repeat(64)};
  assert.equal(x.crossSuggestions([bill],[slip,duplicate],[]).length,0);
  const secondBill={...bill,id:id("d"),source_sha256:"d".repeat(64)};
  assert.equal(x.crossSuggestions([bill,secondBill],[slip],[]).length,0);
  assert.equal(x.crossSuggestions([bill],[slip,duplicate],[{expense_document_id:id("e"),payment_document_id:duplicate.id}])[0].automatic_eligible,false);
  const copy=()=>structuredClone(slip);
  let p=copy();p.reviewed_data.transaction_status="DEBIT";
  assert.equal(x.crossCandidate(bill,p).automatic_eligible,false);
  p=copy();p.reviewed_data.authorization_code=null;
  assert.equal(x.crossCandidate(bill,p).automatic_eligible,false);
  p=copy();p.reviewed_data.merchant_city="Elsewhere";
  assert.equal(x.crossCandidate(bill,p),null);
  p=copy();p.reviewed_data.transaction_status="DECLINED";
  assert.equal(x.crossCandidate(bill,p),null);
  p=copy();p.reviewed_data.supplier_name="JETSET AVIATION PARTNER E.E.";
  assert.equal(x.crossCandidate(bill,p),null);
  p=copy();p.review_metadata.normalization.approved.values.issue_date="2026-12-10";
  p.reviewed_data.issue_date="2026-12-10";
  assert.equal(x.crossCandidate(bill,p),null);
  bill.reviewed_data.payment_date="2026-12-10";
  assert.equal(x.crossCandidate(bill,slip),null);
});
test("Automatic independent reconciliation persists an audited link once, never an operator confirmation",async()=>{
  const x=mount(),{bill,slip}=departurePaymentFixture(),links=[];
  x.canReviewIntake=()=>true;
  x.crossPhotoSnapshot=async()=>({complete:true,suggestions:x.crossSuggestions([bill],[slip],links.filter(l=>l.state==="active"),links.filter(l=>l.state==="revoked"))});
  x.database=async (p,method,table,q,body)=>{
    if(table==="document_records")return [bill,slip].filter(r=>q.id==="eq."+r.id);
    if(table==="billy_financial_links"&&method==="GET")return links;
    if(table==="billy_financial_links"&&method==="POST"){links.push({...body,id:"auto-link"});return [links[0]];}
    throw Error("Unexpected call");
  };
  assert.equal(await x.independent(principal,slip.id),"linked");
  assert.equal(links.length,1);
  assert.equal(links[0].match_method,"separate_uploads_auto");
  assert.equal(links[0].evidence.automatic_relation,true);
  assert.equal(links[0].evidence.operator_confirmed_relation,false);
  assert.equal(await x.independent(principal,bill.id),"already_assessed");
  links[0].state="revoked";
  assert.equal(await x.independent(principal,slip.id),"already_assessed");
  assert.equal(links.length,1);
  const migration=read("supabase/migrations/20261216200000_independent_payment_auto_match.sql");
  assert.match(migration,/separate_uploads_auto/);
  assert.match(migration,/for update/);
  assert.match(migration,/operator_confirmed_relation/);
  assert.match(preview,/auto_reconcile_record_id/);
});

test("Invoice requests are audited independently from payment links and remain explicit",async()=>{
  const block=source.slice(source.indexOf("function invoiceRequestEligible("),source.indexOf("async function financialGet("));
  const rows=[],invoice=record(INVOICE,"handling_invoice"),other=record(PAYMENT,"payment_slip");
  const ctx={UUID_FORMAT:/^[a-f0-9-]{36}$/,canReviewIntake:p=>p.role==="owner"||p.role==="reviewer",
    financialProfile:r=>r.review_metadata.classification.profile,assistantValue:r=>r.reviewed_data.supplier_name,
    json:data=>data,error:(detail,status)=>({detail,status}),
    database:async(p,method,table,q,body)=>{
      assert.equal(p.organization_id,"team-1");
      if(table==="document_records"){
        assert.equal(q.organization_id,"eq.team-1");
        return [invoice,other].filter(r=>r.id===q.id.slice(3));
      }
      if(table==="billy_invoice_request_current"){
        assert.equal(q.organization_id,"eq.team-1");
        const latest=[...new Map(rows.map(r=>[r.document_id,r])).values()];
        return q.document_id?latest.filter(r=>r.document_id===q.document_id.slice(3)):latest;
      }
      if(table==="billy_invoice_request_events"&&method==="POST"){
        assert.equal(body.organization_id,"team-1");
        assert.equal(body.actor_id,"operator-1");
        rows.push({...body,id:rows.length+1,created_at:"2026-12-14T12:00:00Z"});
        return [rows.at(-1)];
      }
      throw Error("Unexpected table "+table);
    }};
  const fn=vm.runInNewContext(block+"\n;({invoiceRequestUpdate,invoiceRequestStatus,invoiceRequestAttention})",ctx);
  const reviewer={...principal,role:"reviewer"};
  const request=(document_id,state)=>({text:async()=>JSON.stringify({document_id,state})});
  assert.equal((await fn.invoiceRequestStatus(reviewer,INVOICE)).state,"unassessed");
  assert.equal((await fn.invoiceRequestUpdate({...request(INVOICE,"to_request")}, {...principal,role:"operator"})).status,403);
  assert.equal((await fn.invoiceRequestUpdate(request(INVOICE,"to_request"),reviewer)).saved,true);
  assert.equal((await fn.invoiceRequestUpdate(request(INVOICE,"to_request"),reviewer)).saved,true);
  assert.equal(rows.length,1);
  assert.equal((await fn.invoiceRequestAttention(reviewer,[invoice],[other])).items[0].issues[0],"invoice_to_request");
  assert.equal((await fn.invoiceRequestUpdate(request(INVOICE,"requested"),reviewer)).saved,true);
  assert.equal((await fn.invoiceRequestAttention(reviewer,[invoice],[other])).items[0].issues[0],"invoice_requested");
  assert.equal((await fn.invoiceRequestUpdate(request(INVOICE,"received"),reviewer)).saved,true);
  const closed=await fn.invoiceRequestAttention(reviewer,[invoice],[other]);
  assert.equal(closed.items.length,0);
  assert.equal(closed.states.get(INVOICE),"received");
  assert.equal(rows.length,3);
  assert.equal((await fn.invoiceRequestUpdate(request(INVOICE,"invented"),reviewer)).status,400);
  other.parent_document_id=INVOICE;
  assert.equal((await fn.invoiceRequestUpdate(request(PAYMENT,"to_request"),reviewer)).status,409);
});
test("Invoice request state does not change original accounting or write from the browser",()=>{
  const migration=read("supabase/migrations/20261214163000_invoice_request_tracking.sql");
  assert.match(migration,/enable row level security/);
  assert.match(migration,/revoke all on public\.billy_invoice_request_events from public,anon,authenticated/);
  assert.match(migration,/foreign key \(organization_id,document_id\)/);
  assert.match(preview,/Invoice collection/);
  assert.match(preview,/Billy does not send an email/);
  assert.match(finance,/invoice_to_request:"Invoice to request"/);
  assert.match(source,/suffix==="\/api\/vision\/invoice-request"/);
});

test("Relationship intelligence flags incomplete evidence without silently requesting invoices",()=>{
  const x=mount(),invoice=record(INVOICE,"handling_invoice"),slip=record(PAYMENT,"payment_slip");
  const fn=vm.runInNewContext("financialRelationshipIntelligence",vm.createContext(x));
  slip.source_sha256="b".repeat(64);slip.reviewed_data.payment_method="Visa Debit";
  slip.reviewed_data.transaction_status="Approved";
  invoice.reviewed_data.payment_method="Visa";
  const issue={id:PAYMENT,kind:"unmatched_payment",issues:["unmatched_payment"]};
  const req={partial:false,states:new Map(),items:[]};
  const run=(roots,proofs,links=[],allocations=[],request=req,partial=false,reviewer=true)=>fn(roots,proofs,links,allocations,{canonical:roots.filter(r=>r.review_metadata.classification.profile!=="payment_slip"),attention:proofs.length?[issue]:[]},request,partial,reviewer);
  let result=run([slip],[slip]);
  assert.ok(result.attention[0].issues.includes("invoice_request_candidate"));
  assert.equal(result.attention[0].collection_candidate,true);
  assert.equal(run([slip],[slip],[],[],req,false,false).attention[0].collection_candidate,false);
  assert.equal(run([slip],[slip],[],[],req,true).attention[0].issues.length,1);
  assert.equal(run([slip],[slip],[],[],{...req,partial:true}).attention[0].issues.length,1);
  assert.equal(run([slip],[slip],[],[],{...req,states:new Map([[PAYMENT,"not_required"]])}).attention[0].issues.length,1);
  assert.equal(run([slip],[{...slip,parent_document_id:INVOICE}]).attention[0].issues.length,1);
  result=run([invoice,slip],[slip]);
  assert.ok(result.attention[0].issues.includes("invoice_match_candidate"));
  assert.equal(result.attention[0].collection_candidate,undefined);
  assert.equal(result.attention.some(r=>r.issues.includes("payment_evidence_review")),false);
  assert.ok(run([invoice],[]).attention[0].issues.includes("payment_evidence_review"));
  assert.equal(run([invoice],[{...slip,parent_document_id:INVOICE}]).attention.some(r=>r.issues.includes("payment_evidence_review")),false);
  assert.equal(run([invoice],[],[],[{expense_document_id:INVOICE,state:"active",method:"on_account"}]).attention.length,0);
  invoice.reviewed_data.transaction_status="Paid";
  assert.equal(run([invoice],[]).attention.length,0);
  delete invoice.reviewed_data.transaction_status;
  const refund={...slip,reviewed_data:{...slip.reviewed_data,transaction_type:"refund"}};
  assert.equal(run([refund],[refund]).attention[0].issues.length,1);
  const request={partial:false,states:new Map([[PAYMENT,"requested"]]),items:[{id:PAYMENT,state:"requested",issues:["invoice_requested"]}]};
  const link={expense_document_id:INVOICE,payment_document_id:PAYMENT,payment_result:"confirmed"};
  invoice.reviewed_data.notes=["Document heading: Invoice"];
  result=run([invoice,slip],[slip],[link],[],request);
  assert.equal(result.requests[0].issues[0],"invoice_receipt_review");
  assert.equal(result.requests[0].state,"requested");
  assert.equal(result.requests[0].related_invoice_id,INVOICE);
  const nonfiscal=record(INVOICE,"generic_document");nonfiscal.reviewed_data.fiscal_disclaimer="This is not a final invoice.";
  assert.ok(run([nonfiscal],[]).attention[0].issues.includes("final_invoice_review"));
});
test("Relationship suggestions remain advisory; explicit HQ confirmation uses existing audited endpoint",()=>{
  assert.match(source,/automatic_collection:false/);
  assert.match(source,/if\(incomplete\|\|requests\.partial\)return/);
  assert.match(finance,/Mark invoice to request/);
  assert.match(finance,/Confirm that this invoice is required/);
  assert.match(finance,/api\/vision\/invoice-request/);
});

test("Fiscal purpose requires source evidence rather than expense profile, VAT or POS",()=>{
  const x=mount(),ctx=vm.createContext(x);
  const fiscal=vm.runInNewContext("fiscalDocumentAssessment",ctx);
  const eligible=vm.runInNewContext("invoiceRequestEligible",ctx);
  const fuel=record(PAYMENT,"fuel_release");fuel.document_type="fuel_release";
  assert.equal(fiscal(fuel).role,"delivery_evidence");
  assert.equal(eligible(fuel),true);
  const catering=record(INVOICE,"catering_bill");catering.reviewed_data.vat_total=null;
  assert.equal(fiscal(catering).role,"unverified");
  catering.reviewed_data.notes=["Document heading: Order confirmation"];
  assert.equal(fiscal(catering).role,"non_final");
  catering.reviewed_data.notes=["Document heading: Facture"];
  assert.equal(fiscal(catering).role,"invoice_heading");
  catering.reviewed_data.fiscal_disclaimer="NO FINANCIAL VALUE";
  assert.equal(fiscal(catering).role,"non_final");
  const ticket=record(PAYMENT2,"public_transport_ticket");
  assert.equal(fiscal(ticket).role,"transport_ticket");
});
test("Several releases can propose the same consolidated invoice only with explicit references",()=>{
  const x=mount(),ctx=vm.createContext(x);
  const match=vm.runInNewContext("fuelInvoiceCandidates",ctx);
  const intel=vm.runInNewContext("financialRelationshipIntelligence",ctx);
  const a=record(PAYMENT,"fuel_release"),b=record(PAYMENT2,"fuel_release"),invoice=record(INVOICE,"fuel_invoice");
  a.document_type=b.document_type="fuel_release";
  a.reviewed_data.release_number="0118700";b.reviewed_data.release_number="0118617";
  a.source_sha256="b".repeat(64);b.source_sha256="c".repeat(64);
  invoice.reviewed_data.notes=["Document heading: Invoice","Fuel delivery reference: 0118700","Fuel delivery reference: 0118617"];
  assert.equal(match(a,[invoice])[0].id,INVOICE);
  assert.equal(match(b,[invoice])[0].id,INVOICE);
  assert.equal(match({...a,reviewed_data:{...a.reviewed_data,release_number:"118700"}},[invoice]).length,0);
  assert.equal(match(a,[{...invoice,reviewed_data:{...invoice.reviewed_data,supplier_name:"Another vendor"}}]).length,0);
  const noRef={...invoice,reviewed_data:{...invoice.reviewed_data,notes:["Document heading: Invoice"],lines:[{description:"Total 0118700"}]}};
  assert.equal(match(a,[noRef]).length,0);
  const req={partial:false,states:new Map(),items:[]};
  const run=roots=>intel(roots,[],[],[],{canonical:roots.filter(r=>r.id===INVOICE),attention:[]},req,false,true);
  assert.equal(run([a,b]).attention.filter(i=>i.issues.includes("fuel_invoice_review")).length,2);
  assert.equal(run([a,b,invoice]).attention.filter(i=>i.issues.includes("fuel_invoice_candidate")).length,2);
  assert.equal(run([a,b,invoice]).attention.some(i=>i.collection_candidate),false);
});

test("Fiscal evidence v2 distinguishes obscured titles from charge notes and legacy uncertainty",()=>{
  const x=mount(),ctx=vm.createContext(x);
  const fiscal=vm.runInNewContext("fiscalDocumentAssessment",ctx);
  const intel=vm.runInNewContext("financialRelationshipIntelligence",ctx);
  const catering=record(INVOICE,"catering_bill","363.60");
  catering.reviewed_data.notes=["Fiscal heading visibility: obscured","Document reference label: Doc"];
  catering.reviewed_data.invoice_number="C26120201";
  const handling=record(PAYMENT,"handling_invoice","1691.07");
  handling.reviewed_data.notes=["Document heading: GROUND HANDLING CHARGE NOTE No.: 1597","Fiscal heading visibility: clear","Document reference label: Ground Handling Charge Note No."];
  handling.reviewed_data.invoice_number="1597";
  const legacy=record(PAYMENT2,"handling_invoice","1174.36");
  assert.equal(fiscal(catering).role,"unverified");
  assert.equal(fiscal(catering).needs_verification,true);
  assert.equal(fiscal(catering).reference_kind,"document");
  assert.equal(fiscal(handling).role,"non_final");
  assert.equal(fiscal(handling).reference_kind,"charge_note");
  assert.equal(fiscal(legacy).needs_verification,false);
  const request={partial:false,states:new Map(),items:[]};
  const result=intel([catering,handling,legacy],[],[{expense_document_id:INVOICE,payment_document_id:"pos1"},{expense_document_id:PAYMENT,payment_document_id:"pos2"}],[],{canonical:[catering,handling,legacy],attention:[]},request,false,true);
  const mango=result.attention.find(r=>r.id===INVOICE),tiriac=result.attention.find(r=>r.id===PAYMENT);
  assert.ok(mango.issues.includes("fiscal_verification_needed"));
  assert.equal(Boolean(mango.collection_candidate),false);
  assert.ok(tiriac.issues.includes("final_invoice_review"));
  assert.equal(tiriac.collection_candidate,true);
  assert.equal(result.attention.some(r=>r.id===PAYMENT2),false);
  assert.equal(catering.reviewed_data.invoice_number,"C26120201");
  assert.equal(handling.reviewed_data.invoice_number,"1597");
  catering.reviewed_data.notes=["Document heading: Facture","Fiscal heading visibility: obscured"];
  assert.equal(fiscal(catering).needs_verification,true);
  catering.reviewed_data.notes=["Document heading: Facture","Fiscal heading visibility: clear"];
  assert.equal(fiscal(catering).role,"invoice_heading");
  catering.reviewed_data.notes=[];
  catering.review_metadata.fiscal_source_review={source:"audit_visual_review",record_source_sha256:catering.source_sha256,heading:null,heading_visibility:"obscured",reference_label:"Doc"};
  assert.equal(fiscal(catering).needs_verification,true);
  assert.equal(fiscal(catering).evidence_origin,"audit_visual_review");
  catering.review_metadata.fiscal_source_review.record_source_sha256="wrong";
  assert.equal(fiscal(catering).needs_verification,false);
});

test("Italian commercial receipt heading is not a supplier invoice or payment slip",()=>{
  const x=mount(),ctx=vm.createContext(x);
  const fiscal=vm.runInNewContext("fiscalDocumentAssessment",ctx);
  const doc=record(INVOICE,"crew_expense_receipt","37.00");
  doc.reviewed_data.notes=["Document heading: DOCUMENTO COMMERCIALE di vendita o prestazione","Fiscal heading visibility: clear","Document reference label: DOCUMENTO N.","Document reference: 0363-0064"];
  const assessed=fiscal(doc);
  assert.equal(assessed.role,"receipt_heading");
  assert.equal(assessed.reference_kind,"document");
  assert.equal(assessed.needs_verification,false);
  doc.reviewed_data.notes[1]="Fiscal heading visibility: obscured";
  assert.equal(fiscal(doc).role,"unverified");
});

test("Translated commercial receipt heading requires corroboration and clears derived fiscal attention without reprocessing",()=>{
  const x=mount(),ctx=vm.createContext(x);
  const fiscal=vm.runInNewContext("fiscalDocumentAssessment",ctx);
  const intel=vm.runInNewContext("financialRelationshipIntelligence",ctx);
  const doc=record(INVOICE,"crew_expense_receipt","37.00");
  doc.reviewed_data.notes=["Document heading: COMMERCIAL DOCUMENT of sale or service","Fiscal heading visibility: clear","Document reference label: DOCUMENTO N.","Document reference: 0363-0064"];
  doc.reviewed_data.invoice_number="0363-0064";
  const before=JSON.stringify(doc);
  assert.equal(fiscal(doc).role,"receipt_heading");
  assert.equal(fiscal(doc).needs_verification,false);
  const result=intel([doc],[],[],[],{canonical:[doc],attention:[]},{partial:false,states:new Map(),items:[]},false,true);
  assert.equal(result.attention.some(r=>r.id===INVOICE&&r.issues.includes("fiscal_verification_needed")),false);
  assert.equal(JSON.stringify(doc),before);
  doc.reviewed_data.notes[0]="Document heading: Commercial document";
  assert.equal(fiscal(doc).role,"unverified");
  doc.reviewed_data.notes[0]="Document heading: Commercial document of sale or service";
  doc.reviewed_data.notes[2]="Document reference label: Doc";
  assert.equal(fiscal(doc).role,"unverified");
  doc.reviewed_data.notes[2]="Document reference label: DOCUMENTO N.";
  doc.reviewed_data.notes[1]="Fiscal heading visibility: obscured";
  assert.equal(fiscal(doc).role,"unverified");
  doc.reviewed_data.notes[1]="Fiscal heading visibility: clear";
  doc.reviewed_data.fiscal_disclaimer="NO FINANCIAL VALUE";
  assert.equal(fiscal(doc).role,"non_final");
});


test("Consecutive split fuel tickets expose a conflicting year for review without rewriting OCR",()=>{
  const helper=source.slice(source.indexOf("function fuelSequenceYearConflict("),source.indexOf("async function intakeFuelSequenceYearConflict("));
  const parser=source.slice(source.indexOf("function canonicalDate("),source.indexOf("// Same-day context resolves date order"));
  const hint=source.slice(source.indexOf("function applyFuelYearReviewHint("),source.indexOf("async function intakeFamilyResolution("));
  const ctx=vm.runInNewContext(parser+helper+hint+"\n;({fuelSequenceYearConflict,applyFuelYearReviewHint})",{structuredClone});
  const base={supplier_name:"TotalEnergies",airport:"PRG",aircraft_registration:"YRNKA",flight_number:"MYJ 43",truck_identifier:"7"};
  const a={id:"a",state:"extracted",document_type:"fuel_release",extracted_data:{...base,delivery_date:"08/dec/2025",release_number:"33068",meter_start:"17623787",meter_finish:"17624187",fueling_start_time:"15.22",fueling_end_time:"15.27"}};
  const b={id:"b",state:"approved",document_type:"fuel_release",reviewed_data:{...base,delivery_date:"08/dec/2026",release_number:"33069",meter_start:"17624187",meter_finish:"17624247",fueling_start_time:"15.31",fueling_end_time:"15.33"}};
  const check=(p=b,day="2026-12-16T19:04:12Z")=>ctx.fuelSequenceYearConflict(a,p,day);
  const conflict=check();
  assert.equal(conflict.value,"2026-12-08");
  assert.equal(conflict.anchor_id,"b");
  assert.equal(a.extracted_data.delivery_date,"08/dec/2025");
  const normal={status:"ready",fields:{delivery_date:{raw:"08/dec/2025",value:"2025-12-08",status:"normalized"}},values:{delivery_date:"2025-12-08"},issues:[]};
  const review=ctx.applyFuelYearReviewHint(normal,conflict);
  assert.equal(review.status,"needs_review");
  assert.equal(review.fields.delivery_date.suggested_value,"2026-12-08");
  assert.equal(review.values.delivery_date,"2025-12-08");
  assert.equal(normal.issues.length,0);
  assert.equal(review.issues[0].code,"fuel_sequence_year_conflict");
  for(const changes of [{meter_start:"17624188"},{release_number:"33070"},{aircraft_registration:"YRWHO"},{truck_identifier:"8"},{fueling_start_time:"17.31",fueling_end_time:"17.33"},{delivery_date:"09/dec/2026"}]){
    assert.equal(check({...b,reviewed_data:{...b.reviewed_data,...changes}}),null);
  }
  assert.equal(check(b,"2025-12-16T19:04:12Z"),null);
  assert.match(source,/fuelYearConflict&&!operatorVerified\.has\("delivery_date"\)/);
});

test("Pending independent POS review is read-only, supports approved registry context, then explicit HQ linking",async()=>{
  const h=vm.createContext({console,URL,Response,Request,Headers,TextEncoder,TextDecoder,Intl,Date,crypto:require("node:crypto").webcrypto,Deno:{serve(){},env:{get(){return "";}}}});
  vm.runInContext(read("supabase/functions/billy-vision/airport-intelligence.js"),h);
  vm.runInContext(source.replace('import "./airport-intelligence.js";','')+`
    database=async(...args)=>globalThis.mockDb(...args);
    globalThis.api={pendingPaymentSuggestion,pendingPaymentProjection,crossPhotoCandidate,crossPhotoSuggestions,financialLink,financialOperations,financialTransactionStatus,linkedExpenseContext};
  `,h);
  const a=h.api,invoice=record(INVOICE,"handling_invoice","123.45","EUR","2026-01-02"),
    approvedSlip=record(PAYMENT,"payment_slip","123.45","EUR","2026-01-02");
  invoice.source_sha256="a".repeat(64);approvedSlip.source_sha256="b".repeat(64);
  invoice.reviewed_data.supplier_name=approvedSlip.reviewed_data.supplier_name="Synthetic Airport Services GmbH";
  invoice.review_metadata.flight_context={source:"hq_confirmed_operational_inference",aircraft_registration:"YR-TST",flight_number:"TST101",airport_icao:"LOWW",mission_numbers:["SYNTHETIC"],scope:"turnaround"};
  Object.assign(approvedSlip.reviewed_data,{card_last4:"1234",card_brand:"VISA",transaction_status:"Genehmigt",payment_method:"VISA",transaction_reference:"SYN123",authorization_code:"ABC123"});
  const pending={...approvedSlip,state:"extracted",reviewed_data:null,extracted_data:approvedSlip.reviewed_data,regions_data:[{field_path:"card_last4",visual_clarity:"clear",transcription:"VISA ****1234"}],
    review_metadata:{classification:approvedSlip.review_metadata.classification,normalization:{extracted:approvedSlip.review_metadata.normalization.approved}}};
  const reviewer={...principal,role:"reviewer",user_id:"hq-reviewer"};
  const records=[invoice,pending],links=[],calls=[];
  h.mockDb=async(p,m,t,q,b)=>{
    calls.push({m,t,q,b});
    assert.equal(q.organization_id||b?.organization_id,"eq.team-1"===q.organization_id?"eq.team-1":"team-1");
    if(t==="document_records"){
      if(q.id)return records.filter(r=>r.id===q.id.slice(3));
      if(q.parent_document_id==="eq."+INVOICE)return [];
      if(q.parent_document_id?.startsWith("eq."))return [];
      return records.filter(r=>r.state==="approved");
    }
    if(t==="billy_payment_cards")return [{last4:"1234",holder_label:"Synthetic directory label"}];
    if(t==="billy_financial_links"){
      if(m==="POST"){links.push({...b,id:"test-link"});return [links.at(-1)];}
      return links.filter(l=>!q.state||"eq."+l.state===q.state);
    }
    if(t==="billy_financial_allocations")return [];
    throw Error("Unexpected "+t);
  };
  assert.equal(a.crossPhotoCandidate(invoice,pending),null);
  const before=JSON.stringify(records);
  const suggestion=await a.pendingPaymentSuggestion(reviewer,pending);
  assert.equal(suggestion.status,"proposed");assert.equal(suggestion.expense_document_id,INVOICE);
  assert.equal(suggestion.operational_context.flight_number,"TST101");
  assert.equal(suggestion.operational_context.mission_numbers[0],"SYNTHETIC");
  assert.equal(suggestion.card.holder_label,"Synthetic directory label");
  assert.equal(JSON.stringify(records),before);assert.ok(calls.every(c=>c.m==="GET"));
  assert.equal(await a.pendingPaymentSuggestion({...reviewer,role:"operator"},pending),null);
  const projection=a.pendingPaymentProjection(pending);
  const draft=a.crossPhotoCandidate(invoice,projection,true);
  assert.equal(draft.automatic_eligible,false);assert.equal(draft.payment_result,"unverified");
  assert.equal(a.crossPhotoSuggestions([invoice,{...invoice,id:PAYMENT2,source_sha256:"d".repeat(64)}],[projection],[],[],true).length,0);
  assert.equal(a.crossPhotoSuggestions([invoice],[projection],[],[{expense_document_id:INVOICE,payment_document_id:PAYMENT}],true).length,0);
  const body=()=>new Request("https://example.invalid",{method:"POST",body:JSON.stringify({expense_document_id:INVOICE,payment_document_id:PAYMENT})});
  assert.equal((await a.financialLink(body(),reviewer)).status,409);
  records[1]=approvedSlip;
  assert.equal(a.financialTransactionStatus(approvedSlip),"confirmed");
  assert.equal(a.financialTransactionStatus({...approvedSlip,reviewed_data:{...approvedSlip.reviewed_data,transaction_status:"Abgelehnt"}}),"failed");
  assert.equal(a.crossPhotoCandidate(invoice,approvedSlip).automatic_eligible,false);
  assert.equal((await a.financialLink(body(),reviewer)).status,200);
  assert.equal(links.length,1);assert.equal(links[0].match_method,"operator_verified");
  assert.equal(links[0].payment_result,"confirmed");assert.equal(links[0].created_by,reviewer.user_id);
  assert.equal((await a.financialLink(body(),reviewer)).status,409);assert.equal(links.length,1);
  assert.equal(a.financialOperations(records,[approvedSlip],links,"2026-01-02").ledger.length,1);
  assert.equal(invoice.reviewed_data.flight_number,undefined);
});
