create schema ai_experience_policy;
revoke all on schema ai_experience_policy from public;
create table ai_experience_policy.schema_version(version integer primary key check(version=1),checksum text not null);
create table ai_experience_policy.state (
 singleton boolean primary key default true check(singleton),
 revision integer not null default 0 check(revision>=0),
 draft jsonb,
 restored_from integer
);
insert into ai_experience_policy.state(singleton) values(true);
create table ai_experience_policy.releases (
 version integer primary key,
 policy jsonb not null,
 effective_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp(),
 actor uuid not null references public.profiles(id),
 reason text not null,
 restored_from integer,
 cancelled_at timestamptz
);
create index releases_effective on ai_experience_policy.releases(effective_at desc,version desc) where cancelled_at is null;
create table ai_experience_policy.requests (
 actor uuid not null references public.profiles(id),
 key uuid not null,
 fingerprint text not null,
 response jsonb not null,
 primary key(actor,key)
);
