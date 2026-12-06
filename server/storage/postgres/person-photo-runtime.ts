import {AsyncLocalStorage} from "node:async_hooks";
import type {Database} from "../../core/database.ts";
import {capturePersonPhotoSource,personPhotoError,personPhotoReviewInput,personPhotoSnapshot,type PersonPhotoSource} from "../../context/try-on-person-media.ts";
import type {SafetyDecision,SafetyReviewInput,SafetyReviewJournal} from "../../context/agent-safety-review.ts";

type Authority={source:PersonPhotoSource;lease:string};
const reviewContext=new AsyncLocalStorage<Authority>();
export function withPersonPhotoReviewLease<T>(source:PersonPhotoSource,lease:string,work:()=>Promise<T>){
  return reviewContext.run({source:capturePersonPhotoSource(source),lease},work);
}

function reviewAuthority(input:SafetyReviewInput){
  const authority=reviewContext.getStore();
  if(!authority)throw personPhotoError("AI_PERSON_PHOTO_LEASE_UNAVAILABLE",409);
  const expected=personPhotoReviewInput(authority.source);
  if(input.purpose!==expected.purpose || input.dataId!==expected.dataId || input.inputSha256!==expected.inputSha256 ||
    input.scopeHash!==expected.scopeHash || input.policyVersion!==expected.policyVersion || input.sha256!==expected.sha256)
    throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",409);
  return authority;
}

export async function claimPersonPhotoReview(db:Database,input:SafetyReviewInput){
  const {source,lease}=reviewAuthority(input);
  const {rows}=await db.query<{claim:Awaited<ReturnType<SafetyReviewJournal["claim"]>>}>(
    "select ido_personal_photo.review_request($1,$2,$3,$4,$5,$6,$7) claim",
    [source.id,lease,input.dataId,input.inputSha256,input.scopeHash,input.policyVersion,input.sha256]);
  if(!rows[0]?.claim)throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",409);
  return rows[0].claim;
}
export async function finishPersonPhotoReview(db:Database,input:SafetyReviewInput,token:string,state:"completed"|"uncertain",result?:SafetyDecision){
  const {source,lease}=reviewAuthority(input);
  if(state==="completed" && (!result || result.sha256!==input.sha256 || result.policyVersion!==input.policyVersion ||
    !["allow","review","block"].includes(result.decision) || typeof result.reviewId!=="string" || result.reviewId.trim().length===0 || result.reviewId.length>256))
    throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",409);
  const record=()=>db.query<{ok:boolean}>("select ido_personal_photo.finish_review($1,$2,$3,$4,$5,$6,$7) ok",
    [source.id,lease,input.dataId,token,state,result?.decision??null,result?.reviewId??null]);
  // Exact conditional replay can reconcile a lost DB acknowledgement without a second provider request.
  let reply;
  try{reply=await record();}catch(cause){if(state!=="completed")throw cause;reply=await record();}
  if(reply.rows[0]?.ok!==true)throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",409);
}

export function createPostgresPersonPhotoRuntime(db:Database){
  async function advance(source:PersonPhotoSource,lease:string,action:string){
    return (await db.query<{outcome:string|null}>("select ido_personal_photo.advance($1,$2,$3) outcome",[source.id,lease,action])).rows[0]?.outcome??null;
  }
  return {
    async claim(){
      const row=(await db.query<{entry:{source_json:string;lease:string;phase:"review"|"publishing"}|null}>("select ido_personal_photo.claim() entry")).rows[0]?.entry;
      if(!row)return null;
      const source=capturePersonPhotoSource(JSON.parse(row.source_json));
      if(personPhotoSnapshot(source)!==row.source_json || !["review","publishing"].includes(row.phase))throw personPhotoError("AI_PERSON_PHOTO_BINDING_INVALID",409);
      return {source,lease:row.lease,phase:row.phase};
    },
    async decision(source:PersonPhotoSource,lease:string):Promise<"allow"|"review"|"block"|null>{
      const decision=await advance(source,lease,"decision");
      if(decision===null||decision==="allow"||decision==="review"||decision==="block")return decision;
      throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",409);
    },
    async startWrite(source:PersonPhotoSource,lease:string){return (await advance(source,lease,"start_write"))==="started";},
    async published(source:PersonPhotoSource,lease:string){await advance(source,lease,"published");},
    async unknown(source:PersonPhotoSource,lease:string){await advance(source,lease,"unknown");},
    async retry(source:PersonPhotoSource,lease:string){await advance(source,lease,"retry");},
  };
}
