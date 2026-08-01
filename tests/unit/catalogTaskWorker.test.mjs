import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db:null }));

vi.mock("../../server/config.mjs", () => ({
  AI_WORKER_DEPLOYMENT_SCOPE:"development",
  CATALOG_TASK_CHUNK_SIZE:1,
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
  executeCatalogTask,
  listCatalogTasks,
  processNextCatalogTask,
  recoverStaleCatalogTasks,
} from "../../server/services/catalog-batch-tasks.mjs";

const store = { id:"store-worker", name:"Worker 测试店铺" };
const workerId = "00000000-0000-4000-8000-000000000010";

function product(id, price) {
  return {
    id,
    store_id:store.id,
    sku:id,
    name:`商品 ${id}`,
    base_price:price,
    status:"draft",
    submitted_at:null,
    reviewed_at:null,
    reviewed_by:null,
    review_reason:null,
    updated_at:"2026-07-28T00:00:00.000Z",
  };
}

describe("catalog task background worker", () => {
  beforeEach(() => {
    state.db = {
      products:[product("product-1", 100), product("product-2", 200)],
      productVariants:[],
      productTemplates:[],
      productReviewVersions:[],
      inventoryMovements:[],
      merchantCatalogTasks:[],
      merchantCatalogTaskItems:[],
    };
  });

  it("partitions a large task and returns it to the queue until every item is done", async () => {
    const input = {
      task_type:"price_adjust",
      product_ids:["product-1", "product-2"],
      operation:"increase",
      value:10,
      idempotency_key:"00000000-0000-4000-8000-000000000011",
    };
    const queued = await executeCatalogTask(input, store, "merchant-1");
    const replayed = await executeCatalogTask(input, store, "merchant-1");
    expect(replayed.id).toBe(queued.id);
    expect(state.db.merchantCatalogTasks).toHaveLength(1);
    await expect(executeCatalogTask({ ...input, value:20 }, store, "merchant-1"))
      .rejects.toMatchObject({ statusCode:409, code:"CATALOG_TASK_IDEMPOTENCY_CONFLICT" });

    expect(await processNextCatalogTask({ workerId })).toMatchObject({ status:"queued", processedItems:1, totalItems:2 });
    expect((await listCatalogTasks(store.id))[0]).toMatchObject({ status:"queued", processed_items:1 });

    expect(await processNextCatalogTask({ workerId })).toMatchObject({ status:"completed", processedItems:2, totalItems:2 });
    expect(state.db.products.map(item => item.base_price)).toEqual([110, 210]);
  });

  it("recognizes an already-applied item after recovery instead of applying an increase twice", async () => {
    const task = await executeCatalogTask({
      task_type:"price_adjust",
      product_ids:["product-1"],
      operation:"increase",
      value:10,
      idempotency_key:"00000000-0000-4000-8000-000000000012",
    }, store, "merchant-1");
    await processNextCatalogTask({ workerId });
    expect(state.db.products[0].base_price).toBe(110);

    state.db.merchantCatalogTasks[0] = {
      ...state.db.merchantCatalogTasks[0],
      status:"queued",
      processed_items:0,
      succeeded_items:0,
      failed_items:0,
      rollback_supported:false,
      completed_at:null,
    };
    state.db.merchantCatalogTaskItems[0] = {
      ...state.db.merchantCatalogTaskItems[0],
      status:"pending",
    };

    const recovered = await processNextCatalogTask({ workerId });
    expect(recovered).toMatchObject({ taskId:task.id, status:"completed" });
    expect(state.db.products[0].base_price).toBe(110);
  });

  it("recovers an expired task lease and returns an interrupted item to pending", async () => {
    const task = await executeCatalogTask({
      task_type:"price_adjust",
      product_ids:["product-1"],
      operation:"set",
      value:88,
      idempotency_key:"00000000-0000-4000-8000-000000000013",
    }, store, "merchant-1");
    state.db.merchantCatalogTasks[0] = {
      ...state.db.merchantCatalogTasks[0],
      status:"running",
      lease_owner:workerId,
      lease_expires_at:"2026-07-28T00:00:00.000Z",
    };
    state.db.merchantCatalogTaskItems[0] = {
      ...state.db.merchantCatalogTaskItems[0],
      status:"processing",
      processing_started_at:"2026-07-28T00:00:00.000Z",
    };

    expect(await recoverStaleCatalogTasks(Date.parse("2026-07-28T00:10:00.000Z"))).toBe(1);
    expect(state.db.merchantCatalogTasks[0]).toMatchObject({ id:task.id, status:"retry_wait", lease_owner:null });
    expect(state.db.merchantCatalogTaskItems[0]).toMatchObject({ status:"pending", processing_started_at:null });
  });
});
