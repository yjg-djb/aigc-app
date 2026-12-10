import type { IdentityPrincipal } from "../context/account.ts";
import {
  isUuid,
  parseConsumerLinkRequestInput,
  parseProductIdsList,
  parseProductLinkOverride,
  parseStoreLinkPolicy,
  parseStoreLinkReviewInput,
  parseStoreUnlinkInput,
  productLinkError,
  type ProductLinkGovernanceRepository,
} from "../context/product-link-governance.ts";

function assertConsumer(principal: IdentityPrincipal): void {
  if (principal.accountDomain !== "consumer" && principal.role !== "consumer") {
    throw productLinkError("请使用消费者账号访问此功能", 403, "CONSUMER_ACCOUNT_REQUIRED");
  }
}

function assertStore(principal: IdentityPrincipal): void {
  if (principal.accountDomain !== "store" && principal.role !== "merchant") {
    throw productLinkError("请使用店铺管理账号访问此功能", 403, "STORE_ACCOUNT_REQUIRED");
  }
}

function requireUuid(value: string, label: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!isUuid(trimmed)) throw productLinkError(`${label}格式无效`, 400, "PRODUCT_LINK_ID_INVALID");
  return trimmed;
}

export function createProductLinkGovernanceService(repository: ProductLinkGovernanceRepository) {
  return {
    async checkConsumerLinkability(principal: IdentityPrincipal, productIdsRaw: unknown) {
      assertConsumer(principal);
      const ids = parseProductIdsList(productIdsRaw);
      const items = ids.length ? await repository.checkConsumerLinkability(principal, ids) : [];
      return { items };
    },

    async listConsumerLinkRequests(principal: IdentityPrincipal) {
      assertConsumer(principal);
      const items = await repository.listConsumerLinkRequests(principal);
      return { items };
    },

    async createConsumerLinkRequest(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertConsumer(principal);
      const input = parseConsumerLinkRequestInput(bodyRaw);
      const item = await repository.createConsumerLinkRequest(principal, input);
      return { item };
    },

    async getStoreLinkSettings(principal: IdentityPrincipal) {
      assertStore(principal);
      return repository.getStoreLinkSettings(principal);
    },

    async setStoreLinkPolicy(principal: IdentityPrincipal, bodyRaw: unknown) {
      assertStore(principal);
      const { defaultPolicy } = parseStoreLinkPolicy(bodyRaw);
      return repository.setStoreLinkPolicy(principal, defaultPolicy);
    },

    async setStoreProductLinkOverride(principal: IdentityPrincipal, productIdRaw: string, bodyRaw: unknown) {
      assertStore(principal);
      const productId = requireUuid(productIdRaw, "商品编号");
      const { policy } = parseProductLinkOverride(bodyRaw);
      return repository.setStoreProductLinkOverride(principal, productId, policy);
    },

    async listStoreLinkAuthorizations(principal: IdentityPrincipal, statusRaw: string | null) {
      assertStore(principal);
      const allowed = new Set(["pending", "approved", "rejected", "revoked", "all"]);
      const status = (statusRaw && allowed.has(statusRaw) ? statusRaw : "pending") as
        | "pending"
        | "approved"
        | "rejected"
        | "revoked"
        | "all";
      const items = await repository.listStoreLinkAuthorizations(principal, status);
      return { items };
    },

    async reviewStoreLinkAuthorization(
      principal: IdentityPrincipal,
      authIdRaw: string,
      bodyRaw: unknown,
      headerKey: unknown,
    ) {
      assertStore(principal);
      const authId = requireUuid(authIdRaw, "授权申请编号");
      const key = Array.isArray(headerKey) ? headerKey[0] : typeof headerKey === "string" ? headerKey : null;
      const input = parseStoreLinkReviewInput(bodyRaw, key);
      return repository.reviewStoreLinkAuthorization(principal, authId, input);
    },

    async listStoreLinkedCreations(principal: IdentityPrincipal, limitRaw: string | null) {
      assertStore(principal);
      const limit = limitRaw ? Number(limitRaw) : 50;
      const items = await repository.listStoreLinkedCreations(principal, Number.isFinite(limit) ? limit : 50);
      return { items };
    },

    async unlinkStoreCreationProducts(
      principal: IdentityPrincipal,
      creationIdRaw: string,
      bodyRaw: unknown,
      headerKey: unknown,
    ) {
      assertStore(principal);
      const creationId = requireUuid(creationIdRaw, "作品编号");
      const key = Array.isArray(headerKey) ? headerKey[0] : typeof headerKey === "string" ? headerKey : null;
      const input = parseStoreUnlinkInput(bodyRaw, key);
      return repository.unlinkStoreCreationProducts(principal, creationId, input);
    },
  };
}
