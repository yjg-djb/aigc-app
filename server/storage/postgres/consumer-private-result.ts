import type {Database} from "../../core/database.ts";
import {privateResultError} from "../../context/ai-private-result.ts";
import {savedWorkRetentionChecksum} from "./saved-work-retention-schema.ts";

export function readConsumerAsset(db:Database,user:string,id:string){
  return db.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[user]);
    return (await tx.query<{asset:Record<string,unknown>|null}>("select ido_designer_web.private_asset($1,$2) asset",[id,savedWorkRetentionChecksum])).rows[0]?.asset;
  });
}
export function readConsumerManifest(db:Database,user:string,id:string){
  return db.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[user]);
    return (await tx.query<{manifest:string|null}>("select ido_designer_web.display_manifest($1,$2) manifest",[id,savedWorkRetentionChecksum])).rows[0]?.manifest;
  });
}
export function revokeConsumerResult(db:Database,user:string,id:string){
  return db.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[user]);
    const out=await tx.query<{revoked:boolean}>("select ido_designer_web.revoke_result($1) revoked",[id]);
    if(out.rows[0]?.revoked!==true)throw privateResultError();
  });
}
