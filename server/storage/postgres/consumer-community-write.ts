import type {QueryExecutor} from "../../core/database.ts";
import {contentError} from "../../context/content-community.ts";

type Receipt = { item: Record<string,unknown>; replayed?: boolean };
const failures: Record<string, readonly [number,string,string]> = {
  conflict: [409,"CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT","幂等键已用于其他互动"],
  work: [404,"CONTENT_RESOURCE_NOT_FOUND","内容不存在或当前不可见"],
  blocked: [422,"SENSITIVE_POLICY_BLOCKED","评论包含不可发布内容"],
  rate: [429,"CONTENT_COMMENT_RATE_LIMITED","评论过于频繁"],
  parent: [409,"CONTENT_COMMENT_PARENT_NOT_FOUND","回复的评论已不可用"],
  missing: [404,"CONTENT_COMMENT_NOT_FOUND","评论不存在或不能删除"],
  state: [409,"CONTENT_INPUT_INVALID","评论状态已经变化"],
  report_conflict: [409,"CONTENT_REPORT_IDEMPOTENCY_CONFLICT","幂等键已用于其他举报"],
  not_reportable: [404,"CONTENT_RESOURCE_NOT_REPORTABLE","内容不存在或当前不可举报"],
  self: [400,"CONTENT_REPORT_SELF_INVALID","不能举报自己发布的内容"],
  report_rate: [429,"CONTENT_REPORT_RATE_LIMITED","举报提交过于频繁"],
  pending: [409,"CONTENT_REPORT_ALREADY_PENDING","你已举报过该内容，平台正在处理"],
};
async function receipt(tx:QueryExecutor,statement:string,args:readonly unknown[]):Promise<Receipt> {
  const payload=(await tx.query<{result:Receipt|{error:string}|null}>(statement,args)).rows[0]?.result;
  if(payload && "item" in payload)return payload;
  const failure=payload && "error" in payload ? failures[payload.error] : undefined;
  if(failure)throw contentError(failure[2],failure[0],failure[1]);
  throw Error("Unexpected content mutation receipt");
}
export async function changeOwnComment(tx:QueryExecutor,mode:"add"|"delete",target:string,parent:string|null,body:string|null,key:string,hash:string){
  const r=await receipt(tx,"select ido_consumer_writes.comment_change($1,$2,$3,$4,$5,$6) result",[mode,target,parent,body,key,hash]);
  const status:200|201=mode==="add"?201:200;
  return {status,item:r.item,replayed:r.replayed===true};
}
export async function reportVisibleContent(tx:QueryExecutor,input:{resourceType:string;resourceId:string;category:string;details:string},key:string,hash:string){
  return (await receipt(tx,"select ido_consumer_writes.report_content($1,$2,$3,$4,$5,$6) result",[input.resourceType,input.resourceId,input.category,input.details,key,hash])).item;
}
