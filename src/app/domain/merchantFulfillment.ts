import type {
  ApiOrderFulfillment,
  FulfillmentProductionStage,
  MerchantFulfillmentBatchItemInput,
  MerchantOrderAction,
} from "../services/api";

export const PRODUCTION_STAGE_LABELS: Record<FulfillmentProductionStage, string> = {
  awaiting_materials:"待备料",
  materials_ready:"备料完成",
  in_production:"生产中",
  quality_check:"质检中",
  ready_to_ship:"待发货",
  shipped:"已发货",
  completed:"已完成",
  cancelled:"已取消",
  refunded:"已退款",
};

export const MERCHANT_ACTION_LABELS: Record<MerchantOrderAction, string> = {
  mark_materials_ready:"完成备料",
  start_processing:"开始生产",
  start_quality_check:"开始质检",
  mark_ready_to_ship:"质检通过",
  ship:"确认发货",
  complete:"确认完成",
};

export function nextMerchantFulfillmentAction(order: ApiOrderFulfillment): MerchantOrderAction | null {
  const stage = order.production_stage || (order.status === "paid" ? "awaiting_materials" : order.status === "processing" ? "in_production" : order.status);
  if (order.status === "paid" && stage === "awaiting_materials") return "mark_materials_ready";
  if (order.status === "processing" && stage === "materials_ready") return "start_processing";
  if (order.status === "processing" && stage === "in_production") return "start_quality_check";
  if (order.status === "processing" && stage === "quality_check") return "mark_ready_to_ship";
  if (order.status === "processing" && stage === "ready_to_ship") return "ship";
  if (order.status === "shipped") return "complete";
  return null;
}

function parseCsvLine(line: string) {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') quoted = !quoted;
    else if (character === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else cell += character;
  }
  if (quoted) throw new Error("CSV 存在未闭合的引号");
  cells.push(cell.trim());
  return cells;
}

export function parseMerchantShippingCsv(csv: string, orders: readonly ApiOrderFulfillment[]): {
  items: MerchantFulfillmentBatchItemInput[];
  issues: string[];
} {
  const lines = csv.replace(/^\uFEFF/u, "").split(/\r?\n/u).filter(line => line.trim());
  if (lines.length < 2) throw new Error("CSV 至少需要表头和一条发货记录");
  if (lines.length > 101) throw new Error("单次最多导入 100 条发货记录");
  const headers = parseCsvLine(lines[0]).map(item => item.toLowerCase());
  const indexOf = (...names: string[]) => names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1;
  const orderNoIndex = indexOf("order_no", "订单号");
  const fulfillmentIdIndex = indexOf("fulfillment_id", "履约单id");
  const carrierIndex = indexOf("tracking_carrier", "物流公司");
  const trackingNoIndex = indexOf("tracking_no", "运单号");
  if (orderNoIndex < 0 && fulfillmentIdIndex < 0) throw new Error("CSV 需要 order_no 或 fulfillment_id 列");
  if (carrierIndex < 0 || trackingNoIndex < 0) throw new Error("CSV 需要 tracking_carrier 和 tracking_no 列");
  const byOrderNo = new Map(orders.map(order => [String(order.orders?.order_no || "").toLowerCase(), order]));
  const byId = new Map(orders.map(order => [order.id.toLowerCase(), order]));
  const seen = new Set<string>();
  const items: MerchantFulfillmentBatchItemInput[] = [];
  const issues: string[] = [];
  lines.slice(1).forEach((line, rowIndex) => {
    const cells = parseCsvLine(line);
    const key = String(cells[fulfillmentIdIndex] || cells[orderNoIndex] || "").trim().toLowerCase();
    const order = (fulfillmentIdIndex >= 0 ? byId.get(key) : undefined) || (orderNoIndex >= 0 ? byOrderNo.get(key) : undefined);
    const carrier = String(cells[carrierIndex] || "").trim();
    const trackingNo = String(cells[trackingNoIndex] || "").trim();
    if (!order) issues.push(`第 ${rowIndex + 2} 行：当前列表中未找到对应店铺订单`);
    else if (seen.has(order.id)) issues.push(`第 ${rowIndex + 2} 行：订单重复`);
    else if (carrier.length < 2 || trackingNo.length < 5) issues.push(`第 ${rowIndex + 2} 行：物流公司或运单号不完整`);
    else {
      seen.add(order.id);
      items.push({ fulfillment_id:order.id, tracking_carrier:carrier, tracking_no:trackingNo });
    }
  });
  return { items, issues };
}
