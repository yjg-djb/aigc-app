import type { Database, QueryExecutor } from "../../core/database.ts";
import { afterSaleError, encodeAfterSaleListCursor, type AfterSaleCreateInput, type AfterSaleListQuery, type AfterSaleRequest } from "../../context/after-sales.ts";
import { readAfterSaleRefundEligibility } from "./after-sale-refund-eligibility.ts";

type Row = Record<string, unknown>;
export function buyerAfterSaleLoop(db: Database, normalize: (row: Row) => AfterSaleRequest) {
  function scoped<T>(buyer: string, run: (tx: QueryExecutor) => Promise<T>) {
    return db.run(async tx => {
      await tx.query("select set_config('app.account_id',$1,true)", [buyer]);
      return run(tx);
    });
  }
  async function detail(tx: QueryExecutor, id: string) {
    const row = (await tx.query("select * from ido_after_sale.buyer_cases where id=$1::uuid", [id])).rows[0];
    return row ? normalize(row) : null;
  }
  return {
    eligibility: (buyer: string, id: string) => scoped(buyer, tx => readAfterSaleRefundEligibility(tx, buyer, id, true)),
    get: (buyer: string, id: string) => scoped(buyer, tx => detail(tx, id)),
    list: (buyer: string, q: AfterSaleListQuery) => scoped(buyer, async tx => {
      const {rows} = await tx.query<Row & {at: string; id: string}>(`
        select c.*, to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') at
        from ido_after_sale.buyer_cases c where ($1='all' or status=$1)
          and ($2::uuid is null or order_id=$2) and ($3::text is null or reason_code=$3)
          and ($4::timestamptz is null or (created_at,id)<($4,$5::uuid))
        order by created_at desc,id desc limit $6`, [q.status,q.orderId,q.reasonCode??null,q.cursor?.at??null,q.cursor?.id??null,q.limit+1]);
      const page = rows.slice(0,q.limit), last = page.at(-1);
      return {items:page.map(normalize), nextCursor:last && rows.length>q.limit
        ? encodeAfterSaleListCursor(last.at,last.id,buyer,"consumer",q.status,q.orderId,q.reasonCode??null) : null};
    }),
    create: (buyer: string, input: AfterSaleCreateInput, fp: string) => scoped(buyer, async tx => {
      const {rows} = await tx.query<{case_id:string|null; outcome:string}>(
        "select * from ido_after_sale.request_refund($1,$2,$3,$4,$5,$6,$7)",[input.fulfillmentId,input.reasonCode,input.reason,input.evidence,input.idempotencyKey,fp,input.requestType]);
      const result = rows[0];
      if (!result?.case_id) {
        const code=result?.outcome??"AFTER_SALE_CREATE_FAILED";
        throw afterSaleError("当前申请未能提交，请核对履约单及可退金额",code==="AFTER_SALE_NOT_FOUND"?404:409,code);
      }
      const item=await detail(tx,result.case_id);
      if(!item) throw afterSaleError("售后申请无法读取",500,"AFTER_SALE_READ_FAILED");
      return {item,replayed:result.outcome==="replayed"};
    }),
  };
}
