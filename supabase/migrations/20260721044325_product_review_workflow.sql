alter table public.products
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid,
  add column if not exists review_reason text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.products'::regclass
      and conname = 'products_reviewed_by_fkey'
  ) then
    alter table public.products
      add constraint products_reviewed_by_fkey
      foreign key (reviewed_by) references public.profiles(id) on delete set null;
  end if;
end
$$;

alter table public.products
  drop constraint if exists products_status_check;

alter table public.products
  add constraint products_status_check
  check (status in ('draft', 'pending_review', 'active', 'rejected', 'archived'));

alter table public.products
  drop constraint if exists products_active_publish_ready_check,
  drop constraint if exists products_review_publish_ready_check;

alter table public.products
  add constraint products_review_publish_ready_check
  check (
    status not in ('pending_review', 'active')
    or (
      char_length(btrim(name)) between 1 and 120
      and char_length(btrim(category)) between 1 and 80
      and base_price > 0
      and char_length(btrim(coalesce(cover_url, ''))) > 0
    )
  ) not valid;

alter table public.products
  validate constraint products_review_publish_ready_check;

create index if not exists products_review_queue_idx
  on public.products (submitted_at desc)
  where status = 'pending_review';

create index if not exists products_reviewed_by_idx
  on public.products (reviewed_by)
  where reviewed_by is not null;

comment on column public.products.submitted_at is 'Latest time the merchant submitted the product for platform review.';
comment on column public.products.reviewed_at is 'Latest time a platform administrator reviewed the product.';
comment on column public.products.reviewed_by is 'Platform administrator profile that made the latest review decision.';
comment on column public.products.review_reason is 'Latest platform review note; required when a product is rejected.';
