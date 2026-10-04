import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { allocationError, allocationFingerprint, assertAllocationLines, type RefundItemAllocationInput, type RefundItemAllocationProposal, type RefundItemAllocationRepository, type RefundItemAllocationSource } from "../../context/refund-item-allocation.ts";
import { allocationAmounts, approvedRefundItemAmounts, loadRefundAllocationSource } from "./refund-item-allocation-evidence.ts";
import { refundOrderItemBudget } from "./refund-order-item-amount.ts";
import { requireRefundItemAllocationSchema } from "./refund-item-allocation-schema.ts";

const projection = `select p.*,v.reviewed_by,v.note review_note,v.created_at reviewed_at,
 case when v.decision='approve' then 'approved' when v.decision='reject' then 'rejected' else 'pending' end status
 from refund_item_allocation.proposals p left join refund_item_allocation.reviews v on v.proposal_id=p.id`;
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
function proposal(row: Record<string, unknown>): RefundItemAllocationProposal {
  return { id: String(row.id), refundId: String(row.refund_id), source: row.source as RefundItemAllocationSource, sourceFingerprint: String(row.source_fingerprint),
    items: row.items as RefundItemAllocationInput["items"], reason: String(row.reason), evidenceRef: String(row.evidence_ref), requestedBy: String(row.requested_by),
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null, status: row.status as RefundItemAllocationProposal["status"], reviewNote: row.review_note ? String(row.review_note) : null,
    createdAt: iso(row.created_at), reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null };
}
async function get(tx: QueryExecutor, id: string) {
  const row = (await tx.query(`${projection} where p.id=$1`, [id])).rows[0];
  if (!row) throw allocationError("金额分配方案不存在", "REFUND_ALLOCATION_NOT_FOUND", 404);
  return proposal(row);
}
async function checkCapacity(tx: QueryExecutor, source: RefundItemAllocationSource, input: Pick<RefundItemAllocationInput, "items" | "sourceFingerprint">) {
  if (allocationFingerprint(source) !== input.sourceFingerprint) throw allocationError("退款范围已变化，请重新读取后提交", "REFUND_ALLOCATION_SOURCE_CHANGED");
  assertAllocationLines(source, input.items);
  const approved = await approvedRefundItemAmounts(tx, source.fulfillmentId);
  const candidate = [...approved.filter(row => row.refund_id !== source.refundId), ...allocationAmounts(source, input.items)];
  for (const item of source.items) {
    const budget = await refundOrderItemBudget(tx, { order_item_id: item.orderItemId, order_id: source.orderId, fulfillment_id: source.fulfillmentId }, 0, candidate);
    if (!budget.consistent || !budget.available) throw allocationError("分配后将超过商品剩余额度，或历史商品金额已变化", "REFUND_ALLOCATION_EXCEEDS_ITEM_AVAILABLE");
  }
}
const conflict = () => allocationError("同一幂等标识不能用于不同分配方案或复核内容", "REFUND_ALLOCATION_IDEMPOTENCY_CONFLICT");
async function intentLock(tx: QueryExecutor, actor: string, key: string) { await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`refund-item-allocation:${actor}:${key}`]); }

export function createPostgresRefundItemAllocationRepository(db: Database): RefundItemAllocationRepository {
  return {
    readRefund(refundId) { return db.run(async tx => {
      await requireRefundItemAllocationSchema(tx); const source = await loadRefundAllocationSource(tx, refundId, true);
      const rows = (await tx.query(`${projection} where p.refund_id=$1 order by p.created_at,p.id`, [refundId])).rows;
      return { source, sourceFingerprint: allocationFingerprint(source), proposals: rows.map(proposal) };
    }); },
    get(id) { return db.run(async tx => { await requireRefundItemAllocationSchema(tx); return get(tx, id); }); },
    propose(actorId, refundId, input) { return db.run(async tx => {
      await requireRefundItemAllocationSchema(tx); await intentLock(tx, actorId, input.idempotencyKey);
      const fingerprint = allocationFingerprint({ refundId, ...input });
      const receipt = (await tx.query("select id,request_fingerprint from refund_item_allocation.proposals where requested_by=$1 and idempotency_key=$2", [actorId, input.idempotencyKey])).rows[0];
      if (receipt) { if (receipt.request_fingerprint !== fingerprint) throw conflict(); return { item: await get(tx, String(receipt.id)), replayed: true }; }
      const source = await loadRefundAllocationSource(tx, refundId, true);
      const prior = (await tx.query<{ count: number; active: number }>(`select count(*)::int count,count(*) filter(where v.decision is distinct from 'reject')::int active
        from refund_item_allocation.proposals p left join refund_item_allocation.reviews v on v.proposal_id=p.id where p.refund_id=$1`, [refundId])).rows[0];
      if (!prior || prior.active > 0 || prior.count >= 20) throw allocationError("该退款已有待复核／已核准分配，或已达到尝试上限", "REFUND_ALLOCATION_ALREADY_ACTIVE");
      await checkCapacity(tx, source, input); const id = randomUUID();
      await tx.query(`insert into refund_item_allocation.proposals(id,refund_id,fulfillment_id,source,source_fingerprint,items,reason,evidence_ref,requested_by,idempotency_key,request_fingerprint)
        values($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7,$8,$9,$10,$11)`,
      [id, refundId, source.fulfillmentId, JSON.stringify(source), input.sourceFingerprint, JSON.stringify(input.items), input.reason, input.evidenceRef, actorId, input.idempotencyKey, fingerprint]);
      return { item: await get(tx, id), replayed: false };
    }); },
    review(actorId, id, input) { return db.run(async tx => {
      await requireRefundItemAllocationSchema(tx); await intentLock(tx, actorId, input.idempotencyKey);
      const fingerprint = allocationFingerprint({ id, ...input });
      const receipt = (await tx.query("select proposal_id,request_fingerprint from refund_item_allocation.reviews where reviewed_by=$1 and idempotency_key=$2", [actorId, input.idempotencyKey])).rows[0];
      if (receipt) { if (receipt.request_fingerprint !== fingerprint) throw conflict(); return { item: await get(tx, String(receipt.proposal_id)), replayed: true }; }
      const original = await get(tx, id);
      await tx.query("select id from order_fulfillments where id=$1 for update", [original.source.fulfillmentId]);
      const current = await get(tx, id);
      if (current.status !== "pending") throw allocationError("金额分配方案已复核，请重新读取", "REFUND_ALLOCATION_STATE_CONFLICT");
      if (current.requestedBy === actorId) throw allocationError("提交人不能复核自己的分配方案", "REFUND_ALLOCATION_SELF_REVIEW_FORBIDDEN");
      if (input.decision === "approve") await checkCapacity(tx, await loadRefundAllocationSource(tx, current.refundId), current);
      await tx.query(`insert into refund_item_allocation.reviews(proposal_id,refund_id,decision,reviewed_by,note,idempotency_key,request_fingerprint)
        values($1,$2,$3,$4,$5,$6,$7)`, [id, current.refundId, input.decision, actorId, input.note, input.idempotencyKey, fingerprint]);
      return { item: await get(tx, id), replayed: false };
    }); },
  };
}
