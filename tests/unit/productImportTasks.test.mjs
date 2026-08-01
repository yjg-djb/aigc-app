import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db:null }));

vi.mock("../../server/config.mjs", () => ({
  AI_WORKER_DEPLOYMENT_SCOPE:"development",
  CATALOG_TASK_CHUNK_SIZE:25,
  CATALOG_TASK_LEASE_MS:180000,
  CATALOG_TASK_MAX_ATTEMPTS:5,
  configured:{ database:false },
}));
vi.mock("../../server/repositories/data.mjs", () => ({
  readLocalDb:vi.fn(async () => state.db),
  writeLocalDb:vi.fn(async db => { state.db = db; }),
  supabaseRpc:vi.fn(),
  supabaseRequest:vi.fn(),
}));
vi.mock("../../server/services/product-review-versions.mjs", () => ({
  createLocalProductReviewVersion:vi.fn(),
  syncLocalProductReviewTransition:vi.fn(),
}));

import {
  executeProductImportTask,
  listCatalogTasks,
  preflightProductImport,
  processNextCatalogTask,
  rollbackCatalogTask,
} from "../../server/services/catalog-batch-tasks.mjs";

const store = { id:"store-import", name:"导入测试店铺", store_type:"merchant" };

function productRecord(input) {
  return {
    id:`product-${input.sku}`,
    store_id:store.id,
    sku:input.sku,
    name:input.name,
    category:input.category,
    category_id:null,
    catalog_attributes:{},
    resource_type:"product",
    description:"",
    cover_url:"",
    gallery:[],
    base_price:Number(input.base_price),
    currency:"CNY",
    customizable:true,
    customization_schema:{},
    metadata:{ source:store.name, source_type:store.store_type },
    status:"draft",
    created_at:"2026-07-28T00:00:00.000Z",
    updated_at:"2026-07-28T00:00:00.000Z",
  };
}

describe("product import catalog tasks", () => {
  beforeEach(() => {
    state.db = {
      products:[],
      productVariants:[],
      productTemplates:[],
      productReviewVersions:[],
      merchantCatalogTasks:[],
      merchantCatalogTaskItems:[],
    };
  });

  it("reports duplicate rows, imports only eligible rows and rolls them back", async () => {
    const input = {
      source_format:"csv",
      items:[
        { source_row:2, data:{ sku:"TEE-001", name:"合格短袖", category:"服装", base_price:399 } },
        { source_row:3, data:{ sku:"TEE-001", name:"重复短袖", category:"服装", base_price:429 } },
      ],
    };
    const prepare = async row => productRecord(row);

    const preflight = await preflightProductImport(input, store, prepare);
    expect(preflight).toMatchObject({ total_items:2, eligible_items:1, failed_items:1 });
    expect(preflight.rows[1]).toMatchObject({ source_row:3, status:"failed", message:"文件内 SKU “TEE-001”重复" });

    const task = await executeProductImportTask({
      ...input,
      idempotency_key:"00000000-0000-4000-8000-000000000001",
    }, store, "merchant-1", prepare);
    expect(task).toMatchObject({ task_type:"product_import", status:"queued", processed_items:1, failed_items:1, rollback_supported:false });
    expect(state.db.products).toHaveLength(0);

    await processNextCatalogTask({ workerId:"00000000-0000-4000-8000-000000000002" });
    const [completed] = await listCatalogTasks(store.id);
    expect(completed).toMatchObject({ task_type:"product_import", status:"partial", succeeded_items:1, failed_items:1, rollback_supported:true });
    expect(state.db.products).toHaveLength(1);
    expect(state.db.merchantCatalogTaskItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ source_row:2, status:"succeeded", product_id:"product-TEE-001" }),
      expect.objectContaining({ source_row:3, status:"failed", product_id:null }),
    ]));

    const rolledBack = await rollbackCatalogTask(completed.id, store.id);
    expect(rolledBack).toMatchObject({ status:"rolled_back", rolled_back_items:1, rollback_failed_items:0 });
    expect(state.db.products).toHaveLength(0);
    expect(state.db.merchantCatalogTaskItems.find(item => item.source_row === 2)).toMatchObject({ status:"rolled_back", product_id:null });
  });
});
