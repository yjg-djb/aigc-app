import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPostgresDatabase } from "/app/server/storage/postgres/database.ts";
import { createPostgresCommerceRepository } from "/app/server/storage/postgres/commerce-repository.ts";
import { installExperiencePolicySchema } from "/app/server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "/app/server/storage/postgres/ai-experience-runtime-schema.ts";

// The isolated checkout fixture has placed one order for one unit of this SKU.
const config = JSON.parse(readFileSync(0));
for (const url of [config.admin, config.accounting]) assert.equal(new URL(url).hostname, "127.0.0.1");
const admin = createPostgresDatabase({ connectionString: config.admin });
const accounting = createPostgresDatabase({ connectionString: config.accounting });
const buyer = "dece1208-0000-4000-8000-000000000001";
const variant = "dece1208-0000-4000-8000-000000000006";
const receipt = "dece1208-0000-4000-8000-000000000008";
const expire = () => createPostgresCommerceRepository(accounting,true).expirePendingOrders(1,buyer,true);
try {
  assert.equal((await accounting.query("select current_user as role")).rows[0].role, "ido_alipay_accounting");
  if (config.phase === "before") {
    await installExperiencePolicySchema(admin);
    await installExperienceRuntime(admin);
    const changed = await admin.query("update orders set payment_due_at=now()-interval '1 minute' where user_id=$1 and idempotency_key=$2 returning id",[buyer,receipt]);
    assert.equal(changed.rows.length,1);
    await assert.rejects(expire, e => e.code === "42501" && e.message.includes("ai_experience_policy"));
  } else {
    assert.equal(config.phase,"after");
    assert.equal(await expire(),1);
    assert.equal(await expire(),0);
    await assert.rejects(() => accounting.query("select policy from ai_experience_policy.releases limit 1"), e => e.code === "42501");
    await assert.rejects(() => accounting.query("update ai_experience_policy.releases set policy=policy where false"), e => e.code === "42501");
  }
  const after = config.phase === "after";
  const evidence = (await admin.query(`select o.status,o.payment_status,v.stock,
    (select count(*)::int from inventory_movements where reference_id=o.id::text and source='order_expiry') as restocks,
    (select count(*)::int from ai_experience_runtime.grants where order_id=o.id) as rewards,
    (select count(*)::int from payments where order_id=o.id) as payments
    from orders o cross join product_variants v where o.user_id=$1 and o.idempotency_key=$2 and v.id=$3`,[buyer,receipt,variant])).rows[0];
  assert.deepEqual(evidence,{status:after?"cancelled":"pending_payment",payment_status:"unpaid",stock:after?5:4,restocks:after?1:0,rewards:0,payments:0});
  console.log(JSON.stringify({ phase: config.phase, ...evidence }));
} finally {
  await Promise.all([accounting.close(),admin.close()]);
}
