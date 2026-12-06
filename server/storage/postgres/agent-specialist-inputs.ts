import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import type {Database} from "../../core/database.ts";
import {tryOnSourcePath,tryOnError,type TryOnResolvedSource,type TryOnSource} from "../../context/display-try-on.ts";
import type {WearableResolvedSource} from "../../context/wearable-preparation.ts";
import type {VehicleDisplaySource} from "../../context/vehicle-product-display.ts";

type Source=TryOnResolvedSource | WearableResolvedSource | VehicleDisplaySource;
async function read<T extends Source>(db:Database,user:string,generation?:string){
  const lease=agentExecutionLease(user,generation);
  const {rows}=await db.query<{snapshot:string}>("select snapshot from ido_agent_runtime.specialist_inputs($1,$2,$3,$4,$5,$6) snapshot",lease);
  return rows.map(({snapshot})=>{
    // The original 0149 candidate predicates recheck the immutable server-generated snapshot and current usage rights.
    const item=JSON.parse(snapshot) as T;
    return {...item,snapshotJson:snapshot,unavailableReason:null,contentPath:tryOnSourcePath(item.source,item.id)};
  });
}
export async function leasedSelection<T extends Source>(db:Database,user:string,item:{source:TryOnSource;id:string;slot?:string}){
 const all=await read<T>(db,user);
 const result=all.find(source=>source.id===item.id && source.source===item.source && (!item.slot || "slot" in source && source.slot===item.slot));
 if(!result)throw tryOnError("AI_TRY_ON_SOURCE_CHANGED",409);
 return result;
}
export const leasedOutfit=(db:Database,user:string,id:string)=>read<TryOnResolvedSource>(db,user,id);
export const leasedWearable=(db:Database,user:string,id:string)=>read<WearableResolvedSource>(db,user,id);
export async function leasedFilm(db:Database,user:string,id:string){
 const items=await read<VehicleDisplaySource>(db,user,id);
 if(items.length!==1 || !("productKey" in items[0]!))throw tryOnError("AI_VEHICLE_ADMISSION_REQUIRED",409);
 return items[0]!;
}
