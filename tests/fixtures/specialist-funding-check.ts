import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Database } from "../../server/core/database.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";

/** Synthetic payment evidence stays in this disposable database. The original completion trigger issues the grant. */
export async function specialistFundingRound(owner: Database, user: string, round: 1 | 2) {
  if (round === 1) {
    await installExperiencePolicySchema(owner);
    await installExperienceRuntime(owner);
  }
  const config = {
    daily: { total: round }, reset: { hour: 0, timezone: "Asia/Shanghai" },
    protection: { concurrent: 8, requestsPerMinute: 60, cooldownSeconds: 0 },
    purchase: { enabled: true, minimumPaidFen: 100, creation: 2, display: 1, monthlyOrderCap: 4, expiresDays: 7 },
  };
  const order = randomUUID(), payment = randomUUID(), event = randomUUID();
  await owner.query("insert into ai_experience_policy.releases(version,policy,effective_at,actor,reason) values ($1,$2,clock_timestamp(),$3,'Local display acceptance')",
    [round,JSON.stringify(config),user]);
  await owner.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$1::uuid::text,$2,'shipped','paid',150,0,150,$1,repeat('a',64),clock_timestamp())",[order,user]);
  await owner.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1,$2,'alipay',$3,150,15000,'succeeded')",[payment,order,event]);
  await owner.query("insert into payment_provider_events(payment_id,order_id,source_event_key,outcome,provider,provider_event_id,provider_payment_id,verification_method,signature_verified,payload_hash,amount_minor,currency,occurred_at) values($1,$2,$3,'succeeded','alipay',$3,$3,'webhook_signature',true,repeat('d',64),15000,'CNY',clock_timestamp())",[payment,order,event]);
  await owner.query("update orders set status='completed',completed_at=clock_timestamp() where id=$1",[order]);
  assert.deepEqual((await owner.query("select creation,display from ai_experience_runtime.grants where order_id=$1 and user_id=$2",[order,user])).rows,[{creation:2,display:1}]);
  const balances = async () => (await owner.query<{available:number;reserved:number;charged:number}>(
    "select available_credits::int available,reserved_credits::int reserved,lifetime_charged_credits::int charged from ai_credit_accounts where user_id=$1",[user])).rows[0]!;
  const before=await balances();
  return async (keys: readonly string[], state: "reserved" | "consumed" | "released") => {
    assert.equal(new Set(keys).size,3);
    const observed=await owner.query(
      `select r.feature,r.source,r.order_id,r.state from ai_experience_runtime.reservations r
       where r.user_id=$1 and generation_id=any($2::uuid[]) order by array_position($2::uuid[],generation_id)`,[user,keys]);
    assert.deepEqual(observed.rows,["daily","purchase","credits"].map(source=>({feature:"display",source,order_id:source==="purchase"?order:null,state})));
    const creative=await owner.query("select count(*)::int n from ai_experience_runtime.reservations where order_id=$1 and feature='creation'",[order]);
    assert.equal(creative.rows[0]?.n,0);
    const after=await balances();
    assert.deepEqual(after,{
      available:before.available-(state==="released"?0:1),reserved:before.reserved+(state==="reserved"?3:0),
      charged:before.charged+(state==="consumed"?1:0),
    });
    console.info("DISPLAY_FUNDING_RECEIPT", JSON.stringify({round,state,sources:observed.rows.map(row=>row.source),
      remainingCreditsChange:after.available-before.available,reservedChange:after.reserved-before.reserved,
      lifetimeCreditsChange:after.charged-before.charged,purchasedCreationUses:creative.rows[0]?.n}));
  };
}
