import type { Database } from "../core/database.ts";
import { assertCatalogTaskExecutionSupported, catalogTaskFingerprint, catalogTaskRollbackFingerprint, merchantCatalogError, type MerchantCatalogRepository } from "../context/merchant-catalog.ts";
import { productImportPreflight, taskSummary } from "../storage/postgres/merchant-catalog-repository.ts";

type Result = {outcome:string; task:Record<string,unknown>};
function receipt(row:Result|undefined, key:string) {
  switch(row?.outcome){
    case "ok":
    case "replay": return {task:taskSummary(row.task),idempotencyKey:key,replayed:row.outcome==="replay"};
    case "missing":throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");
    case "type":throw merchantCatalogError("该类型不支持目录写入",409,"CATALOG_TASK_WRITE_NOT_AVAILABLE");
    case "conflict":throw merchantCatalogError("幂等键已用于其他目录任务",409,"CATALOG_TASK_IDEMPOTENCY_CONFLICT");
    case "rollback_key":throw merchantCatalogError("回滚幂等键已用于其他操作",409,"CATALOG_TASK_ROLLBACK_RECEIPT_CONFLICT");
    case "state":throw merchantCatalogError("只有已完成的任务可以回滚",409,"CATALOG_TASK_NOT_ROLLBACKABLE");
    default:throw new Error("Unexpected catalog import result");
  }
}
export function catalogImportOperations(db:Database):Pick<MerchantCatalogRepository,"executeCatalogTask"|"rollbackCatalogTask"> {
  return {
    executeCatalogTask(_shop,_actor,input) {
      assertCatalogTaskExecutionSupported(input);
      return db.run(async tx=>{
        const fingerprint=catalogTaskFingerprint(input);
        const previous=(await tx.query<Result>("select * from ido_management_ops.import_receipt($1,$2)",[input.idempotency_key,fingerprint])).rows[0];
        if(previous?.outcome==="replay")return receipt(previous,input.idempotency_key);
        const checked=await productImportPreflight(tx,input);
        if(!checked.valid)throw merchantCatalogError(checked.errors[0]?.message??"商品导入预检失败",400,"PRODUCT_IMPORT_PREFLIGHT_FAILED");
        const row=(await tx.query<Result>("select * from ido_management_ops.import_products($1,$2,$3::jsonb)",
          [input.idempotency_key,catalogTaskFingerprint({...input,items:checked.items}),JSON.stringify(checked.items)])).rows[0];
        return receipt(row,input.idempotency_key);
      });
    },
    async rollbackCatalogTask(shop,_actor,id,key) {
      try{
        const row=(await db.query<Result>("select * from ido_management_ops.rollback_import($1,$2,$3)",[id,key,catalogTaskRollbackFingerprint(shop,id)])).rows[0];
        return receipt(row,key);
      }catch(error){
        if(error instanceof Error && error.message==="CATALOG_TASK_ROLLBACK_TARGET_DRIFT")throw merchantCatalogError("导入商品发生变更或已用于交易，不能回滚",409,"CATALOG_TASK_ROLLBACK_TARGET_DRIFT");
        throw error;
      }
    }
  };
}
