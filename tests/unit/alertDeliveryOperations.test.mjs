import { describe,expect,it } from "vitest";

import {
  normalizeAlertDeliveryRequeueInput,
  normalizeAlertDeliveryStatusScope,
  publicAlertDeliveryAdapterState,
  publicAlertDeliveryAttempt,
  publicAlertDeliveryJob,
} from "../../server/services/alert-delivery-operations.mjs";

describe("alert-delivery operations public boundary",() => {
  it("projects job and attempt rows without private targets or provider bodies",() => {
    const job=publicAlertDeliveryJob({
      job_id:"81000000-0000-4000-8000-000000000003",
      alert_code:"worker_availability",
      severity:"critical",
      alert_state:"open",
      status:"dead_letter",
      provider_code:"notifier-primary",
      attempt_count:5,
      max_attempts:5,
      last_error_code:"ALERT_DELIVERY_TIMEOUT",
      actual_value:0,
      target_value:1,
      unit:"count",
      observed_at:"2026-08-01T02:40:00.000Z",
      updated_at:"2026-08-01T03:01:00.000Z",
      delivery_key:"private-idempotency-key",
      target_url:"https://private.example/hook",
      credential:"private-secret",
      error_message:"private-provider-body",
    });
    const attempt=publicAlertDeliveryAttempt({
      attempt_id:25,
      attempt_number:5,
      provider_code:"notifier-primary",
      outcome:"dead_letter",
      error_code:"ALERT_DELIVERY_TIMEOUT",
      has_delivery_reference:false,
      attempted_at:"2026-08-01T03:01:00.000Z",
      delivery_reference_sha256:"a".repeat(64),
      response_body:"private-provider-body",
    });

    expect(job).toMatchObject({status:"dead_letter",attemptCount:5,lastErrorCode:"ALERT_DELIVERY_TIMEOUT"});
    expect(attempt).toMatchObject({outcome:"dead_letter",hasDeliveryReference:false});
    expect(JSON.stringify({job,attempt})).not.toMatch(/private|delivery_key|sha256|response_body/iu);
  });

  it("keeps requeue input bounded, versioned and idempotent",() => {
    expect(normalizeAlertDeliveryRequeueInput({
      reason:"供应商恢复后重新投递",
      expected_updated_at:"2026-08-01T03:01:00.000Z",
      idempotency_key:"82000000-0000-4000-8000-000000000001",
    })).toEqual({
      reason:"供应商恢复后重新投递",
      expectedUpdatedAt:"2026-08-01T03:01:00.000Z",
      idempotencyKey:"82000000-0000-4000-8000-000000000001",
    });
    expect(() => normalizeAlertDeliveryRequeueInput({
      reason:"短",
      expected_updated_at:"invalid",
      idempotency_key:"invalid",
    })).toThrow("4 到 500");
    expect(normalizeAlertDeliveryStatusScope("dead_letter")).toBe("dead_letter");
    expect(() => normalizeAlertDeliveryStatusScope("private-scope")).toThrow("范围不正确");
  });

  it("fails the recovery capability closed until a reviewed adapter is configured",() => {
    expect(publicAlertDeliveryAdapterState({
      providerCode:"notifier-primary",
      adapterAvailable:true,
      configured:false,
      adapter:null,
      message:"配置缺失",
    })).toMatchObject({providerCode:"notifier-primary",ready:false});
    expect(publicAlertDeliveryAdapterState({
      providerCode:"notifier-primary",
      adapterAvailable:true,
      configured:true,
      adapter:{ deliver() {} },
      message:"已就绪",
    })).toMatchObject({providerCode:"notifier-primary",ready:true});
  });
});
