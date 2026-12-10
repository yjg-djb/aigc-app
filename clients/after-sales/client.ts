import { afterSaleId, decodeAfterSaleEvidence, decodeAfterSaleRefundEligibility, decodeAfterSaleRequest, decodeAfterSaleStagedEvidence, normalizeAfterSaleInput, AfterSaleClientError, type AfterSaleCreateInput, type AfterSaleListPage, normalizeConsumerAction, decodeAfterSaleMessage, type AfterSaleActionInput } from "./contract.ts";

export interface AfterSaleTransport {
  read(path: string): Promise<unknown>;
  write(path: string, body: Readonly<Record<string, unknown>>, key: string): Promise<{
    readonly data: unknown; readonly status: number; readonly idempotencyKey: string | null; readonly idempotencyReplayed: boolean | null;
  }>;
  upload?(path:string,bytes:Uint8Array,contentType:"image/jpeg"|"image/png"|"image/webp",fileName:string,key:string):Promise<{
    readonly data:unknown; readonly status:number; readonly idempotencyKey:string|null; readonly idempotencyReplayed:boolean|null;
  }>;
}
export function createAfterSaleClient(transport: AfterSaleTransport, orderId: string, isCurrent: () => boolean) {
  const order = afterSaleId(orderId);
  const check = () => { if (!isCurrent()) throw new AfterSaleClientError("AFTER_SALE_SESSION_CHANGED", "账号或订单已变化，请重新打开售后。"); };
  return {
    async eligibility(fulfillmentId: string) {
      check(); const id = afterSaleId(fulfillmentId);
      const value = await transport.read(`/api/after-sales/fulfillments/${id}/refund-eligibility`); check();
      return decodeAfterSaleRefundEligibility(value, order, id);
    },
    async get(id: string) { check(); const key = afterSaleId(id), value = await transport.read(`/api/after-sales/${key}`); check();
      const result = decodeAfterSaleRequest(value, order); if (result.id !== key) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后详情标识不匹配。"); return result;
    },
    async list(cursor: string | null = null) {
      check();
      const value = await transport.read('/api/after-sales?orderId=' + encodeURIComponent(order) + '&limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      check();
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后列表响应无效。");
      const raw = value as Record<string, unknown>, items = raw.items;
      if (!Array.isArray(items) || !(raw.next_cursor === null || typeof raw.next_cursor === "string")) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后列表响应无效。");
      return { items: items.map(item => decodeAfterSaleRequest(item, order)), next_cursor: raw.next_cursor } satisfies AfterSaleListPage;
    },
    async evidence(id:string){check();const requestId=afterSaleId(id),value=await transport.read(`/api/after-sales/${requestId}/evidence`);check();if(!Array.isArray(value))throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID","售后凭证列表响应无效。");return value.map(item=>decodeAfterSaleEvidence(item,requestId));},
    async uploadEvidence(id:string,bytes:Uint8Array,contentType:"image/jpeg"|"image/png"|"image/webp",fileName:string,idempotencyKey:string){check();const requestId=afterSaleId(id),key=afterSaleId(idempotencyKey);if(!transport.upload)throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_UPLOAD_UNAVAILABLE","当前客户端不支持售后凭证上传。");const receipt=await transport.upload(`/api/after-sales/${requestId}/evidence`,bytes,contentType,fileName,key);try{check();if(![200,201].includes(receipt.status)||receipt.idempotencyKey!==key||typeof receipt.idempotencyReplayed!=="boolean")throw new Error("售后凭证缺少可验证的幂等回执。");const accepted=decodeAfterSaleEvidence(receipt.data,requestId);const authority=(await transport.read(`/api/after-sales/${requestId}/evidence`)) as unknown;if(!Array.isArray(authority)||!authority.some(item=>{try{const decoded=decodeAfterSaleEvidence(item,requestId);return decoded.id===accepted.id&&decoded.sha256===accepted.sha256;}catch{return false;}}))throw new Error("售后凭证尚未确认。");return accepted;}catch(cause){throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_CONFIRMATION_PENDING","售后凭证结果尚未确认，请保留原图片重试。",true,{cause});}},
    async listStagedEvidence(fulfillmentId:string){check();const targetId=afterSaleId(fulfillmentId),value=await transport.read(`/api/after-sales/fulfillments/${targetId}/staged-evidence`);check();if(!Array.isArray(value))throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID","暂存凭证列表响应无效。");return value.map(item=>decodeAfterSaleStagedEvidence(item,targetId));},
    async stageEvidence(fulfillmentId:string,bytes:Uint8Array,contentType:"image/jpeg"|"image/png"|"image/webp",fileName:string,idempotencyKey:string){check();const targetId=afterSaleId(fulfillmentId),key=afterSaleId(idempotencyKey);if(!transport.upload)throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_UPLOAD_UNAVAILABLE","当前客户端不支持售后凭证上传。");const receipt=await transport.upload(`/api/after-sales/fulfillments/${targetId}/staged-evidence`,bytes,contentType,fileName,key);try{check();if(![200,201].includes(receipt.status)||receipt.idempotencyKey!==key||typeof receipt.idempotencyReplayed!=="boolean")throw new Error("暂存凭证缺少可验证的幂等回执。");const accepted=decodeAfterSaleStagedEvidence(receipt.data,targetId);const authority=(await transport.read(`/api/after-sales/fulfillments/${targetId}/staged-evidence`)) as unknown;if(!Array.isArray(authority)||!authority.some(item=>{try{const decoded=decodeAfterSaleStagedEvidence(item,targetId);return decoded.id===accepted.id&&decoded.sha256===accepted.sha256;}catch{return false;}}))throw new Error("暂存凭证尚未确认。");return accepted;}catch(cause){throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_CONFIRMATION_PENDING","图片凭证上传结果尚未确认，请保留原图片重试。",true,{cause});}},
    async act(id: string, input: AfterSaleActionInput, idempotencyKey: string) {
      check(); const requestId = afterSaleId(id), key = afterSaleId(idempotencyKey), normalized = normalizeConsumerAction(input);
      const receipt = await transport.write("/api/after-sales/" + requestId + "/actions", { ...normalized, idempotency_key: key }, key);
      try {
        check();
        if (![200, 201].includes(receipt.status) || receipt.idempotencyKey !== key || typeof receipt.idempotencyReplayed !== "boolean") throw new Error("售后处理缺少可验证的幂等回执。");
        const accepted = decodeAfterSaleRequest(receipt.data, order);
        if (accepted.id !== requestId) throw new Error("售后处理回执标识不一致。");
        const authority = decodeAfterSaleRequest(await transport.read("/api/after-sales/" + requestId), order); check();
        if (authority.id !== requestId || authority.fulfillment_id !== accepted.fulfillment_id || authority.request_type !== accepted.request_type || authority.version < accepted.version) throw new Error("售后处理状态尚未确认。");
        return authority;
      } catch (cause) {
        throw new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "处理结果尚未确认，请保留原内容重试或刷新原申请。", true, { cause });
      }
    },
    async messages(id: string, cursor: string | null = null) {
      check(); const requestId = afterSaleId(id);
      const value = await transport.read("/api/after-sales/" + requestId + "/messages?limit=20" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")); check();
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "沟通记录响应无效。");
      const raw = value as Record<string, unknown>;
      if (!Array.isArray(raw.items) || !(raw.next_cursor === null || typeof raw.next_cursor === "string")) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "沟通记录响应无效。");
      return { items: raw.items.map(item => decodeAfterSaleMessage(item, requestId)), next_cursor: raw.next_cursor };
    },
    async sendMessage(id: string, body: string, idempotencyKey: string) {
      check(); const requestId = afterSaleId(id), key = afterSaleId(idempotencyKey), note = body.trim();
      if (note.length < 1 || note.length > 1000) throw new AfterSaleClientError("AFTER_SALE_INPUT_INVALID", "留言内容需为 1 至 1000 个字符。");
      const receipt = await transport.write("/api/after-sales/" + requestId + "/messages", { body: note, audience: "participants", attachments: [], idempotency_key: key }, key);
      try {
        check();
        if (![200, 201].includes(receipt.status) || receipt.idempotencyKey !== key || typeof receipt.idempotencyReplayed !== "boolean") throw new Error("消息缺少可验证的幂等回执。");
        const accepted = decodeAfterSaleMessage(receipt.data, requestId);
        if (accepted.body !== note || accepted.sender_role !== "consumer") throw new Error("消息回执与本次发送不一致。");
        const authority = decodeAfterSaleMessage(await transport.read("/api/after-sales/" + requestId + "/messages/" + accepted.id), requestId); check();
        if (authority.id !== accepted.id || authority.body !== note || authority.sender_role !== "consumer") throw new Error("消息尚未确认。");
        return authority;
      } catch (cause) {
        throw new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "消息发送结果尚未确认，请保留原内容重试。", true, { cause });
      }
    },
    async create(input: AfterSaleCreateInput, idempotencyKey: string) {
      check(); const normalized = normalizeAfterSaleInput(input), key = afterSaleId(idempotencyKey);
      // Only these whitelisted fields are sent; neither cached nor caller-supplied money authorizes a refund.
      const payload: Record<string, unknown> = {
        fulfillmentId: normalized.fulfillmentId,
        requestType: normalized.requestType,
        reasonCode: normalized.reasonCode,
        reason: normalized.reason,
        evidence: normalized.evidence,
        ...(normalized.stagedEvidenceIds !== undefined ? { staged_evidence_ids: normalized.stagedEvidenceIds } : {}),
        idempotency_key: key,
      };
      const receipt = await transport.write("/api/after-sales", payload, key);
      try {
        check();
        if (![200, 201].includes(receipt.status) || receipt.idempotencyKey !== key || typeof receipt.idempotencyReplayed !== "boolean") throw new Error("售后申请缺少可验证的幂等回执。");
        const accepted = decodeAfterSaleRequest(receipt.data, order);
        if (accepted.fulfillment_id !== normalized.fulfillmentId || accepted.request_type !== normalized.requestType || accepted.reason !== normalized.reason) throw new Error("售后回执与本次申请不一致。");
        const raw = await transport.read(`/api/after-sales/${accepted.id}`); check();
        const authority = decodeAfterSaleRequest(raw, order);
        if (authority.id !== accepted.id || authority.fulfillment_id !== accepted.fulfillment_id || authority.request_type !== accepted.request_type
          || authority.reason !== accepted.reason || authority.requested_amount !== accepted.requested_amount || authority.version < accepted.version) throw new Error("售后申请的权威状态尚未确认。");
        return authority;
      } catch (cause) {
        throw new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "售后申请结果尚未确认，请使用同一请求重试。", true, { cause });
      }
    },
  };
}
export type AfterSaleClient = ReturnType<typeof createAfterSaleClient>;
