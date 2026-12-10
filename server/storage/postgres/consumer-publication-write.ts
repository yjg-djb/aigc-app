import {contentError} from "../../context/content-community.ts";
import type {QueryExecutor} from "../../core/database.ts";

const failures:Record<string,readonly [string,number,string]>={
  missing:["作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND"],
  version:["作品已在其他页面更新",409,"CONTENT_PUBLICATION_VERSION_CONFLICT"],
  video:["视频作品缺少已上传的视频素材",409,"CONTENT_VIDEO_ASSET_REQUIRED"],
  limit:["最多关联 6 件商品",422,"CONTENT_RELATED_PRODUCT_LIMIT"],
  products:["关联商品不存在或已不可用",409,"CONTENT_RELATED_PRODUCT_CONFLICT"],
  link_unauthorized:["部分关联商品需已购买或获得店铺授权后方可关联，请先在关联商品中发起店铺授权申请",403,"PRODUCT_LINK_UNAUTHORIZED"],
  link_governance_unavailable:["商品关联授权校验服务暂不可用，已保留您的草稿与所选商品，请稍后重试",503,"PRODUCT_LINK_GOVERNANCE_UNAVAILABLE"],
  asset:["发布素材必须来自当前作品已保存的服务端资产",409,"CONTENT_ASSET_OWNERSHIP_CONFLICT"],
  type:["视频引用必须来自当前作品登记的视频素材",409,"CONTENT_VIDEO_ASSET_TYPE_CONFLICT"],
  material:["所选素材已不可用",404,"MATERIAL_NOT_AVAILABLE"],
  blocked:["内容命中平台禁止规则，请修改后再提交",422,"SENSITIVE_POLICY_BLOCKED"],
  settings:["平台发布审核配置缺失",503,"CONTENT_PUBLICATION_SETTINGS_UNAVAILABLE"],
};
export async function changeOwnPublication(tx:QueryExecutor,id:string,eventKey:string,hash:string,input:Record<string,unknown>){
  const row=(await tx.query<{outcome:string;event_id:string|null;creation:Record<string,unknown>|null}>(
    "select * from ido_consumer_writes.publish_work($1,$2,$3,$4::jsonb)",[id,eventKey,hash,JSON.stringify(input)])).rows[0];
  if(row?.outcome==="ok" && row.event_id && row.creation)return {eventId:row.event_id,creation:row.creation};
  const error=row&&failures[row.outcome];
  if(error)throw contentError(...error);
  throw contentError("作品操作未完成",500,"CONTENT_PUBLICATION_WRITE_FAILED");
}
