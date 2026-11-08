// @vitest-environment node
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { GenerationAdmission } from "../../server/context/ai-generation.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import type { Database } from "../../server/core/database.ts";
import { createPlatformSupervisionService } from "../../server/orchestration/platform-supervision-service.ts";
import { createPlatformGovernanceService } from "../../server/orchestration/platform-governance-service.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresPlatformSupervisionRepository } from "../../server/storage/postgres/platform-supervision-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite.sequential("platform supervision real database", () => {
  let db: Database;
  let repository: ReturnType<typeof createPostgresPlatformSupervisionRepository>;
  let service: ReturnType<typeof createPlatformSupervisionService>;
  let ai: ReturnType<typeof createPostgresAiGenerationRepository>;
  let content: ReturnType<typeof createPostgresContentRepository>;
  let community: ReturnType<typeof createContentCommunityService>;
  const person = (role: IdentityPrincipal["role"] = "consumer"): IdentityPrincipal => {
    const id = randomUUID(); return { accountId: id, subject: id, issuer: "supervision-test", email: null, displayName: "Supervision test", avatarUrl: null, role, assuranceLevel: "aal2", authenticationMethods: [{ method: "totp", timestamp: 1 }] };
  };
  const admin = person("admin"), user = person(), operator = person(), merchant = person("merchant"), moderator = person();
  const mutation = (action: string, version: number) => ({ action, expected_version: version, reason: "Integration test change", idempotency_key: randomUUID() });
  const quota = (version: number) => ({ ...mutation("quota", version), daily_limit: 5, active_limit: 1, credit_delta: 10, expires_at: new Date(Date.now() + 86400_000).toISOString() });
  const change = <Body extends ReturnType<typeof mutation>>(actor: IdentityPrincipal, target: string, body: Body) => service.mutate(actor, target, body, body.idempotency_key);
  const admission = (): GenerationAdmission => ({ id: randomUUID(), kind: "product", prompt: "test only", input: {}, fingerprint: "a".repeat(64), priceVersion: "test-v1", estimatedCredits: 1, provider: "test", model: "test", mode: "live", safety: { decision: "allow", categories: [], ruleIds: [], policyVersion: "test", fingerprint: "a".repeat(64) } });
  beforeAll(async () => {
    db = createPostgresDatabase({ connectionString: process.env.TEST_DATABASE_URL!, applicationName: "supervision-test", maxConnections: 6 });
    await applyPostgresMigrations(db, [...postgresSchemaMigrations, platformSupervisionMigration]);await installContentMutationReceiptSchema(db);
    const platform = createPostgresPlatformGovernanceRepository(db);
    for (const principal of [admin, user, operator, merchant, moderator]) await platform.ensurePrincipal(principal);
    for (const [id, role] of [[admin.accountId, "super_admin"], [operator.accountId, "ai_operator"], [moderator.accountId, "content_moderator"]]) await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$3,'Supervision test role') on conflict(user_id,role) do nothing", [id, role, admin.accountId]);
    repository = createPostgresPlatformSupervisionRepository(db);
    service = createPlatformSupervisionService(repository, platform);
    ai = createPostgresAiGenerationRepository(db); content = createPostgresContentRepository(db, { publicationGovernanceEnabled: true }); community = createContentCommunityService(content, platform);
    await ai.getBudget(user.accountId, "product", "test", "test");
  }, 120000);
  afterAll(async () => { await db?.close(); });
  it("denies merchant access and separates AI, moderation and account permissions", async () => {
    await expect(service.users(merchant, new URLSearchParams())).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.users({ ...admin, assuranceLevel: "aal1" }, new URLSearchParams())).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.user(operator, user.accountId)).resolves.toMatchObject({ user: { id: user.accountId } });
    await expect(change(operator, user.accountId, mutation("suspend", 1))).rejects.toMatchObject({ statusCode: 403 });
    await expect(change(moderator, user.accountId, quota(1))).rejects.toMatchObject({ statusCode: 403 });
    const body = { expected_version: 1, require_publication_review: true, reason: "Test policy", idempotency_key: randomUUID() };
    await expect(service.updateContentSettings(moderator, body, body.idempotency_key)).rejects.toMatchObject({ statusCode: 403 });
  });
  it("finds a user by the IDO number the APP shows and lists their usage", async () => {
    const ido = user.accountId.replaceAll("-", "").slice(0, 8).toUpperCase();
    const page = await repository.users({ query: ido, cursor: null, limit: 30, status: "all" }) as { items: Array<{ id: string; ai_month?: number; order_count?: number }> };
    expect(page.items.map(item => item.id)).toContain(user.accountId);
    expect(page.items.every(item => item.id.replaceAll("-", "").toUpperCase().startsWith(ido))).toBe(true);
    const row = page.items.find(item => item.id === user.accountId)!;
    expect(Number.isInteger(row.ai_month) && Number.isInteger(row.order_count)).toBe(true);
    // Too short, or not hexadecimal: never a prefix scan.
    for (const query of ["1A2B", "ZZZZZZZZ"]) expect(((await repository.users({ query, cursor: null, limit: 30, status: "all" })) as { items: unknown[] }).items).toHaveLength(0);
  });
  it("suspends access, preserves idempotency and rejects stale status changes", async () => {
    const body = mutation("suspend", 1);
    await expect(change(admin, user.accountId, body)).resolves.toMatchObject({ replayed: false, snapshot: { user: { account_status: "suspended" } } });
    await expect(repository.assertAccess(user.accountId)).rejects.toMatchObject({ code: "ACCOUNT_ACCESS_DISABLED" });
    const governance = createPlatformGovernanceService(createPostgresPlatformGovernanceRepository(db));
    await expect(governance.changeRole(admin, { action: "assign", user_id: user.accountId, role: "auditor", reason: "Inactive role grant test", idempotency_key: randomUUID() })).rejects.toMatchObject({ code: "PLATFORM_ROLE_USER_INACTIVE" });
    await expect(change(admin, user.accountId, body)).resolves.toMatchObject({ replayed: true });
    await expect(change(admin, user.accountId, { ...body, reason: "Different intent" })).rejects.toMatchObject({ code: "SUPERVISION_IDEMPOTENCY_CONFLICT" });
    await expect(change(admin, user.accountId, mutation("restore", 1))).rejects.toMatchObject({ code: "SUPERVISION_VERSION_CONFLICT" });
    await change(admin, user.accountId, mutation("restore", 2));
    await expect(repository.assertAccess(user.accountId)).resolves.toBeUndefined();
    expect((await db.query("select id from platform_admin_audit_events where resource_id=$1 and action='user.suspend'", [user.accountId])).rows).toHaveLength(1);
  });
  it("protects management identities and deletion workflow", async () => {
    await expect(change(admin, admin.accountId, mutation("suspend", 1))).rejects.toMatchObject({ statusCode: 409 });
    await expect(change(admin, operator.accountId, mutation("suspend", 1))).rejects.toMatchObject({ code: "PRIVILEGED_ACCOUNT_PROTECTED" });
    await db.query("update profiles set account_status='deletion_scheduled' where id=$1", [merchant.accountId]);
    await expect(change(admin, merchant.accountId, mutation("restore", 1))).rejects.toMatchObject({ statusCode: 409 });
  });
  it("adjusts only available credits with version checks and a replay-safe audit", async () => {
    const before = await ai.getBudget(user.accountId, "product", "test", "test"), body = quota(1);
    await change(operator, user.accountId, body); await change(operator, user.accountId, body);
    expect(await ai.getBudget(user.accountId, "product", "test", "test")).toMatchObject({ availableCredits: before.availableCredits + 10, reservedCredits: before.reservedCredits, dailyLimit: 5, activeLimit: 1 });
    await expect(change(operator, user.accountId, quota(1))).rejects.toMatchObject({ code: "SUPERVISION_VERSION_CONFLICT" });
    await expect(change(operator, user.accountId, { ...quota(2), credit_delta: -100000 })).rejects.toMatchObject({ statusCode: 409 });
    expect((await db.query("select id from platform_admin_audit_events where resource_id=$1 and action='user.quota'", [user.accountId])).rows).toHaveLength(1);
  });
  it("serializes concurrent admissions under the edited limit without invoking a provider", async () => {
    const results = await Promise.allSettled([ai.admit(user.accountId, admission()), ai.admit(user.accountId, admission())]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const before = await ai.getBudget(user.accountId, "product", "test", "test");
    await change(operator, user.accountId, { ...quota(2), active_limit: 0, credit_delta: 0 });
    expect(await ai.getBudget(user.accountId, "product", "test", "test")).toMatchObject({ canGenerate: false, reservedCredits: before.reservedCredits });
    const jobs = await db.query<{ provider_invoked: boolean }>("select provider_invoked from ai_generation_jobs where user_id=$1", [user.accountId]);
    expect(jobs.rows.every(row => !row.provider_invoked)).toBe(true);
  });
  it("denies expired budgets and suspended DB admissions", async () => {
    await db.query("update ai_credit_accounts set cycle_ends_at=now()-interval '1 hour',active_limit=5 where user_id=$1", [user.accountId]);
    await expect(ai.getBudget(user.accountId, "product", "test", "test")).rejects.toMatchObject({ code: "AI_CREDITS_EXPIRED" });
    await expect(ai.admit(user.accountId, admission())).rejects.toMatchObject({code:"AI_CREDITS_EXPIRED",statusCode:429});
    await db.query("update ai_credit_accounts set cycle_ends_at=now()+interval '1 day' where user_id=$1", [user.accountId]);
    await change(admin, user.accountId, mutation("suspend", 3));
    await expect(ai.admit(user.accountId, admission())).rejects.toThrow("AI_ACCOUNT_NOT_ACTIVE");
    await change(admin, user.accountId, mutation("restore", 4));
  });
  it("routes APP submissions into the manual queue and publishes only after versioned approval", async () => {
    const current = (await db.query<{ version: string }>("select version from platform_content_settings where singleton=true")).rows[0]!;
    const setting = { expected_version: Number(current.version), require_publication_review: true, reason: "Enable mandatory test review", idempotency_key: randomUUID() };
    await service.updateContentSettings(admin, setting, setting.idempotency_key);
    await service.updateContentSettings(admin, setting, setting.idempotency_key);
    const oldRepository = createPostgresContentRepository(db), oldDraft = { product_id: null, title: "Old runtime submission", payload: {} };
    const oldSaved = await oldRepository.saveCreation(user.accountId, oldDraft, randomUUID(), contentFingerprint(oldDraft));
    const oldInput = { expectedVersion: 0, contentKind: "product" as const, title: "Old runtime submission", body: "Must not bypass manual review", coverAssetRef: null, videoAssetRef: null, relatedProductIds: [] };
    await expect(oldRepository.publish(user.accountId, String(oldSaved.item.id), oldInput, randomUUID(), contentFingerprint(oldInput), "allow")).rejects.toThrow("CONTENT_GOVERNANCE_REQUIRES_REVIEW");
    const draft = { product_id: null, title: "Review this design", payload: {} };
    const saved = await content.saveCreation(user.accountId, draft, randomUUID(), contentFingerprint(draft));
    const id = String(saved.item.id), input = { expectedVersion: 0, contentKind: "product" as const, title: "Review this design", body: "Original design submission", coverAssetRef: null, videoAssetRef: null, relatedProductIds: [] };
    const result = await content.publish(user.accountId, id, input, randomUUID(), contentFingerprint(input), "allow");
    expect(result.item.publication_status).toBe("pending_review");
    await expect(service.publications(admin, new URLSearchParams())).resolves.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id })]) });
    const review = { action: "approve", reason: "Verified submitted design", expected_version: 0, idempotency_key: randomUUID() };
    await expect(community.reviewPublication(admin, id, review, review.idempotency_key)).rejects.toMatchObject({ statusCode: 409 });
    const approved = await community.reviewPublication(admin, id, { ...review, expected_version: 1 }, review.idempotency_key);
    expect(approved.publication_status).toBe("published");
    expect((await db.query("select id from creation_projects where id=$1 and publication_status='published' and visibility='public'", [id])).rows).toHaveLength(1);
    const reset = { ...setting, expected_version: Number(current.version) + 1, require_publication_review: false, idempotency_key: randomUUID() };
    await service.updateContentSettings(admin, reset, reset.idempotency_key);
  });
  it("applies an activated exact-match platform rule to APP publication fields", async () => {
    const governance = createPlatformGovernanceService(createPostgresPlatformGovernanceRepository(db));
    const term = `blocked-${randomUUID()}`;
    await governance.createPolicy(admin, "rules", { resource_id: randomUUID(), term, match_mode: "exact", scopes: ["content"], decision: "block", reason: "Block exact test title", idempotency_key: randomUUID() });
    const draft = { product_id: null, title: term, payload: {} }, saved = await content.saveCreation(user.accountId, draft, randomUUID(), contentFingerprint(draft));
    const input = { expectedVersion: 0, contentKind: "product" as const, title: term, body: "Otherwise permitted text", coverAssetRef: null, videoAssetRef: null, relatedProductIds: [] };
    await expect(content.publish(user.accountId, String(saved.item.id), input, randomUUID(), contentFingerprint(input), "allow")).rejects.toMatchObject({ code: "SENSITIVE_POLICY_BLOCKED" });
    expect((await db.query("select publication_status from creation_projects where id=$1", [saved.item.id])).rows[0]).toMatchObject({ publication_status: "draft" });
  });
});
