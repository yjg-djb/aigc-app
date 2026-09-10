import type { Database } from "../../core/database.ts";
import type { PaymentQueryJob, PaymentRepository } from "../../context/payment.ts";
import { paymentError } from "../../context/payment.ts";

export interface PhysicalQueryScope { readonly wechatpayMerchantId?: string; readonly alipayAppId: string; readonly alipaySellerId: string; }
/** Merchant-scoped claim only; completion/failure/facts still use the existing durable payment repository. */
export function createPostgresPhysicalCommerceQueryClaim(database: Database) {
  return async (workerId: string, leaseSeconds: number, providers: readonly string[], scope: PhysicalQueryScope): ReturnType<PaymentRepository["claimQueryJob"]> => {
    if (!providers.length || providers.some(provider => provider !== "alipay" && provider !== "wechatpay") ||
      (providers.includes("wechatpay") && !/^[0-9]{1,32}$/u.test(scope.wechatpayMerchantId ?? "")) ||
      !/^[0-9]{16}$/u.test(scope.alipayAppId) || !/^[0-9]{16}$/u.test(scope.alipaySellerId)) throw paymentError("查单商户范围无效", 503, "PHYSICAL_COMMERCE_QUERY_SCOPE_INVALID");
    return database.run(async tx => {
      const bindings = [providers, scope.wechatpayMerchantId ?? null, `${scope.alipayAppId}:${scope.alipaySellerId}`];
      // Exact reference grammar includes local payment ID; unknown/malformed/other merchant references stay untouched.
      const owned = `p.provider=any($1::text[]) and ((p.provider='wechatpay' and p.provider_payment_id=$2||':'||replace(p.id::text,'-',''))
        or (p.provider='alipay' and p.provider_payment_id=$3||':'||replace(p.id::text,'-','')))`;
      await tx.query(`with selected as(select j.id from payment_query_jobs j join payments p on p.id=j.payment_id
        where ${owned} and p.status<>'pending' and j.status in('scheduled','leased','retry_wait') limit 50 for update of j skip locked)
        update payment_query_jobs j set status='completed',completed_at=coalesce(j.completed_at,now()),lease_owner=null,lease_until=null,updated_at=now()
        from selected s where j.id=s.id`, bindings);
      await tx.query(`with exhausted as(select j.id,j.attempt_count,coalesce(j.lease_owner,'physical-commerce') as worker_id
        from payment_query_jobs j join payments p on p.id=j.payment_id where ${owned} and j.status in('scheduled','leased','retry_wait')
        and j.attempt_count>=j.max_attempts and (j.status<>'leased' or j.lease_until<=now()) limit 50 for update of j skip locked),
        changed as(update payment_query_jobs j set status='dead_letter',last_error_code='PAYMENT_QUERY_MAX_ATTEMPTS_EXHAUSTED',
        last_error_message='Payment query attempts exhausted',last_error_retryable=false,lease_owner=null,lease_until=null,completed_at=now(),updated_at=now()
        from exhausted e where j.id=e.id returning j.id,e.attempt_count,e.worker_id)
        insert into payment_query_job_events(job_id,attempt_no,event_type,worker_id,error_code,error_message,retryable)
        select id,attempt_count,'dead_letter',worker_id,'PAYMENT_QUERY_MAX_ATTEMPTS_EXHAUSTED','Payment query attempts exhausted',false from changed
        on conflict(job_id,attempt_no,event_type) do nothing`, bindings);
      const selected = (await tx.query<{ id: string }>(`select j.id from payment_query_jobs j join payments p on p.id=j.payment_id
        where ${owned} and p.status='pending' and j.attempt_count<j.max_attempts and
        ((j.status in('scheduled','retry_wait') and j.next_attempt_at<=now()) or (j.status='leased' and j.lease_until<=now()))
        order by case when j.status='leased' then j.lease_until else j.next_attempt_at end,j.id for update of j skip locked limit 1`, bindings)).rows[0];
      if (!selected) return null;
      await tx.query(`update payment_query_jobs set status='leased',attempt_count=attempt_count+1,lease_owner=$2,
        lease_until=now()+make_interval(secs=>$3),last_error_code=null,last_error_message=null,updated_at=now() where id=$1::uuid`, [selected.id, workerId, leaseSeconds]);
      const row = (await tx.query<Record<string, unknown>>(`select j.*,o.order_no,p.provider,p.provider_payment_id,p.amount_minor,p.currency
        from payment_query_jobs j join payments p on p.id=j.payment_id and p.order_id=j.order_id join orders o on o.id=j.order_id where j.id=$1::uuid`, [selected.id])).rows[0]!;
      await tx.query("insert into payment_query_job_events(job_id,attempt_no,event_type,worker_id) values($1::uuid,$2,'claimed',$3)", [selected.id, row.attempt_count, workerId]);
      const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
      return { id: selected.id, paymentId: String(row.payment_id), orderId: String(row.order_id), orderNo: String(row.order_no), provider: String(row.provider),
        providerPaymentId: String(row.provider_payment_id), amountMinor: Number(row.amount_minor), currency: String(row.currency), status: "leased", attemptCount: Number(row.attempt_count),
        maxAttempts: Number(row.max_attempts), nextAttemptAt: iso(row.next_attempt_at), leaseUntil: iso(row.lease_until), lastErrorCode: null,
        lastErrorRetryable: row.last_error_retryable == null ? null : row.last_error_retryable === true, lastOutcome: row.last_outcome as PaymentQueryJob["lastOutcome"], createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
    });
  };
}
