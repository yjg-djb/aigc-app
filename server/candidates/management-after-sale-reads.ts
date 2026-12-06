import type { Database } from "../core/database.ts";
import {
  afterSaleError, encodeAfterSaleListCursor, normalizeAfterSaleListQuery,
  publicAfterSaleRequest, requireAfterSaleUuid, type AfterSaleProjectionRow,
} from "../context/after-sales.ts";

const prefix = "/api/admin/after-sales";
const detail = /^\/api\/admin\/after-sales\/([^/]+)$/u;

export function isPlatformAfterSaleRead(method: string, path: string): boolean {
  return method === "GET" && (path === prefix || detail.test(path));
}

/** This scoped connection exposes only the fields returned by the original after-sales API. */
export async function readPlatformAfterSales(db: Database, actor: string, url: URL) {
  if (url.pathname !== prefix) {
    const match = detail.exec(url.pathname);
    const id = requireAfterSaleUuid(decodeURIComponent(match?.[1] ?? ""), "售后单");
    const result = await db.query<AfterSaleProjectionRow>(
      "select * from ido_platform_book.after_sale_cases where id=$1::uuid", [id]);
    if (!result.rows[0]) throw afterSaleError("售后申请不存在或当前账号无权读取", 404, "AFTER_SALE_NOT_FOUND");
    return publicAfterSaleRequest(result.rows[0]);
  }

  const params = url.searchParams;
  const {status, orderId, reasonCode, cursor, limit} = normalizeAfterSaleListQuery({
    status: params.get("status"), orderId: params.get("orderId"), reasonCode: params.get("reason_code"),
    cursor: params.get("cursor"), limit: params.get("limit"),
  }, actor, "platform");
  const result = await db.query<AfterSaleProjectionRow & {cursor_at: string}>(`
    select c.*, to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
    from ido_platform_book.after_sale_cases c
    where ($1::text is null or status=$1)
      and ($2::uuid is null or order_id=$2)
      and ($3::text is null or reason_code=$3)
      and ($4::timestamptz is null or (created_at,id)<($4,$5::uuid))
    order by created_at desc,id desc limit $6`,
    [status === "all" ? null : status, orderId, reasonCode ?? null, cursor?.at ?? null, cursor?.id ?? null, limit + 1]);
  const page = result.rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(publicAfterSaleRequest),
    next_cursor: last && result.rows.length > limit
      ? encodeAfterSaleListCursor(last.cursor_at, last.id, actor, "platform", status, orderId, reasonCode ?? null)
      : null,
  };
}
