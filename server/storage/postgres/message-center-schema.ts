import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";

/** Separately versioned extension: do not rewrite historical 0093/0138 migration ledgers. */
export const messageCenterSql = `
create schema message_center;
revoke all on schema message_center from public;
create table message_center.version(id integer primary key check(id=1), checksum text not null);
create table message_center.conversations(
 id uuid primary key default gen_random_uuid(), a uuid not null references public.profiles(id) on delete cascade,
 b uuid not null references public.profiles(id) on delete cascade,
 a_role text not null check(a_role in('creator','customer','merchant')), b_role text not null check(b_role in('creator','customer','merchant')),
 context_type text not null check(context_type in('content','product','order')),
 context_id uuid not null, next_sequence bigint not null default 0 check(next_sequence>=0),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 check(a<b), unique(a,b,context_type,context_id)
);
create table message_center.participants(
 conversation_id uuid not null references message_center.conversations(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade, read_sequence bigint not null default 0 check(read_sequence>=0),
 primary key(conversation_id,user_id)
);
create index message_participant_user on message_center.participants(user_id,conversation_id);
create table message_center.messages(
 id uuid primary key default gen_random_uuid(), conversation_id uuid not null references message_center.conversations(id) on delete cascade,
 sequence bigint not null check(sequence>0), sender_id uuid not null references public.profiles(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 1000), created_at timestamptz not null default clock_timestamp(),
 unique(conversation_id,sequence)
);
create index message_sender_time on message_center.messages(sender_id,created_at desc);
create table message_center.receipts(
 user_id uuid not null references public.profiles(id) on delete cascade, key uuid not null,
 conversation_id uuid references message_center.conversations(id) on delete cascade, operation text not null,
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'), result jsonb not null,
 created_at timestamptz not null default clock_timestamp(), primary key(user_id,key)
);
alter table message_center.conversations enable row level security;
alter table message_center.participants enable row level security;
alter table message_center.messages enable row level security;
alter table message_center.receipts enable row level security;
create policy conversation_member on message_center.conversations using(nullif(current_setting('app.account_id',true),'')::uuid in(a,b));
create policy participant_owner on message_center.participants for select using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create policy participant_read_update on message_center.participants for update using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create policy participant_insert_member on message_center.participants for insert with check(exists(select 1 from message_center.conversations c where c.id=conversation_id and user_id in(c.a,c.b)));
create policy message_member on message_center.messages using(exists(select 1 from message_center.conversations c where c.id=conversation_id and nullif(current_setting('app.account_id',true),'')::uuid in(c.a,c.b)));
create policy message_receipt_owner on message_center.receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create function message_center.erase_on_deleted_profile() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.account_status='deleted' and old.account_status is distinct from new.account_status then
  delete from message_center.conversations where a=new.id or b=new.id;
  delete from message_center.receipts where user_id=new.id;
 end if;
 return new;
end $$;
revoke all on function message_center.erase_on_deleted_profile() from public;
create trigger message_center_profile_erasure after update of account_status on public.profiles
 for each row execute function message_center.erase_on_deleted_profile();
create function message_center.generation_notice() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.status='completed' and old.status is distinct from new.status and new.mode='live'
   and exists(select 1 from public.profiles where id=new.user_id and account_status='active') then
  insert into public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
  values('message-generation:'||new.id::text,'notification.generation','ai_generation',new.id,new.user_id,
   jsonb_build_object('type','ai_generation_completed','title','生成结果已就绪','body','点击查看本次生成效果。','data',jsonb_build_object('generation_id',new.id)))
  on conflict(event_key) do nothing;
 end if;
 return new;
end $$;
revoke all on function message_center.generation_notice() from public;
create trigger message_center_generation_notice after update of status on public.ai_generation_jobs
 for each row execute function message_center.generation_notice();
`;
export const MESSAGE_CENTER_SCHEMA = createHash("sha256").update(messageCenterSql).digest("hex");
export async function assertMessageCenterSchema(tx: QueryExecutor): Promise<void> {
  const present = (await tx.query<{ present: boolean }>("select to_regclass('message_center.version') is not null present")).rows[0]?.present;
  if (!present) throw Object.assign(Error("消息服务正在准备，请稍后再试"), { statusCode: 503, code: "MESSAGE_CENTER_SCHEMA_REQUIRED", expose: true });
  const row = (await tx.query<{ checksum: string; tables: number; erasure: boolean }>(`select v.checksum,
    (select count(*)::int from pg_tables where schemaname='message_center' and tablename in('conversations','participants','messages','receipts') and rowsecurity) tables,
    (exists(select 1 from pg_trigger where tgrelid='public.profiles'::regclass and tgname='message_center_profile_erasure' and not tgisinternal and tgenabled='O')
      and exists(select 1 from pg_trigger where tgrelid='public.ai_generation_jobs'::regclass and tgname='message_center_generation_notice' and not tgisinternal and tgenabled='O')) erasure
    from message_center.version v where id=1`)).rows[0];
  if (row?.checksum !== MESSAGE_CENTER_SCHEMA || row.tables !== 4 || !row.erasure) throw Object.assign(Error("消息数据结构校验失败"), { statusCode: 503, code: "MESSAGE_CENTER_SCHEMA_MISMATCH", expose: true });
}
export async function installMessageCenterSchema(database: Database): Promise<{ installed: boolean; checksum: string }> {
  return database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('message-center-schema-v1',0))");
    const exists = (await tx.query<{ present: boolean }>("select to_regnamespace('message_center') is not null present")).rows[0]?.present;
    if (exists) { await assertMessageCenterSchema(tx); return { installed: false, checksum: MESSAGE_CENTER_SCHEMA }; }
    await tx.query(messageCenterSql);
    await tx.query("insert into message_center.version(id,checksum) values(1,$1)", [MESSAGE_CENTER_SCHEMA]);
    await assertMessageCenterSchema(tx);
    return { installed: true, checksum: MESSAGE_CENTER_SCHEMA };
  });
}
