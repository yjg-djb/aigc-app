import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { agentAppObject } from "../../context/agent-app-task.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { designerAttributes, designerError, designerFingerprint, type DesignerTemplate } from "../../context/designer-session.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { designerWorkspaceChecksum, verifyDesignerWorkspaceSchema } from "./designer-workspace-schema.ts";

const usableProduct = `product.status='active' and product.customizable and product.resource_type<>'element' and product.cover_url is not null
  and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
  ${productPolicyAuthorityPredicate}`;

// Match JavaScript trim() used by readDraft, including full-width and non-breaking spaces.
const draftTrimCharacters = "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

type DraftRow={session_id:string;user_id:string;text:string;attributes:Record<string,string>;revision:number;operation_id:string;fingerprint:string;updated_at:Date;pending_turn_id:string|null};
const draftView=(row:DraftRow)=>({sessionId:row.session_id,text:row.text,attributes:row.attributes,revision:row.revision,updatedAt:row.updated_at.toISOString(),pendingTurnId:row.pending_turn_id});
async function actor(tx:QueryExecutor,user:string) {
  if(!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share",[user])).rows.length)throw designerError("NOT_FOUND",404);
}
const restrictedDrafts = () => process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
function checkDraftOutcome(outcome: string | undefined) {
  if (outcome === "ok") return;
  if (outcome === "DRAFT_SCHEMA_REQUIRED") throw designerError(outcome,503);
  if (outcome === "NOT_FOUND") throw designerError(outcome,404);
  if (outcome === "INPUT_INVALID") throw designerError(outcome,400);
  if (outcome === "DRAFT_CONFLICT" || outcome === "IDEMPOTENCY_CONFLICT") throw designerError(outcome);
  throw Error("Unexpected draft result");
}
async function beginDraftRead(tx:QueryExecutor,user:string,id:string|null) {
  if (restrictedDrafts()) {
    await tx.query("select set_config('app.account_id',$1,true)",[user]);
    checkDraftOutcome((await tx.query<{outcome:string}>("select ido_designer_web.phone_draft_guard($1,$2) outcome",[designerWorkspaceChecksum,id])).rows[0]?.outcome);
    return;
  }
  await actor(tx,user);await verifyDesignerWorkspaceSchema(tx);
  if(id && !(await tx.query("select id from ai_designer_sessions where id=$1::uuid and user_id=$2::uuid",[id,user])).rows.length)throw designerError("NOT_FOUND",404);
}
function cursor(value:unknown): {at:string;id:string}|null {
  if(value===null||value===undefined)return null;
  if(typeof value!=="string"||value.length>256||!/^[A-Za-z0-9_-]+$/.test(value))throw designerError("INPUT_INVALID",400);
  try {const raw=agentAppObject(JSON.parse(Buffer.from(value,"base64url").toString()),["at","id"]);
    if(typeof raw.at!=="string"||!Number.isFinite(Date.parse(raw.at)))throw Error();
    return {at:raw.at,id:privateResultId(raw.id)};
  } catch {throw designerError("INPUT_INVALID",400);}
}
const encode=(at:string,id:string)=>Buffer.from(JSON.stringify({at,id})).toString("base64url");
function templatePage(rows: readonly {id:string;name:string;category:string;store_name:string;cover_url:string;cursor_at:string}[]) {
  const page=rows.slice(0,20),last=page.at(-1);
  return {items:page.map(row=>({id:row.id,title:row.name,productType:row.category,storeName:row.store_name,coverUrl:row.cover_url})),
    nextCursor:rows.length>20&&last?encode(last.cursor_at,last.id):null};
}
export function createDesignerWorkspaceRepository(database:Database) {
 return {
  async credits(user:string) {privateResultId(user);return database.run(async tx=>{
    if(process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"){
      await tx.query("select set_config('app.account_id',$1,true)",[user]);
      const row=(await tx.query<{available_credits:number|null;cycle_ends_at:Date|null}>("select available_credits,cycle_ends_at from ido_designer_web.phone_credit_balance")).rows[0];
      if(!row)throw designerError("NOT_FOUND",404);
      return {availableCredits:row.cycle_ends_at && row.cycle_ends_at>new Date()?row.available_credits:null};
    }
    await ensureAiCreditAccount(tx,user);await actor(tx,user);
    const row=(await tx.query<{available_credits:number;cycle_ends_at:Date}>("select available_credits,cycle_ends_at from ai_credit_accounts where user_id=$1::uuid",[user])).rows[0];
    return {availableCredits:row&&row.cycle_ends_at>new Date()?row.available_credits:null};});},
  async readDraft(user:string,id:string) {privateResultId(user);privateResultId(id);return database.run(async tx=>{
    await beginDraftRead(tx,user,id);
    const row=(await tx.query<DraftRow>(`select * from ${restrictedDrafts()?"ido_designer_web.phone_drafts":"designer_workspace.drafts"} where session_id=$1::uuid and user_id=$2::uuid`,[id,user])).rows[0];
    if(row?.pending_turn_id) {
      const admitted=(await tx.query<{message:string}>(`select message from ${restrictedDrafts()?"ido_designer_web.turns":"ai_designer_turns"} where id=$1::uuid and session_id=$2::uuid and user_id=$3::uuid`,[row.pending_turn_id,id,user])).rows[0];
      if(admitted)return {item:{...draftView(row),pendingTurnId:null,text:row.text.trim()===admitted.message.trim()?"":row.text}};
    }
    return {item:row?draftView(row):null};});},
  async saveDraft(user:string,id:string,value:unknown) {privateResultId(user);privateResultId(id);
    const raw=agentAppObject(value,["idempotencyKey","expectedRevision","text","attributes","pendingTurnId"]),key=privateResultId(raw.idempotencyKey);
    if(typeof raw.text!=="string"||raw.text.length>240||typeof raw.expectedRevision!=="number"||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<0)throw designerError("INPUT_INVALID",400);
    const text=raw.text,attributes=designerAttributes(raw.attributes),revision=raw.expectedRevision;
    const pendingTurnId=raw.pendingTurnId===undefined||raw.pendingTurnId===null?null:privateResultId(raw.pendingTurnId);
    if(Array.from(text).some(c=>c.charCodeAt(0)===127||c.charCodeAt(0)<32&&![9,10,13].includes(c.charCodeAt(0))))throw designerError("INPUT_INVALID",400);
    const fingerprint=designerFingerprint({text,attributes,revision,pendingTurnId});
    return database.run(async tx=>{
      if (restrictedDrafts()) {
        await tx.query("select set_config('app.account_id',$1,true)",[user]);
        const result=await tx.query<{outcome:string}>("select ido_designer_web.phone_save_draft($1,$2,$3,$4,$5::jsonb,$6,$7,$8) outcome",
          [id,key,revision,text,JSON.stringify(attributes),pendingTurnId,fingerprint,designerWorkspaceChecksum]);
        checkDraftOutcome(result.rows[0]?.outcome);
        const saved=(await tx.query<DraftRow>("select * from ido_designer_web.phone_drafts where session_id=$1 and user_id=$2",[id,user])).rows[0];
        if(!saved)throw Error("Saved draft is missing");
        return {item:draftView(saved)};
      }
      await actor(tx,user);await verifyDesignerWorkspaceSchema(tx);
      if(!(await tx.query("select id from ai_designer_sessions where id=$1::uuid and user_id=$2::uuid for update",[id,user])).rows.length)throw designerError("NOT_FOUND",404);
      const prior=(await tx.query<DraftRow>("select * from designer_workspace.drafts where session_id=$1::uuid and user_id=$2::uuid",[id,user])).rows[0];
      if(prior?.operation_id===key) {if(prior.fingerprint!==fingerprint)throw designerError("IDEMPOTENCY_CONFLICT");return {item:draftView(prior)};}
      if((prior?.revision??0)!==revision)throw designerError("DRAFT_CONFLICT");
      const row=(await tx.query<DraftRow>(`insert into designer_workspace.drafts(session_id,user_id,text,attributes,revision,operation_id,fingerprint,pending_turn_id)
       values($1::uuid,$2::uuid,$3,$4::jsonb,$5,$6::uuid,$7,$8::uuid) on conflict(session_id) do update set text=excluded.text,attributes=excluded.attributes,
       revision=excluded.revision,operation_id=excluded.operation_id,fingerprint=excluded.fingerprint,pending_turn_id=excluded.pending_turn_id,updated_at=clock_timestamp() returning *`,[id,user,text,JSON.stringify(attributes),revision+1,key,fingerprint,pendingTurnId])).rows[0]!;
      return {item:draftView(row)};
    });
  },
  async drafts(user:string,after:unknown) {privateResultId(user);const next=cursor(after);return database.run(async tx=>{
    await beginDraftRead(tx,user,null);
    const limited=restrictedDrafts();
    // Resolve only this session's admitted send, just as readDraft does. Uncertain sends remain visible.
    // A late empty save or an undo is not new work. Content, attributes and later turns decide draft membership.
    // A turn admitted from the generated version is newer work, even before that version is confirmed.
    // Confirmation timestamps (including repeat saves) must never hide a queued or failed later turn.
    const rows=(await tx.query<{id:string;template:DesignerTemplate;updated_at:Date;cursor_at:string;text:string;revision:number;cover_url:string|null}>(`select s.id,s.template,
      ${limited?"(select cover_url from ido_designer_web.mobile_templates where id=nullif(s.template->>'productId','')::uuid)":`(select product.cover_url from products product join stores store on store.id=product.store_id where product.id=nullif(s.template->>'productId','')::uuid and ${usableProduct} limit 1)`} cover_url,
      greatest(s.updated_at,coalesce(d.updated_at,s.updated_at)) updated_at,
      to_char(greatest(s.updated_at,coalesce(d.updated_at,s.updated_at)) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at,
      coalesce(nullif(recovered.text,''),(select message from ${limited?"ido_designer_web.turns":"ai_designer_turns"} where session_id=s.id and user_id=$1::uuid order by created_at desc,id desc limit 1),'') text,coalesce(d.revision,0) revision
      from ${limited?"ido_designer_web.sessions":"ai_designer_sessions"} s left join ${limited?"ido_designer_web.phone_drafts":"designer_workspace.drafts"} d on d.session_id=s.id and d.user_id=s.user_id
      left join ${limited?"ido_designer_web.turns":"ai_designer_turns"} admitted on admitted.id=d.pending_turn_id and admitted.session_id=s.id and admitted.user_id=s.user_id
      cross join lateral(select case when admitted.id is not null and btrim(d.text,$4::text)=btrim(admitted.message,$4::text) then '' else d.text end text,
        case when admitted.id is null then d.pending_turn_id else null end pending_turn_id) recovered
      where s.user_id=$1::uuid and (d.session_id is not null or exists(select 1 from ${limited?"ido_designer_web.turns":"ai_designer_turns"} t where t.session_id=s.id and t.user_id=s.user_id))
      and not exists(select 1 from ${limited?"ido_designer_web.generations":"ai_designer_generations"} g join ${limited?"ido_designer_web.phone_draft_confirmations":"ai_design_confirmations"} c on c.generation_id=g.id and c.user_id=g.user_id
        where g.session_id=s.id and g.user_id=s.user_id and g.session_version>=s.version and coalesce(recovered.text,'')='' and recovered.pending_turn_id is null and (d.attributes is null or d.attributes=s.attributes)
        and not exists(select 1 from ${limited?"ido_designer_web.turns":"ai_designer_turns"} newer where newer.session_id=s.id and newer.user_id=s.user_id and newer.expected_version>=g.session_version))
      and ($2::timestamptz is null or (greatest(s.updated_at,coalesce(d.updated_at,s.updated_at)),s.id)<($2::timestamptz,$3::uuid))
      order by updated_at desc,s.id desc limit 21`,[user,next?.at??null,next?.id??null,draftTrimCharacters])).rows;
    const page=rows.slice(0,20),last=page.at(-1);
    return {items:page.map(row=>({sessionId:row.id,template:row.template,coverUrl:row.cover_url,summary:row.text.slice(0,240),updatedAt:row.updated_at.toISOString()})),nextCursor:rows.length>20&&last?encode(last.cursor_at,last.id):null};
  });},
  async templates(user:string|null,parameters:URLSearchParams) {if(user)privateResultId(user);
    if([...parameters.keys()].some(key=>!["mode","q","after"].includes(key))||[...parameters.keys()].some(key=>parameters.getAll(key).length!==1))throw designerError("INPUT_INVALID",400);
    const mode=parameters.get("mode")??"recommended",query=(parameters.get("q")??"").trim(),next=cursor(parameters.get("after"));
    if(!["recommended","following","saved"].includes(mode)||query.length>100)throw designerError("INPUT_INVALID",400);
    if(mode!=="recommended"&&!user)throw designerError("AUTHENTICATION_REQUIRED",401);
    return database.run(async tx=>{
      if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
        await tx.query("select set_config('app.account_id',$1,true)", [user ?? ""]);
        if (user && !(await tx.query("select 1 where ido_designer_web.actor() is not null")).rows.length)
          throw designerError("NOT_FOUND",404);
        const rows = (await tx.query<{id:string;name:string;category:string;store_name:string;cover_url:string;cursor_at:string}>(`select id,name,category,store_name,cover_url,
          to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at
          from ido_designer_web.mobile_templates
          where ($1='recommended' or $1='saved' and own_saved or $1='following' and own_followed)
            and ($2='' or strpos(lower(name||' '||store_name||' '||category), lower($2))>0)
            and ($3::timestamptz is null or (created_at,id)<($3::timestamptz,$4::uuid))
          order by created_at desc,id desc limit 21`,[mode,query,next?.at??null,next?.id??null])).rows;
        return templatePage(rows);
      }
      if(user)await actor(tx,user);
      const rows=(await tx.query<{id:string;name:string;category:string;store_name:string;cover_url:string;created_at:Date;cursor_at:string}>(`select product.id,product.name,product.category,store.name store_name,product.cover_url,product.created_at,
        to_char(product.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at
        from products product join stores store on store.id=product.store_id
        where ${usableProduct}
        and ($2='recommended' or $2='saved' and exists(select 1 from product_favorites f where f.user_id=$1::uuid and f.product_id=product.id)
          or $2='following' and exists(select 1 from content_follows f where f.follower_id=$1::uuid and f.creator_id=store.owner_id))
        and ($3='' or strpos(lower(product.name||' '||store.name||' '||product.category),lower($3))>0)
        and ($4::timestamptz is null or (product.created_at,product.id)<($4::timestamptz,$5::uuid))
        order by product.created_at desc,product.id desc limit 21`,[user,mode,query,next?.at??null,next?.id??null])).rows;
      return templatePage(rows);
    });
  }
 };
}
