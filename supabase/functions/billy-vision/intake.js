/* Durable root intake. This endpoint acknowledges a document only after its
   exact bytes are persisted. It does not run extraction or approve a record. */
const TABLE="billy_intake_jobs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC_FIELDS="id,filename,source_mime,source_sha256,source_bytes,status,created_at,created_by";
export function canReviewIntake(principal){
  return principal?.role==="owner"||principal?.role==="reviewer";
}
export function createIntakeHandler({database,mimeOf,sha256,b64,safeFileName,maxBytes,json,error}){
  return async function intake(req,principal){
    if(!principal?.organization_id||!principal?.user_id||
      !["owner","reviewer","operator"].includes(principal.role))return error("Approved team membership required.",403);
    const scope={organization_id:"eq."+principal.organization_id,created_by:"eq."+principal.user_id};
    if(req.method==="GET"){
      // Operators can see their own submission status, not the HQ work queue.
      const listScope=canReviewIntake(principal)?{organization_id:scope.organization_id}:scope;
      const jobs=await database(principal,"GET",TABLE,{select:PUBLIC_FIELDS,...listScope,
        status:"neq.done",order:"created_at.asc,id.asc",limit:"100"});
      return json({jobs,can_review:canReviewIntake(principal),has_more:jobs.length===100});
    }
    if(req.method!=="POST")return error("Method not allowed.",405);
    if(!(req.headers.get("content-type")||"").startsWith("multipart/form-data"))
      return error("Upload a document using multipart form data.",400);
    if(Number(req.headers.get("content-length")||0)>maxBytes+1024*1024)
      return error("Document exceeds 10 MiB.",413);
    let form;
    try{form=await req.formData();}catch{return error("Incomplete document upload. Retry.",400);}
    const file=form.get("file"),id=form.get("submission_id");
    if(typeof id!=="string"||!UUID.test(id))return error("Invalid submission ID.",400);
    if(!(file instanceof File)||!file.size||file.size>maxBytes)
      return error("Document must be between 1 byte and 10 MiB.",413);
    const bytes=new Uint8Array(await file.arrayBuffer());
    let mime;
    try{mime=mimeOf(file.name,bytes);}catch(e){return error(e.message,400);}
    const hash=await sha256(bytes);
    const submissionId=id.toLowerCase();
    // Same ID + same bytes is an idempotent retry. Different bytes or another
    // tenant's ID must not replace the first submission or disclose its data.
    await database(principal,"POST",TABLE,{on_conflict:"id",select:"id"},{
      id:submissionId,organization_id:principal.organization_id,created_by:principal.user_id,
      filename:safeFileName(file.name),source_mime:mime,source_sha256:hash,
      source_bytes:bytes.byteLength,source_b64:b64(bytes)
    },"resolution=ignore-duplicates,return=representation");
    const rows=await database(principal,"GET",TABLE,{select:PUBLIC_FIELDS,id:"eq."+submissionId,...scope,limit:"1"});
    const job=rows[0];
    if(!job||job.source_sha256!==hash||job.source_bytes!==bytes.byteLength||job.source_mime!==mime)
      return error("Submission ID already in use. Start a new submission for a different file.",409);
    return json({accepted:true,submission_id:job.id,status:job.status},202);
  };
}
