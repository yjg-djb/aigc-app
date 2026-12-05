import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  encodeOrderReviewCursor,
  orderReviewError,
  type OrderReviewCounts,
  type OrderReviewsRepository,
  type PendingOrderReviewItem,
  type SubmittedOrderReviewItem,
} from "../../context/order-reviews.ts";
import { ensureOrderReviewsSchema } from "./order-reviews-schema.ts";

type Row = Record<string, unknown>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

async function setAccount(tx: QueryExecutor, userId: string): Promise<void> {
  await tx.query("select set_config('app.account_id',$1,true)", [userId]);
}

async function readCounts(tx: QueryExecutor, userId: string, orderId: string | null): Promise<OrderReviewCounts> {
  const params: unknown[] = [userId];
  const orderFilter = orderId ? (params.push(orderId), `and o.id = $${params.length}::uuid`) : "";
  const row = (await tx.query<{ pending: string; submitted: string }>(`
    select
      (select count(*)::text from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where o.user_id = $1::uuid and o.status = 'completed' and oi.product_id is not null ${orderFilter}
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
    status: row.status === "hidden" ? "hidden" : "active",
    published_at: iso(row.published_at),
  };
}

export function createPostgresOrderReviewsRepository(database: Database): OrderReviewsRepository {
  return {
    listPending(userId, query) {
      return database.run(async tx => {
        await ensureOrderReviewsSchema(tx);
        await setAccount(tx, userId);
        const counts = await readCounts(tx, userId, query.orderId);
        const params: unknown[] = [userId, query.limit + 1];
        const filters = [
          "o.user_id = $1::uuid",
          "o.status = 'completed'",
          "oi.product_id is not null",
          "not exists (select 1 from public.order_item_reviews r where r.order_item_id = oi.id)",
        ];
        if (query.orderId) {
          params.push(query.orderId);
          filters.push(`o.id = $${params.length}::uuid`);
        }
        if (query.cursor) {
          params.push(query.cursor.at, query.cursor.id);
          filters.push(`(coalesce(o.completed_at, o.updated_at), oi.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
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
            coalesce(o.completed_at, o.updated_at) as completed_at,
            coalesce(o.completed_at, o.updated_at)::text as cursor_at
          from public.order_items oi
          join public.orders o on o.id = oi.order_id
          left join public.product_variants pv on pv.id = oi.variant_id
          where ${filters.join(" and ")}
          order by coalesce(o.completed_at, o.updated_at) desc, oi.id desc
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
        await ensureOrderReviewsSchema(tx);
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
            pr.published_at,
            pr.published_at::text as cursor_at
          from public.order_item_reviews r
          join public.product_reviews pr on pr.id = r.review_id
          join public.order_items oi on oi.id = r.order_item_id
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
        await ensureOrderReviewsSchema(tx);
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
            pr.published_at
          from public.order_item_reviews r
          join public.product_reviews pr on pr.id = r.review_id
          join public.order_items oi on oi.id = r.order_item_id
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

        const profile = (await tx.query<{ display_name: string | null; account_status: string }>(
          "select display_name, account_status from public.profiles where id = $1::uuid for share",
          [userId],
        )).rows[0];
        if (!profile || profile.account_status !== "active") {
          throw orderReviewError("当前账号不可提交评价", 403, "ORDER_REVIEW_ACCOUNT_INACTIVE");
        }

        const order = (await tx.query<{ id: string; order_no: string; status: string }>(
          "select id::text, order_no, status from public.orders where id = $1::uuid and user_id = $2::uuid for share",
          [orderId, userId],
        )).rows[0];
        if (!order) {
          throw orderReviewError("订单不存在或无权评价", 404, "ORDER_NOT_FOUND");
        }
        if (order.status !== "completed") {
          throw orderReviewError("仅已完成的订单支持评价", 409, "ORDER_REVIEW_NOT_COMPLETED");
        }

        const item = (await tx.query<Row>(`
          select oi.id::text as order_item_id, oi.product_id::text as product_id, oi.product_name, oi.product_image, pv.name as variant_name
          from public.order_items oi
          left join public.product_variants pv on pv.id = oi.variant_id
          where oi.id = $1::uuid and oi.order_id = $2::uuid
        `, [input.orderItemId, orderId])).rows[0];
        if (!item || !item.product_id) {
          throw orderReviewError("该订单商品不存在或已下架，无法评价", 404, "ORDER_ITEM_NOT_FOUND");
        }

        const existing = (await tx.query<{ review_id: string }>(
          "select review_id::text from public.order_item_reviews where order_item_id = $1::uuid",
          [input.orderItemId],
        )).rows[0];
        if (existing) {
          throw orderReviewError("该商品已经评价过了", 409, "ORDER_ITEM_ALREADY_REVIEWED");
        }

        const reviewId = randomUUID();
        const reviewerName = input.anonymous
          ? "匿名买家"
          : (profile.display_name?.trim() || "具象用户");
        const reviewStatus = decision === "review" ? "hidden" : "active";

        const inserted = (await tx.query<{ published_at: Date | string }>(`
          insert into public.product_reviews(id, product_id, reviewer_name, rating, body, status)
          values($1::uuid, $2::uuid, $3, $4, $5, $6)
          returning published_at
        `, [reviewId, item.product_id, reviewerName, input.rating, input.body, reviewStatus])).rows[0];
        if (!inserted) {
          throw orderReviewError("评价保存失败，请重试", 500, "ORDER_REVIEW_WRITE_FAILED");
        }

        await tx.query(`
          insert into public.order_item_reviews(order_item_id, order_id, user_id, review_id, source_event_key, request_fingerprint)
          values($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6)
        `, [input.orderItemId, orderId, userId, reviewId, eventKey, fingerprint]);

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
            status: reviewStatus,
            published_at: iso(inserted.published_at),
          },
        };
      });
    },
  };
}
