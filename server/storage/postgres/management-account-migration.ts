import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
const sql = `
alter table profiles add column account_domain text not null default 'consumer' check(account_domain in('consumer','store','platform'));
alter table profiles add constraint profile_account_domain_unique unique(id,account_domain);
create table management_accounts(
 id uuid primary key, account_domain text not null check(account_domain in('store','platform')),
 identity_issuer text not null, identity_subject text not null, display_name text not null,
 store_id uuid references stores(id) on delete restrict,
 status text not null default 'active' check(status in('active','suspended')), version bigint not null default 1 check(version>0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(id,account_domain) references profiles(id,account_domain) on delete restrict,
 unique(account_domain,identity_issuer,identity_subject),
 check((account_domain='store' and store_id is not null) or (account_domain='platform' and store_id is null))
);
alter table management_accounts enable row level security;
create index management_accounts_store_idx on management_accounts(store_id) where account_domain='store' and status='active';
create function management_store_can_access(actor uuid,target uuid) returns boolean language sql stable as $$
 select exists(select 1 from management_accounts a join profiles p on p.id=a.id
 where a.id=actor and a.account_domain='store' and a.store_id=target and a.status='active' and p.account_status='active');
$$;
create function protect_management_identity() returns trigger language plpgsql as $$
begin
 if NEW.account_domain<>OLD.account_domain or (OLD.account_domain<>'consumer' and
 (NEW.identity_issuer is distinct from OLD.identity_issuer or NEW.identity_subject is distinct from OLD.identity_subject)) then
 raise exception 'ACCOUNT_DOMAIN_IMMUTABLE' using errcode='23514'; end if;
 return NEW;
end; $$;
create trigger profiles_identity_domain_guard before update on profiles for each row execute function protect_management_identity();
create function enforce_platform_account_role() returns trigger language plpgsql as $$
begin
 if NEW.status='active' and not exists(select 1 from management_accounts where id=NEW.user_id and account_domain='platform' and status='active') then
 raise exception 'PLATFORM_ACCOUNT_REQUIRED' using errcode='23514'; end if;
 return NEW;
end; $$;
create trigger platform_role_account_domain_guard before insert or update on platform_admin_role_assignments for each row execute function enforce_platform_account_role();
`;
export const managementAccountMigration: PostgresMigration = { id: "0123_management_account_domains", checksum: createHash("sha256").update(sql).digest("hex"), async up(tx) { await tx.query(sql); } };
