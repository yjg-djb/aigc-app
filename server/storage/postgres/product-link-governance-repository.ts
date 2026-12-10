import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import {
  DEFAULT_STORE_LINK_POLICY,
  encodeProductLinkCursor,
  productLinkError,
  resolveEffectiveProductLinkPolicy,
  type ConsumerLinkRequestInput,
  type ConsumerProductLinkRequestItem,
  type ProductLinkGovernanceRepository,
  type ProductLinkOverride,
  type ProductLinkabilityItem,
  type StoreLinkAuthorizationsPageQuery,
  type StoreLinkAuthorizationsPageResult,
  type StoreLinkPolicy,
  type StoreLinkReviewInput,
  type StoreLinkedCreationItem,
  type StoreLinkedCreationsPageQuery,
  type StoreLinkedCreationsPageResult,
  type StoreProductLinkAuthItem,
  type StoreProductLinkSettings,
  type StoreUnlinkInput,
} from "../../context/product-link-governance.ts";
import { evaluateConsumerProductLinkability, mapProductLinkPgError } from "./product-link-governance-guards.ts";
import { productLinkGovernanceSchemaAvailable } from "./product-link-governance-schema.ts";
import { synchronizeWebConsumer } from "./web-consumer-identity.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import { storeAccountPredicate } from "./management-store-scope.ts";

type Row = Record<string, unknown>;

function restrictedConsumer(): boolean {
  return process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
}

function sha256Hex(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function nullableIso(value: unknown): string | null {
  return value == null ? null : iso(value);
}

export function createPostgresProductLinkGovernanceRepository(
  database: Database,
  managed = false,
  independentAccounts = false,
): ProductLinkGovernanceRepository {
  async function ensureConsumer(tx: QueryExecutor, principal: IdentityPrincipal): Promise<void> {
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

  async function resolveOwnedStoreOrdinary(tx: QueryExecutor, principal: IdentityPrincipal): Promise<{ readonly id: string; readonly name: string; readonly ownerId: string | null }> {
    const row = (await tx.query<{ id: string; name: string; owner_id: string | null }>(
      `select s.id::text as id, s.name, s.owner_id::text as owner_id
       from public.stores s
       where s.status = 'active' and ${storeAccountPredicate(independentAccounts, "s.id", "s.owner_id", "$1::uuid")}
       order by s.created_at desc limit 1`,
      [principal.accountId],
    )).rows[0];
    if (!row) throw productLinkError("未找到可用的经营店铺或无店铺管理权限", 403, "STORE_ACCESS_REQUIRED");
    return { id: row.id, name: row.name, ownerId: row.owner_id };
  }

  async function readStoreSettingsOrdinary(tx: QueryExecutor, storeId: string): Promise<StoreProductLinkSettings> {
    if (!(await productLinkGovernanceSchemaAvailable(tx))) {
      throw productLinkError("商品关联授权结构尚未安装", 503, "PRODUCT_LINK_SCHEMA_REQUIRED");
    }
    const pol = (await tx.query<{ default_policy: string; version: number; updated_at: Date }>(
      "select default_policy, version, updated_at from public.store_product_link_policies where store_id=$1::uuid",
      [storeId],
    )).rows[0];
    const defaultPolicy = (pol?.default_policy ?? DEFAULT_STORE_LINK_POLICY) as StoreLinkPolicy;
    const stats = (await tx.query<{ pending_n: number; active_n: number; linked_n: number }>(
      `select
        (select count(*)::integer from public.store_product_link_authorizations where store_id=$1::uuid and status='pending') as pending_n,
        (select count(*)::integer from public.store_product_link_authorizations where store_id=$1::uuid and status='approved' and (expires_at is null or expires_at > statement_timestamp())) as active_n,
        (select count(*)::integer from public.creation_projects c where c.publication_status in ('published','pending_review')
          and exists(select 1 from public.products p where p.store_id=$1::uuid and p.id = any(c.related_product_ids))) as linked_n`,
      [storeId],
    )).rows[0];
    const products = (await tx.query<{
      product_id: string;
      name: string;
      cover_url: string | null;
      status: string;
      override_policy: string;
      linked_creation_count: number;
    }>(
      `select
        p.id::text as product_id,
        p.name,
        p.cover_url,
        p.status,
        coalesce(po.policy, 'inherit') as override_policy,
        (select count(*)::integer from public.creation_projects c
         where c.publication_status in ('published','pending_review') and p.id = any(c.related_product_ids)) as linked_creation_count
       from public.products p
       left join public.product_link_policy_overrides po on po.product_id = p.id
       where p.store_id = $1::uuid and p.status <> 'archived'
       order by p.updated_at desc, p.id desc`,
      [storeId],
    )).rows;
    return {
      store_id: storeId,
      default_policy: defaultPolicy,
      version: Number(pol?.version ?? 1),
      updated_at: pol?.updated_at ? iso(pol.updated_at) : null,
      pending_request_count: Number(stats?.pending_n ?? 0),
      active_authorization_count: Number(stats?.active_n ?? 0),
      linked_creation_count: Number(stats?.linked_n ?? 0),
      products: products.map((p) => {
        const override = (p.override_policy || "inherit") as ProductLinkOverride;
        return {
          product_id: p.product_id,
          name: p.name,
          cover_url: p.cover_url,
          status: p.status,
          override_policy: override,
          effective_policy: resolveEffectiveProductLinkPolicy(defaultPolicy, override),
          linked_creation_count: Number(p.linked_creation_count ?? 0),
        };
      }),
    };
  }

  return {
    async checkConsumerLinkability(
      principal: IdentityPrincipal,
      productIds: readonly string[],
    ): Promise<readonly ProductLinkabilityItem[]> {
      return database.run(async (tx) => {
        await ensureConsumer(tx, principal);
        return evaluateConsumerProductLinkability(tx, principal.accountId, productIds);
      });
    },

    async listConsumerLinkRequests(principal: IdentityPrincipal): Promise<readonly ConsumerProductLinkRequestItem[]> {
      return database.run(async (tx) => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        if (restrictedConsumer()) {
          const row = (await tx.query<{ items: ConsumerProductLinkRequestItem[] | null }>(
            "select ido_trust.consumer_list_link_requests() as items",
          )).rows[0];
          return Array.isArray(row?.items) ? row.items : [];
        }
        if (!(await productLinkGovernanceSchemaAvailable(tx))) return [];
        const rows = (await tx.query<Row>(
          `select a.id::text, a.store_id::text, s.name as store_name, a.product_id::text, p.name as product_name,
                  a.scope, a.status, a.note, a.expires_at, a.reviewed_at, a.review_reason, a.version, a.created_at, a.updated_at
           from public.store_product_link_authorizations a
           join public.stores s on s.id = a.store_id
           left join public.products p on p.id = a.product_id
           where a.creator_user_id = $1::uuid
           order by a.updated_at desc, a.id desc`,
          [principal.accountId],
        )).rows;
        return rows.map((r) => ({
          id: String(r.id),
          store_id: String(r.store_id),
          store_name: String(r.store_name),
          product_id: r.product_id ? String(r.product_id) : null,
          product_name: r.product_name ? String(r.product_name) : null,
          scope: r.scope as "store" | "product",
          status: r.status as "pending" | "approved" | "rejected" | "revoked",
          note: String(r.note ?? ""),
          expires_at: nullableIso(r.expires_at),
          reviewed_at: nullableIso(r.reviewed_at),
          review_reason: r.review_reason ? String(r.review_reason) : null,
          version: Number(r.version ?? 1),
          created_at: iso(r.created_at),
          updated_at: iso(r.updated_at),
        }));
      });
    },

    async createConsumerLinkRequest(
      principal: IdentityPrincipal,
      input: ConsumerLinkRequestInput,
    ): Promise<ConsumerProductLinkRequestItem> {
      return database.run(async (tx) => {
        await ensureConsumer(tx, principal);
        await tx.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
        try {
          if (restrictedConsumer()) {
            const row = (await tx.query<{ item: ConsumerProductLinkRequestItem }>(
              "select ido_trust.consumer_request_product_link($1::uuid,$2::uuid,$3,$4) as item",
              [input.storeId, input.productId, input.scope, input.note],
            )).rows[0];
            if (!row?.item) throw productLinkError("提交商品关联授权申请失败", 500, "PRODUCT_LINK_REQUEST_FAILED");
            return row.item;
          }
          if (!(await productLinkGovernanceSchemaAvailable(tx))) {
            throw productLinkError("商品关联授权结构尚未安装", 503, "PRODUCT_LINK_SCHEMA_REQUIRED");
          }
          const activeUser = (await tx.query<{ id: string }>(
            "select id from public.profiles where id=$1::uuid and account_status='active'",
            [principal.accountId],
          )).rows[0];
          if (!activeUser) throw productLinkError("当前账号状态不可操作", 403, "ACCOUNT_INACTIVE");
          const verified = (await tx.query<{ ok: boolean }>(
            `select
              exists(select 1 from public.user_identity_verifications where user_id=$1::uuid and status='approved')
              and exists(select 1 from public.creator_certifications where user_id=$1::uuid and status='approved') as ok`,
            [principal.accountId],
          )).rows[0]?.ok === true;
          if (!verified) {
            throw productLinkError("申请店铺商品关联授权须先完成实名认证并通过个人创作者认证", 403, "PRODUCT_LINK_CREATOR_REQUIRED");
          }
          const store = (await tx.query<{ id: string; name: string; owner_id: string | null }>(
            "select id::text, name, owner_id::text from public.stores where id=$1::uuid and status='active' and qualification_expires_at is not null and qualification_expires_at > statement_timestamp()",
            [input.storeId],
          )).rows[0];
          if (!store) throw productLinkError("目标店铺不存在或当前不可接受授权申请", 404, "PRODUCT_LINK_STORE_NOT_FOUND");
          const hasMgmt = (await tx.query<{ ok: boolean }>("select to_regclass('public.management_accounts') is not null as ok")).rows[0]?.ok === true;
          const isMember = store.owner_id === principal.accountId || (hasMgmt && (await tx.query<{ ok: boolean }>(
            "select exists(select 1 from public.management_accounts where id=$1::uuid and store_id=$2::uuid and status='active') as ok",
            [principal.accountId, input.storeId],
          )).rows[0]?.ok === true);
          if (isMember) throw productLinkError("本店成员可直接关联本店商品，无需发起授权申请", 409, "PRODUCT_LINK_SELF_STORE");

          let productName: string | null = null;
          if (input.scope === "product") {
            const prod = (await tx.query<{ id: string; name: string; policy: string | null }>(
              `select p.id::text, p.name, po.policy
               from public.products p
               left join public.product_link_policy_overrides po on po.product_id = p.id
               where p.id=$1::uuid and p.store_id=$2::uuid and p.status='active'
                 and p.brand_rights_current and p.ip_rights_current
                 and (
                   not exists(select 1 from public.product_variants va where va.product_id = p.id)
                   or exists(select 1 from public.product_variants va where va.product_id = p.id and coalesce(va.manufacturing_spec->>'sale_paused', 'false') <> 'true')
                 )`,
              [input.productId, input.storeId],
            )).rows[0];
            if (!prod) throw productLinkError("目标商品不存在、不属于该店铺或已下架", 404, "PRODUCT_LINK_PRODUCT_NOT_FOUND");
            if (prod.policy === "disabled") {
              throw productLinkError("该商品已关闭外部作品关联，暂不接受授权申请", 409, "PRODUCT_LINK_PRODUCT_DISABLED");
            }
            productName = prod.name;
          }

          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`product-link-req:${input.storeId}:${principal.accountId}`]);
          const alreadyApproved = (await tx.query<{ ok: boolean }>(
            `select exists(
              select 1 from public.store_product_link_authorizations a
              where a.store_id=$1::uuid and a.creator_user_id=$2::uuid and a.status='approved'
                and (a.expires_at is null or a.expires_at > statement_timestamp())
                and (a.scope='store' or ($3='product' and a.product_id=$4::uuid))
            ) as ok`,
            [input.storeId, principal.accountId, input.scope, input.productId],
          )).rows[0]?.ok === true;
          if (alreadyApproved) {
            throw productLinkError("您已拥有该范围的有效关联授权，无需重复申请", 409, "PRODUCT_LINK_ALREADY_APPROVED");
          }
          const existing = (await tx.query<{ id: string; status: string; expires_at: Date | null }>(
            `select id::text, status, expires_at from public.store_product_link_authorizations
             where store_id=$1::uuid
               and coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
               and creator_user_id=$3::uuid
               and status in ('pending','approved')
             limit 1 for update`,
            [input.storeId, input.productId, principal.accountId],
          )).rows[0];
          if (existing) {
            if (existing.status === "pending") {
              throw productLinkError("您已有待该店铺审核的关联授权申请，请耐心等待", 409, "PRODUCT_LINK_ALREADY_PENDING");
            }
            if (!existing.expires_at || existing.expires_at.getTime() > Date.now()) {
              throw productLinkError("您已拥有该范围的有效关联授权，无需重复申请", 409, "PRODUCT_LINK_ALREADY_APPROVED");
            }
            await tx.query("update public.store_product_link_authorizations set status='revoked', updated_at=now() where id=$1::uuid", [existing.id]);
          }
          const created = (await tx.query<Row>(
            `insert into public.store_product_link_authorizations(store_id,product_id,scope,creator_user_id,status,note)
             values($1::uuid,$2::uuid,$3,$4::uuid,'pending',$5)
             returning *`,
            [input.storeId, input.productId, input.scope, principal.accountId, input.note],
          )).rows[0];
          if (!created) throw productLinkError("提交商品关联授权申请失败", 500, "PRODUCT_LINK_REQUEST_FAILED");
          return {
            id: String(created.id),
            store_id: String(created.store_id),
            store_name: store.name,
            product_id: created.product_id ? String(created.product_id) : null,
            product_name: productName,
            scope: created.scope as "store" | "product",
            status: created.status as "pending",
            note: String(created.note ?? ""),
            expires_at: nullableIso(created.expires_at),
            reviewed_at: nullableIso(created.reviewed_at),
            review_reason: created.review_reason ? String(created.review_reason) : null,
            version: Number(created.version ?? 1),
            created_at: iso(created.created_at),
            updated_at: iso(created.updated_at),
          };
        } catch (error) {
          throw mapProductLinkPgError(error);
        }
      });
    },

    async getStoreLinkSettings(principal: IdentityPrincipal): Promise<StoreProductLinkSettings> {
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{ settings: StoreProductLinkSettings }>(
            "select ido_trust.store_get_link_settings() as settings",
          )).rows[0];
          if (!row?.settings) throw productLinkError("无法读取店铺商品关联设置", 403, "STORE_ACCESS_REQUIRED");
          return row.settings;
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        return readStoreSettingsOrdinary(tx, store.id);
      });
    },

    async setStoreLinkPolicy(principal: IdentityPrincipal, policy: StoreLinkPolicy): Promise<StoreProductLinkSettings> {
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{ settings: StoreProductLinkSettings }>(
            "select ido_trust.store_set_link_policy($1) as settings",
            [policy],
          )).rows[0];
          if (!row?.settings) throw productLinkError("更新店铺默认商品关联策略失败", 403, "STORE_ACCESS_REQUIRED");
          return row.settings;
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        await tx.query(
          `insert into public.store_product_link_policies(store_id, default_policy, updated_by, version, updated_at)
           values($1::uuid, $2, $3::uuid, 1, now())
           on conflict(store_id) do update
           set default_policy = excluded.default_policy, updated_by = $3::uuid,
               version = public.store_product_link_policies.version + 1, updated_at = now()`,
          [store.id, policy, principal.accountId],
        );
        await tx.query(
          `insert into public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, metadata)
           values($1::uuid, $2::uuid, 'policy_update', 'store_policy', $1::uuid, '更新店铺默认商品关联策略', $3::jsonb)`,
          [store.id, principal.accountId, JSON.stringify({ default_policy: policy })],
        );
        return readStoreSettingsOrdinary(tx, store.id);
      });
    },

    async setStoreProductLinkOverride(
      principal: IdentityPrincipal,
      productId: string,
      policy: ProductLinkOverride,
    ): Promise<StoreProductLinkSettings> {
      return database.run(async (tx) => {
        try {
          if (managed) {
            const row = (await tx.query<{ settings: StoreProductLinkSettings }>(
              "select ido_trust.store_set_product_link_override($1::uuid,$2) as settings",
              [productId, policy],
            )).rows[0];
            if (!row?.settings) throw productLinkError("更新单品关联策略失败", 403, "STORE_ACCESS_REQUIRED");
            return row.settings;
          }
          const store = await resolveOwnedStoreOrdinary(tx, principal);
          const owned = (await tx.query("select 1 from public.products where id=$1::uuid and store_id=$2::uuid", [productId, store.id])).rows[0];
          if (!owned) throw productLinkError("目标商品不存在或不属于本店", 404, "PRODUCT_LINK_PRODUCT_NOT_FOUND");
          await tx.query(
            `insert into public.product_link_policy_overrides(product_id, store_id, policy, updated_by, updated_at)
             values($1::uuid, $2::uuid, $3, $4::uuid, now())
             on conflict(product_id) do update
             set policy = excluded.policy, updated_by = $4::uuid, updated_at = now()`,
            [productId, store.id, policy, principal.accountId],
          );
          await tx.query(
            `insert into public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, metadata)
             values($1::uuid, $2::uuid, 'override_update', 'product_override', $3::uuid, '更新单品关联策略', $4::jsonb)`,
            [store.id, principal.accountId, productId, JSON.stringify({ policy })],
          );
          return readStoreSettingsOrdinary(tx, store.id);
        } catch (error) {
          throw mapProductLinkPgError(error);
        }
      });
    },

    async listStoreLinkAuthorizations(
      principal: IdentityPrincipal,
      query: StoreLinkAuthorizationsPageQuery,
    ): Promise<StoreLinkAuthorizationsPageResult> {
      const limit = Math.max(1, Math.min(Math.trunc(query.limit) || 50, 100));
      const qNorm = query.q.trim().toLowerCase();
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{
            page: {
              items?: StoreProductLinkAuthItem[];
              has_more?: boolean;
              next_cursor_at?: string | null;
              next_cursor_id?: string | null;
            } | null;
          }>(
            "select ido_trust.store_list_link_authorizations_page($1,$2,$3::timestamptz,$4::uuid,$5) as page",
            [query.status, qNorm, query.cursor?.at ?? null, query.cursor?.id ?? null, limit],
          )).rows[0];
          const items = Array.isArray(row?.page?.items) ? row!.page!.items! : [];
          const hasMore = row?.page?.has_more === true && Boolean(row?.page?.next_cursor_at && row?.page?.next_cursor_id);
          return {
            items,
            has_more: hasMore,
            next_cursor: hasMore
              ? encodeProductLinkCursor({ at: String(row!.page!.next_cursor_at), id: String(row!.page!.next_cursor_id) })
              : null,
          };
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        if (!(await productLinkGovernanceSchemaAvailable(tx))) return { items: [], has_more: false, next_cursor: null };
        const params: unknown[] = [store.id, query.status];
        const where: string[] = ["a.store_id = $1::uuid", "($2 = 'all' or a.status = $2)"];
        if (qNorm) {
          params.push(qNorm);
          const idx = params.length;
          where.push(
            `(strpos(lower(coalesce(pf.display_name, '')), $${idx}) > 0`
            + ` or strpos(lower(coalesce(pr.name, '')), $${idx}) > 0`
            + ` or strpos(lower(coalesce(cc.display_title, '')), $${idx}) > 0`
            + ` or strpos(lower(coalesce(a.note, '')), $${idx}) > 0`
            + ` or strpos(lower(a.id::text), $${idx}) > 0`
            + ` or strpos(lower(a.creator_user_id::text), $${idx}) > 0)`,
          );
        }
        if (query.cursor) {
          params.push(query.cursor.at, query.cursor.id);
          where.push(`(a.created_at, a.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
        }
        params.push(limit + 1);
        const rows = (await tx.query<Row>(
          `select
            a.id::text, a.store_id::text, a.product_id::text, pr.name as product_name, a.scope,
            a.creator_user_id::text, coalesce(pf.display_name, 'IDO 创作者') as creator_display_name,
            pf.avatar_url as creator_avatar_url,
            cc.display_title as creator_title,
            coalesce(cc.specialties, '{}'::text[]) as creator_specialties,
            exists(select 1 from public.user_identity_verifications v where v.user_id = a.creator_user_id and v.status = 'approved') as creator_real_name_verified,
            (cc.id is not null) as creator_certified,
            (select count(*)::integer from public.creation_projects c where c.user_id = a.creator_user_id and c.publication_status = 'published') as creator_published_works,
            a.status, a.note, a.expires_at, a.reviewed_at, a.review_reason, a.version, a.created_at, a.updated_at,
            to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at_iso
           from public.store_product_link_authorizations a
           join public.profiles pf on pf.id = a.creator_user_id
           left join public.products pr on pr.id = a.product_id
           left join lateral (
             select c.id, c.display_title, c.specialties
             from public.creator_certifications c
             where c.user_id = a.creator_user_id and c.status = 'approved'
             order by c.reviewed_at desc nulls last limit 1
           ) cc on true
           where ${where.join(" and ")}
           order by a.created_at desc, a.id desc limit $${params.length}`,
          params,
        )).rows;
        const hasMore = rows.length > limit;
        const pageRows = rows.slice(0, limit);
        const last = pageRows.at(-1);
        return {
          items: pageRows.map((r) => ({
            id: String(r.id),
            store_id: String(r.store_id),
            product_id: r.product_id ? String(r.product_id) : null,
            product_name: r.product_name ? String(r.product_name) : null,
            scope: r.scope as "store" | "product",
            creator_user_id: String(r.creator_user_id),
            creator_display_name: String(r.creator_display_name),
            creator_avatar_url: r.creator_avatar_url ? String(r.creator_avatar_url) : null,
            creator_title: r.creator_title ? String(r.creator_title) : null,
            creator_specialties: Array.isArray(r.creator_specialties) ? r.creator_specialties.map(String) : [],
            creator_real_name_verified: r.creator_real_name_verified === true,
            creator_certified: r.creator_certified === true,
            creator_published_works: Number(r.creator_published_works ?? 0),
            status: r.status as "pending" | "approved" | "rejected" | "revoked",
            note: String(r.note ?? ""),
            expires_at: nullableIso(r.expires_at),
            reviewed_at: nullableIso(r.reviewed_at),
            review_reason: r.review_reason ? String(r.review_reason) : null,
            version: Number(r.version ?? 1),
            created_at: iso(r.created_at),
            updated_at: iso(r.updated_at),
          })),
          has_more: hasMore,
          next_cursor: hasMore && last
            ? encodeProductLinkCursor({ at: String(last.cursor_at_iso), id: String(last.id) })
            : null,
        };
      });
    },

    async reviewStoreLinkAuthorization(
      principal: IdentityPrincipal,
      authId: string,
      input: StoreLinkReviewInput,
    ): Promise<{ readonly item: StoreProductLinkAuthItem; readonly replayed: boolean }> {
      const fingerprint = sha256Hex({
        authId,
        decision: input.decision,
        reason: input.reason,
        expiresDays: input.expiresDays,
        expectedVersion: input.expectedVersion,
      });
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; item: StoreProductLinkAuthItem | null }>(
            "select * from ido_trust.store_review_link_authorization($1::uuid,$2,$3,$4,$5,$6::uuid,$7)",
            [authId, input.decision, input.reason, input.expiresDays, input.expectedVersion, input.idempotencyKey, fingerprint],
          )).rows[0];
          if (!row) throw productLinkError("审核授权申请失败", 500, "PRODUCT_LINK_REVIEW_FAILED");
          if (row.outcome === "ok" && row.item) return { item: row.item, replayed: false };
          if (row.outcome === "replay" && row.item) return { item: row.item, replayed: true };
          if (row.outcome === "conflict") throw productLinkError("同一幂等键已用于其他审核操作", 409, "PRODUCT_LINK_IDEMPOTENCY_CONFLICT");
          if (row.outcome === "missing") throw productLinkError("授权申请不存在或不属于本店", 404, "PRODUCT_LINK_AUTH_NOT_FOUND");
          if (row.outcome === "stale") throw productLinkError("该授权记录已被更新，请刷新后重试", 409, "PRODUCT_LINK_VERSION_CONFLICT");
          if (row.outcome === "state") throw productLinkError("当前授权状态不支持该操作", 409, "PRODUCT_LINK_STATE_CONFLICT");
          throw productLinkError("审核授权申请失败", 500, "PRODUCT_LINK_REVIEW_FAILED");
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        const auditKey = `store-product-link-review:${store.id}:${principal.accountId}:${input.idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [auditKey]);
        const prior = (await tx.query<{ request_fingerprint: string | null; metadata: Record<string, unknown> | null }>(
          "select request_fingerprint, metadata from public.store_product_link_events where source_event_key=$1",
          [auditKey],
        )).rows[0];
        if (prior) {
          if (prior.request_fingerprint !== fingerprint) {
            throw productLinkError("同一幂等键已用于其他审核操作", 409, "PRODUCT_LINK_IDEMPOTENCY_CONFLICT");
          }
          return { item: prior.metadata?.item as StoreProductLinkAuthItem, replayed: true };
        }
        const rec = (await tx.query<Row>(
          "select * from public.store_product_link_authorizations where id=$1::uuid and store_id=$2::uuid for update",
          [authId, store.id],
        )).rows[0];
        if (!rec) throw productLinkError("授权申请不存在或不属于本店", 404, "PRODUCT_LINK_AUTH_NOT_FOUND");
        if (Number(rec.version) !== input.expectedVersion) {
          throw productLinkError("该授权记录已被更新，请刷新后重试", 409, "PRODUCT_LINK_VERSION_CONFLICT");
        }
        if (((input.decision === "approve" || input.decision === "reject") && rec.status !== "pending")
          || (input.decision === "revoke" && rec.status !== "approved")) {
          throw productLinkError("当前授权状态不支持该操作", 409, "PRODUCT_LINK_STATE_CONFLICT");
        }
        const nextStatus = input.decision === "approve" ? "approved" : input.decision === "reject" ? "rejected" : "revoked";
        const expiresAt = input.decision === "approve" && input.expiresDays
          ? new Date(Date.now() + input.expiresDays * 86_400_000).toISOString()
          : null;
        const updated = (await tx.query<Row>(
          `update public.store_product_link_authorizations
           set status=$2,
               expires_at=case when $3='approve' then $4::timestamptz else expires_at end,
               reviewed_by=$5::uuid,
               reviewed_at=now(),
               review_reason=nullif($6, ''),
               version=version+1,
               updated_at=now()
           where id=$1::uuid returning *`,
          [authId, nextStatus, input.decision, expiresAt, principal.accountId, input.reason],
        )).rows[0]!;
        const metaRow = (await tx.query<Row>(
          `select
            pr.name as product_name,
            coalesce(pf.display_name, 'IDO 创作者') as creator_display_name,
            pf.avatar_url as creator_avatar_url,
            cc.display_title as creator_title,
            coalesce(cc.specialties, '{}'::text[]) as creator_specialties,
            exists(select 1 from public.user_identity_verifications v where v.user_id=$1::uuid and v.status='approved') as creator_real_name_verified,
            (cc.id is not null) as creator_certified,
            (select count(*)::integer from public.creation_projects c where c.user_id=$1::uuid and c.publication_status='published') as creator_published_works
           from public.profiles pf
           left join public.products pr on pr.id=$2::uuid
           left join lateral (
             select c.id, c.display_title, c.specialties
             from public.creator_certifications c
             where c.user_id=$1::uuid and c.status='approved'
             order by c.reviewed_at desc nulls last limit 1
           ) cc on true
           where pf.id=$1::uuid`,
          [updated.creator_user_id, updated.product_id ?? null],
        )).rows[0];
        const snap: StoreProductLinkAuthItem = {
          id: String(updated.id),
          store_id: String(updated.store_id),
          product_id: updated.product_id ? String(updated.product_id) : null,
          product_name: metaRow?.product_name ? String(metaRow.product_name) : null,
          scope: updated.scope as "store" | "product",
          creator_user_id: String(updated.creator_user_id),
          creator_display_name: String(metaRow?.creator_display_name ?? "IDO 创作者"),
          creator_avatar_url: metaRow?.creator_avatar_url ? String(metaRow.creator_avatar_url) : null,
          creator_title: metaRow?.creator_title ? String(metaRow.creator_title) : null,
          creator_specialties: Array.isArray(metaRow?.creator_specialties) ? metaRow.creator_specialties.map(String) : [],
          creator_real_name_verified: metaRow?.creator_real_name_verified === true,
          creator_certified: metaRow?.creator_certified === true,
          creator_published_works: Number(metaRow?.creator_published_works ?? 0),
          status: updated.status as "approved" | "rejected" | "revoked",
          note: String(updated.note ?? ""),
          expires_at: nullableIso(updated.expires_at),
          reviewed_at: nullableIso(updated.reviewed_at),
          review_reason: updated.review_reason ? String(updated.review_reason) : null,
          version: Number(updated.version ?? 1),
          created_at: iso(updated.created_at),
          updated_at: iso(updated.updated_at),
        };
        await tx.query(
          `insert into public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, source_event_key, request_fingerprint, metadata)
           values($1::uuid, $2::uuid, $3, 'authorization', $4::uuid, $5, $6, $7, $8::jsonb)`,
          [store.id, principal.accountId, `auth_${input.decision}`, authId, input.reason, auditKey, fingerprint, JSON.stringify({ item: snap })],
        );
        const title = input.decision === "approve"
          ? "店铺商品关联授权已通过"
          : input.decision === "reject"
            ? "店铺商品关联授权未通过"
            : "店铺商品关联授权已撤销";
        const body = input.decision === "approve"
          ? `店铺「${store.name}」已通过您的${updated.scope === "store" ? "全店" : `单品「${snap.product_name ?? "商品"}」`}关联授权申请，现在可在发布作品时直接关联。`
          : input.decision === "reject"
            ? `店铺「${store.name}」未通过您的关联授权申请：${input.reason || "暂不符合合作要求"}`
            : `店铺「${store.name}」已撤销您的商品关联授权：${input.reason || "授权合作已结束"}`;
        await tx.query(
          `insert into public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
           values($1, 'notification.trust.product_link', 'store_product_link_authorization', $2::uuid, $3::uuid, $4::jsonb)
           on conflict (event_key) do nothing`,
          [
            `product-link-auth-notice:${authId}:${snap.version}`,
            authId,
            snap.creator_user_id,
            JSON.stringify({
              type: "account",
              title,
              body,
              data: { authorization_id: authId, store_id: store.id, product_id: snap.product_id, status: nextStatus },
            }),
          ],
        );
        return { item: snap, replayed: false };
      });
    },

    async listStoreLinkedCreations(
      principal: IdentityPrincipal,
      query: StoreLinkedCreationsPageQuery,
    ): Promise<StoreLinkedCreationsPageResult> {
      const clamped = Math.max(1, Math.min(Math.trunc(query.limit) || 50, 100));
      const qNorm = query.q.trim().toLowerCase();
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{
            page: {
              items?: StoreLinkedCreationItem[];
              has_more?: boolean;
              next_cursor_at?: string | null;
              next_cursor_id?: string | null;
            } | null;
          }>(
            "select ido_trust.store_list_linked_creations_page($1,$2::timestamptz,$3::uuid,$4,$5) as page",
            [
              qNorm,
              query.cursor?.at ?? null,
              query.cursor?.id ?? null,
              Boolean(query.cursor && query.cursor.at === null),
              clamped,
            ],
          )).rows[0];
          const items = Array.isArray(row?.page?.items) ? row!.page!.items! : [];
          const hasMore = row?.page?.has_more === true && Boolean(row?.page?.next_cursor_id);
          return {
            items,
            has_more: hasMore,
            next_cursor: hasMore
              ? encodeProductLinkCursor({
                  at: row?.page?.next_cursor_at ? String(row.page.next_cursor_at) : null,
                  id: String(row!.page!.next_cursor_id),
                })
              : null,
          };
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        const hasMgmt = (await tx.query<{ ok: boolean }>("select to_regclass('public.management_accounts') is not null as ok")).rows[0]?.ok === true;
        const params: unknown[] = [store.id, store.ownerId];
        const where: string[] = [
          "c.publication_status in ('published', 'pending_review')",
          "exists(select 1 from public.products p where p.store_id = $1::uuid and p.id = any(c.related_product_ids))",
        ];
        if (qNorm) {
          params.push(qNorm);
          const idx = params.length;
          where.push(
            `(strpos(lower(coalesce(c.public_title, '')), $${idx}) > 0`
            + ` or strpos(lower(coalesce(c.title, '')), $${idx}) > 0`
            + ` or strpos(lower(coalesce(pf.display_name, '')), $${idx}) > 0`
            + ` or strpos(lower(c.id::text), $${idx}) > 0`
            + ` or exists(select 1 from public.products p2 where p2.store_id = $1::uuid and p2.id = any(c.related_product_ids) and strpos(lower(coalesce(p2.name, '')), $${idx}) > 0))`,
          );
        }
        if (query.cursor) {
          if (query.cursor.at === null) {
            params.push(query.cursor.id);
            where.push(`(c.published_at is null and c.id < $${params.length}::uuid)`);
          } else {
            params.push(query.cursor.at, query.cursor.id);
            where.push(`(c.published_at is null or (c.published_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid))`);
          }
        }
        params.push(clamped + 1);
        const rows = (await tx.query<Row>(
          `select
            c.id::text as creation_id,
            coalesce(nullif(btrim(c.public_title), ''), nullif(btrim(c.title), ''), '未命名作品') as title,
            c.cover_asset_ref as cover_url,
            c.user_id::text as author_id,
            coalesce(pf.display_name, 'IDO 创作者') as author_name,
            c.published_at,
            case when c.published_at is not null then to_char(c.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') else null end as cursor_at_iso,
            (
              select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name), '[]'::jsonb)
              from public.products p
              where p.store_id = $1::uuid and p.id = any(c.related_product_ids)
            ) as store_products,
            case
              when c.user_id = $2::uuid ${hasMgmt ? "or exists(select 1 from public.management_accounts ma where ma.id = c.user_id and ma.store_id = $1::uuid and ma.status = 'active')" : ""} then 'store_member'
              when exists(
                select 1 from public.store_product_link_authorizations a
                where a.store_id = $1::uuid and a.creator_user_id = c.user_id and a.status = 'approved'
                  and (a.expires_at is null or a.expires_at > statement_timestamp())
                  and (a.scope = 'store' or a.product_id = any(c.related_product_ids))
              ) then 'authorized'
              when exists(
                select 1 from public.order_items oi join public.orders o on o.id = oi.order_id join public.products p on p.id = oi.product_id
                where p.store_id = $1::uuid and p.id = any(c.related_product_ids) and o.user_id = c.user_id
                  and o.payment_status = 'paid' and o.status in ('paid','processing','shipped','completed')
              ) then 'verified_buyer'
              else 'open_or_legacy'
            end as link_source
           from public.creation_projects c
           left join public.profiles pf on pf.id = c.user_id
           where ${where.join(" and ")}
           order by c.published_at desc nulls last, c.id desc
           limit $${params.length}`,
          params,
        )).rows;
        const hasMore = rows.length > clamped;
        const pageRows = rows.slice(0, clamped);
        const last = pageRows.at(-1);
        return {
          items: pageRows.map((r) => ({
            creation_id: String(r.creation_id),
            title: String(r.title),
            cover_url: r.cover_url ? String(r.cover_url) : null,
            author_id: String(r.author_id),
            author_name: String(r.author_name),
            published_at: nullableIso(r.published_at),
            store_products: Array.isArray(r.store_products)
              ? (r.store_products as Array<{ id: string; name: string }>).map((p) => ({ id: String(p.id), name: String(p.name) }))
              : [],
            link_source: r.link_source as StoreLinkedCreationItem["link_source"],
          })),
          has_more: hasMore,
          next_cursor: hasMore && last
            ? encodeProductLinkCursor({
                at: last.cursor_at_iso ? String(last.cursor_at_iso) : null,
                id: String(last.creation_id),
              })
            : null,
        };
      });
    },

    async unlinkStoreCreationProducts(
      principal: IdentityPrincipal,
      creationId: string,
      input: StoreUnlinkInput,
    ): Promise<{ readonly creation_id: string; readonly removed_product_ids: readonly string[]; readonly replayed: boolean }> {
      const fingerprint = sha256Hex({ creationId, reason: input.reason });
      return database.run(async (tx) => {
        if (managed) {
          const row = (await tx.query<{ outcome: string; payload: { creation_id: string; removed_product_ids: string[] } | null }>(
            "select * from ido_trust.store_unlink_creation_products($1::uuid,$2,$3::uuid,$4)",
            [creationId, input.reason, input.idempotencyKey, fingerprint],
          )).rows[0];
          if (!row) throw productLinkError("解除作品商品关联失败", 500, "PRODUCT_LINK_UNLINK_FAILED");
          if ((row.outcome === "ok" || row.outcome === "replay") && row.payload) {
            return {
              creation_id: String(row.payload.creation_id),
              removed_product_ids: Array.isArray(row.payload.removed_product_ids) ? row.payload.removed_product_ids.map(String) : [],
              replayed: row.outcome === "replay",
            };
          }
          if (row.outcome === "conflict") throw productLinkError("同一幂等键已用于其他解除关联操作", 409, "PRODUCT_LINK_IDEMPOTENCY_CONFLICT");
          if (row.outcome === "missing") throw productLinkError("目标作品不存在", 404, "PRODUCT_LINK_CREATION_NOT_FOUND");
          if (row.outcome === "nothing_to_unlink") throw productLinkError("该作品当前未关联本店商品", 409, "PRODUCT_LINK_NOTHING_TO_UNLINK");
          throw productLinkError("解除作品商品关联失败", 500, "PRODUCT_LINK_UNLINK_FAILED");
        }
        const store = await resolveOwnedStoreOrdinary(tx, principal);
        const auditKey = `store-product-link-unlink:${store.id}:${principal.accountId}:${input.idempotencyKey}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [auditKey]);
        const prior = (await tx.query<{ request_fingerprint: string | null; metadata: Record<string, unknown> | null }>(
          "select request_fingerprint, metadata from public.store_product_link_events where source_event_key=$1",
          [auditKey],
        )).rows[0];
        if (prior) {
          if (prior.request_fingerprint !== fingerprint) {
            throw productLinkError("同一幂等键已用于其他解除关联操作", 409, "PRODUCT_LINK_IDEMPOTENCY_CONFLICT");
          }
          return {
            creation_id: String(prior.metadata?.creation_id ?? creationId),
            removed_product_ids: Array.isArray(prior.metadata?.removed_product_ids) ? (prior.metadata.removed_product_ids as string[]).map(String) : [],
            replayed: true,
          };
        }
        const work = (await tx.query<{ id: string; user_id: string; public_title: string | null; title: string | null; related_product_ids: string[] | null }>(
          "select id::text, user_id::text, public_title, title, related_product_ids from public.creation_projects where id=$1::uuid and publication_status in ('published','pending_review') and visibility='public' for update",
          [creationId],
        )).rows[0];
        if (!work) throw productLinkError("目标作品不存在", 404, "PRODUCT_LINK_CREATION_NOT_FOUND");
        const split = (await tx.query<{ removed_ids: string[]; remaining_ids: string[] }>(
          `select
            coalesce(array_agg(r.pid::text order by r.ord) filter (where p.store_id = $2::uuid), '{}'::text[]) as removed_ids,
            coalesce(array_agg(r.pid::text order by r.ord) filter (where p.store_id is distinct from $2::uuid), '{}'::text[]) as remaining_ids
           from unnest(coalesce($1::uuid[], '{}'::uuid[])) with ordinality r(pid, ord)
           left join public.products p on p.id = r.pid`,
          [work.related_product_ids ?? [], store.id],
        )).rows[0];
        const removedIds = split?.removed_ids ?? [];
        const remainingIds = split?.remaining_ids ?? [];
        if (!removedIds.length) {
          throw productLinkError("该作品当前未关联本店商品", 409, "PRODUCT_LINK_NOTHING_TO_UNLINK");
        }
        await tx.query(
          "update public.creation_projects set related_product_ids = $2::uuid[], updated_at = now() where id = $1::uuid",
          [creationId, remainingIds],
        );
        const payload = { creation_id: creationId, removed_product_ids: removedIds };
        await tx.query(
          `insert into public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, source_event_key, request_fingerprint, metadata)
           values($1::uuid, $2::uuid, 'creation_unlink', 'creation', $3::uuid, $4, $5, $6, $7::jsonb)`,
          [store.id, principal.accountId, creationId, input.reason, auditKey, fingerprint, JSON.stringify(payload)],
        );
        const workTitle = (work.public_title ?? work.title ?? "").trim() || "未命名作品";
        await tx.query(
          `insert into public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
           values($1, 'notification.trust.product_unlink', 'creation_project', $2::uuid, $3::uuid, $4::jsonb)
           on conflict (event_key) do nothing`,
          [
            `product-link-unlink-notice:${store.id}:${creationId}:${input.idempotencyKey}`,
            creationId,
            work.user_id,
            JSON.stringify({
              type: "account",
              title: "作品中的商品关联已被店铺解除",
              body: `店铺「${store.name}」已解除作品《${workTitle}》对其商品的关联（原因：${input.reason}），您的作品内容不受影响。`,
              data: { creation_id: creationId, store_id: store.id, removed_product_ids: removedIds },
            }),
          ],
        );
        return { ...payload, replayed: false };
      });
    },
  };
}
