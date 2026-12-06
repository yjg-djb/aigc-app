import type {ImageValidator} from "../context/image-validation.ts";
import {capturePersonPhotoSource,personPhotoBytes,personPhotoError,personPhotoReviewInput,
  type PersonPhotoSource,type PersonPhotoReview,type PersonPhotoStorage} from "../context/try-on-person-media.ts";
import {withPersonPhotoReviewLease,type createPostgresPersonPhotoRuntime} from "../storage/postgres/person-photo-runtime.ts";

export function createPersonPhotoReviewPass(repository:ReturnType<typeof createPostgresPersonPhotoRuntime>,storage:PersonPhotoStorage,
  review:PersonPhotoReview,consentVersion:string,validator?:ImageValidator){
  async function read(source:PersonPhotoSource,key:string,signal:AbortSignal){
    signal.throwIfAborted();
    const data=await storage.read(key,{signal,maxBytes:source.byteLength,storageIdentity:source.storageIdentity});
    const bytes=personPhotoBytes(source,data);
    if(validator)await validator.validate({sha256:source.sha256,byteLength:source.byteLength,contentType:source.contentType},bytes,signal);
    signal.throwIfAborted();
    return bytes;
  }
  return async function processNext(signal:AbortSignal):Promise<boolean>{
    signal.throwIfAborted();
    const claim=await repository.claim();
    if(!claim)return false;
    const {source:raw,lease,phase}=claim;
    const source=capturePersonPhotoSource(raw);
    try{
      if(source.storageIdentity!==storage.storageIdentity || source.consentVersion!==consentVersion ||
        source.reviewScopeHash!==review.scopeHash || source.reviewPolicyVersion!==review.policyVersion ||
        Date.parse(source.expiresAt)<=Date.now())throw personPhotoError("AI_PERSON_PHOTO_BINDING_INVALID",409);
      let bytes:Uint8Array|undefined;
      if(phase==="review"){
        let decision=await repository.decision(source,lease);
        if(!decision){
          bytes=await read(source,source.quarantineKey,signal);
          const input=personPhotoReviewInput(source);
          try{
            await withPersonPhotoReviewLease(source,lease,()=>review.reviewPersonal(input,bytes!,signal));
          }catch{
            // Journal completion can survive a lost reply. Only the stored decision authorizes publication.
            decision=await repository.decision(source,lease);
            if(!decision){
              // The DB distinguishes an unresolved submission from an error before any provider request.
              await repository.unknown(source,lease);
              return true;
            }
          }
          if(!decision)decision=await repository.decision(source,lease);
          if(!decision)throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID",502);
        }
        if(decision!=="allow")return true;
      }
      if(!bytes){
        try{bytes=await read(source,source.quarantineKey,signal);}
        catch(error){
          // A prior publication might have succeeded even if the quarantine object is no longer readable.
          if(phase!=="publishing")throw error;
          await read(source,source.objectKey,signal);await repository.published(source,lease);return true;
        }
      }
      signal.throwIfAborted();
      // A previous lost PUT acknowledgement only authorizes read-back. It cannot emit another PUT.
      if(await repository.startWrite(source,lease))await storage.writeApproved(source,bytes,signal);
      await read(source,source.objectKey,signal);
      await repository.published(source,lease);
      return true;
    }catch(error){
      await repository.retry(source,lease);
      throw error;
    }
  };
}

