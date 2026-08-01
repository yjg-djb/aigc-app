import { describe,expect,it } from "vitest";
import { buildExperienceSnapshot,normalizeFunnelBatch,normalizeTelemetryBatch } from "../../server/context/observability.ts";
import { createAlertDeliveryEngine } from "../../server/engines/alert-delivery-engine.ts";

const operational={workers:{freshCount:1,staleCount:0},aiQueue:{queuedCount:0,oldestQueuedSeconds:0},creditReservations:{reservedCount:0,staleCount:0},afterSales:{backlogCount:0,oldestSeconds:0},refunds:{processingCount:0,staleCount:0,failed24h:0},catalogTasks:{activeCount:0,failed24h:0}};
describe("privacy-minimized observability",()=>{
  it("accepts allowlisted client metrics and discards arbitrary fields",()=>{
    expect(normalizeTelemetryBatch({schema_version:1,events:[{name:"api_latency",route_group:"market",value:120,api_surface:"catalog",outcome:"success",url:"/private/path",token:"secret"}]})).toEqual([{name:"api_latency",routeGroup:"market",value:120,rating:"good",apiSurface:"catalog",outcome:"success"}]);
    expect(()=>normalizeTelemetryBatch({schema_version:1,events:[{name:"prompt",route_group:"create",value:1}]})).toThrow();
  });
  it("requires allowlisted consent-bound funnel events",()=>{
    expect(normalizeFunnelBatch({schema_version:1,events:[{name:"checkout_started",route_group:"checkout",source_group:"cart",quantity:1}]})).toHaveLength(1);
    expect(()=>normalizeFunnelBatch({schema_version:1,events:[{name:"payment_confirmed",route_group:"checkout",source_group:"cart"}]})).toThrow();
  });
  it("classifies SLO warnings and fails closed when alert delivery is unconfigured",()=>{
    const events=Array.from({length:20},()=>({name:"api_latency" as const,routeGroup:"market" as const,value:3000,rating:"poor" as const,apiSurface:"catalog",outcome:"server_error"})),snapshot=buildExperienceSnapshot({events,operational,operationalAvailable:true,deploymentScope:"test",releaseSha:null});
    expect(snapshot.slo.status).toBe("critical");
    expect(snapshot.slo.objectives.find(item=>item.code==="api_error_rate")?.status).toBe("critical");
    expect(createAlertDeliveryEngine({}).state).toMatchObject({ready:false,mode:"unconfigured"});
  });
});
