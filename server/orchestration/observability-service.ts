import type { IdentityPrincipal } from "../context/account.ts";
import type { AlertDeliveryEngine,ObservabilityRepository } from "../context/observability.ts";
import { alertFingerprint,normalizeAlertRequeue,normalizeAlertScope,normalizeFunnelBatch,normalizeTelemetryBatch,observabilityError } from "../context/observability.ts";
import { assertPermission,type PlatformGovernanceRepository } from "../context/platform-governance.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function uuid(value:unknown):string{const id=String(value||"").trim();if(!UUID.test(id))throw observabilityError("告警任务标识无效",400,"ALERT_DELIVERY_JOB_ID_INVALID");return id;}
function limit(value:unknown):number{return Math.min(100,Math.max(1,Math.trunc(Number(value)||40)));}
function windowDays(value:unknown):number{return Math.min(90,Math.max(1,Math.trunc(Number(value)||30)));}

export function createObservabilityService(repository:ObservabilityRepository,platform:PlatformGovernanceRepository,engine:AlertDeliveryEngine,configuration:{deploymentScope:string;releaseSha:string|null}){
  async function authorize(principal:IdentityPrincipal,permission:string){await platform.ensurePrincipal(principal);if(principal.assuranceLevel!=="aal2")throw observabilityError("平台可观测性操作需要双重验证",403,"AAL2_REQUIRED");const access=await platform.access(principal.accountId);assertPermission(access,permission);return access;}
  return{
    telemetry(body:unknown,requestId:string|null){return repository.recordTelemetry(normalizeTelemetryBatch(body),{...configuration,requestId});},
    async funnelIngest(principal:IdentityPrincipal,body:unknown){const events=normalizeFunnelBatch(body);if(!await repository.hasAnalyticsConsent(principal.accountId))return 0;return repository.recordFunnel(events,configuration);},
    async experience(principal:IdentityPrincipal){await authorize(principal,"platform.observability.read");const snapshot=await repository.experience(configuration.deploymentScope,configuration.releaseSha);await repository.persistSloTransitions(snapshot,engine.state.providerCode||"unconfigured");return snapshot;},
    async funnel(principal:IdentityPrincipal,days:unknown){await authorize(principal,"platform.observability.read");return repository.funnel(configuration.deploymentScope,windowDays(days));},
    async alertJobs(principal:IdentityPrincipal,query:{scope:unknown;cursor:unknown;limit:unknown}){const access=await authorize(principal,"platform.observability.read"),page=await repository.listAlertJobs(configuration.deploymentScope,normalizeAlertScope(query.scope),query.cursor?String(query.cursor):null,limit(query.limit));return{...page,adapter:engine.state,capabilities:{canRequeue:(access.permissions.includes("*")||access.permissions.includes("platform.observability.manage"))&&engine.state.ready}};},
    async alertJob(principal:IdentityPrincipal,idValue:unknown,query:{cursor:unknown;limit:unknown}){const access=await authorize(principal,"platform.observability.read"),detail=await repository.alertJob(configuration.deploymentScope,uuid(idValue),query.cursor?String(query.cursor):null,limit(query.limit));if(!detail)throw observabilityError("告警投递任务不存在",404,"ALERT_DELIVERY_JOB_NOT_FOUND");return{...detail,adapter:engine.state,capabilities:{canRequeue:(access.permissions.includes("*")||access.permissions.includes("platform.observability.manage"))&&engine.state.ready}};},
    async requeue(principal:IdentityPrincipal,idValue:unknown,body:unknown){await authorize(principal,"platform.observability.manage");if(!engine.state.ready||!engine.state.providerCode)throw observabilityError("外部告警供应商尚未就绪",503,"ALERT_DELIVERY_ADAPTER_NOT_READY");const input=normalizeAlertRequeue(body),id=uuid(idValue);return repository.requeueAlertJob(configuration.deploymentScope,id,principal.accountId,{...input,fingerprint:alertFingerprint({id,...input})},engine.state.providerCode);},
    adapterState(){return engine.state;},
    async evaluateAndDeliver(workerId:string,maxJobs=5){const snapshot=await repository.experience(configuration.deploymentScope,configuration.releaseSha),transitions=await repository.persistSloTransitions(snapshot,engine.state.providerCode||"unconfigured");let delivered=0,failed=0;if(engine.state.ready&&engine.state.providerCode)for(let index=0;index<maxJobs;index++){const item=await repository.claimAlertJob(configuration.deploymentScope,engine.state.providerCode,workerId);if(!item)break;const result=await engine.deliver(item);await repository.completeAlertJob(item,result);if(result.delivered)delivered++;else failed++;}return{transitions,delivered,failed,status:snapshot.slo.status};},
  };
}
export type ObservabilityService=ReturnType<typeof createObservabilityService>;
