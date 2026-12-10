import type { QueryExecutor } from "../../core/database.ts";
import {
  DEFAULT_STORE_LINK_POLICY,
  evaluateLinkEligibility,
  productLinkError,
  type ProductLinkAuthStatus,
  type ProductLinkOverride,
  type ProductLinkabilityItem,
  type StoreLinkPolicy,
} from "../../context/product-link-governance.ts";
import { productLinkGovernanceSchemaAvailable } from "./product-link-governance-schema.ts";

function restrictedConsumer(): boolean {
  return process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
}

function pgCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
}

export function mapProductLinkPgError(error: unknown): unknown {
  const code = pgCode(error);
  const msg = error instanceof Error ? error.message : "";
  if (code === "P4212" || msg.includes("ACCOUNT_INACTIVE")) {
    return productLinkError("当前账号状态不可操作", 403, "ACCOUNT_INACTIVE");
  }
  if (code === "P4251" || msg.includes("PRODUCT_LINK_CREATOR_REQUIRED")) {
    return productLinkError("申请店铺商品关联授权须先完成实名认证并通过个人创作者认证", 403, "PRODUCT_LINK_CREATOR_REQUIRED");
  }
  if (code === "P4252" || msg.includes("PRODUCT_LINK_STORE_NOT_FOUND")) {
    return productLinkError("目标店铺不存在或当前不可接受授权申请", 404, "PRODUCT_LINK_STORE_NOT_FOUND");
  }
  if (code === "P4253" || msg.includes("PRODUCT_LINK_PRODUCT_NOT_FOUND")) {
    return productLinkError("目标商品不存在、不属于该店铺或已下架", 404, "PRODUCT_LINK_PRODUCT_NOT_FOUND");
  }
  if (code === "P4254" || msg.includes("PRODUCT_LINK_ALREADY_APPROVED")) {
    return productLinkError("您已拥有该范围的有效关联授权，无需重复申请", 409, "PRODUCT_LINK_ALREADY_APPROVED");
  }
  if (code === "P4255" || msg.includes("PRODUCT_LINK_ALREADY_PENDING")) {
    return productLinkError("您已有待该店铺审核的关联授权申请，请耐心等待", 409, "PRODUCT_LINK_ALREADY_PENDING");
  }
  if (code === "P4256" || msg.includes("PRODUCT_LINK_PRODUCT_DISABLED")) {
    return productLinkError("该商品已关闭外部作品关联，暂不接受授权申请", 409, "PRODUCT_LINK_PRODUCT_DISABLED");
  }
  if (code === "P4257" || msg.includes("PRODUCT_LINK_SELF_STORE")) {
    return productLinkError("本店成员可直接关联本店商品，无需发起授权申请", 409, "PRODUCT_LINK_SELF_STORE");
  }
  if (code === "23505") {
    const constraint = String((error as { constraint?: unknown }).constraint ?? "");
    if (constraint.includes("store_product_link_auth_active")) {
      return productLinkError("您已有审核中或已生效的同范围授权申请", 409, "PRODUCT_LINK_ALREADY_PENDING");
    }
  }
  return error;
}

/**
 * Evaluate per-product linking eligibility for a consumer across both restricted and ordinary DB modes.
 * Default store policy is Option A ('buyers_and_authorized'): real paid buyers + store members + approved creators.
 */
export async function evaluateConsumerProductLinkability(
  tx: QueryExecutor,
  userId: string,
  productIds: readonly string[],
  options?: { readonly failClosedOnMissing?: boolean },
): Promise<ProductLinkabilityItem[]> {
  const uniqueIds = [...new Set(productIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean))];
  if (!uniqueIds.length) return [];

  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>(
      "select to_regprocedure('ido_trust.consumer_linkability(uuid[])') is not null as ok",
    )).rows[0]?.ok;
    if (!exists) {
      if (options?.failClosedOnMissing) {
        throw productLinkError("商品关联授权校验服务暂不可用，已保留您的草稿与所选商品，请稍后重试", 503, "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE");
      }
      return [];
    }
    await tx.query("select set_config('app.account_id',$1,true)", [userId]);
    const row = (await tx.query<{ items: ProductLinkabilityItem[] | null }>(
      "select ido_trust.consumer_linkability($1::uuid[]) as items",
      [uniqueIds],
    )).rows[0];
    return Array.isArray(row?.items) ? row.items : [];
  }

  const hasOverlay = await productLinkGovernanceSchemaAvailable(tx);
  if (!hasOverlay && options?.failClosedOnMissing) {
    throw productLinkError("商品关联授权校验服务暂不可用，已保留您的草稿与所选商品，请稍后重试", 503, "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE");
  }
  const hasMgmt = (await tx.query<{ ok: boolean }>(
    "select to_regclass('public.management_accounts') is not null as ok",
  )).rows[0]?.ok === true;

  type EvalRow = {
    product_id: string;
    store_id: string;
    store_name: string;
    product_name: string;
    product_available: boolean;
    default_policy: string;
    override_policy: string;
    is_store_member: boolean;
    is_verified_buyer: boolean;
    has_approved_auth: boolean;
    auth_status: string | null;
  };

  const rows = (await tx.query<EvalRow>(
    `select
      p.id::text as product_id,
      p.store_id::text as store_id,
      s.name as store_name,
      p.name as product_name,
      (p.status = 'active' and s.status = 'active' and p.brand_rights_current and p.ip_rights_current
       and s.qualification_expires_at is not null and s.qualification_expires_at > statement_timestamp()
       and (
         not exists(select 1 from public.product_variants va where va.product_id = p.id)
         or exists(select 1 from public.product_variants va where va.product_id = p.id and coalesce(va.manufacturing_spec->>'sale_paused', 'false') <> 'true')
       )) as product_available,
      ${hasOverlay ? "coalesce(sp.default_policy, 'buyers_and_authorized')" : "'buyers_and_authorized'"} as default_policy,
      ${hasOverlay ? "coalesce(po.policy, 'inherit')" : "'inherit'"} as override_policy,
      (
        s.owner_id = $1::uuid
        ${hasMgmt ? "or exists(select 1 from public.management_accounts ma where ma.id = $1::uuid and ma.store_id = s.id and ma.status = 'active')" : ""}
      ) as is_store_member,
      exists(
        select 1
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where oi.product_id = p.id
          and o.user_id = $1::uuid
          and o.payment_status = 'paid'
          and o.status in ('paid', 'processing', 'shipped', 'completed')
      ) as is_verified_buyer,
      ${hasOverlay
        ? `exists(
            select 1
            from public.store_product_link_authorizations a
            where a.store_id = p.store_id
              and a.creator_user_id = $1::uuid
              and a.status = 'approved'
              and (a.expires_at is null or a.expires_at > statement_timestamp())
              and (a.scope = 'store' or (a.scope = 'product' and a.product_id = p.id))
          )`
        : "false"} as has_approved_auth,
      ${hasOverlay
        ? `(
            select a.status
            from public.store_product_link_authorizations a
            where a.store_id = p.store_id
              and a.creator_user_id = $1::uuid
              and (a.scope = 'store' or (a.scope = 'product' and a.product_id = p.id))
              and (a.status <> 'approved' or a.expires_at is null or a.expires_at > statement_timestamp())
            order by case a.status when 'approved' then 0 when 'pending' then 1 when 'rejected' then 2 else 3 end,
                     a.updated_at desc
            limit 1
          )`
        : "null::text"} as auth_status
     from public.products p
     join public.stores s on s.id = p.store_id
     ${hasOverlay ? "left join public.store_product_link_policies sp on sp.store_id = s.id" : ""}
     ${hasOverlay ? "left join public.product_link_policy_overrides po on po.product_id = p.id" : ""}
     where p.id = any($2::uuid[])`,
    [userId, uniqueIds],
  )).rows;

  const byId = new Map<string, EvalRow>();
  for (const row of rows) byId.set(row.product_id.toLowerCase(), row);

  return uniqueIds.map((pid) => {
    const row = byId.get(pid);
    if (!row) {
      return {
        product_id: pid,
        store_id: null,
        store_name: null,
        product_name: null,
        effective_policy: DEFAULT_STORE_LINK_POLICY,
        can_link: false,
        reason: "product_unavailable",
        can_request_authorization: false,
        auth_status: null,
        is_verified_buyer: false,
        is_store_member: false,
      };
    }
    const storeDefault = (row.default_policy || DEFAULT_STORE_LINK_POLICY) as StoreLinkPolicy;
    const override = (row.override_policy || "inherit") as ProductLinkOverride;
    const evaluated = evaluateLinkEligibility({
      productAvailable: row.product_available === true,
      storeDefaultPolicy: storeDefault,
      productOverride: override,
      isStoreMember: row.is_store_member === true,
      hasApprovedAuthorization: row.has_approved_auth === true,
      isVerifiedBuyer: row.is_verified_buyer === true,
    });
    return {
      product_id: row.product_id,
      store_id: row.store_id,
      store_name: row.store_name,
      product_name: row.product_name,
      effective_policy: evaluated.effectivePolicy,
      can_link: evaluated.canLink,
      reason: evaluated.reason,
      can_request_authorization: evaluated.canRequestAuthorization,
      auth_status: (row.auth_status as ProductLinkAuthStatus | null) ?? null,
      is_verified_buyer: row.is_verified_buyer === true,
      is_store_member: row.is_store_member === true,
    };
  });
}

/** Enforce strictly fail-closed per-product link authorization for every deduplicated ID in `productIds`. */
export async function assertConsumerCanLinkProducts(
  tx: QueryExecutor,
  userId: string,
  productIds: readonly string[],
): Promise<void> {
  const uniqueIds = [...new Set(productIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean))];
  if (!uniqueIds.length) return;
  const items = await evaluateConsumerProductLinkability(tx, userId, uniqueIds, { failClosedOnMissing: true });
  const byId = new Map<string, ProductLinkabilityItem>();
  for (const item of items) {
    if (item && typeof item.product_id === "string") {
      byId.set(item.product_id.toLowerCase(), item);
    }
  }
  const missingIds = uniqueIds.filter((pid) => !byId.has(pid));
  if (missingIds.length > 0) {
    throw productLinkError("部分关联商品的授权校验结果缺失，已保留您的草稿与所选商品，请稍后重试", 503, "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE", {
      missing_product_ids: missingIds,
    });
  }
  const blocked = uniqueIds
    .map((pid) => byId.get(pid)!)
    .filter((item) => item.can_link !== true);
  if (!blocked.length) return;
  const allDisabled = blocked.every((item) => item.reason === "product_disabled");
  const message = allDisabled
    ? "所选商品已关闭外部作品关联，无法挂链发布"
    : "部分关联商品需已购买或获得店铺授权后方可关联，请先在关联商品中发起店铺授权申请";
  throw productLinkError(message, 403, "PRODUCT_LINK_UNAUTHORIZED", {
    blocked_products: blocked.map((item) => ({
      product_id: item.product_id,
      store_id: item.store_id,
      product_name: item.product_name,
      reason: item.reason,
      effective_policy: item.effective_policy,
      can_request_authorization: item.can_request_authorization,
    })),
  });
}
