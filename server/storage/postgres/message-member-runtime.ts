import type { QueryExecutor } from "../../core/database.ts";
import { messageError,messageFingerprint,type MessageMutation } from "../../context/message-center.ts";

export const usesMemberMessages=()=>process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1";
const readTables={
  conversations:"message_center", participants:"message_center", messages:"message_center",
  profiles:"public", notifications:"public", notification_preferences:"public",
} as const;

export function messageReadTable(table:keyof typeof readTables) {
  return (usesMemberMessages()?"ido_consumer_messages":readTables[table])+"."+table;
}

const failures: Record<string,readonly [number,string]>={
  MESSAGE_ACCOUNT_UNAVAILABLE:[403,"当前账号不可使用消息服务，请重新核对账号状态"],
  MESSAGE_CONTEXT_NOT_CHAT:[409,"请从对应业务页面继续沟通"],
  MESSAGE_TARGET_UNAVAILABLE:[404,"关联内容不存在、已移除或当前账号无权查看"],
  MESSAGE_RECIPIENT_NOT_ALLOWED:[403,"当前内容不可与此账号建立会话"],
  MESSAGE_PEER_UNAVAILABLE:[409,"对方账号目前不可接收消息"],
  MESSAGE_NOT_FOUND:[404,"消息不存在或当前账号无权查看"],
  MESSAGE_INVALID_INPUT:[400,"消息参数或已读位置无效"],
  MESSAGE_IDEMPOTENCY_CONFLICT:[409,"此操作标识已用于其他消息，请勿重复使用"],
  MESSAGE_RATE_LIMITED:[429,"发送太频繁，请稍后再试"],
};
export function messageDatabaseError(error:unknown):never {
  if(error instanceof Error && (error as {code?:string}).code==="P0001") {
    const failure=failures[error.message];
    if(failure)throw messageError(failure[1],failure[0],error.message);
  }
  throw error;
}

type Command = {op:"open"; id:string; kind:"content"|"product"|"order"; recipient:string; notice?:string; comment?:string}
  | {op:"send";id:string;body:string} | {op:"conversation-read";id:string;through:number};

export async function mutateMemberMessage<T>(tx:QueryExecutor,key:string,command:Command):Promise<MessageMutation<T>> {
  const input=command.op==="open"?{kind:command.kind,id:command.id,recipient:command.recipient,noticeId:command.notice??null}
    :command.op==="send"?{id:command.id,body:command.body}:{id:command.id,through:command.through};
  const fingerprint=messageFingerprint({operation:command.op,input});
  const open=command.op==="open"?command:undefined;
  try{
    const result=(await tx.query<{item:T;replayed:boolean}>(
      "select * from ido_consumer_messages.mutate($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [command.op,key,fingerprint,command.id,open?.kind??null,open?.recipient??null,open?.notice??null,
       open?.comment??null,command.op==="send"?command.body:null,command.op==="conversation-read"?command.through:null])).rows[0];
    if(!result)throw Error("MESSAGE_RESULT_MISSING");
    return result;
  }catch(error){return messageDatabaseError(error);}
}

