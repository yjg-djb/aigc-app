import { syntheticStorageIdentity } from "./private-result-s3.ts";
export function designerOrderHostProfileEnvironment():Record<string,string>{return {
  CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"designer-orders-0138",CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",
  APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:"0138_designer_order_intents",
  DESIGNER_ORDERS_STORAGE_IDENTITY:syntheticStorageIdentity,AGENT_APP_STORAGE_IDENTITY:syntheticStorageIdentity,
  MANAGEMENT_SUPERVISION_ENABLED:"true",MANAGEMENT_ACCOUNTS_ENABLED:"true",
  AGENT_APP_DESIGNER_ENABLED:"true",AGENT_APP_TRY_ON_ENABLED:"true",AGENT_APP_HELD_ADJUDICATION_ENABLED:"true",AGENT_APP_TRY_ON_V2_ENABLED:"true",
  AI_ENGINE_ENABLED:"false",AI_INLINE_WORKER:"false",OBSERVABILITY_INLINE_WORKER:"false",PAYMENT_QUERY_INLINE_WORKER:"false",REFUND_COMMAND_INLINE_WORKER:"false",
};}
