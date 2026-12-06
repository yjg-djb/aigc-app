/** The one active store a store presentation identity (store domain, no login identity) was bound to by the
 * exact system-authored experience import, else null. Same trust as the public entity links: an editable
 * creation payload, a display name or a related-product mention never names a store. `profile` is the SQL
 * alias of the author's profiles row (it may come from a left join); account_domain is read through to_jsonb
 * because only the management-account schema adds that column (as identity-profile-sync). */
export function presentationStoreSql(profile: string, qualifyPublic = false): string {
  if (!/^[a-z_]+$/u.test(profile)) throw new Error("PRESENTATION_STORE_ALIAS_INVALID");
  const schema = qualifyPublic ? "public." : "";
  return `(select case when count(distinct product.store_id)=1 then min(product.store_id::text) else null end
    from ${schema}content_publication_events event
    join ${schema}creation_projects own on own.id=event.creation_id
    join ${schema}products product on product.id=own.product_id
    join ${schema}stores bound_store on bound_store.id=product.store_id
    where own.user_id=${profile}.id and to_jsonb(${profile})->>'account_domain'='store'
      and ${profile}.identity_issuer is null and ${profile}.identity_subject is null
      and bound_store.owner_id is null and bound_store.status='active' and bound_store.qualification_expires_at>statement_timestamp()
      and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
      and event.source_event_key='experience-sharing-20260916-v1:'||own.id::text
      and event.metadata->>'source'='experience-sharing-20260916-v1'
      and event.metadata->>'publisher_profile_id'=own.user_id::text
      and event.metadata->>'store_id'=product.store_id::text
      and event.metadata->>'product_id'=product.id::text)`;
}
