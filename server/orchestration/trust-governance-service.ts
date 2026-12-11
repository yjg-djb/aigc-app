import type { IdentityPrincipal } from "../context/account.ts";
import type { PlatformGovernanceRepository } from "../context/platform-governance.ts";
import {
  assertTrustConsentHeader,
  computeChineseIdHashBundle,
  normalizeCreatorCertificationInput,
  normalizeStoreRenewalInput,
  normalizeTrustAiQuotaAlertHandleInput,
  normalizeTrustAiQuotaUpdate,
  normalizeUserRiskControlInput,
  requireTrustUuid,
  resolveIdentityVerificationProvider,
  resolveTrustIdHashConfig,
  trustError,
  validateChineseIdNumber,
  validateChineseRealName,
  validateTrustPrivateFilePurpose,
  validateTrustPrivateImage,
  type IdentityVerificationProvider,
  type TrustGovernanceRepository,
} from "../context/trust-governance.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw trustError("请求内容格式无效", 400, "TRUST_INPUT_INVALID");
  }
  return value as Record<string, unknown>;
}

function assertConsumer(principal: IdentityPrincipal): void {
  if (principal.accountDomain !== "consumer" && principal.role !== "consumer") {
    throw trustError("请使用消费者账号访问此功能", 403, "CONSUMER_ACCOUNT_REQUIRED");
  }
}

function assertStore(principal: IdentityPrincipal): void {
  if (principal.accountDomain !== "store" && principal.role !== "merchant") {
    throw trustError("请使用店铺管理账号访问此功能", 403, "STORE_ACCOUNT_REQUIRED");
  }
}

export function createTrustGovernanceService(
  repository: TrustGovernanceRepository,
  platform?: PlatformGovernanceRepository,
  provider: IdentityVerificationProvider = resolveIdentityVerificationProvider(),
) {
  const authorizer = platform ? createPlatformAuthorizer(platform) : null;
  async function requireAdmin(principal: IdentityPrincipal, permission: "platform.ai.read" | "platform.ai.manage" | "platform.trust.read" | "platform.trust.review" | "platform.merchant.read" | "platform.merchant.govern") {
    if (!authorizer) throw trustError("平台权限服务不可用", 503, "TRUST_AUTHORIZER_UNAVAILABLE");
    await authorizer.authorize(principal, permission);
  }

  return {
    async getPublicStoreCompliance(storeIdRaw: string) {
      const storeId = requireTrustUuid(storeIdRaw, "店铺标识");
      const info = await repository.getPublicStoreCompliance(storeId);
      if (!info) throw trustError("店铺不存在或暂未营业", 404, "STORE_NOT_FOUND");
      return info;
    },

    async getPublicCreatorBadge(userIdRaw: string) {
      return repository.getPublicCreatorBadge(requireTrustUuid(userIdRaw, "创作者标识"));
    },

    async getConsumerTrust(principal: IdentityPrincipal) {
      assertConsumer(principal);
      return repository.getConsumerSnapshot(principal);
    },

    assertRealNameUploadConfigured() {
      resolveTrustIdHashConfig();
    },

    async uploadConsumerIdFile(
      principal: IdentityPrincipal,
      purposeRaw: unknown,
      fileName: unknown,
      contentType: unknown,
      bytes: Uint8Array,
      idempotencyKeyRaw: unknown,
      consentHeaderRaw?: unknown,
    ) {
      assertConsumer(principal);
      assertTrustConsentHeader(consentHeaderRaw);
      // Fail closed BEFORE accepting or storing any raw personal ID photo if HMAC key is missing/invalid.
      resolveTrustIdHashConfig();
      const purpose = validateTrustPrivateFilePurpose(purposeRaw);
      if (purpose !== "id_front" && purpose !== "id_back") {
        throw trustError("实名证件上传仅支持身份证人像面或国徽面", 400, "TRUST_FILE_PURPOSE_INVALID");
      }
      const key = requireTrustUuid(Array.isArray(idempotencyKeyRaw) ? idempotencyKeyRaw[0] : idempotencyKeyRaw, "幂等键");
      const image = validateTrustPrivateImage(fileName, contentType, bytes);
      return repository.uploadConsumerFile(principal, purpose, image, key, true);
    },

    async readConsumerIdFile(principal: IdentityPrincipal, fileIdRaw: string) {
      assertConsumer(principal);
      const file = await repository.readConsumerFile(principal, requireTrustUuid(fileIdRaw, "证件文件"));
      if (!file) throw trustError("证件文件不存在或无权查看", 404, "TRUST_FILE_NOT_FOUND");
      return file;
    },

    async submitRealName(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertConsumer(principal);
      const body = objectBody(bodyRaw);
      if (body.consent_accepted !== true) {
        throw trustError("请先阅读并同意实名认证隐私保护协议", 400, "REAL_NAME_CONSENT_REQUIRED");
      }
      const realName = validateChineseRealName(body.real_name);
      const idNum = validateChineseIdNumber(body.id_number);
      const frontFileId = body.front_file_id ? requireTrustUuid(body.front_file_id, "身份证正面照") : null;
      const backFileId = body.back_file_id ? requireTrustUuid(body.back_file_id, "身份证反面照") : null;
      const hashBundle = computeChineseIdHashBundle(idNum.normalized);
      const outcome = await provider.verify({
        userId: principal.accountId,
        realName: realName.normalized,
        idNumber: idNum.normalized,
      });
      if ((provider.mode === "manual_review" || outcome.provider === "manual_review") && (!frontFileId || !backFileId)) {
        throw trustError("人工实名核验须同时上传本人身份证人像面与国徽面照片", 400, "REAL_NAME_EVIDENCE_REQUIRED");
      }
      return repository.submitRealName(principal, {
        maskedRealName: realName.masked,
        maskedIdNumber: idNum.masked,
        idNumberHash: hashBundle.currentHash,
        idHashKeyVersion: hashBundle.keyVersion,
        compatIdHashes: hashBundle.candidateHashes,
        frontFileId,
        backFileId,
        provider: outcome.provider,
        decision: outcome.decision,
        providerRef: outcome.providerRef,
        rejectReason: outcome.reason,
      });
    },

    async supplementRealNameEvidence(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertConsumer(principal);
      const body = objectBody(bodyRaw);
      if (body.consent_accepted !== true) {
        throw trustError("请先阅读并同意实名认证隐私保护协议", 400, "REAL_NAME_CONSENT_REQUIRED");
      }
      if (!body.front_file_id || !body.back_file_id) {
        throw trustError("补件须同时提供本人身份证人像面与国徽面照片", 400, "REAL_NAME_EVIDENCE_REQUIRED");
      }
      const frontFileId = requireTrustUuid(body.front_file_id, "身份证正面照");
      const backFileId = requireTrustUuid(body.back_file_id, "身份证反面照");
      return repository.supplementRealNameEvidence(principal, frontFileId, backFileId);
    },

    async submitCreatorCertification(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertConsumer(principal);
      const input = normalizeCreatorCertificationInput(bodyRaw);
      return repository.submitCreatorCertification(principal, input);
    },

    async uploadStoreLicense(
      principal: IdentityPrincipal,
      fileName: unknown,
      contentType: unknown,
      bytes: Uint8Array,
      idempotencyKeyRaw: unknown,
    ) {
      assertStore(principal);
      const key = requireTrustUuid(Array.isArray(idempotencyKeyRaw) ? idempotencyKeyRaw[0] : idempotencyKeyRaw, "幂等键");
      const image = validateTrustPrivateImage(fileName, contentType, bytes);
      return repository.uploadStoreLicense(principal, image, key);
    },

    async readStoreLicense(principal: IdentityPrincipal, fileIdRaw: string) {
      assertStore(principal);
      const file = await repository.readStoreLicense(principal, requireTrustUuid(fileIdRaw, "营业执照文件"));
      if (!file) throw trustError("营业执照文件不存在或无权查看", 404, "TRUST_FILE_NOT_FOUND");
      return file;
    },

    async listStoreRenewals(principal: IdentityPrincipal) {
      assertStore(principal);
      return { items: await repository.listStoreRenewals(principal) };
    },

    async submitStoreRenewal(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertStore(principal);
      const input = normalizeStoreRenewalInput(bodyRaw);
      const item = await repository.submitStoreRenewal(principal, input);
      return { item };
    },

    async adminGetAiQuota(principal: IdentityPrincipal) {
      await requireAdmin(principal, "platform.ai.read");
      return { settings: await repository.adminGetAiQuota() };
    },

    async adminUpdateAiQuota(principal: IdentityPrincipal, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.ai.manage");
      const input = normalizeTrustAiQuotaUpdate(bodyRaw, headerKey);
      return repository.adminUpdateAiQuota(principal.accountId, input);
    },

    async adminListAiQuotaAlerts(principal: IdentityPrincipal, kindRaw: string | null, statusRaw: string | null, limitRaw: string | null) {
      await requireAdmin(principal, "platform.ai.read");
      const kind = kindRaw === "zero_order_risk" || kindRaw === "buyer_quota_boost" ? kindRaw : "all";
      const status = statusRaw === "open" || statusRaw === "handled" || statusRaw === "dismissed" ? statusRaw : "all";
      const limit = Math.max(1, Math.min(100, Number(limitRaw ?? 50) || 50));
      if (!repository.adminListAiQuotaAlerts) {
        return { items: [], counts: { open_buyer_boost: 0, open_zero_order_risk: 0, open_total: 0 } };
      }
      return repository.adminListAiQuotaAlerts({ kind, status, limit });
    },

    async adminHandleAiQuotaAlert(principal: IdentityPrincipal, alertIdRaw: string, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.ai.manage");
      if (!repository.adminHandleAiQuotaAlert) {
        throw trustError("AI 额度提醒处置服务暂不可用", 503, "TRUST_ALERT_SERVICE_UNAVAILABLE");
      }
      const alertId = requireTrustUuid(alertIdRaw, "额度提醒记录");
      const input = normalizeTrustAiQuotaAlertHandleInput(bodyRaw, headerKey);
      return repository.adminHandleAiQuotaAlert(principal.accountId, alertId, input);
    },

    async adminListRealName(principal: IdentityPrincipal, statusRaw: string | null, limitRaw: string | null) {
      await requireAdmin(principal, "platform.trust.read");
      const status = ["pending", "approved", "rejected", "all"].includes(String(statusRaw ?? "pending")) ? String(statusRaw ?? "pending") : "pending";
      const limit = Math.max(1, Math.min(100, Number(limitRaw ?? 50) || 50));
      return { items: await repository.adminListRealName(status, limit) };
    },

    async adminReviewRealName(principal: IdentityPrincipal, idRaw: string, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.trust.review");
      const id = requireTrustUuid(idRaw, "实名认证记录");
      const body = objectBody(bodyRaw);
      const decision = String(body.decision ?? "");
      if (decision !== "approve" && decision !== "reject") throw trustError("审核决定无效", 400, "TRUST_DECISION_INVALID");
      const reason = String(body.reason ?? "").normalize("NFKC").trim();
      if (decision === "reject" && (reason.length < 4 || reason.length > 500)) {
        throw trustError("驳回实名认证须填写至少 4 字原因", 400, "TRUST_REASON_INVALID");
      }
      const expectedVersion = Number(body.expected_version);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw trustError("记录版本号无效", 400, "REAL_NAME_VERSION_INVALID");
      const key = requireTrustUuid(body.idempotency_key ?? (Array.isArray(headerKey) ? headerKey[0] : headerKey), "幂等键");
      return repository.adminReviewRealName(principal.accountId, id, decision, reason, expectedVersion, key);
    },

    async adminListCreatorCerts(principal: IdentityPrincipal, statusRaw: string | null, limitRaw: string | null) {
      await requireAdmin(principal, "platform.trust.read");
      const status = ["pending", "approved", "rejected", "all"].includes(String(statusRaw ?? "pending")) ? String(statusRaw ?? "pending") : "pending";
      const limit = Math.max(1, Math.min(100, Number(limitRaw ?? 50) || 50));
      return { items: await repository.adminListCreatorCerts(status, limit) };
    },

    async adminReviewCreatorCert(principal: IdentityPrincipal, idRaw: string, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.trust.review");
      const id = requireTrustUuid(idRaw, "创作者认证记录");
      const body = objectBody(bodyRaw);
      const decision = String(body.decision ?? "");
      if (decision !== "approve" && decision !== "reject") throw trustError("审核决定无效", 400, "TRUST_DECISION_INVALID");
      const reason = String(body.reason ?? "").normalize("NFKC").trim();
      if (decision === "reject" && (reason.length < 4 || reason.length > 500)) {
        throw trustError("驳回创作者认证须填写至少 4 字原因", 400, "TRUST_REASON_INVALID");
      }
      const expectedVersion = Number(body.expected_version);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw trustError("记录版本号无效", 400, "CREATOR_CERT_VERSION_INVALID");
      const key = requireTrustUuid(body.idempotency_key ?? (Array.isArray(headerKey) ? headerKey[0] : headerKey), "幂等键");
      return repository.adminReviewCreatorCert(principal.accountId, id, decision, reason, expectedVersion, key);
    },

    async adminReadFile(principal: IdentityPrincipal, fileIdRaw: string, kind: "identity" | "license") {
      await requireAdmin(principal, kind === "identity" ? "platform.trust.review" : "platform.merchant.read");
      const file = await repository.adminReadFile(principal.accountId, requireTrustUuid(fileIdRaw, "证件文件"), kind);
      if (!file) throw trustError("证件文件不存在或无权查看", 404, "TRUST_FILE_NOT_FOUND");
      return file;
    },

    async adminCleanupOrphanFiles(principal: IdentityPrincipal, bodyRaw: unknown) {
      await requireAdmin(principal, "platform.trust.review");
      if (!repository.cleanupOrphanFiles) {
        throw trustError("孤立证件附件清理服务暂不可用", 503, "TRUST_CLEANUP_UNAVAILABLE");
      }
      const body = bodyRaw && typeof bodyRaw === "object" && !Array.isArray(bodyRaw) ? (bodyRaw as Record<string, unknown>) : {};
      const rawHours = body.older_than_hours ?? body.olderThanHours ?? 24;
      const parsed = Number(rawHours);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 24 * 365) {
        throw trustError("清理保留小时数无效（限 0 至 8760 小时）", 400, "TRUST_CLEANUP_HOURS_INVALID");
      }
      const olderThanHours = Math.floor(parsed);
      const removedCount = await repository.cleanupOrphanFiles(olderThanHours);
      return { removed_count: removedCount, older_than_hours: olderThanHours };
    },

    async adminGetUserTrust(principal: IdentityPrincipal, userIdRaw: string) {
      await requireAdmin(principal, "platform.trust.read");
      return repository.adminGetUserTrust(requireTrustUuid(userIdRaw, "用户标识"));
    },

    async adminSetUserRiskControls(principal: IdentityPrincipal, userIdRaw: string, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.trust.review");
      const userId = requireTrustUuid(userIdRaw, "用户标识");
      const input = normalizeUserRiskControlInput(bodyRaw, headerKey);
      return repository.adminSetUserRiskControls(principal.accountId, userId, input);
    },

    async adminListStoreRenewals(principal: IdentityPrincipal, storeIdRaw: string) {
      await requireAdmin(principal, "platform.merchant.read");
      return { items: await repository.adminListStoreRenewals(requireTrustUuid(storeIdRaw, "店铺标识")) };
    },

    async adminReviewStoreRenewal(principal: IdentityPrincipal, storeIdRaw: string, renewalIdRaw: string, bodyRaw: unknown, headerKey: unknown) {
      await requireAdmin(principal, "platform.merchant.govern");
      const storeId = requireTrustUuid(storeIdRaw, "店铺标识");
      const renewalId = requireTrustUuid(renewalIdRaw, "续期记录");
      const body = objectBody(bodyRaw);
      const decision = String(body.decision ?? "");
      if (decision !== "approve" && decision !== "reject") throw trustError("审核决定无效", 400, "TRUST_DECISION_INVALID");
      const reason = String(body.reason ?? "").normalize("NFKC").trim();
      if (decision === "reject" && (reason.length < 4 || reason.length > 500)) {
        throw trustError("驳回续期须填写至少 4 字原因", 400, "TRUST_REASON_INVALID");
      }
      const key = requireTrustUuid(body.idempotency_key ?? (Array.isArray(headerKey) ? headerKey[0] : headerKey), "幂等键");
      return repository.adminReviewStoreRenewal(principal.accountId, storeId, renewalId, decision, reason, key);
    },
  };
}

export type TrustGovernanceService = ReturnType<typeof createTrustGovernanceService>;
