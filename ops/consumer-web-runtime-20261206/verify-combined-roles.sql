\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SELECT set_config('ido.gate_db',:'expected_db',true),set_config('ido.gate_web',:'web_role',true),
 set_config('ido.gate_worker',:'worker_role',true),set_config('ido.gate_identity',:'identity_role',true),
 set_config('ido.gate_finance',:'payment_role',true),set_config('ido.gate_management',:'management_role',true),
 set_config('ido.gate_ai',:'ai_worker_role',true),set_config('ido.gate_crowdfunding',:'crowdfunding_role',true),
 set_config('ido.gate_python',:'python_role',true),set_config('ido.gate_orders',:'commerce_role',true) \gset
DO $verify$
DECLARE kind text; record_count integer; allowed boolean; cap record; assigned text[];
BEGIN
 assigned:=ARRAY[current_setting('ido.gate_web'),current_setting('ido.gate_worker'),current_setting('ido.gate_identity'),
                 current_setting('ido.gate_finance'),current_setting('ido.gate_management'),
                 current_setting('ido.gate_ai'),current_setting('ido.gate_crowdfunding'),current_setting('ido.gate_python'),current_setting('ido.gate_orders')];
 IF NOT (current_database()=current_setting('ido.gate_db') AND session_user=current_user AND current_user=ANY(assigned))
    OR (SELECT count(DISTINCT r) FROM unnest(assigned) r)<>cardinality(assigned) OR current_setting('transaction_read_only')<>'on'
 THEN RAISE EXCEPTION 'Database or login does not match the isolated deployment'; END IF;
 kind:=(ARRAY['web','deletion','identity','finance','management','ai','crowdfunding','python','orders'])[array_position(assigned,current_user::text)];
 IF kind IN ('web','ai') AND NOT (has_schema_privilege('designer_generation','USAGE')
     AND has_column_privilege('designer_generation.schema_version','checksum','SELECT')
     AND has_column_privilege('public.ai_agent_app_prices','price_version','SELECT'))
 THEN RAISE EXCEPTION 'Required designer version or price metadata unavailable'; END IF;
 IF (SELECT count(*) FROM pg_roles r WHERE r.rolname=ANY(assigned) AND r.rolcanlogin AND NOT
      (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
     AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid))<>cardinality(assigned)
    OR has_schema_privilege('public','CREATE') OR has_database_privilege(current_database(),'CREATE')
    OR EXISTS(SELECT FROM pg_class WHERE relkind IN('r','p','S') AND relowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Unexpected membership, ownership or global database privilege'; END IF;

 -- Each login checks its own entry points and every other service's privileges.
 FOR cap IN SELECT * FROM (VALUES
  ('ido_consumer_identity','synchronize','web'),
  ('ido_consumer_identity','login_allowed','web'),
  ('ido_consumer_receipts','actor','web'),('ido_consumer_receipts','mark_read','web'),('ido_consumer_receipts','confirm','web'),
  ('ido_designer_web','actor','web'),('ido_designer_web','open_session','web'),('ido_designer_web','retry_time','web'),
  ('ido_designer_web','generation_context','web'),('ido_designer_web','confirm_generation','web'),
  ('ido_designer_web','private_asset','web'),('ido_designer_web','display_manifest','web'),('ido_designer_web','revoke_result','web'),
  ('ido_designer_web','prepare_turn','web'),('ido_designer_web','queue_turn','web'),
  ('ido_designer_web','task_read','web'),('ido_agent_execution','authorized_media','ai,web'),
  ('ido_agent_execution','creative_prepare','ai'),('ido_agent_execution','display_prepare','ai'),('ido_agent_execution','fail_upstream','ai'),
  ('ido_agent_execution','flush_checks','none'),('ido_agent_execution','display_reference','none'),
  ('ido_agent_execution','capability_digest','none'),('ido_agent_execution','specialist_dispatch_checks','none'),
  ('ido_agent_runtime','issue_specialist_grant','ai'),('ido_agent_runtime','read_specialist_grant','web'),
  ('ido_agent_runtime','lookup_specialist_grant','none'),('ido_agent_runtime','specialist_dispatch_grant','none'),
  ('ido_personal_photo','begin_photo','web'),('ido_personal_photo','request','web'),
  ('ido_personal_photo','claim','ai'),('ido_personal_photo','review_request','ai'),
  ('ido_personal_photo','finish_review','ai'),('ido_personal_photo','advance','ai'),
  ('ido_personal_photo','locked','none'),('ido_personal_photo','review_id','none'),
  ('ido_material_preview','reserve_photo','web'),('ido_material_preview','finish_photo','web'),
  ('ido_material_preview','fields','none'),('ido_material_preview','allowed','none'),
  ('ido_material_preview','owner_asset','web'),('ido_material_preview','read_token','web'),('ido_material_preview','issue_owner','web'),
  ('ido_material_preview','job_asset','ai'),('ido_material_preview','issue_job','ai'),
  ('ido_agent_output','review_request','ai'),('ido_agent_output','review_result','ai'),
  ('ido_agent_output','prepare','ai'),('ido_agent_output','finish','ai'),('ido_agent_output','design','ai'),('ido_agent_output','reject','ai'),
  ('ido_agent_output','upstream','none'),('ido_agent_output','artifact','none'),('ido_agent_output','approved','none'),
  ('ido_agent_runtime','designer_source','none'),('ido_agent_runtime','designer_write_generation','none'),
  ('ido_consumer_messages','context','web'),
  ('ido_consumer_messages','start_session','web'),
  ('ido_consumer_messages','mutate','web'),
  ('ido_web_deletion','transition','none'),
  ('ido_web_deletion','request_account_deletion','web'),
  ('ido_web_deletion','cancel_request','web'),
  ('ido_consumer_writes','submit_review','web'),
  ('ido_crowdfunding_consumer','reserve','web'),
  ('ido_crowdfunding_consumer','creator_badge','web'),
  ('ido_crowdfunding_consumer','creator_page','web'),
  ('ido_agent_runtime','health','web'),
  ('ido_agent_runtime','viewer_active','web'),('ido_agent_runtime','owned_material','web'),('ido_agent_runtime','source_members','web'),
  ('ido_agent_runtime','saved_display_source','web'),('ido_agent_runtime','owned_catalog_source','web'),
  ('ido_agent_runtime','save_viewer_draft','web'),('ido_agent_runtime','retire_viewer_draft','web'),
  ('ido_agent_runtime','specialist_admit','web'),('ido_agent_runtime','specialist_exists','web'),('ido_agent_runtime','specialist_intent','web'),
  ('ido_agent_runtime','specialist_model','web'),('ido_agent_runtime','specialist_models','web'),('ido_agent_runtime','specialist_model_grant','web'),
  ('ido_agent_runtime','specialist_photo','ai,web'),('ido_agent_runtime','specialist_photo_grant','web'),
  ('ido_order_maintenance','maintain','orders'),('ido_order_maintenance','stopped','orders'),('ido_order_maintenance','health','web'),
  ('ido_order_maintenance','leader','none'),('ido_order_maintenance','remind','none'),('ido_order_maintenance','confirm_due','none'),
  ('ido_order_maintenance','dispatch_transactional','none'),('ido_order_maintenance','dispatch_content','none'),
  ('ido_agent_runtime','report_health','ai'),
  ('ido_agent_runtime','designer_claim','ai'),('ido_agent_runtime','designer_finish_context','ai'),
  ('ido_agent_runtime','designer_finish','ai'),('ido_agent_runtime','designer_recover','ai'),
  ('ido_agent_runtime','designer_fail','ai'),('ido_agent_runtime','designer_next_intent','ai'),
  ('ido_agent_runtime','designer_pending','none'),('ido_agent_runtime','designer_reserve_funding','none'),
  ('ido_agent_runtime','reserve_generation_funding','none'),
  ('ido_agent_runtime','designer_input','ai'),
  ('ido_agent_python','ready','python'),('ido_agent_python','claim','python'),('ido_agent_python','complete','python'),
  ('ido_agent_runtime','designer_lock_intent','ai'),('ido_agent_runtime','designer_close_intent','ai'),('ido_agent_runtime','designer_admit','ai'),
  ('ido_agent_jobs','claim','ai'),('ido_agent_jobs','defer_task','ai'),('ido_agent_jobs','terminal_state','ai'),
  ('ido_agent_jobs','expire_dispatches','ai'),('ido_agent_jobs','prune_drafts','ai'),('ido_agent_jobs','prune_previews','ai'),
  ('ido_agent_jobs','next_revoked_material','ai'),('ido_agent_jobs','revoked_material_removable','ai'),('ido_agent_jobs','forget_revoked_material','ai'),
  ('ido_agent_asset_cleanup','claim_result','ai'),('ido_agent_asset_cleanup','check_result','ai'),('ido_agent_asset_cleanup','claim_input','ai'),
  ('ido_agent_asset_cleanup','finish_input','ai'),('ido_agent_asset_cleanup','prune_grants','ai'),
  ('ido_crowdfunding_settlement','health','web'),
  ('ido_crowdfunding_settlement','tick','crowdfunding'),
  ('ido_crowdfunding_settlement','stopped','crowdfunding'),
  ('public','read_viewer_saved_public_creations','web'),
  ('public','rec_candidates','web'),
  ('account_deletion_runtime','health','web'),
  ('account_deletion_runtime','claim','deletion'),
  ('account_deletion_runtime','erase','deletion'),
  ('account_deletion_runtime','report_health','deletion'),
  ('account_deletion_runtime','identity_for_removal','identity'),
  ('account_deletion_runtime','identity_removed','identity'),
  ('account_deletion_runtime','prune_auth','identity'),
  ('ido_alipay_runtime','assert_payment_principal','finance'),
  ('ido_alipay_runtime','post_collected_payment','finance'),
  ('ido_alipay_runtime','append_confirmed_refund_entries','finance'),
  ('ido_finance_runtime','materialize_completed_sales','finance'),
  ('ido_management_book','capability','management'),
  ('ido_management_book','read_order_review_moderation_queue','management'),
  ('ido_management_book','moderate_order_item_review','management'),
  ('public','moderate_order_item_review','none'),
  ('public','read_order_review_moderation_queue','none')
 ) AS x(ns,fn,owner_kind) LOOP
   SELECT count(*),bool_or(has_schema_privilege(n.oid,'USAGE') AND has_function_privilege(p.oid,'EXECUTE'))
     INTO record_count,allowed FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname=cap.ns AND p.proname=cap.fn;
   IF record_count<>1 OR allowed IS DISTINCT FROM (kind=ANY(string_to_array(cap.owner_kind,',')))
   THEN RAISE EXCEPTION 'Routine boundary mismatch for %: %.%',kind,cap.ns,cap.fn; END IF;
 END LOOP;
 FOR cap IN SELECT * FROM (VALUES
   ('mobile_auth','sms_challenges','INSERT','identity'),
   ('ido_platform_book','after_sale_cases','SELECT','management'),
   ('ido_agent_runtime','worker_state','UPDATE','none'),
   ('ido_agent_runtime','viewer_drafts','SELECT','web'),('public','ai_agent_app_drafts','UPDATE','none'),
   ('ido_consumer_receipts','notifications','SELECT','web'),
   ('ido_designer_web','sessions','SELECT','web'),('ido_designer_web','turns','SELECT','web'),
   ('public','ai_designer_sessions','UPDATE','none'),('public','ai_designer_turns','INSERT','none'),
   ('public','agent_model_allowances','UPDATE','none'),('public','agent_model_invocations','INSERT','none'),
   ('public','agent_runtime_task_traces','INSERT','python'),
   ('ido_crowdfunding_settlement','worker_state','UPDATE','none'),
   ('ido_order_maintenance','settings','UPDATE','none'),('ido_order_maintenance','state','UPDATE','none'),
   ('message_center','messages','SELECT','none'),('message_center','receipts','INSERT','none'),
   ('public','payments','INSERT','finance'),('public','payment_provider_events','INSERT','finance'),
   ('public','payment_refunds','INSERT','finance'),('public','store_settlement_entries','INSERT','none'),
   ('ido_personal_photo','work','UPDATE','none'),('public','ai_personal_try_on_media','UPDATE','none'),
   ('public','account_roles','UPDATE','none'),('public','management_accounts','UPDATE','none'),
   ('account_deletion_runtime','erasure_permits','INSERT','none')
 ) AS x(ns,rel,priv,owner_kind) LOOP
   SELECT count(*),bool_or(has_schema_privilege(n.oid,'USAGE') AND has_any_column_privilege(c.oid,cap.priv))
     INTO record_count,allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname=cap.ns AND c.relname=cap.rel AND c.relkind IN('r','p','v');
   IF record_count<>1 OR allowed IS DISTINCT FROM (cap.owner_kind=kind)
   THEN RAISE EXCEPTION 'Table boundary mismatch for %: %.% / %',kind,cap.ns,cap.rel,cap.priv; END IF;
 END LOOP;
END
$verify$;
SELECT current_database() AS database,session_user AS verified_login;
COMMIT;
