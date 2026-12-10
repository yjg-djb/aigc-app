import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  afterSaleError, encodeAfterSaleListCursor, encodeAfterSaleMessageListCursor, resolveMerchantAutoRefundPolicy,
  type AfterSaleActionInput, type AfterSaleCreateInput, type AfterSaleEvidence, type AfterSaleEvidenceUpload,
  type AfterSaleListQuery, type AfterSaleMessage, type AfterSaleMessageInput, type AfterSaleMessageListQuery,
  type AfterSaleMessageReadInput, type AfterSaleMessageReadState, type AfterSaleRequest, type AfterSaleStagedEvidence,
} from "../../context/after-sales.ts";
import { readAfterSaleRefundEligibility } from "./after-sale-refund-eligibility.ts";

type Row = Record<string, unknown>;
function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}
function mapEvidence(row: Row): AfterSaleEvidence {
  return {
    id: String(row.id),
    request_id: String(row.request_id),
    file_name: String(row.file_name),
    content_type: String(row.content_type) as AfterSaleEvidence["content_type"],
    byte_length: Number(row.byte_length ?? 0),
    sha256: String(row.sha256),
    created_at: iso(row.created_at),
  };
}
function mapStagedEvidence(row: Row): AfterSaleStagedEvidence {
  return {
    id: String(row.id),
    fulfillment_id: String(row.fulfillment_id),
    file_name: String(row.file_name),
    content_type: String(row.content_type) as AfterSaleStagedEvidence["content_type"],
    byte_length: Number(row.byte_length ?? 0),
    sha256: String(row.sha256),
    expires_at: iso(row.expires_at),
    created_at: iso(row.created_at),
  };
}
function mapMessage(row: Row): AfterSaleMessage {
  return {
    id: String(row.id),
    request_id: String(row.request_id),
    sender_role: String(row.sender_role) as AfterSaleMessage["sender_role"],
    audience: String(row.audience) as AfterSaleMessage["audience"],
    body: String(row.body ?? ""),
    attachments: (Array.isArray(row.attachments) ? row.attachments : []) as unknown as readonly never[],
    created_at: iso(row.created_at),
  };
}
function pgCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String(error.code) : "";
}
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
      const autoPolicy = resolveMerchantAutoRefundPolicy();
      await tx.query(
        "select set_config('ido.merchant_auto_refund_max_fen',$1,true), set_config('ido.merchant_auto_refund_max',$2,true)",
        [String(autoPolicy.maxFen), String(autoPolicy.maxYuan)],
      );
      const stagedArg = input.stagedEvidenceIds !== undefined
        ? input.stagedEvidenceIds
        : input.stagedEvidenceExplicit
          ? []
          : null;
      const {rows} = await tx.query<{case_id:string|null; outcome:string}>(
        "select * from ido_after_sale.request_refund($1,$2,$3,$4,$5,$6,$7,$8::uuid[])",
        [input.fulfillmentId,input.reasonCode,input.reason,input.evidence,input.idempotencyKey,fp,input.requestType,stagedArg],
      );
      const result = rows[0];
      if (!result?.case_id) {
        const code=result?.outcome??"AFTER_SALE_CREATE_FAILED";
        const statusCode =
          code === "AFTER_SALE_NOT_FOUND" || code === "AFTER_SALE_STAGED_EVIDENCE_INVALID" ? 404
          : code === "AFTER_SALE_STAGED_EVIDENCE_EXPIRED" ? 410
          : code === "AFTER_SALE_EVIDENCE_UNAVAILABLE" ? 503
          : code === "AFTER_SALE_EVIDENCE_REQUIRED" || code === "AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED" || code === "AFTER_SALE_EVIDENCE_INVALID" ? 400
          : 409;
        const message =
          code === "AFTER_SALE_EVIDENCE_REQUIRED" ? "已发货订单申请售后请至少上传 1 张商品或包装图片凭证"
          : code === "AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED" ? "最多可附带 3 张图片凭证"
          : code === "AFTER_SALE_EVIDENCE_INVALID" ? "图片凭证列表无效或包含重复附件"
          : code === "AFTER_SALE_STAGED_EVIDENCE_EXPIRED" ? "暂存图片凭证已过期，请重新上传后再提交"
          : code === "AFTER_SALE_STAGED_EVIDENCE_INVALID" ? "图片凭证不存在、已使用或不属于当前订单，请重新上传"
          : code === "AFTER_SALE_EVIDENCE_UNAVAILABLE" ? "售后凭证服务尚未就绪"
          : "当前申请未能提交，请核对履约单及可退金额";
        throw afterSaleError(message, statusCode, code);
      }
      const item=await detail(tx,result.case_id);
      if(!item) throw afterSaleError("售后申请无法读取",500,"AFTER_SALE_READ_FAILED");
      return {item,replayed:result.outcome==="replayed"};
    }),
    transition: (buyer: string, requestId: string, input: AfterSaleActionInput, fp: string) => scoped(buyer, async tx => {
      const { rows } = await tx.query<{ outcome: string; case_id: string | null }>(
        "select * from ido_after_sale.buyer_action($1::uuid,$2,$3,$4::jsonb,$5::jsonb,$6::uuid,$7)",
        [requestId, input.action, input.note, JSON.stringify(input.evidence), JSON.stringify(input.logistics), input.idempotencyKey, fp],
      );
      const row = rows[0];
      if (!row?.case_id) {
        if (row?.outcome === "missing") throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
        if (row?.outcome === "evidence_required") throw afterSaleError("已发货订单申请售后请先上传至少 1 张商品或包装图片凭证", 400, "AFTER_SALE_EVIDENCE_REQUIRED");
        if (row?.outcome === "note") throw afterSaleError("该操作必须填写至少 4 个字符的说明", 400, "AFTER_SALE_INPUT_INVALID");
        if (row?.outcome === "logistics") throw afterSaleError("请填写有效的物流公司和运单号", 400, "AFTER_SALE_INPUT_INVALID");
        if (row?.outcome === "conflict") throw afterSaleError("同一幂等键不能用于不同售后操作", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
        if (row?.outcome === "input") throw afterSaleError("售后操作参数无效", 400, "AFTER_SALE_INPUT_INVALID");
        throw afterSaleError("当前售后状态不允许执行该操作", 409, "AFTER_SALE_TRANSITION_CONFLICT");
      }
      const item = await detail(tx, row.case_id);
      if (!item) throw afterSaleError("售后申请无法读取", 500, "AFTER_SALE_READ_FAILED");
      return { item, replayed: row.outcome === "replayed" };
    }),
    listMessages: (buyer: string, requestId: string, q: AfterSaleMessageListQuery) => scoped(buyer, async tx => {
      let rows: readonly (Row & { cursor_created_at: string; id: string })[];
      try {
        rows = (await tx.query<Row & { cursor_created_at: string; id: string }>(
          "select * from ido_after_sale.buyer_list_messages($1::uuid,$2::integer,$3::timestamptz,$4::uuid)",
          [requestId, q.limit + 1, q.cursor?.at ?? null, q.cursor?.id ?? null],
        )).rows;
      } catch (error) {
        if (pgCode(error) === "P4304") throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
        throw error;
      }
      const page = rows.slice(0, q.limit), last = page.at(-1);
      return {
        items: page.map(mapMessage),
        nextCursor: rows.length > q.limit && last
          ? encodeAfterSaleMessageListCursor(last.cursor_created_at, last.id, buyer, "consumer", requestId)
          : null,
      };
    }),
    getMessage: (buyer: string, requestId: string, messageId: string) => scoped(buyer, async tx => {
      const row = (await tx.query<Row>(
        "select * from ido_after_sale.buyer_get_message($1::uuid,$2::uuid)",
        [requestId, messageId],
      )).rows[0];
      return row ? mapMessage(row) : null;
    }),
    createMessage: (buyer: string, requestId: string, input: AfterSaleMessageInput, fp: string) => scoped(buyer, async tx => {
      const row = (await tx.query<{ outcome: string; item: Row | null }>(
        "select * from ido_after_sale.buyer_post_message($1::uuid,$2,$3::uuid,$4,$5::jsonb)",
        [requestId, input.body, input.idempotencyKey, fp, JSON.stringify(input.attachments)],
      )).rows[0];
      if (!row?.item) {
        if (row?.outcome === "missing") throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
        if (row?.outcome === "rate_limited") throw afterSaleError("消息发送过于频繁，请稍后重试", 429, "AFTER_SALE_MESSAGE_RATE_LIMITED");
        if (row?.outcome === "conflict") throw afterSaleError("同一幂等键不能用于不同消息", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
        throw afterSaleError("消息发送失败", 400, "AFTER_SALE_MESSAGE_INVALID");
      }
      return { item: mapMessage(row.item), replayed: row.outcome === "replayed" };
    }),
    listEvidence: (buyer: string, requestId: string) => scoped(buyer, async tx => {
      try {
        const rows = (await tx.query<Row>("select * from ido_after_sale.buyer_list_evidence($1::uuid)", [requestId])).rows;
        return rows.map(mapEvidence);
      } catch (error) {
        if (pgCode(error) === "P4304") throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
        throw error;
      }
    }),
    readEvidence: (buyer: string, requestId: string, evidenceId: string) => scoped(buyer, async tx => {
      const row = (await tx.query<Row>("select * from ido_after_sale.buyer_read_evidence($1::uuid,$2::uuid)", [requestId, evidenceId])).rows[0];
      if (!row) return null;
      return { item: mapEvidence(row), bytes: Buffer.from(row.bytes as Buffer) };
    }),
    uploadEvidence: (buyer: string, requestId: string, input: AfterSaleEvidenceUpload, fp: string) => scoped(buyer, async tx => {
      const row = (await tx.query<{ outcome: string; item: Row | null }>(
        "select * from ido_after_sale.buyer_upload_evidence($1::uuid,$2,$3,$4::integer,$5,$6,$7::uuid,$8)",
        [requestId, input.fileName, input.contentType, input.byteLength, input.sha256, Buffer.from(input.bytes), input.idempotencyKey, fp],
      )).rows[0];
      if (!row?.item) {
        if (row?.outcome === "conflict") throw afterSaleError("同一幂等键不能用于不同凭证", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
        if (row?.outcome === "closed") throw afterSaleError("当前售后已进入退款处理或已结束，无法继续补充凭证", 409, "AFTER_SALE_EVIDENCE_CLOSED");
        throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
      }
      return { item: mapEvidence(row.item), replayed: row.outcome === "replayed" };
    }),
    listStagedEvidence: (buyer: string, fulfillmentId: string) => scoped(buyer, async tx => {
      try {
        const rows = (await tx.query<Row>("select * from ido_after_sale.buyer_list_staged_evidence($1::uuid)", [fulfillmentId])).rows;
        return rows.map(mapStagedEvidence);
      } catch (error) {
        if (pgCode(error) === "P4304") throw afterSaleError("履约单不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
        if (pgCode(error) === "P4353") throw afterSaleError("售后凭证服务尚未就绪", 503, "AFTER_SALE_EVIDENCE_UNAVAILABLE");
        throw error;
      }
    }),
    stageEvidence: (buyer: string, fulfillmentId: string, input: AfterSaleEvidenceUpload, fp: string) => scoped(buyer, async tx => {
      const row = (await tx.query<{ outcome: string; item: Row | null }>(
        "select * from ido_after_sale.buyer_stage_evidence($1::uuid,$2,$3,$4::integer,$5,$6,$7::uuid,$8)",
        [fulfillmentId, input.fileName, input.contentType, input.byteLength, input.sha256, Buffer.from(input.bytes), input.idempotencyKey, fp],
      )).rows[0];
      if (!row?.item) {
        if (row?.outcome === "unavailable") throw afterSaleError("售后暂存凭证服务尚未就绪", 503, "AFTER_SALE_EVIDENCE_UNAVAILABLE");
        if (row?.outcome === "ineligible") throw afterSaleError("当前履约状态暂不可上传售后凭证", 409, "AFTER_SALE_INELIGIBLE");
        if (row?.outcome === "conflict") throw afterSaleError("同一幂等键不能用于不同凭证", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
        if (row?.outcome === "expired") throw afterSaleError("该暂存凭证已使用或已过期，请重新上传", 410, "AFTER_SALE_STAGED_EVIDENCE_EXPIRED");
        if (row?.outcome === "quota") throw afterSaleError("当前订单暂存凭证过多，请先提交或稍后再试", 429, "AFTER_SALE_STAGED_EVIDENCE_QUOTA");
        throw afterSaleError("履约单不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
      }
      return { item: mapStagedEvidence(row.item), replayed: row.outcome === "replayed" };
    }),
    getReadState: (buyer: string, requestId: string) => scoped(buyer, async tx => {
      try {
        const row = (await tx.query<{ last_read_message_id: string | null; last_read_message_created_at: string | null }>(
          "select * from ido_after_sale.buyer_get_read_state($1::uuid)", [requestId],
        )).rows[0];
        return {
          request_id: requestId,
          last_read_message_id: row?.last_read_message_id ?? null,
          last_read_message_created_at: row?.last_read_message_created_at ?? null,
        } satisfies AfterSaleMessageReadState;
      } catch (error) {
        if (pgCode(error) === "P4304") return null;
        throw error;
      }
    }),
    markRead: (buyer: string, requestId: string, input: AfterSaleMessageReadInput, fp: string) => scoped(buyer, async tx => {
      const row = (await tx.query<{ outcome: string; last_read_message_id: string | null; last_read_message_created_at: string | null }>(
        "select * from ido_after_sale.buyer_mark_read($1::uuid,$2::uuid,$3::uuid,$4)",
        [requestId, input.messageId, input.idempotencyKey, fp],
      )).rows[0];
      if (!row || row.outcome === "missing") throw afterSaleError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
      if (row.outcome === "conflict") throw afterSaleError("同一幂等键不能用于不同已读状态", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
      if (row.outcome === "target_missing" || !row.last_read_message_id) throw afterSaleError("售后已读目标不存在或无权访问", 404, "AFTER_SALE_MESSAGE_READ_TARGET_NOT_FOUND");
      return {
        item: {
          request_id: requestId,
          last_read_message_id: row.last_read_message_id,
          last_read_message_created_at: row.last_read_message_created_at,
        } satisfies AfterSaleMessageReadState,
        replayed: row.outcome === "replayed",
      };
    }),
  };
}
