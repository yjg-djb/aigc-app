-- Keep durable object references in records. Signed URLs are generated only
-- when an authorized API response needs to render the private asset.
update public.generation_jobs
set image_url = regexp_replace(
  image_url,
  '^https://[^/]+/storage/v1/object/public/ai-assets/',
  'storage://ai-assets/'
)
where image_url ~ '^https://[^/]+/storage/v1/object/public/ai-assets/';

update public.display_scenes
set image_url = regexp_replace(
  image_url,
  '^https://[^/]+/storage/v1/object/public/ai-assets/',
  'storage://ai-assets/'
)
where image_url ~ '^https://[^/]+/storage/v1/object/public/ai-assets/';

update public.creation_assets
set url = regexp_replace(
  url,
  '^https://[^/]+/storage/v1/object/public/ai-assets/',
  'storage://ai-assets/'
)
where url ~ '^https://[^/]+/storage/v1/object/public/ai-assets/';

update public.design_sessions
set final_design = jsonb_set(
  final_design,
  '{imageUrl}',
  to_jsonb(regexp_replace(
    final_design->>'imageUrl',
    '^https://[^/]+/storage/v1/object/public/ai-assets/',
    'storage://ai-assets/'
  ))
)
where final_design->>'imageUrl'
  ~ '^https://[^/]+/storage/v1/object/public/ai-assets/';

with normalized_versions as (
  select
    session.id,
    jsonb_agg(
      case
        when version->>'imageUrl'
          ~ '^https://[^/]+/storage/v1/object/public/ai-assets/'
        then jsonb_set(
          version,
          '{imageUrl}',
          to_jsonb(regexp_replace(
            version->>'imageUrl',
            '^https://[^/]+/storage/v1/object/public/ai-assets/',
            'storage://ai-assets/'
          ))
        )
        else version
      end
      order by version_order
    ) as versions
  from public.design_sessions as session
  cross join lateral jsonb_array_elements(session.final_design->'versions')
    with ordinality as item(version, version_order)
  where jsonb_typeof(session.final_design->'versions') = 'array'
  group by session.id
)
update public.design_sessions as session
set final_design = jsonb_set(
  session.final_design,
  '{versions}',
  normalized_versions.versions
)
from normalized_versions
where session.id = normalized_versions.id;

update public.creation_projects
set payload = jsonb_set(
  payload,
  '{item,img}',
  to_jsonb(regexp_replace(
    payload#>>'{item,img}',
    '^https://[^/]+/storage/v1/object/public/ai-assets/',
    'storage://ai-assets/'
  ))
)
where payload#>>'{item,img}'
  ~ '^https://[^/]+/storage/v1/object/public/ai-assets/';
