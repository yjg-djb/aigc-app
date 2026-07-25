-- Version aligned with the migration recorded by the remote Supabase project.
create table if not exists public.product_templates (
  id uuid primary key default gen_random_uuid(),
  store_id uuid references public.stores(id) on delete set null,
  product_id uuid references public.products(id) on delete set null,
  template_key text not null unique,
  title text not null,
  category text not null,
  base_model text not null,
  fixed_attributes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(fixed_attributes) = 'array'),
  editable_attributes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(editable_attributes) = 'array'),
  manufacturing_rules jsonb not null default '{}'::jsonb
    check (jsonb_typeof(manufacturing_rules) = 'object'),
  version integer not null default 1 check (version > 0),
  status text not null default 'draft'
    check (status in ('draft', 'active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(btrim(template_key)) between 1 and 120),
  check (char_length(btrim(title)) between 1 and 120),
  check (char_length(btrim(category)) between 1 and 80),
  check (char_length(btrim(base_model)) between 1 and 160)
);

create table if not exists public.manufacturing_profiles (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null unique references public.stores(id) on delete cascade,
  equipment jsonb not null default '[]'::jsonb
    check (jsonb_typeof(equipment) = 'array'),
  materials jsonb not null default '[]'::jsonb
    check (jsonb_typeof(materials) = 'array'),
  process jsonb not null default '[]'::jsonb
    check (jsonb_typeof(process) = 'array'),
  limitations jsonb not null default '[]'::jsonb
    check (jsonb_typeof(limitations) = 'array'),
  status text not null default 'active'
    check (status in ('draft', 'active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.design_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  template_id uuid references public.product_templates(id) on delete set null,
  manufacturing_profile_id uuid references public.manufacturing_profiles(id) on delete set null,
  input jsonb not null default '{}'::jsonb
    check (jsonb_typeof(input) = 'object'),
  template_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(template_snapshot) = 'object'),
  design_intent jsonb not null default '{}'::jsonb
    check (jsonb_typeof(design_intent) = 'object'),
  template_match jsonb not null default '{}'::jsonb
    check (jsonb_typeof(template_match) = 'object'),
  ai_strategy jsonb not null default '[]'::jsonb
    check (jsonb_typeof(ai_strategy) = 'array'),
  final_design jsonb not null default '{}'::jsonb
    check (jsonb_typeof(final_design) = 'object'),
  manufacturing_validation jsonb not null default '{}'::jsonb
    check (jsonb_typeof(manufacturing_validation) = 'object'),
  current_stage text not null default 'template_analysis'
    check (current_stage in (
      'template_analysis',
      'intent_analysis',
      'template_matching',
      'strategy_generation',
      'visual_generation',
      'manufacturing_validation',
      'completed',
      'failed'
    )),
  status text not null default 'active'
    check (status in ('active', 'completed', 'failed', 'abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists product_templates_store_idx
  on public.product_templates(store_id)
  where store_id is not null;
create index if not exists product_templates_product_idx
  on public.product_templates(product_id)
  where product_id is not null;
create index if not exists product_templates_category_active_idx
  on public.product_templates(category, updated_at desc)
  where status = 'active';
create index if not exists design_sessions_user_created_idx
  on public.design_sessions(user_id, created_at desc);
create index if not exists design_sessions_template_idx
  on public.design_sessions(template_id)
  where template_id is not null;
create index if not exists design_sessions_profile_idx
  on public.design_sessions(manufacturing_profile_id)
  where manufacturing_profile_id is not null;
create index if not exists design_sessions_active_idx
  on public.design_sessions(user_id, updated_at desc)
  where status = 'active';

alter table public.product_templates enable row level security;
alter table public.manufacturing_profiles enable row level security;
alter table public.design_sessions enable row level security;

create policy "public reads active product templates"
  on public.product_templates for select
  to anon, authenticated
  using (status = 'active');

create policy "store owners read own product templates"
  on public.product_templates for select
  to authenticated
  using (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = product_templates.store_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "store owners insert own product templates"
  on public.product_templates for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = product_templates.store_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "store owners update own product templates"
  on public.product_templates for update
  to authenticated
  using (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = product_templates.store_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  )
  with check (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = product_templates.store_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "store owners read own manufacturing profile"
  on public.manufacturing_profiles for select
  to authenticated
  using (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = manufacturing_profiles.shop_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "store owners insert own manufacturing profile"
  on public.manufacturing_profiles for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = manufacturing_profiles.shop_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "store owners update own manufacturing profile"
  on public.manufacturing_profiles for update
  to authenticated
  using (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = manufacturing_profiles.shop_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  )
  with check (
    exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = manufacturing_profiles.shop_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );

create policy "users read own design sessions"
  on public.design_sessions for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table
  public.product_templates,
  public.manufacturing_profiles,
  public.design_sessions
from public, anon, authenticated;

grant select on table public.product_templates to anon;
grant select, insert, update on table public.product_templates to authenticated;
grant select, insert, update on table public.manufacturing_profiles to authenticated;
grant select on table public.design_sessions to authenticated;
grant all privileges on table
  public.product_templates,
  public.manufacturing_profiles,
  public.design_sessions
to service_role;

insert into public.product_templates (
  template_key,
  title,
  category,
  base_model,
  fixed_attributes,
  editable_attributes,
  manufacturing_rules,
  status
)
values (
  'platform-ski-jacket-v1',
  '城市科技滑雪服',
  '滑雪服',
  '三层防水城市滑雪服基础版型',
  '[
    {"key":"silhouette","label":"基础版型","value":"常规运动版型"},
    {"key":"waterproof_structure","label":"防水结构","value":"全压胶防水结构"},
    {"key":"shell_material","label":"面料类型","value":"三层防水复合面料"},
    {"key":"functional_structure","label":"功能结构","value":"雪裙、腋下透气、袖口防雪"},
    {"key":"size_system","label":"尺寸体系","value":"S / M / L / XL"}
  ]'::jsonb,
  '[
    {"key":"color","label":"颜色","options":["炭黑","雪白","冰蓝","信号橙"]},
    {"key":"pattern","label":"图案","options":["几何切面","低对比暗纹","动态线条"]},
    {"key":"logo","label":"LOGO","options":["胸前","上臂","后领"]},
    {"key":"local_visual","label":"局部视觉元素","options":["胸前","袖口","后背","下摆"]},
    {"key":"decoration","label":"装饰细节","options":["反光条","织唛","刺绣章"]}
  ]'::jsonb,
  '{
    "allowed_processes":["数码印花","激光切割","刺绣","反光热贴"],
    "forbidden_changes":["改变整体版型","改变核心防水结构","取消安全功能区"],
    "required_materials":["三层防水复合面料"],
    "quality_checks":["图案避开压胶线","装饰不得遮挡透气与安全结构"]
  }'::jsonb,
  'active'
)
on conflict (template_key) do nothing;

comment on table public.product_templates is
  'Versioned product design boundaries used by the AI design pipeline.';
comment on table public.manufacturing_profiles is
  'Store-owned equipment, materials, processes, and manufacturing limitations.';
comment on table public.design_sessions is
  'User-owned multi-stage AI product design sessions and their validation evidence.';
