import type { Database } from "../core/database.ts";
import {
  afterSaleError, encodeAfterSaleListCursor, normalizeAfterSaleListQuery,
  publicAfterSaleRequest, requireAfterSaleUuid, type AfterSaleProjectionRow,
} from "../context/after-sales.ts";

const route = /^\/api\/(admin|merchant)\/after-sales(?:\/([^/]+))?$/u;

interface AfterSaleRead {
  role: "merchant" | "platform";
  id: string | undefined;
}

export function managementAfterSaleRead(method: string, path: string): AfterSaleRead | null {
  const match = method === "GET" ? route.exec(path) : null;
  if (!match) return null;
  return {role: match[1] === "merchant" ? "merchant" : "platform", id: match[2]};
}

/** This scoped connection exposes only the fields returned by the original after-sales API. */
export async function readManagementAfterSales(db: Database, actor: string, url: URL, target: AfterSaleRead) {
  const {role} = target;
  const cases = role === "merchant" ? "ido_store_book.after_sale_cases" : "ido_platform_book.after_sale_cases";
  if (target.id !== undefined) {
    const id = requireAfterSaleUuid(decodeURIComponent(target.id), "售后单");
    const result = await db.query<AfterSaleProjectionRow>(
      `select * from ${cases} where id=$1::uuid`, [id]);
    if (!result.rows[0]) throw afterSaleError("售后申请不存在或当前账号无权读取", 404, "AFTER_SALE_NOT_FOUND");
    return publicAfterSaleRequest(result.rows[0]);
  }

  const params = url.searchParams;
  const {status, orderId, reasonCode, cursor, limit} = normalizeAfterSaleListQuery({
    status: params.get("status"), orderId: params.get("orderId"), reasonCode: params.get("reason_code"),
    cursor: params.get("cursor"), limit: params.get("limit"),
  }, actor, role);
  const result = await db.query<AfterSaleProjectionRow & {cursor_at: string}>(`
    select c.*, to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
    from ${cases} c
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
      ? encodeAfterSaleListCursor(last.cursor_at, last.id, actor, role, status, orderId, reasonCode ?? null)
      : null,
  };
}
