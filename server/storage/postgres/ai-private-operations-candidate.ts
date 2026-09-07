import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql = `
create table ai_private_recovery_reviews (
 id uuid primary key, generation_id uuid not null references ai_agent_submissions(generation_id) on delete restrict,
 actor_id uuid not null references profiles(id) on delete restrict, scope_hash text not null,
 idempotency_key uuid not null, request_fingerprint text not null check(request_fingerprint ~ '^[a-f0-9]{64}$'),
 snapshot_hash text not null check(snapshot_hash ~ '^[a-f0-9]{64}$'), snapshot jsonb not null,
 note text not null check(length(btrim(note)) between 8 and 500 and note !~ '[[:cntrl:]]'),
 created_at timestamptz not null default clock_timestamp(), unique(actor_id,idempotency_key),unique(generation_id,snapshot_hash)
);
create index ai_private_recovery_reviews_history_idx on ai_private_recovery_reviews(generation_id,created_at desc,id desc);
create view ai_private_recovery_operations as
select s.generation_id,s.scope_hash,jsonb_build_object(
 'generationId',j.id,'userId',j.user_id,'generationStatus',j.status,'generationAttempt',j.attempt_count,
 'generationUpdatedAt',j.updated_at,'submissionState',s.state,'observationStatus',o.status,'observationVersion',o.version,
 'recoveryAttempt',c.attempts,'recoveryState',c.state,
 'reason',case
  when owner.account_status<>'active' then 'account_inactive'
  when c.attempt_count<>j.attempt_count then 'attempt_changed'
  when r.state='revoked' then 'revoked'
  when coalesce(p.expires_at,r.expires_at)<=clock_timestamp() then 'expired'
  when j.status='completed' then 'completed'
  when j.status<>'processing' then 'generation_not_processing'
  when s.task_id is null then 'original_task_missing'
  when p.generation_id is not null and receipt.generation_id is null then 'review_receipt_missing'
  when o.status='failed' then 'upstream_failed'
  when c.state='needs_review' then 'manual_review_required'
  when j.lease_until>clock_timestamp() or (c.state='leased' and c.lease_until>clock_timestamp()) then 'lease_active'
  when c.next_at>clock_timestamp() then 'retry_wait'
  when p.generation_id is not null then 'original_object_recovery_due'
  else 'original_task_observation_due' end,
 'hasTask',s.task_id is not null,'hasPublication',p.generation_id is not null,'hasReviewReceipt',receipt.generation_id is not null,
 'nextAttemptAt',c.next_at,'leaseUntil',j.lease_until,'expiresAt',coalesce(p.expires_at,r.expires_at),'cleanupState',cleanup.state,'absenceObservedAt',cleanup.absent_observed_at,
 'reviewCount',(select count(*)::integer from ai_private_recovery_reviews history where history.generation_id=j.id),
 'objectPresence','not_checked'
) as snapshot
from ai_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
join profiles owner on owner.id=j.user_id
left join ai_private_recovery_jobs c on c.generation_id=j.id
left join ai_private_publications p on p.generation_id=j.id
left join ai_agent_private_receipts receipt on receipt.generation_id=j.id
left join ai_private_results r on r.generation_id=j.id
left join ai_agent_observations o on o.generation_id=j.id
left join ai_private_cleanup_jobs cleanup on cleanup.generation_id=j.id;
create function guard_ai_private_recovery_review() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_PRIVATE_REVIEW_IMMUTABLE'; end if;
 if not exists(select 1 from profiles p join account_roles r on r.user_id=p.id where p.id=NEW.actor_id and p.account_status='active' and r.role='admin' and r.active)
   then raise exception 'AI_PRIVATE_REVIEW_ADMIN_REQUIRED'; end if;
 if not exists(select 1 from ai_private_recovery_operations v where v.generation_id=NEW.generation_id and v.scope_hash=NEW.scope_hash and v.snapshot=NEW.snapshot)
   then raise exception 'AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED'; end if;
 NEW.created_at=clock_timestamp();return NEW;
end $$;
create trigger ai_private_recovery_review_guard before insert or update or delete on ai_private_recovery_reviews for each row execute function guard_ai_private_recovery_review();
`;
export const aiPrivateOperationsCandidateMigration: PostgresMigration = Object.freeze({
  id: "0101_ai_private_operations_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
