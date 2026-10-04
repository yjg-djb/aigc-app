import type { OperationAction } from "./operationsContract";
export const operationLabels: Record<OperationAction, string> = { accept: "受理", request_evidence: "要求补充证据", reject: "拒绝", receive_return: "确认退货收货", approve_inspection: "验货通过", reject_inspection: "验货拒绝", ship_replacement: "发出换货", approve: "平台批准", prepare_refund: "准备退款", retry_refund: "重试退款" };
