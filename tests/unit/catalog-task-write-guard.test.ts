import { describe,expect,it } from "vitest";

import {
  assertCatalogTaskExecutionSupported,
  normalizeCatalogTask,
} from "../../server/context/merchant-catalog.ts";

const key="f1000000-0000-4000-8000-000000000001";
const item={source_row:1,target_type:"product",target_id:null,payload:{name:"导入商品"}};

describe("catalog task write guard",()=>{
  it.each(["price_adjust","stock_adjust","status_change"])("fails closed for unavailable %s writes",taskType=>{
    expect(()=>normalizeCatalogTask({task_type:taskType,idempotency_key:key,items:[item]})).toThrow(expect.objectContaining({statusCode:409,code:"CATALOG_TASK_WRITE_NOT_AVAILABLE"}));
  });

  it("keeps invalid task types distinct from known but unavailable writes",()=>{
    expect(()=>normalizeCatalogTask({task_type:"unknown",idempotency_key:key,items:[item]})).toThrow(expect.objectContaining({statusCode:400,code:"CATALOG_TASK_TYPE_INVALID"}));
  });

  it("allows product-import preflight but refuses preview execution",()=>{
    const preview=normalizeCatalogTask({task_type:"product_import",deployment_scope:"preview",idempotency_key:key,items:[item]});
    expect(preview.task_type).toBe("product_import");
    expect(()=>assertCatalogTaskExecutionSupported(preview)).toThrow(expect.objectContaining({statusCode:409,code:"CATALOG_TASK_PREVIEW_EXECUTION_NOT_AVAILABLE"}));
    expect(()=>assertCatalogTaskExecutionSupported({...preview,deployment_scope:"production"})).not.toThrow();
  });
});
