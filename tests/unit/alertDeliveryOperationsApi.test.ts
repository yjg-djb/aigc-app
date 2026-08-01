import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client",() => ({ apiRequest }));

import {
  getAlertDeliveryJobDetail,
  listAlertDeliveryOperations,
  requeueAlertDeliveryJob,
} from "../../src/app/services/api/aiOperations";

describe("alert-delivery operations API",() => {
  beforeEach(() => apiRequest.mockReset().mockResolvedValue({}));

  it("binds status and opaque cursor to a bounded queue request",async () => {
    await listAlertDeliveryOperations("dead_letter",{cursor:"opaque+/cursor=",limit:20});
    expect(apiRequest).toHaveBeenCalledWith("/api/admin/operations/alert-delivery?scope=dead_letter&cursor=opaque%2B%2Fcursor%3D&limit=20");
  });

  it("encodes job ids and sends a versioned idempotent requeue request",async () => {
    await getAlertDeliveryJobDetail("job/id",{limit:20});
    expect(apiRequest).toHaveBeenCalledWith("/api/admin/operations/alert-delivery/jobs/job%2Fid?limit=20");
    await requeueAlertDeliveryJob("job/id",{expected_updated_at:"2026-08-01T03:01:00.000Z",reason:"供应商恢复后重排"},"85000000-0000-4000-8000-000000000001");
    expect(apiRequest).toHaveBeenLastCalledWith(
      "/api/admin/operations/alert-delivery/jobs/job%2Fid/requeue",
      {method:"POST",body:JSON.stringify({expected_updated_at:"2026-08-01T03:01:00.000Z",reason:"供应商恢复后重排",idempotency_key:"85000000-0000-4000-8000-000000000001"})},
    );
  });
});
