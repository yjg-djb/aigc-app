import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
const sql = `
    create table if not exists platform_content_settings(singleton boolean primary key default true check(singleton),require_publication_review boolean not null default false,version bigint not null default 1 check(version>0),updated_at timestamptz not null default now());
    insert into platform_content_settings(singleton) values(true) on conflict do nothing;
    alter table platform_content_settings enable row level security;
    alter table profiles drop constraint if exists profiles_account_status_check;
    alter table profiles add constraint profiles_account_status_check check(account_status in('active','suspended','deletion_scheduled','deletion_executing','deleted'));
    alter table profiles add column if not exists management_version bigint not null default 1 check(management_version>0);
    alter table ai_credit_accounts add column if not exists daily_limit integer not null default 20 check(daily_limit between 0 and 10000);
    alter table ai_credit_accounts add column if not exists active_limit integer not null default 3 check(active_limit between 0 and 10);
    alter table ai_credit_accounts add column if not exists quota_version bigint not null default 1 check(quota_version>0);
    create index if not exists creation_publication_review_queue_idx on creation_projects(publication_status,updated_at desc,id desc);
    create index if not exists profile_supervision_queue_idx on profiles(created_at desc,id desc);
    create or replace function enforce_platform_ai_admission() returns trigger language plpgsql as $$
    declare credit ai_credit_accounts%rowtype; owner_status text; active_count integer; daily_count integer;
    begin
      if TG_OP='UPDATE' and not (OLD.status='failed' and NEW.status='queued') then return NEW; end if;
      insert into ai_credit_accounts(user_id) values(NEW.user_id) on conflict(user_id) do nothing;
      select * into credit from ai_credit_accounts where user_id=NEW.user_id for update;
      select account_status into owner_status from profiles where id=NEW.user_id for share;
      if owner_status is distinct from 'active' then raise exception 'AI_ACCOUNT_NOT_ACTIVE'; end if;
      if credit.cycle_ends_at<=clock_timestamp() then raise exception 'AI_CREDITS_EXPIRED'; end if;
      select count(*) into active_count from ai_generation_jobs where user_id=NEW.user_id and id<>NEW.id and status in('queued','processing','cancel_requested');
      select count(*) into daily_count from ai_generation_jobs where user_id=NEW.user_id and id<>NEW.id and created_at>=date_trunc('day',clock_timestamp());
      if active_count>=credit.active_limit then raise exception 'AI_ACTIVE_LIMIT_EXCEEDED'; end if;
      if daily_count>=credit.daily_limit then raise exception 'AI_DAILY_QUOTA_EXCEEDED'; end if;
      return NEW;
    end $$;
    drop trigger if exists platform_ai_admission_guard on ai_generation_jobs;
    create trigger platform_ai_admission_guard before insert or update of status on ai_generation_jobs for each row execute function enforce_platform_ai_admission();
    create or replace function enforce_platform_publication_admission() returns trigger language plpgsql as $$
    declare require_review boolean;
    begin
      if NEW.publication_version<=OLD.publication_version or NEW.publication_status not in('published','pending_review') then return NEW; end if;
      select require_publication_review into require_review from platform_content_settings where singleton=true for share;
      if require_review is null then raise exception 'CONTENT_REVIEW_CONFIGURATION_MISSING'; end if;
      if require_review and NEW.publication_status<>'pending_review' then raise exception 'CONTENT_GOVERNANCE_REQUIRES_REVIEW'; end if;
      return NEW;
    end $$;
    drop trigger if exists platform_publication_admission_guard on creation_projects;
    create trigger platform_publication_admission_guard before update of publication_version,publication_status on creation_projects for each row execute function enforce_platform_publication_admission();
  `;
export const platformSupervisionMigration: PostgresMigration = { id: "0122_platform_supervision", checksum: createHash("sha256").update(sql).digest("hex"), async up(tx) { await tx.query(sql); } };
