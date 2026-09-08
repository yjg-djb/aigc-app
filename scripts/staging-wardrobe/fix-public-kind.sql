-- One candidate-only repair for the seven wardrobe-v1 publications.
-- Original imported catalog.sql and its manifest remain unchanged.
-- Run: psql --no-psqlrc --single-transaction --set=ON_ERROR_STOP=1 --file=fix-public-kind.sql
-- All accepted rows are locked and checked before changing content_kind only.
\set ON_ERROR_STOP on
set local lock_timeout='10s';
set local statement_timeout='30s';
do $wardrobe_kind$
declare
  account_id constant uuid := 'e175a6f8-515e-4432-9ff4-036d0d54c3c7';
  issuer constant text := 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867';
  targets constant jsonb := '[{"id":"218823a3-327c-5a4a-b2b3-7a4e2a6a7674","product_id":"e1494a78-07f7-54c1-bced-726ce0431188"},{"id":"8cff496c-3f4a-53cf-b329-21706aff5366","product_id":"723867cd-3875-5611-94ac-850c8de54ccc"},{"id":"e56fbe82-17a7-5a42-b9a5-79f5f1fdfaf9","product_id":"e39482ff-2682-5624-b747-9e2a3bf65ef6"},{"id":"cc9c79c1-2d03-5985-a5e5-2def74b045e8","product_id":"0fc94cd8-cd85-5c56-9b56-76aa830db49c"},{"id":"4625afa2-b129-5bc2-acc8-ce26e54bcad7","product_id":"a67af3ea-6d84-5bd9-97e9-10fdb96edf56"},{"id":"c930ba96-0a20-502c-9e21-0542b84881e6","product_id":"bbe4828b-4bf3-5a96-9617-8ecd86c504fc"},{"id":"d80381ca-46d3-550f-96fa-9cfe3bf74c03","product_id":"f3bbbb73-9372-5ee0-bbb8-86500a96344c"}]'::jsonb;
  matched integer;
  changed integer;
begin
  if current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' then
    raise exception 'WARDROBE_KIND_DATABASE_MISMATCH';
  end if;
  if (select max(id) from app_schema_migrations) is distinct from '0102_ai_private_storage_identity_candidate' then
    raise exception 'WARDROBE_KIND_SCHEMA_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ido:wardrobe-v1:public-kind:34bcd68236c945dcaa6c181b1d505867',0));
  perform 1 from profiles where id=account_id for share;
  if not exists(select 1 from profiles where id=account_id and identity_issuer=issuer
      and identity_subject=account_id::text and account_status='active') then
    raise exception 'WARDROBE_KIND_ACCOUNT_MISMATCH';
  end if;
  perform c.id from creation_projects c
    join jsonb_to_recordset(targets) as t(id uuid,product_id uuid) on t.id=c.id
    order by c.id for update of c;
  select count(*) into matched from creation_projects c
    join jsonb_to_recordset(targets) as t(id uuid,product_id uuid) on t.id=c.id
    where c.user_id=account_id and c.product_id=t.product_id
      and c.related_product_ids=array[t.product_id]::uuid[]
      and c.content_kind in ('design','product');
  if matched<>7 then
    raise exception 'WARDROBE_KIND_PUBLICATION_BINDING_CONFLICT';
  end if;
  update creation_projects c set content_kind='product'
    from jsonb_to_recordset(targets) as t(id uuid,product_id uuid)
    where c.id=t.id and c.content_kind='design';
  get diagnostics changed=row_count;
  perform set_config('ido.wardrobe_kind_fix_changed',changed::text,true);
end
$wardrobe_kind$;
select json_build_object('status','wardrobe-public-kind-fixed','executionId','34bcd68236c945dcaa6c181b1d505867',
  'checkedPublications',7,'changedPublications',current_setting('ido.wardrobe_kind_fix_changed')::integer,
  'otherColumnsChanged',false)::text;
