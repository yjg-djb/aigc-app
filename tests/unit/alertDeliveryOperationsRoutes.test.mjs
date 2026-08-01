import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const mocks=vi.hoisted(() => ({ requirePlatformPermission:vi.fn() }));
vi.mock("../../server/auth.mjs",() => ({
  requirePlatformPermission:mocks.requirePlatformPermission,
}));

import { handleAlertDeliveryOperationsRoutes } from "../../server/routes/alert-delivery-operations.mjs";

function recorder() {
  let status;
  let payload;
  return {
    response:{ writeHead(value) { status=value; },end(body) { payload=JSON.parse(body); } },
    result:() => ({ status,payload }),
  };
}

const page={
  overview:{checkedAt:"2026-08-01T03:10:00.000Z",queuedCount:1,retryWaitCount:0,processingCount:0,expiredLeaseCount:0,deadLetterCount:1,delivered24hCount:2,oldestQueuedAt:null,oldestQueuedSeconds:0,lastDeliveredAt:null},
  items:[],has_more:false,next_cursor:null,
};
const adapter={providerCode:null,adapterAvailable:false,configured:false,ready:false,message:"未配置"};

describe("alert-delivery operations routes",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePlatformPermission.mockResolvedValue({
      user:{id:"83000000-0000-4000-8000-000000000001"},
      access:{permissions:["platform.observability.read","platform.observability.manage"]},
    });
  });

  it("keeps list reads behind observability read permission and disables recovery without an adapter",async () => {
    const list=vi.fn().mockResolvedValue(page);
    const response=recorder();
    await handleAlertDeliveryOperationsRoutes(
      {method:"GET"},response.response,
      new URL("http://localhost/api/admin/operations/alert-delivery?scope=dead_letter&limit=20"),
      {list,detail:vi.fn(),requeue:vi.fn(),adapter:() => adapter},
    );
    expect(mocks.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(),"platform.observability.read");
    expect(list).toHaveBeenCalledWith({statusScope:"dead_letter",cursorValue:null,limitValue:"20"});
    expect(response.result()).toMatchObject({status:200,payload:{capabilities:{canRequeue:false}}});
  });

  it("requires the independent manage permission before requeueing",async () => {
    const body={reason:"供应商恢复后安全重排",expected_updated_at:"2026-08-01T03:01:00.000Z",idempotency_key:"84000000-0000-4000-8000-000000000001"};
    const request=Readable.from([Buffer.from(JSON.stringify(body))]);
    request.method="POST";request.headers={"content-type":"application/json"};request.requestId="request-alert-requeue";
    const requeue=vi.fn().mockResolvedValue({jobId:"81000000-0000-4000-8000-000000000003",status:"queued"});
    const response=recorder();
    await handleAlertDeliveryOperationsRoutes(
      request,response.response,
      new URL("http://localhost/api/admin/operations/alert-delivery/jobs/81000000-0000-4000-8000-000000000003/requeue"),
      {list:vi.fn(),detail:vi.fn(),requeue,adapter:() => adapter},
    );
    expect(mocks.requirePlatformPermission).toHaveBeenCalledWith(request,"platform.observability.manage");
    expect(requeue).toHaveBeenCalledWith("81000000-0000-4000-8000-000000000003",body,"83000000-0000-4000-8000-000000000001");
    expect(response.result().status).toBe(200);
  });
});
