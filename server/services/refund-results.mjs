import crypto from "node:crypto";

import { AI_WORKER_DEPLOYMENT_SCOPE, configured } from "../config.mjs";
import { supabaseRequest, supabaseRpc } from "../repositories/data.mjs";
import {
  assertRefundProviderConfigured,
  createStripeRefund,
} from "./refund-provider.mjs";

function publicError(message, code, statusCode = 409) {
  return Object.assign(new Error(message), { code, statusCode });
}

function resultPayloadHash(result) {
  return crypto.createHash("sha256").update(JSON.stringify({
    provider:result.provider,
    providerEventId:result.providerEventId,
    providerRefundId:result.providerRefundId,
    status:result.status,
    failureCode:result.failureCode,
  })).digest("hex");
}

export async function applyRefundProviderResult(result, { signatureVerified = false } = {}) {
  if (!configured.database) {
    throw publicError(
      "真实退款结果必须写入支持事务的数据库，当前本地 JSON 模式禁止启用",
      "REFUND_DURABLE_DATABASE_REQUIRED",
      503,
    );
  }
  return supabaseRpc("apply_payment_refund_provider_result", {
    p_provider:result.provider,
    p_provider_event_id:result.providerEventId,
    p_provider_refund_id:result.providerRefundId || null,
    p_refund_id:result.refundId || null,
    p_status:result.status,
    p_failure_code:result.failureCode || null,
    p_failure_message:result.failureMessage || null,
    p_signature_verified:Boolean(signatureVerified),
    p_payload_hash:result.payloadHash || resultPayloadHash(result),
    p_occurred_at:result.occurredAt || new Date().toISOString(),
    p_metadata:result.metadata || {},
  });
}

async function refundDispatchContext(afterSaleId) {
  const refundRows = await supabaseRequest("payment_refunds", {
    query:`?after_sale_id=eq.${encodeURIComponent(afterSaleId)}&select=*&limit=1`,
  });
  const refund = refundRows?.[0];
  if (!refund) throw publicError("退款账本尚未建立", "REFUND_LEDGER_NOT_FOUND", 404);
  const paymentQuery = refund.payment_id
    ? `?id=eq.${encodeURIComponent(refund.payment_id)}&select=*&limit=1`
    : `?order_id=eq.${encodeURIComponent(refund.order_id)}&status=eq.succeeded&select=*&order=created_at.desc&limit=1`;
  const paymentRows = await supabaseRequest("payments", { query:paymentQuery });
  const payment = paymentRows?.[0];
  if (!payment) throw publicError("找不到原支付成功记录", "REFUND_PAYMENT_NOT_FOUND", 409);
  return { payment, refund };
}

export async function dispatchConfiguredRefund(afterSaleId, {
  env = process.env,
  fetchImpl = fetch,
  expectedProvider = null,
} = {}) {
  const providerState = assertRefundProviderConfigured(env);
  if (!configured.database) {
    throw publicError(
      "真实退款只允许在事务数据库模式运行",
      "REFUND_DURABLE_DATABASE_REQUIRED",
      503,
    );
  }
  const { payment, refund } = await refundDispatchContext(afterSaleId);
  if (expectedProvider && expectedProvider !== providerState.provider) {
    throw publicError("退款重试任务与当前渠道配置不一致", "REFUND_PROVIDER_MISMATCH", 409);
  }
  if (!["manual", providerState.provider].includes(String(refund.provider || "manual"))) {
    throw publicError("退款账本已绑定其他支付渠道", "REFUND_PROVIDER_MISMATCH", 409);
  }
  await supabaseRequest("payment_refunds", {
    method:"PATCH",
    query:`?id=eq.${encodeURIComponent(refund.id)}`,
    body:{
      provider:providerState.provider,
      deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      failure_code:null,
      failure_message:null,
      updated_at:new Date().toISOString(),
    },
    prefer:"return=minimal",
  });

  let result;
  try {
    if (providerState.provider === "stripe") {
      result = await createStripeRefund({ refund, payment, env, fetchImpl });
    } else {
      throw publicError("该退款渠道适配器尚未实现", "REFUND_PROVIDER_ADAPTER_UNAVAILABLE", 503);
    }
  } catch (error) {
    const failed = {
      provider:providerState.provider,
      providerEventId:`dispatch:${refund.id}:${refund.attempt_count}`,
      providerRefundId:null,
      refundId:refund.id,
      status:"failed",
      failureCode:String(error?.code || "REFUND_PROVIDER_REQUEST_FAILED").slice(0, 100),
      failureMessage:String(error?.message || "支付渠道退款请求失败").slice(0, 240),
      occurredAt:new Date().toISOString(),
      metadata:{ retryable:Boolean(error?.retryable), http_status:error?.statusCode || null },
    };
    await applyRefundProviderResult(failed);
    return failed;
  }

  result.refundId = refund.id;
  await applyRefundProviderResult(result);
  return result;
}
