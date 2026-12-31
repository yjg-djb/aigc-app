import type {Database} from "../core/database.ts";
import {DEFAULT_COMMUNITY_SETTINGS,communityError,normalizeCommunitySettings} from "../context/community-settings.ts";
import {createPostgresCrowdfundingRepository} from "../storage/postgres/crowdfunding-repository.ts";
import {crowdfundingError,type AdminCampaignFilter,type CampaignDraft,type CrowdfundingRepository} from "../context/crowdfunding.ts";

type Row=Record<string,unknown>;
export function managementCrowdfunding(db:Database):CrowdfundingRepository{
  const base=createPostgresCrowdfundingRepository(db,true);
  type Result={outcome:string;item:Row};
  function accepted(result:Result|undefined) {
    switch(result?.outcome){
      case "created":case "replay":case "ok":return result;
      case "missing":throw crowdfundingError("众筹不存在",404,"CROWDFUNDING_NOT_FOUND");
      case "stale":throw crowdfundingError("众筹已被更新，请刷新后重试",409,"CROWDFUNDING_VERSION_CONFLICT");
      case "state":throw crowdfundingError("当前状态不能执行这个操作",409,"CROWDFUNDING_STATE_INVALID");
      case "key_conflict":throw crowdfundingError("这个请求标识已用于另一份众筹",409,"CROWDFUNDING_KEY_REUSED");
      case "live_limit":throw crowdfundingError("本店进行中的众筹已达到平台上限",409,"CROWDFUNDING_LIVE_LIMIT");
      case "closed":throw crowdfundingError("店铺资质已失效或已停业",409,"CROWDFUNDING_STORE_CLOSED");
      case "rules":throw crowdfundingError("平台规则已更新，请刷新后重试",409,"CROWDFUNDING_RULES_CHANGED");
      case "expired":throw crowdfundingError("已超过定价期限",409,"CROWDFUNDING_PRICING_EXPIRED");
      case "product":throw crowdfundingError("请选择本店已上架的商品",422,"CROWDFUNDING_PRODUCT_INVALID");
      case "price_cap":throw crowdfundingError("正式商品价格超过预计上限，或币种不同",422,"CROWDFUNDING_PRICE_ABOVE_CAP");
      default:throw new Error("Unexpected crowdfunding result");
    }
  }
  async function draft(id:string|null,key:string|null,version:number|null,data:CampaignDraft){
    return accepted((await db.query<Result>("select * from ido_management_ops.campaign_draft($1,$2,$3,$4::jsonb)",[id,key,version,JSON.stringify(data)])).rows[0]);
  }
  async function transition(id:string,version:number,action:string,product:string|null=null,note:string|null=null,rules:object|null=null){
    return accepted((await db.query<Result>("select * from ido_management_ops.campaign_transition($1,$2,$3,$4,$5,$6::jsonb)",
      [id,version,action,product,note,rules && JSON.stringify(rules)])).rows[0]).item;
  }
  return {
    ...base,
    async createDraft(_store,data,key){const saved=await draft(null,key,null,data);return {item:saved.item,replayed:saved.outcome==="replay"};},
    async updateDraft(_store,id,data,version){return (await draft(id,null,version,data)).item;},
    submit:(_store,id,version,settings)=>transition(id,version,"submit",null,null,settings.crowdfunding),
    withdraw:(_store,id,version)=>transition(id,version,"withdraw"),
    endEarly:(_store,id,version)=>transition(id,version,"end"),
    price:(_store,id,product,version)=>transition(id,version,"price",product),
    review:(_actor,id,action,note,version,settings)=>transition(id,version,action,null,note,settings.crowdfunding),
    async platformCancel(actorId,id,reason,expectedVersion){
      const canDirect=(await db.query<{ok:boolean}>("select has_table_privilege(current_user,'public.crowdfunding_campaigns','UPDATE') ok")).rows[0]?.ok;
      if(canDirect)return base.platformCancel(actorId,id,reason,expectedVersion);
      try{
        return await transition(id,expectedVersion,"platform_cancel",null,reason);
      }catch(error){
        if(error && typeof error==="object" && "code" in error && error.code==="22023"){
          throw crowdfundingError("当前受限数据库暂未部署众筹平台下架函数，请联系运维同步数据库权限脚本",503,"CROWDFUNDING_PLATFORM_CANCEL_UNAVAILABLE");
        }
        throw error;
      }
    },
    async findOwnedStore(id){
      return (await db.query<{id:string;name:string}>("select id,name from ido_management_ops.owned_store() where $1::uuid=nullif(current_setting('ido.book.actor',true),'')::uuid",[id])).rows[0]??null;
    },
    async listStoreCampaigns(){
      return (await db.query<{item:Row}>("select item from ido_management_ops.store_campaigns(null)")).rows.map(row=>row.item);
    },
    async storeCampaign(_shop,id){
      return (await db.query<{item:Row}>("select item from ido_management_ops.store_campaigns($1)",[id])).rows[0]?.item??null;
    },
    async listReviewQueue(filter:AdminCampaignFilter="reviewing"){
      if(filter==="reviewing"){
        return (await db.query<{item:Row}>("select item from ido_management_ops.campaign_queue()")).rows.map(row=>row.item);
      }
      const hasFiltered=(await db.query<{ok:boolean}>("select to_regprocedure('ido_management_ops.campaign_queue(text)') is not null and has_function_privilege(current_user,'ido_management_ops.campaign_queue(text)','EXECUTE') ok")).rows[0]?.ok;
      if(hasFiltered){
        return (await db.query<{item:Row}>("select item from ido_management_ops.campaign_queue($1)",[filter])).rows.map(row=>row.item);
      }
      const canDirect=(await db.query<{ok:boolean}>("select has_table_privilege(current_user,'public.crowdfunding_campaigns','SELECT') ok")).rows[0]?.ok;
      if(canDirect)return base.listReviewQueue(filter);
      return [];
    },
    async readSettings(){
      const row=(await db.query<{settings:unknown;version:number;updated_at:string}>("select * from ido_management_ops.community_rules()")).rows[0];
      return row?{...row,settings:normalizeCommunitySettings(row.settings)}:{settings:DEFAULT_COMMUNITY_SETTINGS,version:0,updated_at:null};
    },
    async saveSettings(_actor,settings,expected,reason){
      const row=(await db.query<{version:number;updated_at:string}>("select * from ido_management_ops.save_community_rules($1::jsonb,$2,$3)",[settings,expected,reason])).rows[0];
      if(!row)throw communityError("设置已被其他管理员更新，请刷新后重试",409,"COMMUNITY_SETTINGS_VERSION_CONFLICT");
      return {...row,settings};
    },
  };
}
