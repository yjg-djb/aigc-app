const MONEY_SCALE = 100;

function money(value) {
  return Math.round((Number(value) || 0) * MONEY_SCALE) / MONEY_SCALE;
}

function safeRate(value) {
  const rate = Number(value);
  return Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 0;
}

function availabilityStatus(availableAt, now) {
  return new Date(availableAt).getTime() <= new Date(now).getTime() ? "available" : "pending";
}

export function normalizeSettlementEntry(entry, now = new Date().toISOString()) {
  return {
    ...entry,
    amount:money(entry.amount),
    metadata:entry.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
      ? entry.metadata
      : {},
    status:availabilityStatus(entry.available_at, now),
  };
}

export function normalizeSettlementBatch(batch) {
  return {
    ...batch,
    entry_count:Number(batch.entry_count || 0),
    payable_amount:money(batch.payable_amount),
    version:Number(batch.version || 1),
  };
}

export function buildSettlementReport(entries, {
  assignedEntryIds = [],
  batches = [],
  now = new Date().toISOString(),
  providerState = { provider:"manual", mode:"manual", configured:false, message:"尚未接入自动退款渠道。" },
} = {}) {
  const items = entries
    .map(entry => normalizeSettlementEntry(entry, now))
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
  const sum = (type, transform = value => value) => money(items
    .filter(item => item.entry_type === type)
    .reduce((total, item) => total + transform(item.amount), 0));
  const assignedIds = new Set(assignedEntryIds);
  const normalizedBatches = batches
    .map(normalizeSettlementBatch)
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
  const availableBalance = money(items
    .filter(item => item.status === "available" && !assignedIds.has(item.id))
    .reduce((total, item) => total + item.amount, 0));
  const pendingBalance = money(items
    .filter(item => item.status === "pending")
    .reduce((total, item) => total + item.amount, 0));
  return {
    summary:{
      currency:items[0]?.currency || "CNY",
      gross_sales:sum("sale"),
      commission_fees:sum("commission", value => -value),
      refunds:sum("refund", value => -value),
      commission_refunds:sum("commission_refund"),
      net_total:money(items.reduce((total, item) => total + item.amount, 0)),
      available_balance:availableBalance,
      pending_balance:pendingBalance,
      in_batch_balance:money(normalizedBatches
        .filter(batch => batch.status !== "paid")
        .reduce((total, batch) => total + batch.payable_amount, 0)),
      paid_total:money(normalizedBatches
        .filter(batch => batch.status === "paid")
        .reduce((total, batch) => total + batch.payable_amount, 0)),
      entry_count:items.length,
      batch_count:normalizedBatches.length,
    },
    refund_provider:providerState,
    batches:normalizedBatches,
    items,
  };
}

function localEntry(input) {
  return {
    id:`local-${input.source_event_key}`,
    after_sale_id:null,
    payment_refund_id:null,
    description:"",
    metadata:{},
    ...input,
  };
}

export function materializeLocalSettlementEntries(db, storeId) {
  const store = (db.stores || []).find(item => item.id === storeId) || {};
  const fallbackRate = safeRate(store.commission_rate);
  const delayDays = Math.max(0, Math.min(90, Number(store.settlement_delay_days ?? 7) || 0));
  const entries = [];
  const rateByFulfillment = new Map();

  for (const fulfillment of db.orderFulfillments || []) {
    if (fulfillment.store_id !== storeId) continue;
    const completedAt = fulfillment.completed_at
      || (fulfillment.status === "completed" ? fulfillment.updated_at || fulfillment.created_at : null);
    const gross = money(fulfillment.subtotal);
    if (!completedAt || gross <= 0) continue;
    const order = (db.orders || []).find(item => item.id === fulfillment.order_id);
    const rate = safeRate(fulfillment.commission_rate ?? fallbackRate);
    rateByFulfillment.set(fulfillment.id, rate);
    const availableAt = new Date(new Date(completedAt).getTime() + delayDays * 86_400_000).toISOString();
    entries.push(localEntry({
      store_id:storeId,
      order_id:fulfillment.order_id,
      fulfillment_id:fulfillment.id,
      entry_type:"sale",
      amount:gross,
      currency:order?.currency || "CNY",
      available_at:availableAt,
      source_event_key:`fulfillment:${fulfillment.id}:sale`,
      description:"履约完成销售收入",
      metadata:{ commission_rate:rate, settlement_delay_days:delayDays },
      created_at:completedAt,
    }));
    const commission = money(gross * rate);
    if (commission > 0) entries.push(localEntry({
      store_id:storeId,
      order_id:fulfillment.order_id,
      fulfillment_id:fulfillment.id,
      entry_type:"commission",
      amount:-commission,
      currency:order?.currency || "CNY",
      available_at:availableAt,
      source_event_key:`fulfillment:${fulfillment.id}:commission`,
      description:"平台服务佣金",
      metadata:{ commission_rate:rate, gross_amount:gross },
      created_at:completedAt,
    }));
  }

  for (const refund of db.paymentRefunds || []) {
    if (refund.status !== "succeeded") continue;
    const request = (db.afterSaleRequests || []).find(item => item.id === refund.after_sale_id);
    if (!request || request.store_id !== storeId) continue;
    const amount = money(refund.amount);
    if (amount <= 0) continue;
    const completedAt = refund.completed_at || refund.updated_at || refund.created_at;
    const rate = rateByFulfillment.get(request.fulfillment_id) ?? fallbackRate;
    entries.push(localEntry({
      store_id:storeId,
      order_id:refund.order_id,
      fulfillment_id:request.fulfillment_id,
      after_sale_id:request.id,
      payment_refund_id:refund.id,
      entry_type:"refund",
      amount:-amount,
      currency:refund.currency || "CNY",
      available_at:completedAt,
      source_event_key:`refund:${refund.id}:principal`,
      description:"支付退款冲销销售收入",
      metadata:{ provider:refund.provider, provider_refund_id:refund.provider_refund_id },
      created_at:completedAt,
    }));
    const commissionRefund = money(amount * rate);
    if (commissionRefund > 0) entries.push(localEntry({
      store_id:storeId,
      order_id:refund.order_id,
      fulfillment_id:request.fulfillment_id,
      after_sale_id:request.id,
      payment_refund_id:refund.id,
      entry_type:"commission_refund",
      amount:commissionRefund,
      currency:refund.currency || "CNY",
      available_at:completedAt,
      source_event_key:`refund:${refund.id}:commission`,
      description:"退款对应佣金返还",
      metadata:{ commission_rate:rate, refund_amount:amount },
      created_at:completedAt,
    }));
  }

  return entries;
}
