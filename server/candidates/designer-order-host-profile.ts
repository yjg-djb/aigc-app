import { loadDesignerOrderRuntimeConfiguration } from "./designer-order-configuration.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";

const invalid=()=>Object.assign(Error("设计订单主机版本配置未满足"),{code:"DESIGNER_ORDER_HOST_PROFILE_INVALID",statusCode:503});
const required=Object.freeze({
  MANAGEMENT_SUPERVISION_ENABLED:"true",MANAGEMENT_ACCOUNTS_ENABLED:"true",
  AGENT_APP_DESIGNER_ENABLED:"true",AGENT_APP_TRY_ON_ENABLED:"true",AGENT_APP_HELD_ADJUDICATION_ENABLED:"true",AGENT_APP_TRY_ON_V2_ENABLED:"true",
  AI_ENGINE_ENABLED:"false",AI_INLINE_WORKER:"false",OBSERVABILITY_INLINE_WORKER:"false",PAYMENT_QUERY_INLINE_WORKER:"false",REFUND_COMMAND_INLINE_WORKER:"false",
});

/** Pure selection only. null means use the existing entry's unchanged rules. */
export function selectDesignerOrderHostProfile(environment:Readonly<Record<string,string|undefined>>) {
  const selected=environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE;
  if(selected===undefined||selected==="disabled")return null;
  try {
    if(!["designer-orders-0138","display-products-0148","display-products-0149"].includes(selected)||Object.entries(required).some(([key,value])=>environment[key]!==value))throw invalid();
    if(["display-products-0148","display-products-0149"].includes(selected) && ["DISPLAY_PRODUCTS_ENABLED","VEHICLE_DISPLAY_ENABLED","CREATIVE_MATERIALS_ENABLED"].some(key=>environment[key]!=="true"))throw invalid();
    if(!["display-products-0148","display-products-0149"].includes(selected) && environment.DISPLAY_PRODUCTS_ENABLED!==undefined && environment.DISPLAY_PRODUCTS_ENABLED!=="false")throw invalid();
    const runtime=loadDesignerOrderRuntimeConfiguration(environment);
    if(!runtime)throw invalid();
    // Source generation and order submission must refer to the same explicit
    // private destination in this candidate. No cross-storage fallback.
    assertPrivateStorageIdentity(runtime.storageIdentity,environment.AGENT_APP_STORAGE_IDENTITY);
    return Object.freeze({id:selected as "designer-orders-0138"|"display-products-0148"|"display-products-0149",schema:runtime.schema,storageIdentity:runtime.storageIdentity});
  }catch{throw invalid();}
}
