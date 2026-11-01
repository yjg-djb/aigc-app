import { AccountErasureError,type AccountErasureClaim } from "../context/account-erasure.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import type { AccountTradeRetentionRepository } from "../storage/postgres/account-trade-retention-repository.ts";
import { createRetainedDesignerCopyVerifier } from "./account-retained-copy-verifier.ts";

/** Prepare restricted, finite order evidence before deleting private originals. Not an account
 * completion receipt, expiry processor or standalone production enable switch. */
export function createAccountTradeRetentionService(repository:AccountTradeRetentionRepository,stores:ReadonlyMap<string,PrivateResultReader&{readonly storageIdentity?:string}>){
 const original=new Map(stores),verifier=createRetainedDesignerCopyVerifier(original);
 const ids=()=>[...original].map(([id,store])=>{if(store.storageIdentity!==id||!/^(oss|s3)-v1:[a-f0-9]{64}$/u.test(id))throw new AccountErasureError("ACCOUNT_ERASURE_TRADE_ORIGINAL_STORE_REQUIRED");return id;});
 return {
  /** Metadata only: no provider read, deletion or source detach before eligibility passes. */
  async prepare(c:AccountErasureClaim,signal:AbortSignal){signal.throwIfAborted();const result=await repository.prepare(c,ids());signal.throwIfAborted();return result;},
  async runBatch(c:AccountErasureClaim,external:AbortSignal){
  const signal=AbortSignal.any([external,AbortSignal.timeout(45_000)]);signal.throwIfAborted();
  const before=await repository.prepare(c,ids());if(!before.planReady||before.complete)return before;
  const copies=await repository.pending(c);if(copies.length>3)throw new AccountErasureError("ACCOUNT_ERASURE_TRADE_BATCH_INVALID");
  const outcomes=await Promise.allSettled(copies.map(async copy=>{const proof=await verifier.verify(copy,signal);signal.throwIfAborted();await repository.acknowledge(c,proof);}));
  if(outcomes.some(o=>o.status==='rejected'))throw new AccountErasureError("ACCOUNT_ERASURE_TRADE_COPY_UNCONFIRMED");
  signal.throwIfAborted();return repository.detach(c);
 }};
}
