import { randomUUID } from "node:crypto";
import { lockConsumerProfile, restrictedConsumerWrites, reviewFulfillments, reviewItems, visibleReviews } from "./web-consumer-write-paths.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  encodeOrderReviewCursor,
  encodeOrderReviewModerationCursor,
  orderReviewError,
  type MerchantOrderReviewItem,
  type MerchantOrderReviewListQuery,
  type MerchantOrderReviewsPage,
  type OrderReviewCounts,
  type OrderReviewModerationQueueItem,
  type OrderReviewsRepository,
  type PendingOrderReviewItem,
  type SubmittedOrderReviewItem,
  type SubmittedOrderReviewStatus,
} from "../../context/order-reviews.ts";
import {
  isRestrictedOrderReviewRole,
  orderReviewModerationHelperAvailable,
  requireOrderReviewsSchema,
} from "./order-reviews-schema.ts";
import { evaluateOrderReviewTrustRisk } from "./trust-governance-guards.ts";

type Row = Record<string, unknown>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function pgCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : null;
}

function pgConstraint(error: unknown): string {
  return error && typeof error === "object" && "constraint" in error && typeof (error as { constraint?: unknown }).constraint === "string"
    ? (error as { constraint: string }).constraint
    : "";
}

async function setAccount(tx: QueryExecutor, userId: string): Promise<void> {
  await tx.query("select set_config('app.account_id',$1,true)", [userId]);
}

/** Shared item-level review eligibility join & predicate across counts, pending list, and review creation:
 * - Parent order belongs to the buyer and is 'completed'
 * - Item references a product
 * - Item's fulfillment sub-order is 'completed' (cancelled/refunded sibling stores in multi-store orders are excluded;
 *   historical items missing oi.fulfillment_id fall back to the same store's fulfillment on that order, or to parent order
 *   completion only when the order has no fulfillment rows at all)
 * - Item/fulfillment has no refund_confirmed after-sale request. */
const fulfillmentJoinSql = () => `
  left join ${reviewFulfillments()} ofu
    on ofu.id = oi.fulfillment_id
    and ofu.order_id = o.id
`;

const itemEligibleSql = () => `
  o.status = 'completed'
  and oi.product_id is not null
  and (
    (oi.fulfillment_id is not null and ofu.id is not null and ofu.status = 'completed')
    or (
      oi.fulfillment_id is null
      and (
        exists (
          select 1 from ${reviewFulfillments()} sf
          where sf.order_id = o.id and sf.store_id = oi.store_id and sf.status = 'completed'
        )
        or not exists (
          select 1 from ${reviewFulfillments()} anyf
          where anyf.order_id = o.id
        )
      )
    )
  )
  and not exists (
    select 1 from public.after_sale_requests asr
    where asr.order_id = o.id
      and asr.status = 'refund_confirmed'
      and (
        asr.order_item_id = oi.id
        or (asr.order_item_id is null and oi.fulfillment_id is not null and asr.fulfillment_id = oi.fulfillment_id)
      )
  )
`;

const COMPLETED_AT_SQL = "coalesce(ofu.completed_at, o.completed_at, ofu.updated_at, o.updated_at)";

async function readCounts(tx: QueryExecutor, userId: string, orderId: string | null): Promise<OrderReviewCounts> {
  const params: unknown[] = [userId];
  const orderFilter = orderId ? (params.push(orderId), `and o.id = $${params.length}::uuid`) : "";
  const row = (await tx.query<{ pending: string; submitted: string }>(`
    select
      (select count(*)::text from ${reviewItems()} oi
        join public.orders o on o.id = oi.order_id
        ${fulfillmentJoinSql()}
        where o.user_id = $1::uuid ${orderFilter}
          and ${itemEligibleSql()}
          and not exists (select 1 from public.order_item_reviews r where r.order_item_id = oi.id)) as pending,
      (select count(*)::text from public.order_item_reviews r
        join public.orders o on o.id = r.order_id
        where r.user_id = $1::uuid ${orderFilter}) as submitted
  `, params)).rows[0];
  return {
    pending: Number(row?.pending ?? 0),
    submitted: Number(row?.submitted ?? 0),
  };
}

function mapPending(row: Row): PendingOrderReviewItem {
  return {
    order_id: String(row.order_id),
    order_no: String(row.order_no),
    order_item_id: String(row.order_item_id),
    product_id: String(row.product_id),
    product_name: String(row.product_name),
    product_image: row.product_image == null ? null : String(row.product_image),
    variant_name: row.variant_name == null ? null : String(row.variant_name),
    quantity: Number(row.quantity),
    line_total: Number(row.line_total),
    currency: String(row.currency),
    completed_at: iso(row.completed_at),
  };
}

function resolveSubmittedStatus(row: Row): SubmittedOrderReviewStatus {
  const mod = typeof row.moderation_status === "string" ? row.moderation_status : null;
  if (mod === "pending_review") return "pending_review";
  if (mod === "rejected") return "rejected";
  return row.status === "hidden" ? "hidden" : "active";
}

function mapSubmitted(row: Row): SubmittedOrderReviewItem {
  return {
    id: String(row.review_id),
    order_id: String(row.order_id),
    order_no: String(row.order_no),
    order_item_id: String(row.order_item_id),
    product_id: String(row.product_id),
    product_name: String(row.product_name),
    product_image: row.product_image == null ? null : String(row.product_image),
    variant_name: row.variant_name == null ? null : String(row.variant_name),
    reviewer_name: String(row.reviewer_name),
    rating: Number(row.rating),
    body: String(row.body ?? ""),
    status: resolveSubmittedStatus(row),
    moderation_note: row.moderation_note == null ? null : String(row.moderation_note),
    ...(row.merchant_reply !== undefined ? {
      merchant_reply: row.merchant_reply == null ? null : String(row.merchant_reply),
      merchant_replied_at: row.merchant_replied_at == null ? null : iso(row.merchant_replied_at),
    } : {}),
    published_at: iso(row.published_at),
  };
}

function mapMerchantReview(row: Row): MerchantOrderReviewItem {
  return {
    ...mapSubmitted(row),
    merchant_reply: row.merchant_reply == null ? null : String(row.merchant_reply),
    merchant_replied_at: row.merchant_replied_at == null ? null : iso(row.merchant_replied_at),
  };
}

function mapModerationQueueItem(row: Row): OrderReviewModerationQueueItem {
  return {
    ...mapSubmitted(row),
    user_id: String(row.user_id),
    created_at: iso(row.created_at),
    moderated_at: row.moderated_at == null ? null : iso(row.moderated_at),
  };
}

export function createPostgresOrderReviewsRepository(database: Database, managed = false): OrderReviewsRepository {
  const moderationSchema = managed ? "ido_management_book" : "public";
  return {
    listPending(userId, query) {
      return database.run(async tx => {
        await requireOrderReviewsSchema(tx);
        await setAccount(tx, userId);
        const counts = await readCounts(tx, userId, query.orderId);
        const params: unknown[] = [userId, query.limit + 1];
        const filters = [
          "o.user_id = $1::uuid",
          `(${itemEligibleSql()})`,
          "not exists (select 1 from public.order_item_reviews r where r.order_item_id = oi.id)",
        ];
        if (query.orderId) {
          params.push(query.orderId);
          filters.push(`o.id = $${params.length}::uuid`);
        }
        if (query.cursor) {
          params.push(query.cursor.at, query.cursor.id);
          filters.push(`(${COMPLETED_AT_SQL}, oi.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
        }
        const rows = (await tx.query<Row>(`
          select
            o.id::text as order_id,
            o.order_no,
            oi.id::text as order_item_id,
            oi.product_id::text as product_id,
            oi.product_name,
            oi.product_image,
            pv.name as variant_name,
            oi.quantity,
            oi.line_total,
            o.currency,
            ${COMPLETED_AT_SQL} as completed_at,
            to_char(${COMPLETED_AT_SQL} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
          from ${reviewItems()} oi
          join public.orders o on o.id = oi.order_id
          ${fulfillmentJoinSql()}
          left join public.product_variants pv on pv.id = oi.variant_id
          where ${filters.join(" and ")}
          order by ${COMPLETED_AT_SQL} desc, oi.id desc
          limit $2
        `, params)).rows;
        const hasMore = rows.length > query.limit;
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        return {
          items: page.map(mapPending),
          counts,
          nextCursor: hasMore && last
            ? encodeOrderReviewCursor("pending", last.cursor_at ?? last.completed_at, last.order_item_id, userId, query.orderId)
            : null,
        };
      });
    },

    listSubmitted(userId, query) {
      return database.run(async tx => {
        await requireOrderReviewsSchema(tx);
        await setAccount(tx, userId);
        const counts = await readCounts(tx, userId, query.orderId);
        const params: unknown[] = [userId, query.limit + 1];
        const filters = ["r.user_id = $1::uuid"];
        if (query.orderId) {
          params.push(query.orderId);
          filters.push(`r.order_id = $${params.length}::uuid`);
        }
        if (query.cursor) {
          params.push(query.cursor.at, query.cursor.id);
          filters.push(`(pr.published_at, r.order_item_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
        }
        const hasReplyCol = Boolean((await tx.query<{ present: boolean }>(
          `select exists(select 1 from information_schema.columns where table_schema='public' and table_name='order_item_reviews' and column_name='merchant_reply') as present`,
        )).rows[0]?.present);
        const replyCols = hasReplyCol
          ? "r.merchant_reply, r.merchant_replied_at,"
          : "null::text as merchant_reply, null::timestamptz as merchant_replied_at,";
        const rows = (await tx.query<Row>(`
          select
            r.review_id::text as review_id,
            r.order_id::text as order_id,
            o.order_no,
            r.order_item_id::text as order_item_id,
            pr.product_id::text as product_id,
            oi.product_name,
            oi.product_image,
            pv.name as variant_name,
            pr.reviewer_name,
            pr.rating,
            pr.body,
            pr.status,
            r.moderation_status,
            r.moderation_note,
            ${replyCols}
            pr.published_at,
            to_char(pr.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
          from public.order_item_reviews r
          join ${visibleReviews()} pr on pr.id = r.review_id
          join ${reviewItems()} oi on oi.id = r.order_item_id
          join public.orders o on o.id = r.order_id
          left join public.product_variants pv on pv.id = oi.variant_id
          where ${filters.join(" and ")}
          order by pr.published_at desc, r.order_item_id desc
          limit $2
        `, params)).rows;
        const hasMore = rows.length > query.limit;
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        return {
          items: page.map(mapSubmitted),
          counts,
          nextCursor: hasMore && last
            ? encodeOrderReviewCursor("submitted", last.cursor_at ?? last.published_at, last.order_item_id, userId, query.orderId)
            : null,
        };
      });
    },

    createReview(userId, orderId, input, key, fingerprint, decision) {
      return database.run(async tx => {
        await requireOrderReviewsSchema(tx);
        await setAccount(tx, userId);
        const eventKey = `order-review:${userId}:${key}`;
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);

        const replay = (await tx.query<Row>(`
          select
            r.request_fingerprint,
            r.review_id::text as review_id,
            r.order_id::text as order_id,
            o.order_no,
            r.order_item_id::text as order_item_id,
            pr.product_id::text as product_id,
            oi.product_name,
            oi.product_image,
            pv.name as variant_name,
            pr.reviewer_name,
            pr.rating,
            pr.body,
            pr.status,
            r.moderation_status,
            r.moderation_note,
            pr.published_at
          from public.order_item_reviews r
          join ${visibleReviews()} pr on pr.id = r.review_id
          join ${reviewItems()} oi on oi.id = r.order_item_id
          join public.orders o on o.id = r.order_id
          left join public.product_variants pv on pv.id = oi.variant_id
          where r.source_event_key = $1
        `, [eventKey])).rows[0];
        if (replay) {
          if (replay.request_fingerprint !== fingerprint || String(replay.order_id) !== orderId) {
            throw orderReviewError("幂等键已用于其他评价请求", 409, "ORDER_REVIEW_IDEMPOTENCY_CONFLICT");
          }
          return { status: 200, item: mapSubmitted(replay), replayed: true };
        }

        const profile = await lockConsumerProfile(tx,userId);
        if (!profile || profile.account_status !== "active") {
          throw orderReviewError("当前账号不可提交评价", 403, "ORDER_REVIEW_ACCOUNT_INACTIVE");
        }

        const order = (await tx.query<{ id: string; order_no: string; status: string }>(
          restrictedConsumerWrites() ? "select * from ido_consumer_writes.lock_order($1::uuid) where $2::uuid=nullif(current_setting('app.account_id',true),'')::uuid" :
            "select id::text, order_no, status from public.orders where id = $1::uuid and user_id = $2::uuid for share",
          [orderId, userId],
        )).rows[0];
        if (!order) {
          throw orderReviewError("订单不存在或无权评价", 404, "ORDER_NOT_FOUND");
        }
        if (order.status !== "completed") {
          throw orderReviewError("仅已完成的订单支持评价", 409, "ORDER_REVIEW_NOT_COMPLETED");
        }

        // Serialize concurrent attempts against the same order_item_id with different idempotency keys.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`order-review-item:${input.orderItemId}`]);

        const item = (await tx.query<Row>(`
          select
            oi.id::text as order_item_id,
            oi.product_id::text as product_id,
            oi.product_name,
            oi.product_image,
            pv.name as variant_name,
            (${itemEligibleSql()}) as eligible
          from ${reviewItems()} oi
          join public.orders o on o.id = oi.order_id
          ${fulfillmentJoinSql()}
          left join public.product_variants pv on pv.id = oi.variant_id
          where oi.id = $1::uuid and oi.order_id = $2::uuid and o.user_id = $3::uuid
        `, [input.orderItemId, orderId, userId])).rows[0];
        if (!item || !item.product_id) {
          throw orderReviewError("该订单商品不存在或已下架，无法评价", 404, "ORDER_ITEM_NOT_FOUND");
        }
        if (item.eligible !== true) {
          throw orderReviewError("该订单商品已取消、已退款或尚未完成履约，无法评价", 409, "ORDER_ITEM_NOT_REVIEWABLE");
        }

        const existing = (await tx.query<{ review_id: string }>(
          "select review_id::text from public.order_item_reviews where order_item_id = $1::uuid",
          [input.orderItemId],
        )).rows[0];
        if (existing) {
          throw orderReviewError("该商品已经评价过了", 409, "ORDER_ITEM_ALREADY_REVIEWED");
        }

        const reviewRisk = await evaluateOrderReviewTrustRisk(tx, userId, orderId, input.orderItemId, input.rating);
        const effectiveHeld = decision === "review" || reviewRisk.requireModeration;
        const reviewId = randomUUID();
        const reviewerName = input.anonymous
          ? "匿名买家"
          : (profile.display_name?.trim() || "具象用户");
        const reviewStatus = effectiveHeld ? "hidden" : "active";
        const moderationStatus: SubmittedOrderReviewStatus = effectiveHeld ? "pending_review" : "active";

        let inserted: {published_at:Date|string} | undefined;
        try {
          if (restrictedConsumerWrites()) {
            inserted = (await tx.query<{published_at:Date|string}>(`select ido_consumer_writes.submit_review(
              $1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text,$6::boolean,$7::boolean,$8::text,$9::text) published_at`,
              [orderId,input.orderItemId,reviewId,input.rating,input.body,input.anonymous,effectiveHeld,eventKey,fingerprint])).rows[0];
          } else {
            inserted = (await tx.query<{published_at:Date|string}>(`insert into public.product_reviews(id, product_id, reviewer_name, rating, body, status)
              values($1::uuid,$2::uuid,$3,$4,$5,$6) returning published_at`,
              [reviewId,item.product_id,reviewerName,input.rating,input.body,reviewStatus])).rows[0];
            await tx.query(`insert into public.order_item_reviews(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint)
              values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7)`,
              [input.orderItemId,orderId,userId,reviewId,moderationStatus,eventKey,fingerprint]);
          }
          if (!inserted) throw orderReviewError("评价保存失败，请重试",500,"ORDER_REVIEW_WRITE_FAILED");
        } catch (error) {
          if (pgCode(error) === "P4230") {
            throw orderReviewError("不可评价自己经营店铺的商品", 403, "ORDER_REVIEW_SELF_DEALING_FORBIDDEN");
          }
          if (pgCode(error) === "23505") {
            const constraint = pgConstraint(error);
            if (constraint.includes("source_event_key")) {
              throw orderReviewError("幂等键已用于其他评价请求", 409, "ORDER_REVIEW_IDEMPOTENCY_CONFLICT");
            }
            throw orderReviewError("该商品已经评价过了", 409, "ORDER_ITEM_ALREADY_REVIEWED");
          }
          throw error;
        }

        return {
          status: 201,
          replayed: false,
          item: {
            id: reviewId,
            order_id: orderId,
            order_no: order.order_no,
            order_item_id: input.orderItemId,
            product_id: String(item.product_id),
            product_name: String(item.product_name),
            product_image: item.product_image == null ? null : String(item.product_image),
            variant_name: item.variant_name == null ? null : String(item.variant_name),
            reviewer_name: reviewerName,
            rating: input.rating,
            body: input.body,
            status: moderationStatus,
            moderation_note: null,
            published_at: iso(inserted.published_at),
          },
        };
      });
    },

    listModerationQueue(actorId, query) {
      return database.run(async tx => {
        await requireOrderReviewsSchema(tx);
        await setAccount(tx, actorId);
        let rows: readonly Row[];
        if (await orderReviewModerationHelperAvailable(tx)) {
          rows = (await tx.query<Row>(
            `select * from ${moderationSchema}.read_order_review_moderation_queue($1::uuid, $2, $3::timestamptz, $4::uuid, $5::integer)`,
            [actorId, query.status, query.cursor?.at ?? null, query.cursor?.id ?? null, query.limit + 1],
          )).rows;
        } else {
          if (await isRestrictedOrderReviewRole(tx)) {
            throw orderReviewError("订单评价审核函数尚未安装，请联系运维执行安装脚本", 503, "ORDER_REVIEWS_SCHEMA_REQUIRED");
          }
          const params: unknown[] = [query.limit + 1];
          const filters: string[] = [];
          if (query.status !== "all") {
            params.push(query.status);
            filters.push(`r.moderation_status = $${params.length}`);
          }
          if (query.cursor) {
            params.push(query.cursor.at, query.cursor.id);
            filters.push(`(r.created_at, r.review_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
          }
          const whereSql = filters.length ? `where ${filters.join(" and ")}` : "";
          const hasReplyCol = Boolean((await tx.query<{ ok: boolean }>(
            "select exists(select 1 from pg_attribute where attrelid=to_regclass('public.order_item_reviews') and attname='merchant_reply' and not attisdropped) as ok",
          )).rows[0]?.ok);
          rows = (await tx.query<Row>(`
            select
              r.review_id::text as review_id,
              r.order_id::text as order_id,
              o.order_no,
              r.order_item_id::text as order_item_id,
              r.user_id::text as user_id,
              pr.product_id::text as product_id,
              oi.product_name,
              oi.product_image,
              pv.name as variant_name,
              pr.reviewer_name,
              pr.rating,
              pr.body,
              pr.status,
              r.moderation_status,
              r.moderation_note,
              ${hasReplyCol ? "r.merchant_reply, r.merchant_replied_at" : "null::text as merchant_reply, null::timestamptz as merchant_replied_at"},
              r.created_at,
              r.moderated_at,
              pr.published_at,
              to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
            from public.order_item_reviews r
            join ${visibleReviews()} pr on pr.id = r.review_id
            join ${reviewItems()} oi on oi.id = r.order_item_id
            join public.orders o on o.id = r.order_id
            left join public.product_variants pv on pv.id = oi.variant_id
            ${whereSql}
            order by r.created_at desc, r.review_id desc
            limit $1
          `, params)).rows;
        }
        const hasMore = rows.length > query.limit;
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        return {
          items: page.map(mapModerationQueueItem),
          nextCursor: hasMore && last
            ? encodeOrderReviewModerationCursor(query.status, last.cursor_at ?? last.created_at, last.review_id, actorId)
            : null,
        };
      });
    },

    moderateReview(actorId, reviewId, action, reason, key, fingerprint) {
      return database.run(async tx => {
        await requireOrderReviewsSchema(tx);
        await setAccount(tx, actorId);
        const auditKey = `order-review-moderation-audit:${actorId}:${key}`;
        if (await orderReviewModerationHelperAvailable(tx)) {
          try {
            const moderated = (await tx.query<Row & { replayed: boolean }>(
              `select * from ${moderationSchema}.moderate_order_item_review($1::uuid, $2::uuid, $3, $4, $5, $6)`,
              [actorId, reviewId, action, reason, auditKey, fingerprint],
            )).rows[0];
            if (!moderated) {
              throw orderReviewError("商品评价不存在", 404, "ORDER_REVIEW_NOT_FOUND");
            }
            return {
              status: 200,
              replayed: moderated.replayed === true,
              item: mapSubmitted(moderated),
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : "";
            if (message.includes("ORDER_REVIEW_MODERATION_FORBIDDEN")) {
              throw orderReviewError("无权审核该商品评价", 403, "ORDER_REVIEW_MODERATION_FORBIDDEN");
            }
            if (message.includes("ORDER_REVIEW_MODERATION_IDEMPOTENCY_CONFLICT")) {
              throw orderReviewError("幂等键已用于其他评价审核操作", 409, "ORDER_REVIEW_MODERATION_IDEMPOTENCY_CONFLICT");
            }
            if (message.includes("ORDER_REVIEW_NOT_FOUND")) {
              throw orderReviewError("商品评价不存在", 404, "ORDER_REVIEW_NOT_FOUND");
            }
            if (message.includes("ORDER_REVIEW_MODERATION_STATE_CONFLICT")) {
              throw orderReviewError("该商品评价当前状态不允许执行此操作", 409, "ORDER_REVIEW_MODERATION_STATE_CONFLICT");
            }
            throw error;
          }
        }
        if (await isRestrictedOrderReviewRole(tx)) {
          throw orderReviewError("订单评价审核函数尚未安装，请联系运维执行安装脚本", 503, "ORDER_REVIEWS_SCHEMA_REQUIRED");
        }
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [auditKey]);

        const replayAudit = (await tx.query<{ resource_id: string; metadata: Record<string, unknown> }>(
          "select resource_id::text, metadata from public.platform_admin_audit_events where source_event_key = $1",
          [auditKey],
        )).rows[0];
        if (replayAudit) {
          if (replayAudit.resource_id !== reviewId || replayAudit.metadata?.request_fingerprint !== fingerprint) {
            throw orderReviewError("幂等键已用于其他评价审核操作", 409, "ORDER_REVIEW_MODERATION_IDEMPOTENCY_CONFLICT");
          }
          const existing = (await tx.query<Row>(`
            select
              r.review_id::text as review_id, r.order_id::text as order_id, o.order_no,
              r.order_item_id::text as order_item_id, pr.product_id::text as product_id,
              oi.product_name, oi.product_image, pv.name as variant_name,
              pr.reviewer_name, pr.rating, pr.body, pr.status,
              r.moderation_status, r.moderation_note, pr.published_at
            from public.order_item_reviews r
            join ${visibleReviews()} pr on pr.id = r.review_id
            join ${reviewItems()} oi on oi.id = r.order_item_id
            join public.orders o on o.id = r.order_id
            left join public.product_variants pv on pv.id = oi.variant_id
            where r.review_id = $1::uuid
          `, [reviewId])).rows[0];
          if (!existing) throw orderReviewError("商品评价不存在", 404, "ORDER_REVIEW_NOT_FOUND");
          return { status: 200, item: mapSubmitted(existing), replayed: true };
        }

        const current = (await tx.query<Row>(`
          select
            r.review_id::text as review_id, r.order_id::text as order_id, o.order_no,
            r.order_item_id::text as order_item_id, r.user_id::text as user_id,
            pr.product_id::text as product_id, oi.product_name, oi.product_image,
            pv.name as variant_name, pr.reviewer_name, pr.rating, pr.body, pr.status,
            r.moderation_status, r.moderation_note, pr.published_at
          from public.order_item_reviews r
          join ${visibleReviews()} pr on pr.id = r.review_id
          join ${reviewItems()} oi on oi.id = r.order_item_id
          join public.orders o on o.id = r.order_id
          left join public.product_variants pv on pv.id = oi.variant_id
          where r.review_id = $1::uuid
          for update of r, pr
        `, [reviewId])).rows[0];
        if (!current) {
          throw orderReviewError("商品评价不存在", 404, "ORDER_REVIEW_NOT_FOUND");
        }
        if (current.moderation_status !== "pending_review" && !(action === "reject" && current.moderation_status === "active")) {
          throw orderReviewError("该商品评价当前状态不允许执行此操作", 409, "ORDER_REVIEW_MODERATION_STATE_CONFLICT");
        }

        const nextModerationStatus: SubmittedOrderReviewStatus = action === "approve" ? "active" : "rejected";
        const nextPublicStatus = action === "approve" ? "active" : "hidden";

        await tx.query(
          "update public.product_reviews set status = $2 where id = $1::uuid",
          [reviewId, nextPublicStatus],
        );
        await tx.query(
          `update public.order_item_reviews
           set moderation_status = $2, moderation_note = $3, moderated_by = $4::uuid, moderated_at = now()
           where review_id = $1::uuid`,
          [reviewId, nextModerationStatus, reason, actorId],
        );
        await tx.query(
          `insert into public.platform_admin_audit_events(
             actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata
           ) values($1::uuid, 'platform.content.moderate', $2, 'order_review', $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)`,
          [
            actorId,
            `order_review.${action}`,
            reviewId,
            auditKey,
            reason,
            JSON.stringify({ moderation_status: current.moderation_status, public_status: current.status }),
            JSON.stringify({ moderation_status: nextModerationStatus, public_status: nextPublicStatus }),
            JSON.stringify({ request_fingerprint: fingerprint, order_id: current.order_id, order_item_id: current.order_item_id }),
          ],
        );

        return {
          status: 200,
          replayed: false,
          item: mapSubmitted({
            ...current,
            status: nextPublicStatus,
            moderation_status: nextModerationStatus,
            moderation_note: reason,
          }),
        };
      });
    },

    listMerchantReviews(actorId: string, query: MerchantOrderReviewListQuery): Promise<MerchantOrderReviewsPage> {
      return database.run(async tx => {
        if (managed) {
          const row = (await tx.query<{ payload: MerchantOrderReviewsPage }>(
            "select ido_management_ops.store_reviews_list($1, $2) as payload",
            [query.filter, query.limit],
          )).rows[0];
          return row?.payload ?? { items: [], summary: { total: 0, avg_rating: 0, unreplied_count: 0, positive_rate: 100 } };
        }
        const tableExists = (await tx.query<{ present: boolean }>("select to_regclass('public.order_item_reviews') is not null as present")).rows[0]?.present;
        if (!tableExists) {
          return { items: [], summary: { total: 0, avg_rating: 0, unreplied_count: 0, positive_rate: 100 } };
        }
        const store = (await tx.query<{ id: string }>(
          `select s.id::text as id from public.stores s
           where s.status = 'active' and (s.owner_id = $1::uuid or exists (
             select 1 from public.management_accounts ma
             where ma.id = $1::uuid and ma.store_id = s.id and ma.status = 'active' and ma.account_domain = 'store'
           )) limit 1`,
          [actorId],
        )).rows[0];
        if (!store) throw orderReviewError("未找到当前账号对应的有效店铺", 403, "ORDER_REVIEW_STORE_REQUIRED");
        const hasReplyCol = (await tx.query<{ present: boolean }>(
          `select exists(select 1 from information_schema.columns where table_schema='public' and table_name='order_item_reviews' and column_name='merchant_reply') as present`,
        )).rows[0]?.present;
        const replyCols = hasReplyCol
          ? "r.merchant_reply, r.merchant_replied_at"
          : "null::text as merchant_reply, null::timestamptz as merchant_replied_at";
        const summaryRow = (await tx.query<{ total: number; avg_rating: string; unreplied_count: number; positive_count: number }>(
          `select
             count(*)::int as total,
             coalesce(round(avg(pr.rating)::numeric, 1), 0)::text as avg_rating,
             count(*) filter (where ${hasReplyCol ? "r.merchant_reply is null or btrim(r.merchant_reply) = ''" : "true"})::int as unreplied_count,
             count(*) filter (where pr.rating >= 4)::int as positive_count
           from public.order_item_reviews r
           join public.product_reviews pr on pr.id = r.review_id
           join public.order_items oi on oi.id = r.order_item_id
           where oi.store_id = $1::uuid and r.moderation_status = 'active' and pr.status = 'active'`,
          [store.id],
        )).rows[0] ?? { total: 0, avg_rating: "0", unreplied_count: 0, positive_count: 0 };
        const filterSql = query.filter === "unreplied"
          ? (hasReplyCol ? "and (r.merchant_reply is null or btrim(r.merchant_reply) = '')" : "")
          : query.filter === "low"
            ? "and pr.rating <= 3"
            : "";
        const rows = (await tx.query<Row>(
          `select
             r.review_id::text as review_id, r.order_id::text as order_id, o.order_no,
             r.order_item_id::text as order_item_id, pr.product_id::text as product_id,
             oi.product_name, oi.product_image, pv.name as variant_name,
             pr.reviewer_name, pr.rating, pr.body, pr.status,
             r.moderation_status, r.moderation_note, ${replyCols}, pr.published_at
           from public.order_item_reviews r
           join public.product_reviews pr on pr.id = r.review_id
           join public.order_items oi on oi.id = r.order_item_id
           join public.orders o on o.id = r.order_id
           left join public.product_variants pv on pv.id = oi.variant_id
           where oi.store_id = $1::uuid and r.moderation_status = 'active' and pr.status = 'active' ${filterSql}
           order by pr.published_at desc, r.review_id desc
           limit $2`,
          [store.id, query.limit],
        )).rows;
        const total = Number(summaryRow.total ?? 0);
        return {
          items: rows.map(mapMerchantReview),
          summary: {
            total,
            avg_rating: Number(summaryRow.avg_rating ?? 0),
            unreplied_count: Number(summaryRow.unreplied_count ?? 0),
            positive_rate: total > 0 ? Math.round((Number(summaryRow.positive_count ?? 0) / total) * 100) : 100,
          },
        };
      });
    },

    replyMerchantReview(actorId: string, reviewId: string, reply: string, _key: string): Promise<{ readonly item: MerchantOrderReviewItem; readonly replayed: boolean }> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ item: MerchantOrderReviewItem; replayed: boolean }>(
              "select * from ido_management_ops.store_reviews_reply($1::uuid, $2)",
              [reviewId, reply],
            )).rows[0];
            if (!row) throw orderReviewError("商品评价不存在或不属于当前店铺", 404, "ORDER_REVIEW_NOT_FOUND");
            return { item: row.item, replayed: Boolean(row.replayed) };
          } catch (error) {
            const msg = error instanceof Error ? error.message : "";
            if (msg.includes("ORDER_REVIEW_NOT_FOUND")) {
              throw orderReviewError("商品评价不存在或不属于当前店铺", 404, "ORDER_REVIEW_NOT_FOUND");
            }
            if (msg.includes("ORDER_REVIEW_NOT_PUBLISHED")) {
              throw orderReviewError("该评价尚未审核公开或已隐藏，暂不可回复", 409, "ORDER_REVIEW_NOT_PUBLISHED");
            }
            if (msg.includes("ORDER_REVIEW_ALREADY_REPLIED")) {
              throw orderReviewError("该评价已回复过，请勿重复覆盖", 409, "ORDER_REVIEW_ALREADY_REPLIED");
            }
            throw error;
          }
        }
        await requireOrderReviewsSchema(tx);
        const store = (await tx.query<{ id: string }>(
          `select s.id::text as id from public.stores s
           where s.status = 'active' and (s.owner_id = $1::uuid or exists (
             select 1 from public.management_accounts ma
             where ma.id = $1::uuid and ma.store_id = s.id and ma.status = 'active' and ma.account_domain = 'store'
           )) limit 1`,
          [actorId],
        )).rows[0];
        if (!store) throw orderReviewError("未找到当前账号对应的有效店铺", 403, "ORDER_REVIEW_STORE_REQUIRED");
        const current = (await tx.query<Row>(
          `select r.review_id::text as review_id, r.order_id::text as order_id, o.order_no,
                  r.order_item_id::text as order_item_id, pr.product_id::text as product_id,
                  oi.product_name, oi.product_image, pv.name as variant_name,
                  pr.reviewer_name, pr.rating, pr.body, pr.status,
                  r.moderation_status, r.moderation_note, r.merchant_reply, r.merchant_replied_at, pr.published_at
           from public.order_item_reviews r
           join public.product_reviews pr on pr.id = r.review_id
           join public.order_items oi on oi.id = r.order_item_id
           join public.orders o on o.id = r.order_id
           left join public.product_variants pv on pv.id = oi.variant_id
           where r.review_id = $1::uuid and oi.store_id = $2::uuid
           for update of r`,
          [reviewId, store.id],
        )).rows[0];
        if (!current) throw orderReviewError("商品评价不存在或不属于当前店铺", 404, "ORDER_REVIEW_NOT_FOUND");
        if (current.moderation_status !== "active" || current.status !== "active") {
          throw orderReviewError("该评价尚未审核公开或已隐藏，暂不可回复", 409, "ORDER_REVIEW_NOT_PUBLISHED");
        }
        if (current.merchant_reply && String(current.merchant_reply).trim() === reply) {
          return { item: mapMerchantReview(current), replayed: true };
        }
        if (current.merchant_reply && String(current.merchant_reply).trim().length > 0) {
          throw orderReviewError("该评价已回复过，请勿重复覆盖", 409, "ORDER_REVIEW_ALREADY_REPLIED");
        }
        const updated = (await tx.query<{ merchant_replied_at: unknown }>(
          `update public.order_item_reviews
           set merchant_reply = $2, merchant_replied_at = now(), merchant_replied_by = $3::uuid
           where review_id = $1::uuid
           returning merchant_replied_at`,
          [reviewId, reply, actorId],
        )).rows[0]!;
        return {
          item: mapMerchantReview({
            ...current,
            merchant_reply: reply,
            merchant_replied_at: updated.merchant_replied_at,
          }),
          replayed: false,
        };
      });
    },
  };
}
