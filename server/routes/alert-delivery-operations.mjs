import { requirePlatformPermission } from "../auth.mjs";
import { readJsonBody,send } from "../http.mjs";
import { apiLogger } from "../observability.mjs";
import {
  loadAlertDeliveryJobDetail,
  loadAlertDeliveryOperationsPage,
  publicAlertDeliveryAdapterState,
  requeueAlertDeliveryJob,
} from "../services/alert-delivery-operations.mjs";
import { hasPlatformPermission } from "../services/platform-access.mjs";

const defaultOperations={
  list:loadAlertDeliveryOperationsPage,
  detail:loadAlertDeliveryJobDetail,
  requeue:requeueAlertDeliveryJob,
  adapter:publicAlertDeliveryAdapterState,
};

function capabilities(access,adapter) {
  return {
    canRequeue:hasPlatformPermission(access,"platform.observability.manage")
      && adapter.ready,
  };
}

export async function handleAlertDeliveryOperationsRoutes(
  req,
  res,
  url,
  operations=defaultOperations,
) {
  if (req.method === "GET" && url.pathname === "/api/admin/operations/alert-delivery") {
    const { access }=await requirePlatformPermission(req,"platform.observability.read");
    const adapter=operations.adapter();
    const page=await operations.list({
      statusScope:url.searchParams.get("scope"),
      cursorValue:url.searchParams.get("cursor"),
      limitValue:url.searchParams.get("limit"),
    });
    return send(res,200,{
      ...page,
      adapter,
      capabilities:capabilities(access,adapter),
    });
  }

  const detailRoute=url.pathname.match(/^\/api\/admin\/operations\/alert-delivery\/jobs\/([^/]+)$/u);
  if (detailRoute && req.method === "GET") {
    const { access }=await requirePlatformPermission(req,"platform.observability.read");
    const adapter=operations.adapter();
    const detail=await operations.detail(decodeURIComponent(detailRoute[1]),{
      cursorValue:url.searchParams.get("cursor"),
      limitValue:url.searchParams.get("limit"),
    });
    if (!detail) {
      throw Object.assign(new Error("告警外送任务不存在"),{
        statusCode:404,code:"ALERT_DELIVERY_JOB_NOT_FOUND",expose:true,
      });
    }
    return send(res,200,{
      ...detail,
      adapter,
      capabilities:capabilities(access,adapter),
    });
  }

  const requeueRoute=url.pathname.match(/^\/api\/admin\/operations\/alert-delivery\/jobs\/([^/]+)\/requeue$/u);
  if (requeueRoute && req.method === "POST") {
    const { user }=await requirePlatformPermission(req,"platform.observability.manage");
    const jobId=decodeURIComponent(requeueRoute[1]);
    const result=await operations.requeue(
      jobId,
      await readJsonBody(req,16 * 1024),
      user.id,
    );
    apiLogger.info("platform_alert_delivery_requeued",{
      request_id:req.requestId,
      job_id:jobId,
      actor_id:user.id,
    });
    return send(res,200,result);
  }

  return false;
}
