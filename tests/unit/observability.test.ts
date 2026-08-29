import { afterEach,describe,expect,it,vi } from "vitest";
import { buildExperienceSnapshot,normalizeAlertPageSize,normalizeFunnelBatch,normalizeTelemetryBatch } from "../../server/context/observability.ts";
import { createAlertDeliveryEngine } from "../../server/engines/alert-delivery-engine.ts";

const operational={workers:{freshCount:1,staleCount:0},aiQueue:{queuedCount:0,oldestQueuedSeconds:0},creditReservations:{reservedCount:0,staleCount:0},afterSales:{backlogCount:0,oldestSeconds:0},refunds:{processingCount:0,staleCount:0,failed24h:0},catalogTasks:{activeCount:0,failed24h:0}};
describe("privacy-minimized observability",()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it("accepts allowlisted client metrics and discards arbitrary fields",()=>{
    expect(normalizeTelemetryBatch({schema_version:1,events:[{name:"api_latency",route_group:"market",value:120,api_surface:"catalog",outcome:"success",url:"/private/path",token:"secret"}]})).toEqual([{name:"api_latency",routeGroup:"market",value:120,rating:"good",apiSurface:"catalog",outcome:"success"}]);
    expect(()=>normalizeTelemetryBatch({schema_version:1,events:[{name:"prompt",route_group:"create",value:1}]})).toThrow();
  });
  it("requires allowlisted consent-bound funnel events",()=>{
    expect(normalizeFunnelBatch({schema_version:1,events:[{name:"checkout_started",route_group:"checkout",source_group:"cart",quantity:1}]})).toHaveLength(1);
    expect(()=>normalizeFunnelBatch({schema_version:1,events:[{name:"payment_confirmed",route_group:"checkout",source_group:"cart"}]})).toThrow();
  });
  it("rejects alert pages outside the explicit 1–100 contract",()=>{expect(normalizeAlertPageSize(null)).toBe(40);expect(normalizeAlertPageSize("1")).toBe(1);expect(normalizeAlertPageSize(100)).toBe(100);for(const value of [0,101,1.5,"many"])expect(()=>normalizeAlertPageSize(value)).toThrowError(expect.objectContaining({code:"ALERT_DELIVERY_PAGE_SIZE_INVALID"}));});
  it("classifies SLO warnings and fails closed when alert delivery is unconfigured",()=>{
    const events=Array.from({length:20},()=>({name:"api_latency" as const,routeGroup:"market" as const,value:3000,rating:"poor" as const,apiSurface:"catalog",outcome:"server_error"})),snapshot=buildExperienceSnapshot({events,operational,operationalAvailable:true,deploymentScope:"test",releaseSha:null});
    expect(snapshot.slo.status).toBe("critical");
    expect(snapshot.slo.objectives.find(item=>item.code==="api_error_rate")?.status).toBe("critical");
    expect(createAlertDeliveryEngine({}).state).toMatchObject({ready:false,mode:"unconfigured"});
  });
  it("labels operational alert webhook deliveries without embedding payment evidence",async()=>{let payload:Record<string,unknown>|null=null;vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{payload=JSON.parse(String(init?.body)) as Record<string,unknown>;return new Response(null,{status:204,headers:{"x-provider-request-id":"contract-reference"}});}));const engine=createAlertDeliveryEngine({ALERT_WEBHOOK_URL:"https://alerts.example.test/events",ALERT_WEBHOOK_SECRET:"contract-secret",ALERT_PROVIDER_CODE:"contract-webhook"}),result=await engine.deliver({id:"b5000000-0000-4000-8000-000000000001",alertEventId:"b5000000-0000-4000-8000-000000000002",alertSourceType:"operational",deploymentScope:"contract",providerCode:"contract-webhook",objectiveCode:"payment_anomaly_amount_mismatch",severity:"critical",status:"leased",attemptCount:0,maxAttempts:5,nextAttemptAt:new Date().toISOString(),updatedAt:new Date().toISOString()});expect(result.delivered).toBe(true);expect(payload).toEqual({schema_version:1,event:"platform_operational_event",alert_source_type:"operational",alert_event_id:"b5000000-0000-4000-8000-000000000002",job_id:"b5000000-0000-4000-8000-000000000001",deployment_scope:"contract",objective_code:"payment_anomaly_amount_mismatch",severity:"critical"});expect(JSON.stringify(payload)).not.toContain("providerPaymentId");});
});
