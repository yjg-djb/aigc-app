import type { IncomingMessage, ServerResponse } from "node:http";

interface Principal {
  readonly accountId: string;
  readonly subject: string;
  readonly issuer: string;
  readonly email: string | null;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: "consumer" | "merchant" | "admin";
  readonly accountDomain?: "consumer" | "store" | "platform";
  readonly assuranceLevel: "aal1" | "aal2" | null;
  readonly authenticationMethods: readonly { readonly method: string; readonly timestamp: number }[];
}

interface BinaryImage {
  readonly content_type: string;
  readonly byte_length: number;
  readonly bytes?: Uint8Array;
}

interface TrustRouteService {
  getPublicStoreCompliance(storeIdRaw: string): Promise<unknown>;
  getPublicCreatorBadge(userIdRaw: string): Promise<unknown>;
  getConsumerTrust(principal: Principal): Promise<unknown>;
  assertRealNameUploadConfigured?(): void;
  uploadConsumerIdFile(principal: Principal, purposeRaw: unknown, fileName: unknown, contentType: unknown, bytes: Uint8Array, idempotencyKeyRaw: unknown, consentHeaderRaw?: unknown): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
  readConsumerIdFile(principal: Principal, fileIdRaw: string): Promise<BinaryImage>;
  submitRealName(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  supplementRealNameEvidence?(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  submitCreatorCertification(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  uploadStoreLicense(principal: Principal, fileName: unknown, contentType: unknown, bytes: Uint8Array, idempotencyKeyRaw: unknown): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
  readStoreLicense(principal: Principal, fileIdRaw: string): Promise<BinaryImage>;
  listStoreRenewals(principal: Principal): Promise<unknown>;
  submitStoreRenewal(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  adminGetAiQuota(principal: Principal): Promise<unknown>;
  adminUpdateAiQuota(principal: Principal, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
  adminListAiQuotaAlerts?(principal: Principal, kindRaw: string | null, statusRaw: string | null, limitRaw: string | null): Promise<unknown>;
  adminHandleAiQuotaAlert?(principal: Principal, alertIdRaw: string, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
  adminListRealName(principal: Principal, statusRaw: string | null, limitRaw: string | null): Promise<unknown>;
  adminReviewRealName(principal: Principal, idRaw: string, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
  adminListCreatorCerts(principal: Principal, statusRaw: string | null, limitRaw: string | null): Promise<unknown>;
  adminReviewCreatorCert(principal: Principal, idRaw: string, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
  adminReadFile(principal: Principal, fileIdRaw: string, kind: "identity" | "license"): Promise<BinaryImage>;
  adminCleanupOrphanFiles?(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  adminGetUserTrust(principal: Principal, userIdRaw: string): Promise<unknown>;
  adminSetUserRiskControls(principal: Principal, userIdRaw: string, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
  adminListStoreRenewals(principal: Principal, storeIdRaw: string): Promise<unknown>;
  adminReviewStoreRenewal(principal: Principal, storeIdRaw: string, renewalIdRaw: string, bodyRaw: unknown, headerKey: unknown): Promise<unknown>;
}

function routeError(message: string, statusCode: number, code: string) {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}

interface Context {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface Dependencies {
  readonly service: TrustRouteService;
  authenticate(req: IncomingMessage): Promise<Principal>;
  readJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

async function readBinaryImage(req: IncomingMessage, maxBytes = 8 * 1024 * 1024): Promise<Buffer> {
  const declared = String(req.headers["content-length"] ?? "");
  if (!/^\d+$/u.test(declared) || Number(declared) < 16 || Number(declared) > maxBytes || req.headers["content-encoding"] || Array.isArray(req.headers["content-type"])) {
    throw routeError("证件图片上传请求头或大小无效（限 16B–8MB）", 413, "TRUST_FILE_UPLOAD_INVALID");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes || chunks.length >= 4096) throw routeError("证件图片超过 8 MB 限制", 413, "TRUST_FILE_UPLOAD_INVALID");
    chunks.push(buf);
  }
  if (total !== Number(declared)) throw routeError("图片上传内容不完整", 400, "TRUST_FILE_UPLOAD_INCOMPLETE");
  return Buffer.concat(chunks, total);
}

function decodeHeaderFileName(req: IncomingMessage, fallback: string): string {
  try {
    return decodeURIComponent(String(req.headers["x-file-name"] ?? fallback));
  } catch {
    throw routeError("图片文件名格式无效", 400, "TRUST_FILE_UPLOAD_INVALID");
  }
}

function sendPrivateImage(res: ServerResponse, file: { readonly content_type: string; readonly byte_length: number; readonly bytes?: Uint8Array }) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Content-Type", file.content_type);
  res.setHeader("Content-Length", String(file.byte_length));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.statusCode = 200;
  res.end(Buffer.from(file.bytes ?? []));
}

export function createTrustGovernanceRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
  return async ({ req, res, url }: Context): Promise<boolean> => {
    const path = url.pathname;
    const method = req.method ?? "";

    // Public zero-PII compliance & creator badge reads
    const pubStore = path.match(/^\/api\/public\/trust\/store\/([^/]+)$/u);
    if (pubStore && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.getPublicStoreCompliance(decodeURIComponent(pubStore[1] || "")));
      return true;
    }
    const pubCreator = path.match(/^\/api\/public\/trust\/creator\/([^/]+)$/u);
    if (pubCreator && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.getPublicCreatorBadge(decodeURIComponent(pubCreator[1] || "")));
      return true;
    }

    // Consumer real-name & creator certification routes
    if (path === "/api/account/trust" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.getConsumerTrust(await authenticate(req)));
      return true;
    }
    if (path === "/api/account/real-name/files" && method === "POST") {
      const principal = await authenticate(req);
      const consentHeader = req.headers["x-trust-consent"];
      if (String(Array.isArray(consentHeader) ? consentHeader[0] : consentHeader ?? "").trim().toLowerCase() !== "accepted") {
        throw routeError("请先阅读并勾选同意实名认证隐私保护协议后再上传证件照片", 400, "REAL_NAME_CONSENT_REQUIRED");
      }
      // Check HMAC key availability BEFORE reading or storing raw personal ID photo bytes.
      service.assertRealNameUploadConfigured?.();
      const bytes = await readBinaryImage(req);
      const fileName = decodeHeaderFileName(req, "id-card.jpg");
      const purpose = req.headers["x-file-purpose"] ?? url.searchParams.get("purpose");
      const result = await service.uploadConsumerIdFile(principal, purpose, fileName, req.headers["content-type"] ?? "", bytes, req.headers["idempotency-key"], consentHeader);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.replayed ? 200 : 201, result.item);
      return true;
    }
    const consumerFile = path.match(/^\/api\/account\/real-name\/files\/([^/]+)\/content$/u);
    if (consumerFile && method === "GET") {
      const file = await service.readConsumerIdFile(await authenticate(req), decodeURIComponent(consumerFile[1] || ""));
      sendPrivateImage(res, file);
      return true;
    }
    if (path === "/api/account/real-name" && method === "POST") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.submitRealName(principal, await readJsonBody(req, 65536)));
      return true;
    }
    if (path === "/api/account/real-name/evidence" && method === "PATCH") {
      const principal = await authenticate(req);
      if (!service.supplementRealNameEvidence) {
        throw routeError("实名认证补件服务暂不可用", 503, "TRUST_SERVICE_UNAVAILABLE");
      }
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.supplementRealNameEvidence(principal, await readJsonBody(req, 65536)));
      return true;
    }
    if (path === "/api/account/creator-certification" && method === "POST") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.submitCreatorCertification(principal, await readJsonBody(req, 65536)));
      return true;
    }

    // Store license upload & qualification renewal routes
    if (path === "/api/merchant/qualification-files" && method === "POST") {
      const principal = await authenticate(req);
      const bytes = await readBinaryImage(req);
      const fileName = decodeHeaderFileName(req, "business-license.jpg");
      const result = await service.uploadStoreLicense(principal, fileName, req.headers["content-type"] ?? "", bytes, req.headers["idempotency-key"]);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.replayed ? 200 : 201, result.item);
      return true;
    }
    const storeFile = path.match(/^\/api\/merchant\/qualification-files\/([^/]+)\/content$/u);
    if (storeFile && method === "GET") {
      const file = await service.readStoreLicense(await authenticate(req), decodeURIComponent(storeFile[1] || ""));
      sendPrivateImage(res, file);
      return true;
    }
    if (path === "/api/merchant/store/qualification-renewals") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      if (method === "GET") {
        send(res, 200, await service.listStoreRenewals(principal));
        return true;
      }
      if (method === "POST") {
        send(res, 201, await service.submitStoreRenewal(principal, await readJsonBody(req, 65536)));
        return true;
      }
    }

    // Platform trust & governance routes
    if (path === "/api/admin/trust/ai-quota") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      if (method === "GET") {
        send(res, 200, await service.adminGetAiQuota(principal));
        return true;
      }
      if (method === "PATCH") {
        send(res, 200, await service.adminUpdateAiQuota(principal, await readJsonBody(req, 65536), req.headers["idempotency-key"]));
        return true;
      }
    }
    if (path === "/api/admin/trust/ai-quota-alerts" && method === "GET") {
      if (!service.adminListAiQuotaAlerts) {
        throw routeError("AI 额度提醒服务暂不可用", 503, "TRUST_ALERT_SERVICE_UNAVAILABLE");
      }
      res.setHeader("Cache-Control", "no-store");
      send(
        res,
        200,
        await service.adminListAiQuotaAlerts(
          await authenticate(req),
          url.searchParams.get("kind"),
          url.searchParams.get("status"),
          url.searchParams.get("limit"),
        ),
      );
      return true;
    }
    const aiAlertHandle = path.match(/^\/api\/admin\/trust\/ai-quota-alerts\/([^/]+)$/u);
    if (aiAlertHandle && method === "PATCH") {
      if (!service.adminHandleAiQuotaAlert) {
        throw routeError("AI 额度提醒处置服务暂不可用", 503, "TRUST_ALERT_SERVICE_UNAVAILABLE");
      }
      res.setHeader("Cache-Control", "no-store");
      send(
        res,
        200,
        await service.adminHandleAiQuotaAlert(
          await authenticate(req),
          decodeURIComponent(aiAlertHandle[1] || ""),
          await readJsonBody(req, 65536),
          req.headers["idempotency-key"],
        ),
      );
      return true;
    }
    if (path === "/api/admin/trust/real-name-verifications" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminListRealName(await authenticate(req), url.searchParams.get("status"), url.searchParams.get("limit")));
      return true;
    }
    const rnReview = path.match(/^\/api\/admin\/trust\/real-name-verifications\/([^/]+)$/u);
    if (rnReview && method === "PATCH") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminReviewRealName(await authenticate(req), decodeURIComponent(rnReview[1] || ""), await readJsonBody(req, 65536), req.headers["idempotency-key"]));
      return true;
    }
    if (path === "/api/admin/trust/creator-certifications" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminListCreatorCerts(await authenticate(req), url.searchParams.get("status"), url.searchParams.get("limit")));
      return true;
    }
    const crReview = path.match(/^\/api\/admin\/trust\/creator-certifications\/([^/]+)$/u);
    if (crReview && method === "PATCH") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminReviewCreatorCert(await authenticate(req), decodeURIComponent(crReview[1] || ""), await readJsonBody(req, 65536), req.headers["idempotency-key"]));
      return true;
    }
    const adminIdFile = path.match(/^\/api\/admin\/trust\/identity-files\/([^/]+)\/content$/u);
    if (adminIdFile && method === "GET") {
      sendPrivateImage(res, await service.adminReadFile(await authenticate(req), decodeURIComponent(adminIdFile[1] || ""), "identity"));
      return true;
    }
    const adminLicFile = path.match(/^\/api\/admin\/trust\/license-files\/([^/]+)\/content$/u);
    if (adminLicFile && method === "GET") {
      sendPrivateImage(res, await service.adminReadFile(await authenticate(req), decodeURIComponent(adminLicFile[1] || ""), "license"));
      return true;
    }
    if (path === "/api/admin/trust/orphan-files/cleanup" && method === "POST") {
      if (!service.adminCleanupOrphanFiles) {
        throw routeError("孤立证件附件清理服务暂不可用", 503, "TRUST_CLEANUP_UNAVAILABLE");
      }
      const principal = await authenticate(req);
      const body = Number(req.headers["content-length"] ?? 0) > 0 ? await readJsonBody(req, 8192) : {};
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminCleanupOrphanFiles(principal, body));
      return true;
    }
    const adminUserTrust = path.match(/^\/api\/admin\/trust\/users\/([^/]+)$/u);
    if (adminUserTrust && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminGetUserTrust(await authenticate(req), decodeURIComponent(adminUserTrust[1] || "")));
      return true;
    }
    const adminUserRisk = path.match(/^\/api\/admin\/trust\/users\/([^/]+)\/risk-controls$/u);
    if (adminUserRisk && method === "PATCH") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminSetUserRiskControls(await authenticate(req), decodeURIComponent(adminUserRisk[1] || ""), await readJsonBody(req, 65536), req.headers["idempotency-key"]));
      return true;
    }
    const adminStoreRenewals = path.match(/^\/api\/admin\/store-applications\/([^/]+)\/qualification-renewals$/u);
    if (adminStoreRenewals && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminListStoreRenewals(await authenticate(req), decodeURIComponent(adminStoreRenewals[1] || "")));
      return true;
    }
    const adminStoreRenewalDecision = path.match(/^\/api\/admin\/store-applications\/([^/]+)\/qualification-renewals\/([^/]+)$/u);
    if (adminStoreRenewalDecision && method === "PATCH") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.adminReviewStoreRenewal(
        await authenticate(req),
        decodeURIComponent(adminStoreRenewalDecision[1] || ""),
        decodeURIComponent(adminStoreRenewalDecision[2] || ""),
        await readJsonBody(req, 65536),
        req.headers["idempotency-key"],
      ));
      return true;
    }

    return false;
  };
}
