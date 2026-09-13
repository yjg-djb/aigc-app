-- An additive contract. 0119/0120 checksums and historical task/snapshot rows are untouched.
alter function try_on_slot_for(text,text[]) rename to try_on_slot_for_v1;
create function try_on_slot_for(explicit_slot text,clues text[]) returns text language plpgsql immutable as $$
declare clue text; normalized text; selected text:=explicit_slot; slot text;
begin
 if explicit_slot is not null and explicit_slot not in('top','bottom','outerwear','one_piece','outerwear_bottom') then return null; end if;
 foreach clue in array clues loop
  if clue is null then continue; end if;
  normalized:=regexp_replace(lower(trim(clue)),'[ _-]','','g');
  normalized:=regexp_replace(normalized,'^(oversized|oversize|relaxed|loose|slim|fitted|cropped|longsleeve|shortsleeve|cotton|linen|mens|womens|宽松|修身|长袖|短袖|纯棉|棉质|亚麻|男款|女款|男士|女士)+','');
  if normalized in('skijacketandtrousersset','滑雪夹克与长裤两件套') then slot:='outerwear_bottom';
  else
   if clue ~* '套装|[+＋]|\y(outfit|set|suit)\y' then return null; end if;
   slot:=try_on_slot_for_v1(null,array[clue]);
  end if;
  if slot is not null then
   if selected is not null and selected<>slot then return null; end if;
   selected:=slot;
  end if;
 end loop;
 return selected;
end $$;

alter table ai_try_on_items drop constraint ai_try_on_items_slot_check;
alter table ai_try_on_items add constraint ai_try_on_items_slot_check
 check(slot in('top','bottom','outerwear','one_piece','outerwear_bottom'));

-- Retain the full existing ownership, snapshot, active-account and media-expiry checks.
do $$ declare definition text; prior text:=$needle$('top','bottom','outerwear','one_piece')$needle$; begin
 definition:=pg_get_functiondef('try_on_source_grant_authorized(ai_try_on_source_grants)'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_TRY_ON_PRIOR_GRANT_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$('top','bottom','outerwear','one_piece','outerwear_bottom')$replacement$);
end $$;

create function check_try_on_v2_admission() returns trigger language plpgsql as $$
begin
 if exists(select 1 from ai_try_on_items where generation_id=NEW.generation_id and slot='outerwear_bottom')
  and exists(select 1 from ai_try_on_items where generation_id=NEW.generation_id and slot in('outerwear','bottom','one_piece'))
 then raise exception 'AI_TRY_ON_GARMENT_CONFLICT'; end if;
 return null;
end $$;
create constraint trigger try_on_v2_admission_complete after insert on ai_agent_app_tasks
 deferrable initially deferred for each row execute function check_try_on_v2_admission();

create function guard_try_on_v2_submission() returns trigger language plpgsql as $$
declare value jsonb:=NEW.request_body::jsonb->'try_on'; version text:=value->>'contract_version';
begin
 if value ? 'contract_version' and version is distinct from 'try_on_v2'
  or exists(select 1 from jsonb_object_keys(value) as k(name) where name not in('contract_version','garments','person'))
  or exists(select 1 from ai_try_on_items where generation_id=NEW.generation_id and slot='outerwear_bottom') and version is distinct from 'try_on_v2'
 then raise exception 'AI_TRY_ON_VERSION_REQUIRED'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_v2_guard before insert on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null) execute function guard_try_on_v2_submission();
