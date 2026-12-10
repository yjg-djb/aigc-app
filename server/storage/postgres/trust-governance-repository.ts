import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import {
  maskCreditCode,
  TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT,
  TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT,
  TRUST_RISK_LIMITS,
  trustError,
  type CreatorCertificationInput,
  type StoreQualificationRenewalInput,
  type TrustAiQuotaSettings,
  type TrustAiQuotaUpdateInput,
  type TrustGovernanceRepository,
  type TrustPrivateFilePurpose,
  type TrustPrivateFileRecord,
  type UserRiskControlInput,
  type ValidatedTrustImage,
} from "../../context/trust-governance.ts";
import { trustGovernanceSchemaAvailable } from "./trust-governance-schema.ts";
import { mapTrustPgError, readConsumerIdentityAiQuota } from "./trust-governance-guards.ts";
import { synchronizeWebConsumer } from "./web-consumer-identity.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import { storeAccountPredicate } from "./management-store-scope.ts";

type Row = Record<string, unknown>;

function restrictedConsumer(): boolean {
  return process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function nullableIso(value: unknown): string | null {
  return value == null ? null : iso(value);
}

export { readConsumerIdentityAiQuota, assertCheckoutTrustRisk, evaluateOrderReviewTrustRisk, evaluateAfterSaleFastRefundTrustRisk } from "./trust-governance-guards.ts";
export type { ConsumerIdentityAiQuotaStatus } from "./trust-governance-guards.ts";
export type { TrustPrivateFileRecord, TrustGovernanceRepository } from "../../context/trust-governance.ts";

export function createPostgresTrustGovernanceRepository(database: Database, managed = false, independentAccounts = false): TrustGovernanceRepository {
  async function assertActiveStoreApplicantOrdinary(tx: QueryExecutor, principal: IdentityPrincipal) {
    const prof = (await tx.query<{ account_status: string }>(
      "select account_status from public.profiles where id=$1::uuid",
      [principal.accountId],
    )).rows[0];
    if (prof && prof.account_status !== "active") {
      throw trustError("当前店铺账号状态不可用，无法操作资质文件", 403, "ACCOUNT_INACTIVE");
    }
    const hasMgmt = (await tx.query<{ ok: boolean }>("select to_regclass('public.management_accounts') is not null as ok")).rows[0]?.ok === true;
    if (hasMgmt) {
      const ma = (await tx.query<{ status: string }>(
        "select status from public.management_accounts where id=$1::uuid",
        [principal.accountId],
      )).rows[0];
      if (ma && ma.status !== "active") {
        throw trustError("当前店铺管理账号已停用，无法操作资质文件", 403, "ACCOUNT_INACTIVE");
      }
    }
  }
  async function ensureConsumer(tx: QueryExecutor, principal: IdentityPrincipal) {
    if (await synchronizeWebConsumer(tx, principal)) return;
    await lockIdentityProfile(tx, principal);
    await tx.query(
      `insert into public.profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url)
       values($1::uuid,$2,$3,$4,$5,$6)
       on conflict(id) do update set identity_issuer=excluded.identity_issuer,identity_subject=excluded.identity_subject,email=excluded.email,updated_at=now()`,
      [principal.accountId, principal.issuer, principal.subject, principal.email, principal.displayName, principal.avatarUrl],
    );
    await synchronizeIdentityRole(tx, principal.accountId, principal.role);
  }

  async function readConsumerSnapshotOrdinary(tx: QueryExecutor, userId: string) {
    if (!(await trustGovernanceSchemaAvailable(tx))) {
      throw trustError("实名与风控基础结构尚未安装", 503, "TRUST_SCHEMA_REQUIRED");
    }
    const idRow = (await tx.query<Row>(
      "select * from public.user_identity_verifications where user_id=$1::uuid order by case status when 'approved' then 0 when 'pending' then 1 else 2 end, submitted_at desc limit 1",
      [userId],
    )).rows[0];
    const isL2 = idRow?.status === "approved";
    const crRow = (await tx.query<Row>(
      "select * from public.creator_certifications where user_id=$1::uuid order by case status when 'approved' then 0 when 'pending' then 1 else 2 end, submitted_at desc limit 1",
      [userId],
    )).rows[0];
    const aiQuota = await readConsumerIdentityAiQuota(tx, userId);
    const pendingOrders = Number((await tx.query<{ n: number }>(
      "select count(*)::integer as n from public.orders where user_id=$1::uuid and status='pending_payment'",
      [userId],
    )).rows[0]?.n ?? 0);
    const cancelRow = (await tx.query<{ n: number; latest: Date | null }>(
      "select count(*)::integer as n, max(coalesce(cancelled_at, updated_at)) as latest from public.orders where user_id=$1::uuid and status='cancelled' and coalesce(cancelled_at, updated_at) >= now() - interval '24 hours'",
      [userId],
    )).rows[0];
    const cancels24h = Number(cancelRow?.n ?? 0);
    const latestMs = cancelRow?.latest ? new Date(cancelRow.latest).getTime() : 0;
    const cooldownMs = TRUST_RISK_LIMITS.cancelCooldownMinutes * 60_000;
    const cooldownUntil = !isL2 && cancels24h >= TRUST_RISK_LIMITS.cancelCooldownThreshold && latestMs + cooldownMs > Date.now()
      ? new Date(latestMs + cooldownMs).toISOString()
      : null;
    return {
      identity: idRow
        ? {
            id: String(idRow.id),
            level: isL2 ? "L2" : "L1",
            status: String(idRow.status),
            masked_real_name: String(idRow.masked_real_name),
            masked_id_number: String(idRow.masked_id_number),
            front_file_id: idRow.front_file_id ? String(idRow.front_file_id) : null,
            back_file_id: idRow.back_file_id ? String(idRow.back_file_id) : null,
            provider: String(idRow.provider),
            submitted_at: nullableIso(idRow.submitted_at),
            reviewed_at: nullableIso(idRow.reviewed_at),
            reject_reason: idRow.reject_reason ? String(idRow.reject_reason) : null,
            version: Number(idRow.version),
          }
        : {
            level: "L1",
            status: "unverified",
            masked_real_name: null,
            masked_id_number: null,
            front_file_id: null,
            back_file_id: null,
            provider: "manual_review",
            submitted_at: null,
            reviewed_at: null,
            reject_reason: null,
            version: 0,
          },
      creator: crRow
        ? {
            id: String(crRow.id),
            status: String(crRow.status),
            display_title: String(crRow.display_title),
            bio: String(crRow.bio),
            specialties: Array.isArray(crRow.specialties) ? crRow.specialties.map(String) : [],
            portfolio_note: String(crRow.portfolio_note ?? ""),
            submitted_at: nullableIso(crRow.submitted_at),
            reviewed_at: nullableIso(crRow.reviewed_at),
            reject_reason: crRow.reject_reason ? String(crRow.reject_reason) : null,
            requires_real_name: !isL2,
          }
        : {
            status: "none",
            display_title: null,
            bio: null,
            specialties: [],
            portfolio_note: null,
            submitted_at: null,
            reviewed_at: null,
            reject_reason: null,
            requires_real_name: !isL2,
          },
      ai_quota: aiQuota,
      risk_status: {
        pending_payment_orders: pendingOrders,
        max_pending_payment_orders: TRUST_RISK_LIMITS.maxPendingPaymentOrders,
        cancels_24h: cancels24h,
        cancel_cooldown_threshold: TRUST_RISK_LIMITS.cancelCooldownThreshold,
        cancel_cooldown_active: cooldownUntil !== null,
        cooldown_until: cooldownUntil,
        l2_exempts_cooldown: true,
      },
    };
  }

  return {
    async getConsumerSnapshot(principal: IdentityPrincipal) {
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        if (restrictedConsumer()) {
          const row = (await tx.query<{ snapshot: unknown }>("select ido_trust.consumer_snapshot() as snapshot")).rows[0];
          if (!row?.snapshot) throw trustError("实名与信任状态读取失败", 503, "TRUST_SNAPSHOT_UNAVAILABLE");
          return row.snapshot;
        }
        return readConsumerSnapshotOrdinary(tx, principal.accountId);
      });
    },

    async uploadConsumerFile(
      principal: IdentityPrincipal,
      purpose: "id_front" | "id_back",
      image: ValidatedTrustImage,
      idempotencyKey: string,
      consentAccepted = false,
    ): Promise<{ readonly item: TrustPrivateFileRecord; readonly replayed: boolean }> {
      if (!consentAccepted) {
        throw trustError("请先阅读并勾选同意实名认证隐私保护协议后再上传证件照片", 400, "REAL_NAME_CONSENT_REQUIRED");
      }
      const eventKey = `trust-consumer-file:${principal.accountId}:${idempotencyKey}`;
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        try {
          if (restrictedConsumer()) {
            const row = (await tx.query<Row>(
              "select * from ido_trust.consumer_upload_file($1,$2,$3,$4,$5,$6,$7)",
              [purpose, image.fileName, image.contentType, image.byteLength, image.sha256, image.bytes, eventKey],
            )).rows[0];
            if (!row) throw trustError("证件图片上传失败", 500, "TRUST_FILE_UPLOAD_FAILED");
            return {
              item: {
                id: String(row.id),
                purpose: row.purpose as TrustPrivateFilePurpose,
                file_name: String(row.file_name),
                content_type: String(row.content_type),
                byte_length: Number(row.byte_length),
                sha256: String(row.sha256),
                created_at: iso(row.created_at),
              },
              replayed: row.replayed === true,
            };
          }
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-file:${principal.accountId}:${eventKey}`]);
          const prior = (await tx.query<Row>("select id,owner_id,purpose,file_name,content_type,byte_length,sha256,created_at from public.trust_private_files where source_event_key=$1", [eventKey])).rows[0];
          if (prior) {
            if (String(prior.owner_id) !== principal.accountId || String(prior.sha256) !== image.sha256 || String(prior.purpose) !== purpose) {
              throw trustError("同一幂等键已用于其他文件上传", 409, "TRUST_FILE_IDEMPOTENCY_CONFLICT");
            }
            return {
              item: {
                id: String(prior.id),
                purpose: prior.purpose as TrustPrivateFilePurpose,
                file_name: String(prior.file_name),
                content_type: String(prior.content_type),
                byte_length: Number(prior.byte_length),
                sha256: String(prior.sha256),
                created_at: iso(prior.created_at),
              },
              replayed: true,
            };
          }
          const created = (await tx.query<Row>(
            `insert into public.trust_private_files(owner_id,purpose,file_name,content_type,byte_length,sha256,bytes,source_event_key,consent_accepted_at)
             values($1::uuid,$2,$3,$4,$5,$6,$7,$8,now())
             returning id,purpose,file_name,content_type,byte_length,sha256,created_at`,
            [principal.accountId, purpose, image.fileName, image.contentType, image.byteLength, image.sha256, image.bytes, eventKey],
          )).rows[0];
          if (!created) throw trustError("证件图片上传失败", 500, "TRUST_FILE_UPLOAD_FAILED");
          return {
            item: {
              id: String(created.id),
              purpose: created.purpose as TrustPrivateFilePurpose,
              file_name: String(created.file_name),
              content_type: String(created.content_type),
              byte_length: Number(created.byte_length),
              sha256: String(created.sha256),
              created_at: iso(created.created_at),
            },
            replayed: false,
          };
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async readConsumerFile(principal: IdentityPrincipal, fileId: string): Promise<TrustPrivateFileRecord | null> {
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        const row = restrictedConsumer()
          ? (await tx.query<Row>("select * from ido_trust.consumer_read_file($1::uuid)", [fileId])).rows[0]
          : (await tx.query<Row>(
              "select id,purpose,file_name,content_type,byte_length,sha256,bytes from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose in ('id_front','id_back')",
              [fileId, principal.accountId],
            )).rows[0];
        if (!row) return null;
        return {
          id: String(row.id),
          purpose: row.purpose as TrustPrivateFilePurpose,
          file_name: String(row.file_name),
          content_type: String(row.content_type),
          byte_length: Number(row.byte_length),
          sha256: String(row.sha256),
          bytes: row.bytes instanceof Uint8Array ? row.bytes : Buffer.from(row.bytes as ArrayBuffer),
        };
      });
    },

    async submitRealName(
      principal: IdentityPrincipal,
      input: {
        readonly maskedRealName: string;
        readonly maskedIdNumber: string;
        readonly idNumberHash: string;
        readonly idHashKeyVersion: string;
        readonly compatIdHashes: readonly string[];
        readonly frontFileId: string | null;
        readonly backFileId: string | null;
        readonly provider: string;
        readonly decision: "pending" | "approved" | "rejected";
        readonly providerRef: string | null;
        readonly rejectReason: string | null;
      },
    ) {
      const candidateHashes = [...new Set([input.idNumberHash, ...input.compatIdHashes])].sort();
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        try {
          if (restrictedConsumer()) {
            const hasV2 = (await tx.query<{ ok: boolean }>(
              "select to_regprocedure('ido_trust.consumer_submit_real_name(text,text,text,uuid,uuid,text,text,text,text,text,text[])') is not null as ok",
            )).rows[0]?.ok === true;
            const row = hasV2
              ? (await tx.query<{ snapshot: unknown }>(
                  "select ido_trust.consumer_submit_real_name($1,$2,$3,$4::uuid,$5::uuid,$6,$7,$8,$9,$10,$11::text[]) as snapshot",
                  [
                    input.maskedRealName,
                    input.maskedIdNumber,
                    input.idNumberHash,
                    input.frontFileId,
                    input.backFileId,
                    input.provider,
                    input.decision,
                    input.providerRef,
                    input.rejectReason,
                    input.idHashKeyVersion,
                    candidateHashes,
                  ],
                )).rows[0]
              : (await tx.query<{ snapshot: unknown }>(
                  "select ido_trust.consumer_submit_real_name($1,$2,$3,$4::uuid,$5::uuid,$6,$7,$8,$9) as snapshot",
                  [
                    input.maskedRealName,
                    input.maskedIdNumber,
                    input.idNumberHash,
                    input.frontFileId,
                    input.backFileId,
                    input.provider,
                    input.decision,
                    input.providerRef,
                    input.rejectReason,
                  ],
                )).rows[0];
            return row?.snapshot;
          }
          if (input.provider === "manual_review" && (!input.frontFileId || !input.backFileId)) {
            throw trustError("人工实名核验须同时上传本人身份证人像面与国徽面照片", 400, "REAL_NAME_EVIDENCE_REQUIRED");
          }
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-real-name:${principal.accountId}`]);
          for (const h of candidateHashes) {
            await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-id-hash:${h}`]);
          }
          const dup = (await tx.query(
            `select 1 from public.user_identity_verifications
             where status='approved' and user_id<>$2::uuid
               and (id_number_hash = any($1::text[]) or compat_id_hashes && $1::text[])
             limit 1`,
            [candidateHashes, principal.accountId],
          )).rows[0];
          if (dup) throw trustError("该身份证号已绑定其他实名账号，同一身份仅支持认证 1 个账号", 409, "TRUST_ID_ALREADY_BOUND");
          if (input.frontFileId) {
            const ok = (await tx.query("select 1 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_front'", [input.frontFileId, principal.accountId])).rows[0];
            if (!ok) throw trustError("身份证正面照不存在或无权使用", 404, "TRUST_FILE_NOT_FOUND");
          }
          if (input.backFileId) {
            const ok = (await tx.query("select 1 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_back'", [input.backFileId, principal.accountId])).rows[0];
            if (!ok) throw trustError("身份证反面照不存在或无权使用", 404, "TRUST_FILE_NOT_FOUND");
          }
          const active = (await tx.query<{ status: string }>("select status from public.user_identity_verifications where user_id=$1::uuid and status in ('pending','approved') limit 1 for update", [principal.accountId])).rows[0];
          if (active?.status === "approved") throw trustError("您已完成实名认证，无需重复提交", 409, "REAL_NAME_ALREADY_APPROVED");
          if (active?.status === "pending") throw trustError("您的实名认证正在审核中，请耐心等待", 409, "REAL_NAME_ALREADY_PENDING");
          await tx.query(
            `insert into public.user_identity_verifications(user_id,status,masked_real_name,masked_id_number,id_number_hash,id_hash_key_version,compat_id_hashes,front_file_id,back_file_id,provider,provider_ref,reviewed_at,reject_reason)
             values($1::uuid,$2,$3,$4,$5,$6,$7::text[],$8::uuid,$9::uuid,$10,$11,case when $2 in ('approved','rejected') then now() else null end,$12)`,
            [
              principal.accountId,
              input.decision,
              input.maskedRealName,
              input.maskedIdNumber,
              input.idNumberHash,
              input.idHashKeyVersion,
              candidateHashes,
              input.frontFileId,
              input.backFileId,
              input.provider,
              input.providerRef,
              input.rejectReason,
            ],
          );
          return readConsumerSnapshotOrdinary(tx, principal.accountId);
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async supplementRealNameEvidence(
      principal: IdentityPrincipal,
      frontFileId: string,
      backFileId: string,
    ) {
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        try {
          if (restrictedConsumer()) {
            const row = (await tx.query<{ snapshot: unknown }>(
              "select ido_trust.consumer_supplement_real_name_evidence($1::uuid,$2::uuid) as snapshot",
              [frontFileId, backFileId],
            )).rows[0];
            return row?.snapshot;
          }
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-real-name:${principal.accountId}`]);
          const pending = (await tx.query<Row>(
            "select id,status from public.user_identity_verifications where user_id=$1::uuid and status='pending' order by submitted_at desc limit 1 for update",
            [principal.accountId],
          )).rows[0];
          if (!pending) throw trustError("当前没有待审核的实名认证申请可供补件", 404, "REAL_NAME_PENDING_NOT_FOUND");
          const frontOk = (await tx.query("select 1 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_front'", [frontFileId, principal.accountId])).rows[0];
          if (!frontOk) throw trustError("身份证正面照不存在或无权使用", 404, "TRUST_FILE_NOT_FOUND");
          const backOk = (await tx.query("select 1 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_back'", [backFileId, principal.accountId])).rows[0];
          if (!backOk) throw trustError("身份证反面照不存在或无权使用", 404, "TRUST_FILE_NOT_FOUND");
          await tx.query(
            `update public.user_identity_verifications
             set front_file_id=$2::uuid, back_file_id=$3::uuid, consent_accepted_at=now(), version=version+1, updated_at=now()
             where id=$1::uuid`,
            [pending.id, frontFileId, backFileId],
          );
          return readConsumerSnapshotOrdinary(tx, principal.accountId);
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async submitCreatorCertification(principal: IdentityPrincipal, input: CreatorCertificationInput) {
      return database.run(async tx => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        try {
          if (restrictedConsumer()) {
            const row = (await tx.query<{ snapshot: unknown }>(
              "select ido_trust.consumer_submit_creator($1,$2,$3::text[],$4) as snapshot",
              [input.display_title, input.bio, [...input.specialties], input.portfolio_note],
            )).rows[0];
            return row?.snapshot;
          }
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-creator:${principal.accountId}`]);
          const l2 = (await tx.query("select 1 from public.user_identity_verifications where user_id=$1::uuid and status='approved' limit 1", [principal.accountId])).rows[0];
          if (!l2) throw trustError("申请个人创作者认证须先完成实名认证", 409, "CREATOR_REAL_NAME_REQUIRED");
          const active = (await tx.query<{ status: string }>("select status from public.creator_certifications where user_id=$1::uuid and status in ('pending','approved') limit 1 for update", [principal.accountId])).rows[0];
          if (active?.status === "approved") throw trustError("您已是平台认证创作者，无需重复申请", 409, "CREATOR_ALREADY_APPROVED");
          if (active?.status === "pending") throw trustError("您的创作者认证申请正在审核中，请耐心等待", 409, "CREATOR_ALREADY_PENDING");
          await tx.query(
            `insert into public.creator_certifications(user_id,status,display_title,bio,specialties,portfolio_note)
             values($1::uuid,'pending',$2,$3,$4::text[],$5)`,
            [principal.accountId, input.display_title, input.bio, [...input.specialties], input.portfolio_note],
          );
          return readConsumerSnapshotOrdinary(tx, principal.accountId);
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async getPublicStoreCompliance(storeId: string) {
      return database.run(async tx => {
        if (restrictedConsumer()) {
          const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.public_store_compliance(uuid)') is not null as ok")).rows[0]?.ok;
          if (exists) {
            return (await tx.query<{ info: unknown }>("select ido_trust.public_store_compliance($1::uuid) as info", [storeId])).rows[0]?.info ?? null;
          }
        }
        const row = (await tx.query<Row>(
          "select id,name,store_type,application,qualification_type,qualification_number,qualification_expires_at from public.stores where id=$1::uuid and status='active'",
          [storeId],
        )).rows[0];
        if (!row) return null;
        const app = (row.application && typeof row.application === "object" ? row.application : {}) as Record<string, unknown>;
        const rawCode = String(app.credit_code ?? row.qualification_number ?? "").trim();
        const expiresAt = nullableIso(row.qualification_expires_at);
        const expiryMs = expiresAt ? Date.parse(expiresAt) : NaN;
        const nowMs = Date.now();
        const qState = !Number.isFinite(expiryMs) ? "missing" : expiryMs <= nowMs ? "expired" : expiryMs - nowMs <= 30 * 86_400_000 ? "expiring" : "current";
        return {
          store_id: String(row.id),
          store_name: String(row.name),
          store_type: String(row.store_type),
          entity_type: String(app.entity_type ?? "company"),
          entity_name: String(app.entity_name ?? "").trim() || null,
          masked_credit_code: rawCode ? maskCreditCode(rawCode) : null,
          qualification_type: row.qualification_type ? String(row.qualification_type) : null,
          qualification_expires_at: expiresAt,
          qualification_verified: Number.isFinite(expiryMs) && expiryMs > nowMs,
          qualification_state: qState,
        };
      });
    },

    async getPublicCreatorBadge(userId: string) {
      return database.run(async tx => {
        if (restrictedConsumer()) {
          const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.public_creator_badge(uuid)') is not null as ok")).rows[0]?.ok;
          if (exists) {
            return (await tx.query<{ info: unknown }>("select ido_trust.public_creator_badge($1::uuid) as info", [userId])).rows[0]?.info ?? { certified: false, display_title: null, specialties: [], certified_at: null };
          }
        }
        if (!(await trustGovernanceSchemaAvailable(tx))) {
          return { certified: false, display_title: null, specialties: [], certified_at: null };
        }
        const row = (await tx.query<Row>(
          "select display_title,specialties,reviewed_at from public.creator_certifications where user_id=$1::uuid and status='approved' order by reviewed_at desc nulls last limit 1",
          [userId],
        )).rows[0];
        if (!row) return { certified: false, display_title: null, specialties: [], certified_at: null };
        return {
          certified: true,
          display_title: String(row.display_title),
          specialties: Array.isArray(row.specialties) ? row.specialties.map(String) : [],
          certified_at: nullableIso(row.reviewed_at),
        };
      });
    },

    async uploadStoreLicense(
      principal: IdentityPrincipal,
      image: ValidatedTrustImage,
      idempotencyKey: string,
    ): Promise<{ readonly item: TrustPrivateFileRecord; readonly replayed: boolean }> {
      const eventKey = `trust-store-license:${principal.accountId}:${idempotencyKey}`;
      return database.run(async tx => {
        try {
          if (managed) {
            const row = (await tx.query<Row>(
              "select * from ido_trust.store_upload_license($1,$2,$3,$4,$5,$6,$7)",
              [principal.displayName, image.fileName, image.contentType, image.byteLength, image.sha256, image.bytes, eventKey],
            )).rows[0];
            if (!row) throw trustError("营业执照上传失败", 500, "TRUST_FILE_UPLOAD_FAILED");
            return {
              item: {
                id: String(row.id),
                purpose: "business_license",
                file_name: String(row.file_name),
                content_type: String(row.content_type),
                byte_length: Number(row.byte_length),
                sha256: String(row.sha256),
                created_at: iso(row.created_at),
              },
              replayed: row.replayed === true,
            };
          }
          await assertActiveStoreApplicantOrdinary(tx, principal);
          await tx.query(
            "insert into public.profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1::uuid,'store',$2,$3,$4) on conflict(id) do nothing",
            [principal.accountId, principal.issuer, principal.subject, principal.displayName || "店铺申请人"],
          );
          const storeRow = (await tx.query<{ id: string }>(
            `select s.id from public.stores s where ${storeAccountPredicate(independentAccounts, "s.id", "s.owner_id", "$1::uuid")} order by s.created_at desc limit 1`,
            [principal.accountId],
          )).rows[0];
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-file:${principal.accountId}:${eventKey}`]);
          const prior = (await tx.query<Row>("select id,owner_id,purpose,file_name,content_type,byte_length,sha256,created_at from public.trust_private_files where source_event_key=$1", [eventKey])).rows[0];
          if (prior) {
            if (String(prior.owner_id) !== principal.accountId || String(prior.sha256) !== image.sha256) {
              throw trustError("同一幂等键已用于其他文件上传", 409, "TRUST_FILE_IDEMPOTENCY_CONFLICT");
            }
            return {
              item: {
                id: String(prior.id),
                purpose: "business_license",
                file_name: String(prior.file_name),
                content_type: String(prior.content_type),
                byte_length: Number(prior.byte_length),
                sha256: String(prior.sha256),
                created_at: iso(prior.created_at),
              },
              replayed: true,
            };
          }
          const created = (await tx.query<Row>(
            `insert into public.trust_private_files(owner_id,store_id,purpose,file_name,content_type,byte_length,sha256,bytes,source_event_key)
             values($1::uuid,$2::uuid,'business_license',$3,$4,$5,$6,$7,$8)
             returning id,purpose,file_name,content_type,byte_length,sha256,created_at`,
            [principal.accountId, storeRow?.id ?? null, image.fileName, image.contentType, image.byteLength, image.sha256, image.bytes, eventKey],
          )).rows[0];
          if (!created) throw trustError("营业执照上传失败", 500, "TRUST_FILE_UPLOAD_FAILED");
          return {
            item: {
              id: String(created.id),
              purpose: "business_license",
              file_name: String(created.file_name),
              content_type: String(created.content_type),
              byte_length: Number(created.byte_length),
              sha256: String(created.sha256),
              created_at: iso(created.created_at),
            },
            replayed: false,
          };
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async readStoreLicense(principal: IdentityPrincipal, fileId: string): Promise<TrustPrivateFileRecord | null> {
      return database.run(async tx => {
        if (!managed) await assertActiveStoreApplicantOrdinary(tx, principal);
        const row = managed
          ? (await tx.query<Row>("select * from ido_trust.store_read_file($1::uuid)", [fileId])).rows[0]
          : (await tx.query<Row>(
              `select f.id,f.purpose,f.file_name,f.content_type,f.byte_length,f.sha256,f.bytes
               from public.trust_private_files f
               where f.id=$1::uuid and f.purpose='business_license'
                 and (f.owner_id=$2::uuid or exists(select 1 from public.stores s where s.id=f.store_id and ${storeAccountPredicate(independentAccounts, "s.id", "s.owner_id", "$2::uuid")}))`,
              [fileId, principal.accountId],
            )).rows[0];
        if (!row) return null;
        return {
          id: String(row.id),
          purpose: "business_license",
          file_name: String(row.file_name),
          content_type: String(row.content_type),
          byte_length: Number(row.byte_length),
          sha256: String(row.sha256),
          bytes: row.bytes instanceof Uint8Array ? row.bytes : Buffer.from(row.bytes as ArrayBuffer),
        };
      });
    },

    async listStoreRenewals(principal: IdentityPrincipal) {
      return database.run(async tx => {
        if (managed) {
          return (await tx.query<{ items: unknown }>("select ido_trust.store_list_renewals() as items")).rows[0]?.items ?? [];
        }
        const store = (await tx.query<{ id: string }>(
          `select s.id from public.stores s where ${storeAccountPredicate(independentAccounts, "s.id", "s.owner_id", "$1::uuid")} and s.status='active' limit 1`,
          [principal.accountId],
        )).rows[0];
        if (!store) throw trustError("当前账号没有营业中的店铺", 403, "STORE_NOT_ACTIVE");
        return (await tx.query<Row>(
          "select id,store_id,entity_type,entity_name,credit_code,legal_rep_name,license_file_id,requested_expires_at,note,status,reviewed_at,review_reason,created_at,updated_at from public.store_qualification_renewals where store_id=$1::uuid order by created_at desc",
          [store.id],
        )).rows;
      });
    },

    async submitStoreRenewal(principal: IdentityPrincipal, input: StoreQualificationRenewalInput) {
      return database.run(async tx => {
        try {
          if (managed) {
            return (await tx.query<{ item: unknown }>(
              "select ido_trust.store_submit_renewal($1,$2,$3,$4,$5::uuid,$6::timestamptz,$7) as item",
              [input.entity_type, input.entity_name, input.credit_code, input.legal_rep_name, input.license_file_id, input.requested_expires_at, input.note],
            )).rows[0]?.item;
          }
          const store = (await tx.query<{ id: string }>(
            `select s.id from public.stores s where ${storeAccountPredicate(false, "s.id", "s.owner_id", "$1::uuid")} and s.status='active' limit 1`,
            [principal.accountId],
          )).rows[0];
          if (!store) throw trustError("当前账号没有营业中的店铺", 403, "STORE_NOT_ACTIVE");
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`store-renewal:${store.id}`]);
          const pending = (await tx.query("select 1 from public.store_qualification_renewals where store_id=$1::uuid and status='pending' limit 1", [store.id])).rows[0];
          if (pending) throw trustError("当前已有待审核的资质续期申请，请等待平台处理", 409, "STORE_RENEWAL_ALREADY_PENDING");
          if (input.license_file_id) {
            const ok = (await tx.query("select 1 from public.trust_private_files where id=$1::uuid and purpose='business_license' and (owner_id=$2::uuid or store_id=$3::uuid)", [input.license_file_id, principal.accountId, store.id])).rows[0];
            if (!ok) throw trustError("营业执照文件不存在或无权使用", 404, "TRUST_FILE_NOT_FOUND");
          }
          return (await tx.query<Row>(
            `insert into public.store_qualification_renewals(store_id,submitted_by,entity_type,entity_name,credit_code,legal_rep_name,license_file_id,requested_expires_at,note)
             values($1::uuid,$2::uuid,$3,$4,$5,$6,$7::uuid,$8::timestamptz,$9)
             returning id,store_id,entity_type,entity_name,credit_code,legal_rep_name,license_file_id,requested_expires_at,note,status,reviewed_at,review_reason,created_at,updated_at`,
            [store.id, principal.accountId, input.entity_type, input.entity_name, input.credit_code, input.legal_rep_name, input.license_file_id, input.requested_expires_at, input.note],
          )).rows[0];
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async adminGetAiQuota(): Promise<TrustAiQuotaSettings> {
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ cfg: TrustAiQuotaSettings }>("select ido_trust.admin_get_ai_quota() as cfg")).rows[0];
          return row?.cfg ?? { unverified_monthly_limit: 10, verified_monthly_limit: 30, version: 1, updated_at: new Date().toISOString() };
        }
        if (!(await trustGovernanceSchemaAvailable(tx))) {
          return { unverified_monthly_limit: 10, verified_monthly_limit: 30, version: 1, updated_at: new Date().toISOString() };
        }
        const row = (await tx.query<Row>("select unverified_monthly_limit,verified_monthly_limit,version,updated_at from public.trust_ai_quota_settings where singleton=true")).rows[0];
        return {
          unverified_monthly_limit: Number(row?.unverified_monthly_limit ?? 10),
          verified_monthly_limit: Number(row?.verified_monthly_limit ?? 30),
          version: Number(row?.version ?? 1),
          updated_at: row?.updated_at ? iso(row.updated_at) : new Date().toISOString(),
        };
      });
    },

    async adminUpdateAiQuota(actorId: string, input: TrustAiQuotaUpdateInput) {
      const fp = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; snapshot: TrustAiQuotaSettings }>(
            "select * from ido_trust.admin_update_ai_quota($1,$2,$3,$4,$5::uuid,$6)",
            [input.unverified_monthly_limit, input.verified_monthly_limit, input.expected_version, input.reason, input.idempotency_key, fp],
          )).rows[0];
          if (row?.outcome === "ok" || row?.outcome === "replay") return { replayed: row.outcome === "replay", settings: row.snapshot };
          if (row?.outcome === "stale") throw trustError("实名 AI 额度配置已变化，请刷新后再保存", 409, "TRUST_AI_QUOTA_VERSION_CONFLICT");
          if (row?.outcome === "conflict") throw trustError("同一幂等键不能更改配置内容", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          throw trustError("实名 AI 额度配置保存失败", 500, "TRUST_AI_QUOTA_SAVE_FAILED");
        }
        const eventKey = `trust-ai-quota:${actorId}:${input.idempotency_key}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
        const prior = (await tx.query<{ metadata: { fingerprint?: string; snapshot?: TrustAiQuotaSettings } }>("select metadata from public.platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
        if (prior) {
          if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键不能更改配置内容", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          return { replayed: true, settings: prior.metadata.snapshot! };
        }
        const oldRow = (await tx.query<Row>("select * from public.trust_ai_quota_settings where singleton=true for update")).rows[0];
        if (!oldRow || Number(oldRow.version) !== input.expected_version) {
          throw trustError("实名 AI 额度配置已变化，请刷新后再保存", 409, "TRUST_AI_QUOTA_VERSION_CONFLICT");
        }
        const updated = (await tx.query<Row>(
          "update public.trust_ai_quota_settings set unverified_monthly_limit=$1,verified_monthly_limit=$2,version=version+1,updated_by=$3::uuid,updated_at=now() where singleton=true returning unverified_monthly_limit,verified_monthly_limit,version,updated_at",
          [input.unverified_monthly_limit, input.verified_monthly_limit, actorId],
        )).rows[0]!;
        const snap: TrustAiQuotaSettings = {
          unverified_monthly_limit: Number(updated.unverified_monthly_limit),
          verified_monthly_limit: Number(updated.verified_monthly_limit),
          version: Number(updated.version),
          updated_at: iso(updated.updated_at),
        };
        await tx.query(
          `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
           values($1::uuid,'platform.ai.manage','trust.ai_quota.update','trust_ai_quota','global',$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)`,
          [actorId, eventKey, input.reason, JSON.stringify(oldRow), JSON.stringify(snap), JSON.stringify({ fingerprint: fp, snapshot: snap })],
        );
        return { replayed: false, settings: snap };
      });
    },

    async adminListRealName(statusFilter: string, limit: number) {
      return database.run(async tx => {
        if (managed) {
          return (await tx.query<{ items: unknown }>("select ido_trust.admin_list_real_name($1,$2) as items", [statusFilter, limit])).rows[0]?.items ?? [];
        }
        const where = statusFilter === "all" ? "" : "where v.status = $2";
        const params = statusFilter === "all" ? [limit] : [limit, statusFilter];
        return (await tx.query<Row>(
          `select v.id,v.user_id,coalesce(p.display_name,'') as display_name,v.status,v.masked_real_name,v.masked_id_number,
                  v.front_file_id,v.back_file_id,v.provider,v.submitted_at,v.reviewed_at,v.reject_reason,v.version
           from public.user_identity_verifications v join public.profiles p on p.id=v.user_id ${where}
           order by v.submitted_at desc, v.id desc limit $1`,
          params,
        )).rows;
      });
    },

    async adminReviewRealName(actorId: string, id: string, decision: "approve" | "reject", reason: string, expectedVersion: number, idempotencyKey: string) {
      const fp = createHash("sha256").update(JSON.stringify({ id, decision, reason, expectedVersion })).digest("hex");
      return database.run(async tx => {
        try {
          if (managed) {
            const row = (await tx.query<{ outcome: string; item: unknown }>(
              "select * from ido_trust.admin_review_real_name($1::uuid,$2,$3,$4,$5::uuid,$6)",
              [id, decision, reason, expectedVersion, idempotencyKey, fp],
            )).rows[0];
            if (row?.outcome === "ok" || row?.outcome === "replay") return { replayed: row.outcome === "replay", item: row.item };
            if (row?.outcome === "missing") throw trustError("实名认证申请不存在", 404, "REAL_NAME_NOT_FOUND");
            if (row?.outcome === "stale") throw trustError("实名认证记录已变化，请刷新后重试", 409, "REAL_NAME_VERSION_CONFLICT");
            if (row?.outcome === "state") throw trustError("该实名申请已审核完成", 409, "REAL_NAME_STATE_CONFLICT");
            if (row?.outcome === "evidence_missing") throw trustError("该实名申请缺少有效的正反面证件原件或文件归属不符，不能审批通过（可驳回或等待用户补件）", 409, "REAL_NAME_EVIDENCE_MISSING");
            if (row?.outcome === "duplicate_id") throw trustError("该身份证号已绑定其他实名账号", 409, "TRUST_ID_ALREADY_BOUND");
            if (row?.outcome === "conflict") throw trustError("同一幂等键已用于其他审核操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
            throw trustError("实名认证审核失败", 500, "REAL_NAME_REVIEW_FAILED");
          }
          const eventKey = `trust-real-name-review:${actorId}:${idempotencyKey}`;
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
          const prior = (await tx.query<{ metadata: { fingerprint?: string; item?: unknown } }>("select metadata from public.platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
          if (prior) {
            if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键已用于其他审核操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
            return { replayed: true, item: prior.metadata.item };
          }
          const rec = (await tx.query<Row>("select * from public.user_identity_verifications where id=$1::uuid for update", [id])).rows[0];
          if (!rec) throw trustError("实名认证申请不存在", 404, "REAL_NAME_NOT_FOUND");
          if (Number(rec.version) !== expectedVersion) throw trustError("实名认证记录已变化，请刷新后重试", 409, "REAL_NAME_VERSION_CONFLICT");
          if (rec.status !== "pending") throw trustError("该实名申请已审核完成", 409, "REAL_NAME_STATE_CONFLICT");
          const nextStatus = decision === "approve" ? "approved" : "rejected";
          let verificationEvidence: Record<string, unknown> | null = null;
          if (nextStatus === "approved") {
            if (!rec.front_file_id || !rec.back_file_id) {
              throw trustError("该实名申请缺少正反面证件原件，不能审批通过（可驳回或等待用户补件）", 409, "REAL_NAME_EVIDENCE_MISSING");
            }
            const frontRow = (await tx.query<{ id: string; sha256: string }>(
              "select id, sha256 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_front'",
              [rec.front_file_id, rec.user_id],
            )).rows[0];
            const backRow = (await tx.query<{ id: string; sha256: string }>(
              "select id, sha256 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='id_back'",
              [rec.back_file_id, rec.user_id],
            )).rows[0];
            if (!frontRow || !backRow) {
              throw trustError("该实名申请的证件原件不存在或归属不符，不能审批通过（可驳回或等待用户补件）", 409, "REAL_NAME_EVIDENCE_MISSING");
            }
            const allHashes = [
              ...new Set([
                String(rec.id_number_hash),
                ...(Array.isArray(rec.compat_id_hashes) ? rec.compat_id_hashes.map(String) : []),
              ]),
            ].sort();
            for (const h of allHashes) {
              await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`trust-id-hash:${h}`]);
            }
            const dup = (await tx.query(
              `select 1 from public.user_identity_verifications
               where status='approved' and user_id<>$2::uuid
                 and (id_number_hash = any($1::text[]) or compat_id_hashes && $1::text[])
               limit 1`,
              [allHashes, rec.user_id],
            )).rows[0];
            if (dup) throw trustError("该身份证号已绑定其他实名账号", 409, "TRUST_ID_ALREADY_BOUND");
            verificationEvidence = {
              provider: String(rec.provider ?? "manual_review"),
              front_file_id: frontRow.id,
              front_sha256: frontRow.sha256,
              back_file_id: backRow.id,
              back_sha256: backRow.sha256,
              id_hash_key_version: String(rec.id_hash_key_version ?? "v1"),
              reviewed_by: actorId,
            };
          }
          const updated = (await tx.query<Row>(
            `update public.user_identity_verifications set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),reject_reason=case when $2='rejected' then $4 else null end,version=version+1,updated_at=now()
             where id=$1::uuid returning id,user_id,status,masked_real_name,masked_id_number,front_file_id,back_file_id,provider,submitted_at,reviewed_at,reject_reason,version`,
            [id, nextStatus, actorId, reason],
          )).rows[0]!;
          if (verificationEvidence) {
            verificationEvidence.reviewed_at = iso(updated.reviewed_at);
          }
          await tx.query(
            `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
             values($1::uuid,'platform.trust.review',$2,'user_identity_verification',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
            [
              actorId,
              `trust.real_name.${decision}`,
              id,
              eventKey,
              reason || "实名认证审核",
              JSON.stringify({ status: rec.status, version: rec.version }),
              JSON.stringify(updated),
              JSON.stringify({
                fingerprint: fp,
                item: updated,
                ...(verificationEvidence ? { verification_evidence: verificationEvidence } : {}),
              }),
            ],
          );
          await tx.query(
            `insert into public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
             values($1,'notification.trust.real_name','user_identity_verification',$2::uuid,$3::uuid,$4::jsonb) on conflict(event_key) do nothing`,
            [
              `trust-real-name-notice:${id}:${updated.version}`,
              id,
              updated.user_id,
              JSON.stringify({
                type: "account",
                title: decision === "approve" ? "实名认证已通过" : "实名认证未通过",
                body: decision === "approve" ? "您已完成实名认证，每月免费 AI 体验额度已自动提升。" : `实名认证未通过：${reason || "请核对证件照片后重新提交"}`,
                data: { verification_id: id, status: nextStatus },
              }),
            ],
          );
          return { replayed: false, item: updated };
        } catch (error) {
          throw mapTrustPgError(error);
        }
      });
    },

    async adminListCreatorCerts(statusFilter: string, limit: number) {
      return database.run(async tx => {
        if (managed) {
          return (await tx.query<{ items: unknown }>("select ido_trust.admin_list_creator_certs($1,$2) as items", [statusFilter, limit])).rows[0]?.items ?? [];
        }
        const where = statusFilter === "all" ? "" : "where c.status = $2";
        const params = statusFilter === "all" ? [limit] : [limit, statusFilter];
        return (await tx.query<Row>(
          `select c.id,c.user_id,coalesce(p.display_name,'') as display_name,c.status,c.display_title,c.bio,c.specialties,c.portfolio_note,
                  exists(select 1 from public.user_identity_verifications v where v.user_id=c.user_id and v.status='approved') as real_name_verified,
                  c.submitted_at,c.reviewed_at,c.reject_reason,c.version
           from public.creator_certifications c join public.profiles p on p.id=c.user_id ${where}
           order by c.submitted_at desc, c.id desc limit $1`,
          params,
        )).rows;
      });
    },

    async adminReviewCreatorCert(actorId: string, id: string, decision: "approve" | "reject", reason: string, expectedVersion: number, idempotencyKey: string) {
      const fp = createHash("sha256").update(JSON.stringify({ id, decision, reason, expectedVersion })).digest("hex");
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; item: unknown }>(
            "select * from ido_trust.admin_review_creator_cert($1::uuid,$2,$3,$4,$5::uuid,$6)",
            [id, decision, reason, expectedVersion, idempotencyKey, fp],
          )).rows[0];
          if (row?.outcome === "ok" || row?.outcome === "replay") return { replayed: row.outcome === "replay", item: row.item };
          if (row?.outcome === "missing") throw trustError("创作者认证申请不存在", 404, "CREATOR_CERT_NOT_FOUND");
          if (row?.outcome === "stale") throw trustError("创作者认证记录已变化，请刷新后重试", 409, "CREATOR_CERT_VERSION_CONFLICT");
          if (row?.outcome === "state") throw trustError("该创作者认证申请已审核完成", 409, "CREATOR_CERT_STATE_CONFLICT");
          if (row?.outcome === "real_name_required") throw trustError("该用户尚未通过实名认证，不能审批通过创作者认证", 409, "CREATOR_REAL_NAME_REQUIRED");
          if (row?.outcome === "conflict") throw trustError("同一幂等键已用于其他审核操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          throw trustError("创作者认证审核失败", 500, "CREATOR_CERT_REVIEW_FAILED");
        }
        const eventKey = `trust-creator-review:${actorId}:${idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
        const prior = (await tx.query<{ metadata: { fingerprint?: string; item?: unknown } }>("select metadata from public.platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
        if (prior) {
          if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键已用于其他审核操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          return { replayed: true, item: prior.metadata.item };
        }
        const rec = (await tx.query<Row>("select * from public.creator_certifications where id=$1::uuid for update", [id])).rows[0];
        if (!rec) throw trustError("创作者认证申请不存在", 404, "CREATOR_CERT_NOT_FOUND");
        if (Number(rec.version) !== expectedVersion) throw trustError("创作者认证记录已变化，请刷新后重试", 409, "CREATOR_CERT_VERSION_CONFLICT");
        if (rec.status !== "pending") throw trustError("该创作者认证申请已审核完成", 409, "CREATOR_CERT_STATE_CONFLICT");
        const nextStatus = decision === "approve" ? "approved" : "rejected";
        if (nextStatus === "approved") {
          const l2 = (await tx.query("select 1 from public.user_identity_verifications where user_id=$1::uuid and status='approved' limit 1", [rec.user_id])).rows[0];
          if (!l2) throw trustError("该用户尚未通过实名认证，不能审批通过创作者认证", 409, "CREATOR_REAL_NAME_REQUIRED");
        }
        const updated = (await tx.query<Row>(
          `update public.creator_certifications set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),reject_reason=case when $2='rejected' then $4 else null end,version=version+1,updated_at=now()
           where id=$1::uuid returning id,user_id,status,display_title,bio,specialties,portfolio_note,submitted_at,reviewed_at,reject_reason,version`,
          [id, nextStatus, actorId, reason],
        )).rows[0]!;
        await tx.query(
          `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
           values($1::uuid,'platform.trust.review',$2,'creator_certification',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
          [actorId, `trust.creator_cert.${decision}`, id, eventKey, reason || "个人创作者认证审核", JSON.stringify({ status: rec.status, version: rec.version }), JSON.stringify(updated), JSON.stringify({ fingerprint: fp, item: updated })],
        );
        await tx.query(
          `insert into public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
           values($1,'notification.trust.creator','creator_certification',$2::uuid,$3::uuid,$4::jsonb) on conflict(event_key) do nothing`,
          [
            `trust-creator-notice:${id}:${updated.version}`,
            id,
            updated.user_id,
            JSON.stringify({
              type: "account",
              title: decision === "approve" ? "个人创作者认证已通过" : "个人创作者认证未通过",
              body: decision === "approve" ? "恭喜成为平台认证创作者，认证徽章已在个人主页展示。" : `创作者认证未通过：${reason || "请完善个人简介与代表作说明后重试"}`,
              data: { certification_id: id, status: nextStatus },
            }),
          ],
        );
        return { replayed: false, item: updated };
      });
    },

    async adminReadFile(actorId: string, fileId: string, kind: "identity" | "license"): Promise<TrustPrivateFileRecord | null> {
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<Row>("select * from ido_trust.admin_read_file($1::uuid)", [fileId])).rows[0];
          if (!row) return null;
          return {
            id: String(row.id),
            purpose: row.purpose as TrustPrivateFilePurpose,
            file_name: String(row.file_name),
            content_type: String(row.content_type),
            byte_length: Number(row.byte_length),
            sha256: String(row.sha256),
            bytes: row.bytes instanceof Uint8Array ? row.bytes : Buffer.from(row.bytes as ArrayBuffer),
          };
        }
        const row = (await tx.query<Row>(
          `select id,owner_id,purpose,file_name,content_type,byte_length,sha256,bytes from public.trust_private_files
           where id=$1::uuid and ${kind === "identity" ? "purpose in ('id_front','id_back')" : "purpose='business_license'"}`,
          [fileId],
        )).rows[0];
        if (!row) return null;
        if (kind === "identity") {
          const linked = (await tx.query<{ id: string }>(
            "select id from public.user_identity_verifications where front_file_id=$1::uuid or back_file_id=$1::uuid order by submitted_at desc limit 1",
            [fileId],
          )).rows[0];
          const viewKey = `trust-id-file-view:${actorId}:${fileId}:${createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest("hex").slice(0, 24)}`;
          await tx.query(
            `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
             values($1::uuid,'platform.trust.review','trust.identity_file.view','trust_private_file',$2,$3,'平台审核员主动查看实名证件原图','{}'::jsonb,'{}'::jsonb,$4::jsonb)`,
            [
              actorId,
              fileId,
              viewKey,
              JSON.stringify({
                file_id: fileId,
                owner_id: String(row.owner_id),
                purpose: String(row.purpose),
                sha256: String(row.sha256),
                verification_id: linked?.id ?? null,
                viewed_at: new Date().toISOString(),
              }),
            ],
          );
        }
        return {
          id: String(row.id),
          purpose: row.purpose as TrustPrivateFilePurpose,
          file_name: String(row.file_name),
          content_type: String(row.content_type),
          byte_length: Number(row.byte_length),
          sha256: String(row.sha256),
          bytes: row.bytes instanceof Uint8Array ? row.bytes : Buffer.from(row.bytes as ArrayBuffer),
        };
      });
    },

    async cleanupOrphanFiles(olderThanHours = 24): Promise<number> {
      return cleanupOrphanTrustFiles(database, olderThanHours, managed);
    },

    async adminGetUserTrust(userId: string) {
      return database.run(async tx => {
        if (managed) {
          return (await tx.query<{ info: unknown }>("select ido_trust.admin_user_trust($1::uuid) as info", [userId])).rows[0]?.info;
        }
        if (!(await trustGovernanceSchemaAvailable(tx))) {
          return {
            user_id: userId,
            identity: { level: "L1", status: "unverified" },
            creator: { status: "none" },
            risk_controls: { restrict_review_direct: false, restrict_fast_refund: false, restrict_checkout: false, risk_note: "", version: 1, updated_at: null },
            risk_metrics: { after_sales_30d: 0, paid_orders_30d: 0, refund_rate_30d: 0, cancels_24h: 0, pending_payment_orders: 0 },
          };
        }
        const idRow = (await tx.query<Row>("select * from public.user_identity_verifications where user_id=$1::uuid order by case status when 'approved' then 0 when 'pending' then 1 else 2 end, submitted_at desc limit 1", [userId])).rows[0];
        const crRow = (await tx.query<Row>("select * from public.creator_certifications where user_id=$1::uuid order by case status when 'approved' then 0 when 'pending' then 1 else 2 end, submitted_at desc limit 1", [userId])).rows[0];
        const rcRow = (await tx.query<Row>("select * from public.user_risk_controls where user_id=$1::uuid", [userId])).rows[0];
        const m = (await tx.query<{ as_30d: number; ord_30d: number; cancels_24h: number; pending_orders: number }>(
          `select
            (select count(*)::integer from public.after_sale_requests where user_id=$1::uuid and created_at >= now() - interval '30 days' and status <> 'withdrawn') as as_30d,
            (select count(*)::integer from public.orders where user_id=$1::uuid and created_at >= now() - interval '30 days' and payment_status in ('paid','refunding','refunded')) as ord_30d,
            (select count(*)::integer from public.orders where user_id=$1::uuid and status='cancelled' and coalesce(cancelled_at, updated_at) >= now() - interval '24 hours') as cancels_24h,
            (select count(*)::integer from public.orders where user_id=$1::uuid and status='pending_payment') as pending_orders`,
          [userId],
        )).rows[0];
        const as30 = Number(m?.as_30d ?? 0);
        const ord30 = Number(m?.ord_30d ?? 0);
        return {
          user_id: userId,
          identity: idRow
            ? {
                id: String(idRow.id),
                level: idRow.status === "approved" ? "L2" : "L1",
                status: String(idRow.status),
                masked_real_name: String(idRow.masked_real_name),
                masked_id_number: String(idRow.masked_id_number),
                front_file_id: idRow.front_file_id ? String(idRow.front_file_id) : null,
                back_file_id: idRow.back_file_id ? String(idRow.back_file_id) : null,
                submitted_at: nullableIso(idRow.submitted_at),
                reviewed_at: nullableIso(idRow.reviewed_at),
                reject_reason: idRow.reject_reason ? String(idRow.reject_reason) : null,
                version: Number(idRow.version),
              }
            : { level: "L1", status: "unverified" },
          creator: crRow
            ? {
                id: String(crRow.id),
                status: String(crRow.status),
                display_title: String(crRow.display_title),
                specialties: Array.isArray(crRow.specialties) ? crRow.specialties.map(String) : [],
                submitted_at: nullableIso(crRow.submitted_at),
                reviewed_at: nullableIso(crRow.reviewed_at),
                version: Number(crRow.version),
              }
            : { status: "none" },
          risk_controls: {
            restrict_review_direct: Boolean(rcRow?.restrict_review_direct),
            restrict_fast_refund: Boolean(rcRow?.restrict_fast_refund),
            restrict_checkout: Boolean(rcRow?.restrict_checkout),
            risk_note: String(rcRow?.risk_note ?? ""),
            version: Number(rcRow?.version ?? 1),
            updated_at: nullableIso(rcRow?.updated_at),
          },
          risk_metrics: {
            after_sales_30d: as30,
            paid_orders_30d: ord30,
            refund_rate_30d: ord30 > 0 ? Math.round((as30 / ord30) * 1000) / 10 : 0,
            cancels_24h: Number(m?.cancels_24h ?? 0),
            pending_payment_orders: Number(m?.pending_orders ?? 0),
          },
        };
      });
    },

    async adminSetUserRiskControls(actorId: string, userId: string, input: UserRiskControlInput) {
      const fp = createHash("sha256").update(JSON.stringify({ userId, ...input })).digest("hex");
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; snapshot: unknown }>(
            "select * from ido_trust.admin_set_user_risk_controls($1::uuid,$2,$3,$4,$5,$6,$7,$8::uuid,$9)",
            [userId, input.restrict_review_direct, input.restrict_fast_refund, input.restrict_checkout, input.risk_note, input.expected_version, input.reason, input.idempotency_key, fp],
          )).rows[0];
          if (row?.outcome === "ok" || row?.outcome === "replay") return { replayed: row.outcome === "replay", risk_controls: row.snapshot };
          if (row?.outcome === "missing") throw trustError("用户不存在", 404, "USER_NOT_FOUND");
          if (row?.outcome === "stale") throw trustError("风控配置已变化，请刷新后再保存", 409, "USER_RISK_CONTROL_VERSION_CONFLICT");
          if (row?.outcome === "conflict") throw trustError("同一幂等键已用于其他风控操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          throw trustError("风控配置保存失败", 500, "USER_RISK_CONTROL_FAILED");
        }
        const eventKey = `trust-user-risk:${actorId}:${input.idempotency_key}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
        const prior = (await tx.query<{ metadata: { fingerprint?: string; snapshot?: unknown } }>("select metadata from public.platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
        if (prior) {
          if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键已用于其他风控操作", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          return { replayed: true, risk_controls: prior.metadata.snapshot };
        }
        const userOk = (await tx.query("select 1 from public.profiles where id=$1::uuid and account_domain='consumer'", [userId])).rows[0];
        if (!userOk) throw trustError("用户不存在", 404, "USER_NOT_FOUND");
        await tx.query("insert into public.user_risk_controls(user_id) values($1::uuid) on conflict(user_id) do nothing", [userId]);
        const oldRow = (await tx.query<Row>("select * from public.user_risk_controls where user_id=$1::uuid for update", [userId])).rows[0]!;
        if (Number(oldRow.version) !== input.expected_version) throw trustError("风控配置已变化，请刷新后再保存", 409, "USER_RISK_CONTROL_VERSION_CONFLICT");
        const updated = (await tx.query<Row>(
          `update public.user_risk_controls set restrict_review_direct=$2,restrict_fast_refund=$3,restrict_checkout=$4,risk_note=$5,version=version+1,updated_by=$6::uuid,updated_at=now()
           where user_id=$1::uuid returning restrict_review_direct,restrict_fast_refund,restrict_checkout,risk_note,version,updated_at`,
          [userId, input.restrict_review_direct, input.restrict_fast_refund, input.restrict_checkout, input.risk_note, actorId],
        )).rows[0]!;
        await tx.query(
          `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
           values($1::uuid,'platform.trust.review','trust.user_risk.update','user_risk_control',$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb)`,
          [actorId, userId, eventKey, input.reason, JSON.stringify(oldRow), JSON.stringify(updated), JSON.stringify({ fingerprint: fp, snapshot: updated })],
        );
        return { replayed: false, risk_controls: updated };
      });
    },

    async adminListStoreRenewals(storeId: string) {
      return database.run(async tx => {
        if (managed) {
          return (await tx.query<{ items: unknown }>("select ido_trust.admin_list_store_renewals($1::uuid) as items", [storeId])).rows[0]?.items ?? [];
        }
        if (!(await trustGovernanceSchemaAvailable(tx))) return [];
        return (await tx.query<Row>(
          "select id,store_id,entity_type,entity_name,credit_code,legal_rep_name,license_file_id,requested_expires_at,note,status,reviewed_at,review_reason,created_at,updated_at from public.store_qualification_renewals where store_id=$1::uuid order by created_at desc",
          [storeId],
        )).rows;
      });
    },

    async adminReviewStoreRenewal(actorId: string, storeId: string, renewalId: string, decision: "approve" | "reject", reason: string, idempotencyKey: string) {
      const fp = createHash("sha256").update(JSON.stringify({ storeId, renewalId, decision, reason })).digest("hex");
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; item: unknown }>(
            "select * from ido_trust.admin_review_store_renewal($1::uuid,$2::uuid,$3,$4,$5::uuid,$6)",
            [storeId, renewalId, decision, reason, idempotencyKey, fp],
          )).rows[0];
          if (row?.outcome === "ok" || row?.outcome === "replay") return { replayed: row.outcome === "replay", item: row.item };
          if (row?.outcome === "missing") throw trustError("资质续期申请不存在", 404, "STORE_RENEWAL_NOT_FOUND");
          if (row?.outcome === "state") throw trustError("该资质续期申请已处理", 409, "STORE_RENEWAL_STATE_CONFLICT");
          if (row?.outcome === "expired") throw trustError("该续期申请的新有效期已过期，无法审批通过，请驳回并让商家重新提交", 409, "STORE_RENEWAL_EXPIRED");
          if (row?.outcome === "conflict") throw trustError("同一幂等键已用于其他续期审核", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          throw trustError("店铺资质续期审核失败", 500, "STORE_RENEWAL_REVIEW_FAILED");
        }
        const auditKey = `store-renewal-audit:${actorId}:${idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [auditKey]);
        const prior = (await tx.query<{ metadata: { fingerprint?: string; item?: unknown } }>("select metadata from public.platform_admin_audit_events where source_event_key=$1", [auditKey])).rows[0];
        if (prior) {
          if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键已用于其他续期审核", 409, "TRUST_IDEMPOTENCY_CONFLICT");
          return { replayed: true, item: prior.metadata.item };
        }
        const rec = (await tx.query<Row>("select * from public.store_qualification_renewals where id=$1::uuid and store_id=$2::uuid for update", [renewalId, storeId])).rows[0];
        if (!rec) throw trustError("资质续期申请不存在", 404, "STORE_RENEWAL_NOT_FOUND");
        if (rec.status !== "pending") throw trustError("该资质续期申请已处理", 409, "STORE_RENEWAL_STATE_CONFLICT");
        if (decision === "approve") {
          if (!rec.requested_expires_at || new Date(String(rec.requested_expires_at)).getTime() <= Date.now()) {
            throw trustError("该续期申请的新有效期已过期，无法审批通过，请驳回并让商家重新提交", 409, "STORE_RENEWAL_EXPIRED");
          }
          const beforeStore = (await tx.query<Row>("select * from public.stores where id=$1::uuid for update", [storeId])).rows[0];
          if (!beforeStore) throw trustError("店铺不存在", 404, "STORE_NOT_FOUND");
          if (rec.license_file_id) {
            await tx.query(
              "update public.trust_private_files set store_id=$2::uuid where id=$1::uuid and purpose='business_license' and store_id is null",
              [rec.license_file_id, storeId],
            );
          }
          const afterStore = (await tx.query<Row>(
            `update public.stores set qualification_type='营业执照',qualification_number=$2,qualification_expires_at=$3::timestamptz,qualification_verified_at=now(),qualification_updated_by=$4::uuid,
              application=coalesce(application,'{}'::jsonb)||jsonb_build_object('entity_type',$5::text,'entity_name',$6::text,'credit_code',$2::text,'legal_rep_name',$7::text)||case when $8::uuid is not null then jsonb_build_object('license_file_id',$8::uuid) else '{}'::jsonb end,
              updated_at=now() where id=$1::uuid returning *`,
            [storeId, rec.credit_code, rec.requested_expires_at, actorId, rec.entity_type, rec.entity_name, rec.legal_rep_name, rec.license_file_id],
          )).rows[0]!;
          const govEventKey = `store-qualification-renewal:${actorId}:${idempotencyKey}`;
          const metaJson = {
            before: { type: beforeStore.qualification_type, number: beforeStore.qualification_number, expires_at: nullableIso(beforeStore.qualification_expires_at) },
            after: { type: "营业执照", number: rec.credit_code, expires_at: iso(rec.requested_expires_at) },
            renewal_id: renewalId,
          };
          const govEvent = (await tx.query<Row>(
            `insert into public.store_governance_events(store_id,actor_id,action,from_status,to_status,reason,source_event_key,request_fingerprint,metadata)
             values($1::uuid,$2::uuid,'qualification_update',$3,$4,$5,$6,$7,$8::jsonb) returning *`,
            [storeId, actorId, beforeStore.status, afterStore.status, reason || "采纳店铺自助提交的资质续期材料", govEventKey, fp, JSON.stringify(metaJson)],
          )).rows[0]!;
          await tx.query(
            `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
             values($1::uuid,'platform.merchant.govern','merchant_store.qualification_update','merchant_store',$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)`,
            [
              actorId,
              storeId,
              `merchant-store-audit:${govEvent.id}`,
              reason || "采纳店铺资质续期",
              JSON.stringify({ store_status: beforeStore.status }),
              JSON.stringify({ store_status: afterStore.status }),
              JSON.stringify({ request_fingerprint: fp, store_governance_event_id: govEvent.id, idempotency_key: idempotencyKey, qualification_type: "营业执照", qualification_expires_at: iso(rec.requested_expires_at), renewal_id: renewalId }),
              govEvent.created_at,
            ],
          );
        }
        const updated = (await tx.query<Row>(
          `update public.store_qualification_renewals set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),review_reason=$4,updated_at=now()
           where id=$1::uuid returning id,store_id,entity_type,entity_name,credit_code,legal_rep_name,license_file_id,requested_expires_at,note,status,reviewed_at,review_reason,created_at,updated_at`,
          [renewalId, decision === "approve" ? "approved" : "rejected", actorId, reason || (decision === "approve" ? "审核通过并更新店铺资质" : "请补充清晰营业执照后重新提交")],
        )).rows[0]!;
        await tx.query(
          `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
           values($1::uuid,'platform.merchant.govern',$2,'store_qualification_renewal',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
          [actorId, `store_renewal.${decision}`, renewalId, auditKey, reason || "店铺资质续期审核", JSON.stringify({ status: rec.status }), JSON.stringify(updated), JSON.stringify({ fingerprint: fp, item: updated })],
        );
        return { replayed: false, item: updated };
      });
    },
  };
}

/**
 * Remove expired orphan private credential images that were never bound to any
 * real-name verification, store qualification renewal, or active store application.
 * Approved/pending verification files and immutable audit summaries remain untouched.
 */
export async function cleanupOrphanTrustFiles(database: Database, olderThanHours = 24, restricted = process.env.MANAGEMENT_STORE_RUNTIME === "restricted-v1"): Promise<number> {
  const safeHours = Math.max(0, Math.min(24 * 365, Math.floor(olderThanHours)));
  return database.run(async tx => {
    if (restricted) {
      const hasFn = (await tx.query<{ ok: boolean }>(
        "select to_regprocedure('ido_trust.cleanup_orphan_files(integer)') is not null as ok",
      )).rows[0]?.ok === true;
      if (hasFn) {
        const row = (await tx.query<{ removed: number }>("select ido_trust.cleanup_orphan_files($1::integer) as removed", [safeHours])).rows[0];
        return Number(row?.removed ?? 0);
      }
    }
    if (!(await trustGovernanceSchemaAvailable(tx))) return 0;
    const res = await tx.query(
      `delete from public.trust_private_files f
       where f.created_at <= now() - make_interval(hours => $1::integer)
         and not exists (select 1 from public.user_identity_verifications v where v.front_file_id = f.id or v.back_file_id = f.id)
         and not exists (select 1 from public.store_qualification_renewals r where r.license_file_id = f.id)
         and not exists (select 1 from public.stores s where s.application->>'license_file_id' = f.id::text)`,
      [safeHours],
    );
    return Number(res.rowCount ?? 0);
  });
}
