import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { verifyExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { experienceRuntimeInstalled } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { verifyExperienceAdmission } from "../../server/storage/postgres/ai-experience-admission-schema.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { AI_EXPERIENCE_RELEASE_SCHEMA, designerOrderLedger } from "../../server/candidates/designer-order-ledger.ts";
import { captureExperienceCommand } from "../../server/context/ai-experience-policy.ts";
import { requireGovernanceUuid } from "../../server/context/platform-governance.ts";
import { normalizeExperiencePolicy, validateExperiencePolicy, type ExperiencePolicy } from "../../shared/ai-experience-policy.ts";

export const TARGET_DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867";
const FORMAT = "ido-daily30-plan-v1";
const AUDIT_ACTION = "launch.daily30.publish";
const LEDGER = designerOrderLedger(AI_EXPERIENCE_RELEASE_SCHEMA);
class Daily30Refusal extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
export const isDaily30Refusal = (error: unknown): error is Daily30Refusal => error instanceof Daily30Refusal;
function fail(code: string): never { throw new Daily30Refusal(code); }
function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return fail("DAILY30_PLAN_INVALID");
}
export const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const ledgerSha256 = digest(LEDGER.map(({ id, checksum }) => ({ id, checksum })));
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...keys].sort().join(",")) return fail("DAILY30_PLAN_INVALID");
  return value as Record<string, unknown>;
}
function uuid(value: unknown): string {
  const result = requireGovernanceUuid(value);
  if (result !== value) fail("DAILY30_PLAN_INVALID");
  return result;
}
function policy(value: unknown): ExperiencePolicy {
  const result = normalizeExperiencePolicy(value);
  if (validateExperiencePolicy(result).length) fail("DAILY30_POLICY_INVALID");
  return JSON.parse(canonical(result)) as ExperiencePolicy;
}
function nextPolicy(current: ExperiencePolicy | null): ExperiencePolicy {
  const base = current ?? { daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" },
    protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 0 },
    purchase: { enabled: false, minimumPaidFen: 10000, creation: 0, display: 0, monthlyOrderCap: 1, expiresDays: 30 } };
  return policy({ ...base, daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" } });
}
function iso(value: unknown): string {
  const time = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(time.getTime())) return fail("DAILY30_PLAN_INVALID");
  return time.toISOString();
}
interface Actor { id: string; roles: readonly string[]; permissions: readonly string[] }
interface Current { version: number; effectiveAt: string; policy: ExperiencePolicy; policySha256: string }
export interface Daily30Plan {
  format: typeof FORMAT; database: typeof TARGET_DATABASE; schema: typeof AI_EXPERIENCE_RELEASE_SCHEMA; ledgerSha256: string;
  actor: Actor; operationId: string; reason: string; checkedAt: string; expectedRevision: number;
  current: Current | null; draft: null; scheduled: null; nextPolicy: ExperiencePolicy; planSha256: string;
}
export interface Daily30Receipt {
  format: "ido-daily30-receipt-v1"; database: string; schema: string; operationId: string; actorId: string; planSha256: string;
  previousRevision: number; publishedVersion: number; publishedAt: string; policy: ExperiencePolicy;
}
/** Repositories share this exact connection and the caller's one BEGIN/COMMIT. No nested transactions. */
function boundDatabase(tx: QueryExecutor): Database {
  return { query: (sql, args) => tx.query(sql, args), run: operation => operation(tx),
    health: async () => fail("DAILY30_TRANSACTION_HEALTH_FORBIDDEN"), close: async () => fail("DAILY30_TRANSACTION_CLOSE_FORBIDDEN") };
}
async function gates(tx: QueryExecutor): Promise<void> {
  const name = (await tx.query("select current_database() name")).rows[0]?.name;
  if (name !== TARGET_DATABASE) fail("DAILY30_DATABASE_MISMATCH");
  if (!(await readPostgresSchemaGate(tx, LEDGER, AI_EXPERIENCE_RELEASE_SCHEMA)).compatible) fail("DAILY30_EXACT_0149_LEDGER_REQUIRED");
  await verifyExperiencePolicySchema(tx);
  if (!await experienceRuntimeInstalled(tx)) fail("DAILY30_RUNTIME_REQUIRED");
  if (!(await tx.query("select to_regprocedure('public.enforce_platform_ai_admission()') is not null present")).rows[0]?.present) fail("DAILY30_ADMISSION_TRIGGER_REQUIRED");
  await verifyExperienceAdmission(tx);
}
async function authorize(tx: QueryExecutor, actorId: string, lock: boolean): Promise<Actor> {
  const found = await tx.query(`select a.id from management_accounts a join profiles p on p.id=a.id
    where a.id=$1 and a.account_domain='platform' and a.status='active' and p.account_domain='platform' and p.account_status='active'
    ${lock ? "for share of a,p" : ""}`, [actorId]);
  if (found.rows.length !== 1) fail("DAILY30_ACTIVE_PLATFORM_ACTOR_REQUIRED");
  // Prevent a concurrent role revoke/update until this transaction commits. access() remains authoritative.
  if (lock) await tx.query("select user_id from platform_admin_role_assignments where user_id=$1 for share", [actorId]);
  const access = await createPostgresPlatformGovernanceRepository(boundDatabase(tx), true).access(actorId);
  for (const permission of ["platform.ai.policy.edit", "platform.ai.policy.publish"])
    if (!access.permissions.includes("*") && !access.permissions.includes(permission)) fail("DAILY30_PERMISSION_REQUIRED");
  return { id: actorId, roles: [...access.roles].sort(), permissions: [...access.permissions].sort() };
}
async function currentState(tx: QueryExecutor, lock: boolean) {
  const state = (await tx.query(`select revision,draft from ai_experience_policy.state where singleton=true ${lock ? "for update" : ""}`)).rows[0];
  if (!state || !Number.isSafeInteger(state.revision)) fail("DAILY30_POLICY_STATE_INVALID");
  if (state.draft !== null) fail("DAILY30_EXISTING_DRAFT");
  const clock = (await tx.query("select clock_timestamp()::text checked_at")).rows[0]?.checked_at;
  const scheduled = await tx.query("select version from ai_experience_policy.releases where cancelled_at is null and effective_at>$1 limit 1", [clock]);
  if (scheduled.rows.length) fail("DAILY30_EXISTING_SCHEDULED");
  const row = (await tx.query("select version,policy,effective_at from ai_experience_policy.releases where cancelled_at is null and effective_at<=$1 order by effective_at desc,version desc limit 1", [clock])).rows[0];
  const p = row ? policy(row.policy) : null;
  const current: Current | null = row ? { version: Number(row.version), effectiveAt: iso(row.effective_at), policy: p!, policySha256: digest(p) } : null;
  return { revision: Number(state.revision), current, checkedAt: iso(clock), rawPolicySha256: row ? digest(row.policy) : null };
}
function planPayload(input: Omit<Daily30Plan, "planSha256">): Daily30Plan { return { ...input, planSha256: digest(input) }; }
export function captureDaily30Plan(input: unknown): Daily30Plan {
  const p = record(input, ["format", "database", "schema", "ledgerSha256", "actor", "operationId", "reason", "checkedAt", "expectedRevision", "current", "draft", "scheduled", "nextPolicy", "planSha256"]);
  if (p.format !== FORMAT || p.database !== TARGET_DATABASE || p.schema !== AI_EXPERIENCE_RELEASE_SCHEMA || p.ledgerSha256 !== ledgerSha256
    || !Number.isSafeInteger(p.expectedRevision) || Number(p.expectedRevision) < 0 || Number(p.expectedRevision) > 2147483645
    || p.draft !== null || p.scheduled !== null || typeof p.reason !== "string" || p.reason.length < 4 || p.reason.length > 500 || p.reason.trim() !== p.reason
    || typeof p.checkedAt !== "string" || iso(p.checkedAt) !== p.checkedAt) fail("DAILY30_PLAN_INVALID");
  uuid(p.operationId);
  const actor = record(p.actor, ["id", "roles", "permissions"]); uuid(actor.id);
  for (const values of [actor.roles, actor.permissions]) if (!Array.isArray(values) || values.length < 1 || values.length > 100 || !values.every(v => typeof v === "string" && /^[a-z_.*]+$/u.test(v)) || digest(values) !== digest([...new Set(values)].sort())) fail("DAILY30_PLAN_INVALID");
  let old: ExperiencePolicy | null = null;
  if (p.current !== null) {
    const c = record(p.current, ["version", "effectiveAt", "policy", "policySha256"]);
    if (!Number.isSafeInteger(c.version) || Number(c.version) < 1 || Number(c.version) > Number(p.expectedRevision) || typeof c.effectiveAt !== "string" || iso(c.effectiveAt) !== c.effectiveAt) fail("DAILY30_PLAN_INVALID");
    old = policy(c.policy); if (digest(old) !== c.policySha256) fail("DAILY30_PLAN_INVALID");
  }
  if (digest(policy(p.nextPolicy)) !== digest(nextPolicy(old))) fail("DAILY30_PLAN_POLICY_CHANGED");
  const { planSha256, ...body } = p;
  if (digest(body) !== planSha256) fail("DAILY30_PLAN_DIGEST_MISMATCH");
  return JSON.parse(canonical(p)) as Daily30Plan;
}
export async function planDaily30(db: Database, actorId: string, operationId: string, reason: string): Promise<Daily30Plan> {
  uuid(actorId); uuid(operationId);
  return db.run(async tx => {
    await tx.query("set transaction isolation level repeatable read read only");
    await tx.query("set local statement_timeout='15s'");
    await gates(tx);
    const actor = await authorize(tx, actorId, false), state = await currentState(tx, false);
    return captureDaily30Plan(planPayload({ format: FORMAT, database: TARGET_DATABASE, schema: AI_EXPERIENCE_RELEASE_SCHEMA, ledgerSha256,
      actor, operationId, reason, checkedAt: state.checkedAt, expectedRevision: state.revision,
      current: state.current, draft: null, scheduled: null, nextPolicy: nextPolicy(state.current?.policy ?? null) }));
  });
}
export function commandKey(operationId: string, action: "save_draft" | "publish"): string {
  const chars = createHash("sha256").update(`ido-daily30-v1:${operationId}:${action}`).digest("hex").slice(0, 32).split("");
  chars[12] = "8"; chars[16] = "8"; const h = chars.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export async function applyDaily30(db: Database, input: unknown): Promise<{ replayed: boolean; receipt: Daily30Receipt }> {
  const plan = captureDaily30Plan(input);
  return db.run(async tx => {
    await tx.query("set local statement_timeout='15s'"); await tx.query("set local lock_timeout='5s'");
    // Same lock as migrations, followed by policy state: serialize with all normal policy publishers.
    await tx.query("select pg_advisory_xact_lock($1)", [1908202608]);
    await gates(tx);
    await tx.query("select singleton from ai_experience_policy.state where singleton=true for update");
    const actor = await authorize(tx, plan.actor.id, true);
    const auditKey = `launch-daily30:${plan.operationId}`;
    const prior = (await tx.query("select actor_id,action,metadata,after_state from platform_admin_audit_events where source_event_key=$1", [auditKey])).rows;
    if (prior.length) {
      const row = prior[0]!, metadata = row.metadata as Record<string, unknown>;
      if (prior.length !== 1 || row.actor_id !== actor.id || row.action !== AUDIT_ACTION || metadata?.planSha256 !== plan.planSha256) fail("DAILY30_OPERATION_CONFLICT");
      const receipt = row.after_state as Daily30Receipt;
      if (receipt?.format !== "ido-daily30-receipt-v1" || receipt.planSha256 !== plan.planSha256 || receipt.operationId !== plan.operationId || receipt.actorId !== actor.id || digest(receipt) !== metadata.receiptSha256) fail("DAILY30_RECEIPT_INVALID");
      // Replay the committed historical receipt only. Never overwrite a newer publication/draft/schedule.
      return { replayed: true, receipt };
    }
    if (digest(actor) !== digest(plan.actor)) fail("DAILY30_ACTOR_ACCESS_CHANGED");
    const state = await currentState(tx, false);
    if (state.revision !== plan.expectedRevision || digest(state.current) !== digest(plan.current)) fail("DAILY30_PLAN_STALE");
    // Refuse partial or unrelated uses of either subordinate key instead of replaying half an operation.
    const keys = [commandKey(plan.operationId, "save_draft"), commandKey(plan.operationId, "publish")];
    if ((await tx.query("select key from ai_experience_policy.requests where actor=$1 and key=any($2::uuid[])", [actor.id, keys])).rows.length) fail("DAILY30_SUBCOMMAND_CONFLICT");
    const repository = createPostgresExperiencePolicyRepository(boundDatabase(tx));
    const save = captureExperienceCommand({ action: "save_draft", expectedRevision: plan.expectedRevision, idempotencyKey: keys[0], reason: plan.reason, policy: plan.nextPolicy }, keys[0]);
    const publish = captureExperienceCommand({ action: "publish", expectedRevision: plan.expectedRevision + 1, idempotencyKey: keys[1], reason: plan.reason, effectiveAt: null }, keys[1]);
    await repository.execute(actor.id, save);
    const result = await repository.execute(actor.id, publish), current = result.snapshot.current;
    if (result.replayed || !current || current.version !== plan.expectedRevision + 2 || digest(current.policy) !== digest(plan.nextPolicy) || result.snapshot.draft !== null) fail("DAILY30_PUBLISH_RECEIPT_INVALID");
    const receipt: Daily30Receipt = { format: "ido-daily30-receipt-v1", database: TARGET_DATABASE, schema: AI_EXPERIENCE_RELEASE_SCHEMA,
      operationId: plan.operationId, actorId: actor.id, planSha256: plan.planSha256, previousRevision: plan.expectedRevision,
      publishedVersion: current.version, publishedAt: current.effectiveAt, policy: current.policy };
    await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
      values($1,'platform.ai.policy.publish',$2,'ai_experience_policy','global',$3,$4,$5::jsonb,$6::jsonb,$7::jsonb)`,
      [actor.id, AUDIT_ACTION, auditKey, plan.reason, JSON.stringify({ revision: plan.expectedRevision, current: plan.current }), JSON.stringify(receipt),
        JSON.stringify({ planSha256: plan.planSha256, receiptSha256: digest(receipt), commands: keys })]);
    return { replayed: false, receipt };
  });
}

export interface Daily30Verification {
  status: "daily30-current-policy-verified"; currentPolicyVerified: true;
  database: typeof TARGET_DATABASE; schema: typeof AI_EXPERIENCE_RELEASE_SCHEMA; ledgerSha256: string;
  operationId: string; actorId: string; planSha256: string; receiptSha256: string;
  checkedAt: string; revision: number; current: Current; draft: null; scheduled: null;
  databaseWrites: 0; verificationScope: "read-only-database-snapshot";
}
/** Re-read committed authority, never call apply or infer current state from its historical receipt.
 * This protected-database diagnostic does not re-authorize publication or acquire write locks.
 * It attests one database snapshot only; the release controller owns writer quiescence and freshness.
 */
export async function verifyDaily30(db: Database, input: unknown): Promise<Daily30Verification> {
  const plan = captureDaily30Plan(input);
  return db.run(async tx => {
    await tx.query("set transaction isolation level repeatable read read only");
    await tx.query("set local statement_timeout='15s'");
    await gates(tx);
    const rows = (await tx.query("select actor_id,action,metadata,after_state from platform_admin_audit_events where source_event_key=$1",
      [`launch-daily30:${plan.operationId}`])).rows;
    if (rows.length === 0) fail("DAILY30_PUBLICATION_RECEIPT_REQUIRED");
    const row = rows[0]!, metadata = row.metadata as Record<string, unknown> | null;
    if (rows.length !== 1 || row.actor_id !== plan.actor.id || row.action !== AUDIT_ACTION || metadata?.planSha256 !== plan.planSha256)
      fail("DAILY30_OPERATION_CONFLICT");
    const receipt = row.after_state as Daily30Receipt | null;
    const receiptKeys = ["format", "database", "schema", "operationId", "actorId", "planSha256", "previousRevision", "publishedVersion", "publishedAt", "policy"];
    if (!receipt || Object.keys(receipt).sort().join(",") !== receiptKeys.sort().join(",")
      || receipt.format !== "ido-daily30-receipt-v1" || receipt.database !== TARGET_DATABASE || receipt.schema !== AI_EXPERIENCE_RELEASE_SCHEMA
      || receipt.operationId !== plan.operationId || receipt.actorId !== plan.actor.id || receipt.planSha256 !== plan.planSha256
      || receipt.previousRevision !== plan.expectedRevision || receipt.publishedVersion !== plan.expectedRevision + 2
      || typeof receipt.publishedAt !== "string" || !Number.isFinite(Date.parse(receipt.publishedAt))
      || new Date(receipt.publishedAt).toISOString() !== receipt.publishedAt
      || digest(receipt.policy) !== digest(plan.nextPolicy) || digest(receipt) !== metadata?.receiptSha256
      || !Array.isArray(metadata?.commands)
      || digest(metadata.commands) !== digest([commandKey(plan.operationId, "save_draft"), commandKey(plan.operationId, "publish")]))
      fail("DAILY30_RECEIPT_INVALID");
    const state = await currentState(tx, false), current = state.current;
    if (state.revision !== receipt.publishedVersion || current?.version !== receipt.publishedVersion
      || current.effectiveAt !== receipt.publishedAt || current.policySha256 !== digest(receipt.policy)
      || state.rawPolicySha256 !== digest(receipt.policy))
      fail("DAILY30_CURRENT_POLICY_CHANGED");
    return { status: "daily30-current-policy-verified", currentPolicyVerified: true,
      database: TARGET_DATABASE, schema: AI_EXPERIENCE_RELEASE_SCHEMA, ledgerSha256,
      operationId: plan.operationId, actorId: plan.actor.id, planSha256: plan.planSha256, receiptSha256: digest(receipt),
      checkedAt: state.checkedAt, revision: state.revision, current, draft: null, scheduled: null,
      databaseWrites: 0, verificationScope: "read-only-database-snapshot" };
  });
}
