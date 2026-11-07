BEGIN;
SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='5s';
select pg_advisory_xact_lock(1908202608);
do $assert$ begin if not coalesce(((select jsonb_agg(jsonb_build_object('id',id,'checksum',checksum) order by id) from public.app_schema_migrations)='[{"id":"0001_public_read_models","checksum":"22ef2adf34a02ab28dc22dc1fbb24e5b0db0f1916a91311e06693f80bd338ac5"},{"id":"0002_account_identity_privacy","checksum":"406dd8b22dc75dd87d9ac4199cb82be96a9843bced8cb27d3da1d29d697f8d8e"},{"id":"0003_merchant_catalog_manufacturing","checksum":"bcdfee1cefd7611c83acaa9e98e6a83867a1d83748d5748c5a64e815ef376b2d"},{"id":"0004_product_inventory_governance","checksum":"828795f5135eb8d7eb9c13249c9c6261fa945278fd8b49b02c59fb44ab14a263"},{"id":"0005_ai_generation_pipeline","checksum":"51c06623c4a0f8a1fc0f6c7700227b1f93a6d5872d72c6278af42350a40312ed"},{"id":"0006_commerce_orders_outbox","checksum":"b42732f3a0efd6e8c9f2788f70606f45dca85a63b2ba6ac4857d08d4cc9f3b3b"},{"id":"0007_content_community","checksum":"19b96067661a049ed17b79e36b5fde2354546ebceaa3484f70a1c72553608d4d"},{"id":"0008_after_sales_settlements","checksum":"7ffad44468d305a3ac7ae38bd7776429206d282b88862585fa2e734a66715fad"},{"id":"0009_platform_governance","checksum":"c0c0ee1ff2ba0f59cb6e99c7403a1944d8faba1aa1894acfb8e4423bd23c0ce1"},{"id":"0010_observability_release","checksum":"0b18886b7b5888ab3d4124ca8cb1ed6fba0662f8a172ccb59bbaa62d971ab45c"},{"id":"0011_legacy_data_continuity","checksum":"eda1963de2b960424925ebdf4b5e223f348518dc9c2a5d4c8678886acb8e8c14"},{"id":"0012_checkout_authority","checksum":"0b8997decb80bb215736908f2864ea7ec4b542325fb2b258d8eb1d8c1dbf1bf7"},{"id":"0013_content_publication_authority","checksum":"380333f9d2d5fdbc637c8f3a9ad27e09e3230bd2a867ccef85ae481451bcc476"},{"id":"0014_payment_authority","checksum":"2fb648aed551548d9984e51ba3f03b756e959b0538ff36fd3634de7ba6e4f440"},{"id":"0015_payment_anomaly_observability","checksum":"054bcc1b69ae61dd0cf14f2d441cb677ce554d6a4c57517adce50d89742ff537"},{"id":"0016_payment_anomaly_alert_outbox","checksum":"b040c1e53ec6c2e7c10e33520faf2482a877fc42aaa661c50ce170552c4c2d8a"},{"id":"0017_payment_operations_observability","checksum":"1e1071be06473045abb22547a8dd41fd171328fa88cb181d5fbd49aa49426bd1"},{"id":"0018_payment_query_scheduler","checksum":"dc0891e21660bc119fdb9adaed03ce1b02f7a2ca45c2fc56e2b78eaf2f13978c"},{"id":"0019_checkout_submission_recovery","checksum":"84e631457a192b4110f1f9734f3c3e16b168db8e4dfa1080bfb8bb46e56f4494"},{"id":"0020_after_sales_read_pagination","checksum":"a60d5de28ff6686a35ef620c8604ea8ac2dbdb79ce369ba7fb732e5d97e33445"},{"id":"0021_settlement_batch_read_pagination","checksum":"436438f060a3ba586ed7c35dc4e4559933deb6890c09a458545d32bf2c3a2993"},{"id":"0022_settlement_reconciliation_read_pagination","checksum":"f20133ae8133d46aed9619f6ae18d4c6150d26260832d93ab1ca7f401872271f"},{"id":"0023_settlement_adjustment_read_pagination","checksum":"7648bf0b76c694e38f5f044fb16054286caf7131b39a507002d005e019b3716a"},{"id":"0024_settlement_reconciliation_export_audit","checksum":"24b5a244478d3f6d42b0afc2a6921cf2da0e3aeb333701873c0cb250c2c46107"},{"id":"0025_settlement_reconciliation_import_batching","checksum":"ceb82b21a23e913d0e05be3225a645748bcbe210e965f1ffca4e3d1164eb6cd2"},{"id":"0026_merchant_settlement_report_pagination","checksum":"66c1062051fe930d3b7ffa361b267ead7087d60167acb8b6b7a10f4830a575ef"},{"id":"0027_settlement_batch_creation_hardening","checksum":"6169def779331f859d6a8bd347e2499db55eaef3e79d8969c70639ca3906f9fc"},{"id":"0028_settlement_batch_action_hardening","checksum":"6864ac569e4c323ab06b478597446d57af6713a4569c83ce99314da8d84cc5a2"},{"id":"0029_settlement_adjustment_action_hardening","checksum":"c3571b18ef9f43290ca29bc2f76bc4770dbc6b11eefa0fe141c2f4db25c9b804"},{"id":"0030_settlement_adjustment_creation_hardening","checksum":"fc32d8f4ec12edb82022252600d257b30822e35028ec225d42a8b370562eaa51"},{"id":"0031_refund_command_recovery","checksum":"30aa7cc9e0088d77131d4fa18159f6430852f4bf59f291c99148fc39e631b497"},{"id":"0032_refund_inventory_authority","checksum":"d1fba60c6851bbd77b7ea26360cf0fb5c3688e8c26eef0b17c4483a50f1d2289"},{"id":"0033_refund_inventory_operations_read","checksum":"a196472a235fb255e798de0256b75785aeba25019e983f4f218334f20e6368e0"},{"id":"0034_refund_inventory_item_authority","checksum":"14590f63e32fe1c462715736edd772f185b3b7546999ec95f13764ba3125a3ad"},{"id":"0035_refund_inventory_compensation","checksum":"bbfcf7e96e5094b4c125c004d13921ed041dbdfbb085eed686d67412d4f94ade"},{"id":"0036_refund_inventory_remediation_alert_scheduler","checksum":"2e932049f9f8b1caff09a3e4ee808e2b066ef81bf85b044af27d2f43a5901bd4"},{"id":"0037_alert_delivery_lease_fencing","checksum":"ce095ff3e9a68512ec267539408a55a50c66432f06a16dfe9bfa051e4a124c79"},{"id":"0038_alert_requeue_receipts","checksum":"f8578ea13e6cf172563e24c27db4dda3220013f1bbd3dc9cba730b68a5a20e3a"},{"id":"0039_observability_ingest_receipts","checksum":"148a737074a3152f5d071f94cd627e826230c4135c4fcf13ecec0cd75aeca841"},{"id":"0040_experience_metric_minute_rollups","checksum":"1447e5dae0144809125c3e7b3a848564e12bd50bb34b713314520b1a004e34c8"},{"id":"0041_conversion_funnel_daily_rollups","checksum":"3b8935d4f26cac32b1b5e950357abd98173f2fdc59d278fdfb8a5ee08946c9bd"},{"id":"0042_merchant_policy_option_pagination","checksum":"889c4a00c81d04af2125f7bbfa40cf46f885ae16bdf337c60c69da7332f11022"},{"id":"0043_product_policy_binding_authority","checksum":"6aeb0863ee7e74b978ced3dfe6c8cd97a2b918bd00d0d3854d1d82ebb018a461"},{"id":"0044_merchant_product_read_pagination","checksum":"b7c32c0af235ca29e55dc1398b925fbc9a37d4765d5e8031de4126b416900ab6"},{"id":"0045_product_review_queue_pagination","checksum":"d0fad55a6b7a66f70133c95ab8de5b773a398420b6087e175f2af1c4bbfa1dcc"},{"id":"0046_content_safety_read_pagination","checksum":"c8399f9264e97966efd686ed0740fc29432d4bada99ace1a75effb0960296372"},{"id":"0047_content_safety_authorization_audit","checksum":"ef75b800c68f8f284741f697415015ff23c2e0767c2cb2e0085ae3be82c1e1d2"},{"id":"0048_product_review_authorization_audit","checksum":"7c0560b27b17c6fdc6379acad9bc23c1aa9c4531ed5ac9e7e9d9f6063e631d06"},{"id":"0049_merchant_store_authorization_audit","checksum":"215143bb6ab0fbd190774c4cf160aeac2f341813d3e4bbfa68858079539d0ce4"},{"id":"0050_merchant_store_governance_pagination","checksum":"964177d7d4b441e682c5efb9c93f3d651b0da144fab39fe38d999db46eb3ddc8"},{"id":"0051_merchant_product_variant_hardening","checksum":"3c6b5b8d1f8fb26945c063ef94b740dda27cb4c4b36c2d8c25bee5b798d7136e"},{"id":"0052_product_category_authority","checksum":"897388bdd925f2fb53ab42dd29877b6336d235d8d8cd7c0de02598253e7c3181"},{"id":"0053_merchant_catalog_task_read_authority","checksum":"40982e59af315c6c28ece166ce1fa4d4d0c65aeabfd05557ca92a9d58f4bf9fa"},{"id":"0054_merchant_inventory_read_pagination","checksum":"ecbdb341862cbef3dd562a331ea89022404aa8404541e64c0ea91db076ca2b42"},{"id":"0055_order_operations_read_pagination","checksum":"37fc4d95026bef4661c75041086565356e9ac55100208b9d3396fd10f528e271"},{"id":"0056_order_operations_mutation_receipts","checksum":"af7cec42a743c916dbff624b9412bf8b160625639e90769afd78865556b9e0f6"},{"id":"0057_notification_read_write_authority","checksum":"8e96334b4e4cbf2f93f90be2b677b59e2c112685feff884e06708182b6f033d5"},{"id":"0058_notification_outbox_delivery_authority","checksum":"61aff1b709c33cfab4ea97e9996877b0a1c310d43a82975522da4bab6a21897f"},{"id":"0059_owned_collections_authority","checksum":"ef4984a994881da090e83b932274faa6ec86b44ef1e792a597726b0060a0bfca"},{"id":"0060_checkout_collections_authority","checksum":"4d7351d05a90a3266d3ff9496bc6a975a847e7821368f3e2b057b900fcf0c0c5"},{"id":"0061_after_sales_idempotency_authority","checksum":"55cdb6342f143c2592bc87e93e20992e502a11589ef35ec4727b0a27f17b4825"},{"id":"0062_after_sale_message_read_authority","checksum":"1c76388600ed4f07f1c354d3c148a5ef763ecbcc4101e220095161a9759d5f52"},{"id":"0063_ai_display_admission_authority","checksum":"5d98d2ad0387310938deeb225738bdb01ebb2b61988758a262dfcbedab01d673"},{"id":"0064_ai_design_generation_authority","checksum":"5269621a316db62863f76835acfbb56851dbe35963d6bc0f55bece73b0b761f9"},{"id":"0065_ai_design_retry_authority","checksum":"d200c3cf0af0cbb9cf8f510d15217b428eb05475161325ec41aaef2a7e006517"},{"id":"0066_ai_design_apply_authority","checksum":"3142551ecb319f9fa583a7eb3e1fcb7bccecc7e93b449c5392a1e44de13083c9"},{"id":"0067_ai_design_cancel_authority","checksum":"6057ccefd5a3af28f3c71a354e929db6185ddabc138057ef1a002f4dcd916b44"},{"id":"0068_ai_design_reset_authority","checksum":"e74a8bb9c48a06af6c3209707d5e722ff712def319fc962056664057fb16eafd"},{"id":"0069_ai_design_intent_authority","checksum":"680a952eadc6934ac7ef767f2fa3a99a1449c9389c71900120650a058d8fcbf6"},{"id":"0070_ai_design_strategies_authority","checksum":"c4414feae4415a77ae88b06c685ee4a6b8572806147434a873b2a1688c1e8251"},{"id":"0071_ai_design_session_create_authority","checksum":"0c91ef009fa5c1b7723805e4f9049e9018dba5d997d22451d09d9b826b58f960"},{"id":"0072_ai_template_usage_authority","checksum":"c042b0e36b93dec0691c124a6b8b94d30fda71d024ac80d14b494b7c1f29a9f4"},{"id":"0073_ai_display_cancel_authority","checksum":"ce011745554a8e2c4d5e8945276cc58b9028e3ba5807bc76e30d10c0f62b2279"},{"id":"0074_ai_generation_cancel_authority","checksum":"6b90e430cd903dc7642348574963568a8f0fe1351f823e7d094765f0698cb398"},{"id":"0075_ai_manual_task_operation_authority","checksum":"f61e3a6ea5e7492314b76352c21e02f045de7f312c8174a489a75054565ad3a3"},{"id":"0076_ai_manual_task_read_pagination","checksum":"26bd6133655f81f0f617405dd743019bb607c5cadbb88f67134546791ec4d97a"},{"id":"0077_ai_manual_task_event_read_pagination","checksum":"c2bf42d532dfe863ff7b7782b5f2c97392d4580d9ac4604f14b8a3953dc9b043"},{"id":"0078_ai_generation_operations_read_pagination","checksum":"e1eda5fe0ba0f2b656c345099772921609174638a5a47ca5027de57bf36c5990"},{"id":"0079_ai_generation_evidence_read_authority","checksum":"e8e13e7e0de5ff9b064cbf755094a29ea80ea80eef75caaa170277afa8de3b2c"},{"id":"0080_ai_generation_lease_fencing","checksum":"8fa17a66e53e04f93248ba031ff9eb7fabc07b4929fd0bac8448e37d8ef92c4f"},{"id":"0081_ai_guide_command_authority","checksum":"c39558661a9a143a48e5428158f2580b10d8f86adb2b91f9d4c63bd2b09c70f9"},{"id":"0082_ai_guide_operation_authority","checksum":"01ceed06a53edb4ee4efac1f9f7e7cde5d2f3749fad9de1a473cbe9af12058c1"},{"id":"0083_ai_guide_incident_task_authority","checksum":"de3f7be4be119396ee5f026c29c1bd1f0a4281dfb782dfcef5390efd7105a858"},{"id":"0084_ai_manual_task_type_pagination","checksum":"9de5e9f05714ae3839a7c415e5e389d98e06b3af4c7ceea114802039877099b6"},{"id":"0085_ai_manual_task_operations_sla","checksum":"147a2b30b8fd08ef76a131dd6935e7de6df5cc7d4df9f209558092f6c3b909ee"},{"id":"0086_ai_manual_task_source_authority","checksum":"9c542b7997319cc56c790757587113afefa0ef535486aa0e28991951c7659de1"},{"id":"0087_ai_generation_failure_attempt_authority","checksum":"8aa0b37b0f71f657a41607dfb57fc26c8d5ab1df34de6b172a57eb9928ec4a5f"},{"id":"0088_ai_display_session_create_receipt_authority","checksum":"f73c9529f6f8298142129b87dac5427a8ce1dac3a0c05d13a1bc8b1a679ebf94"},{"id":"0089_ai_display_angle_admission_receipt_authority","checksum":"581bd40a229ae9564fe8391346de5cf46efc1a9f9e1450886c5fd80282449a8c"},{"id":"0090_ai_template_usage_event_result_authority","checksum":"4d596051d8bbcea617855ea220018e3ea3cb8222d563e262822e77894dbe4d75"},{"id":"0091_ai_manual_task_operation_receipt_authority","checksum":"bdba5c6c8bd4e4277fd2ef72352b5d1919824d6e60c5d842f0df52ead135ef81"},{"id":"0092_ai_generation_failure_reason_authority","checksum":"ca8e5d89a5480f756b0f78eabcc213765333ca519541c0cf20a69ac48b99fb7a"},{"id":"0093_ai_generation_job_state_authority","checksum":"087d3052f8048b89d7b196df283e404d7071be2924a12486c9902740eb19cf17"},{"id":"0094_creative_agent_submission_candidate","checksum":"d4fc1b7cb49503a2478a2bc3da86e66d7ca5e00142068045e69fd07e309b5c77"},{"id":"0095_creative_agent_observation_candidate","checksum":"791a77e96881e36ab61279f3898bc1efe91a7065721dd4625c18c76ff1fd2d90"},{"id":"0096_ai_private_result_candidate","checksum":"5047bea3c4d3fda3539bf3b915e4eb79f3d1b105fd808c43b18ee5b2c0e34b4f"},{"id":"0097_ai_private_publication_candidate","checksum":"a53b28fb315672758a6ded789389ad5dc53ccdec088583ee2ea44dba163942b1"},{"id":"0098_creative_agent_private_result_candidate","checksum":"3e80d84a930df630547a4a927a5ba8265591815cfdf30add84b1c1be53659076"},{"id":"0099_ai_private_cleanup_candidate","checksum":"b03e2ff9e602ce25c91f01e2c2006da6e2b6ccaf0faa62a13c72d4fdfedac26b"},{"id":"0100_ai_private_recovery_candidate","checksum":"87fa890341fecbd600388106aba4b204365c64d5437ebe7b7983f002b2a5af28"},{"id":"0101_ai_private_operations_candidate","checksum":"17c40057016bc594e709fa7d186568fcc62bde46b285aa45bb932587b24a4386"},{"id":"0102_ai_private_storage_identity_candidate","checksum":"aa6db39a8313a66c744a47ac32e6aa59b96470f63a0e2a1adb518df586efff53"},{"id":"0103_confirmed_design_candidate","checksum":"b465bcaa41b2144f0cc351a5c1c44033ba82de68465c28feca0f2ad3be09e09d"},{"id":"0104_display_agent_submission_candidate","checksum":"922757940bfa5ca7912c8f0f0fb25e3d2e4bffea3fb88dfe20350125402ea4bf"},{"id":"0105_display_agent_result_candidate","checksum":"e12addac0cac305f612ae5711c580250e0d451fc54df266587691c765dd4a7e8"},{"id":"0106_display_agent_cleanup_candidate","checksum":"6d35423d15e8f9defe2f88015d71af30380d0870685388a2fade7cdca321d57e"},{"id":"0107_display_agent_review_candidate","checksum":"a6193a3b57d5b22381ff314c7541999cd803e8f3baea5d3e5a177772713c62b7"},{"id":"0108_agent_app_task_candidate","checksum":"369727e59cb8b6329931f65eff8446bf034723d74af7e4ee272dccdc4bf2ca48"},{"id":"0109_agent_app_termination_candidate","checksum":"58c62fb111a282ef5666be215b1b4fe00ecccf18ff5019438635e249dbb9ff13"},{"id":"0110_agent_app_failure_candidate","checksum":"b19e3fd9f9b264d8d852bdf4a4b9ff84687e6f21e31609078639280140ba5846"},{"id":"0111_agent_app_media_candidate","checksum":"8be1741d42472c9ced19db2e260874e23d1e6af1566d2869ae0cc12b9d09d7e9"},{"id":"0112_agent_safety_review_candidate","checksum":"5e4a2a42a798d391c0b22009cf8a67bfbf2c89e44ba964ebfeef27acdbb29b04"},{"id":"0113_agent_company_asset_candidate","checksum":"81cc9cc4f3a7913a412eb5330f8587ccebdd0aca03f0023740efbb12fbb62bb7"},{"id":"0114_agent_app_history_candidate","checksum":"3b8541944d40596fe828ab4480722364a8b77d4f0266a9a68e3b54d4697430ef"},{"id":"0115_agent_app_draft_candidate","checksum":"41169620c1425a2fb78a27493ee37128697f5f988473047f957e7d58446cc8c7"},{"id":"0116_oss_private_storage_candidate","checksum":"e2ea94d1fd77a8ebc57735130489753430710b395811061185b984e773780d55"},{"id":"0117_designer_session_candidate","checksum":"7c24954e19cb35d39aff05e7ec1d42bb1281eb51efd92a7c6a2dbd769dc652ba"},{"id":"0118_personal_try_on_media_candidate","checksum":"d3871e7e8534a7cc23a406a72e0847558dcc54f17c1381a642e56277bb6e587b"},{"id":"0119_display_try_on_candidate","checksum":"d4f10acf486143c945cfbe1f93801ae29b7701347a30501d8e8a5f9ea8b49c54"},{"id":"0120_agent_held_adjudication_candidate","checksum":"e889ba0080db55b99f93fe2897f171ebb055f36812c778b701c6bc8d3db1a165"},{"id":"0121_display_try_on_v2_candidate","checksum":"0ef1bfec4372ee16f308af4eb480183c8d660fdfd110e404b2971577e95949ee"},{"id":"0122_platform_supervision","checksum":"a471f60dadb0d67818a923fb81b05680b8bd813e29ea9243b523d5874515365e"},{"id":"0123_management_account_domains","checksum":"0f1c3aed65f8efec0974d85cd14800a0f2a6d5529e903a47d4971a3cbe0f5fe4"},{"id":"0135_designer_purchase_versions","checksum":"c21fb2d466c46d54eb24331bc5cbba18dd2ce56ff0157e0fdbaa025035dafb68"},{"id":"0136_designer_delivery_jobs","checksum":"7a853d58bc157bb0107de1f240e6b481fdae2d72c923a4620ac54618355a73b3"},{"id":"0137_designer_order_deliveries","checksum":"684b030c23da2cd6edccb2d780005082d1013b41bc274ca2b2fbb9b96d5df163"},{"id":"0138_designer_order_intents","checksum":"0f43c498b439fee35079d283917a7145d5807d40ab968afeee8160fa71c316f1"}]'::jsonb),false) then raise exception 'UNIFIED_BASELINE_LEDGER_CHANGED'; end if; end $assert$;
do $assert$ begin if not coalesce((to_regnamespace('message_center') is null and to_regnamespace('ai_experience_policy') is null and to_regnamespace('ai_experience_runtime') is null),false) then raise exception 'UNIFIED_EXTENSION_ALREADY_PRESENT'; end if; end $assert$;
-- Separate from the installed clothing-only classifier; no existing rows are rewritten.
create function wearable_jewelry_slot(value text) returns text language sql immutable as $$
 select case lower(trim(value))
  when '戒指' then 'hand' when '婚戒' then 'hand' when 'ring' then 'hand'
  when '耳环' then 'ear' when '耳饰' then 'ear' when 'earring' then 'ear'
  when '项链' then 'neck' when '吊坠' then 'neck' when 'necklace' then 'neck' when 'pendant' then 'neck'
  else null end
$$;

create function wearable_work_slot(brief jsonb) returns text language plpgsql immutable as $$
declare identity_id text:=brief->'identity_fingerprint'->>'specialist_skill_id';
 capability_id text:=brief->'category_capability'->>'specialist_skill_id';
 specialist text:=coalesce(nullif(identity_id,''),nullif(capability_id,''));
 family text:=brief->'category_capability'->>'family'; subcategory text:=brief->'category_capability'->>'subcategory';
 attrs jsonb:=coalesce(brief->'catalog_attributes','{}'::jsonb);
 garment text; placement text; clue text; inferred text;
begin
 garment:=try_on_slot_for(coalesce(attrs->>'try_on_slot',brief->>'try_on_slot'),
  array[brief->>'product_type',brief->'identity_fingerprint'->>'product_form']);
 if garment is not null then
  if identity_id in('category.jewelry.ring','category.jewelry.wedding_ring','category.jewelry.earwear','category.jewelry.necklace')
   or capability_id in('category.jewelry.ring','category.jewelry.wedding_ring','category.jewelry.earwear','category.jewelry.necklace')
   or wearable_jewelry_slot(attrs->>'product_type') is not null or wearable_jewelry_slot(brief->>'product_type') is not null
  then return null; end if;
  return garment;
 end if;
 placement:=case specialist when 'category.jewelry.ring' then 'hand' when 'category.jewelry.wedding_ring' then 'hand'
  when 'category.jewelry.earwear' then 'ear' when 'category.jewelry.necklace' then 'neck' else null end;
 if placement is null or (nullif(identity_id,'') is not null and nullif(capability_id,'') is not null and identity_id<>capability_id)
  or (family is not null and family<>'jewelry') or (subcategory is not null and subcategory<>split_part(specialist,'.',3))
  or attrs->>'try_on_slot' is not null or brief->>'try_on_slot' is not null then return null; end if;
 foreach clue in array array[attrs->>'product_type',brief->>'product_type',brief->'identity_fingerprint'->>'product_form'] loop
  if try_on_slot_for(null,array[clue]) is not null then return null; end if;
  inferred:=wearable_jewelry_slot(clue); if inferred is not null and inferred<>placement then return null; end if;
 end loop;
 return placement;
end $$;

create function wearable_catalog_slot(attrs jsonb,variant_attrs jsonb,metadata jsonb,category text) returns text language plpgsql immutable as $$
declare explicit_slot text:=coalesce(variant_attrs->>'try_on_slot',attrs->>'try_on_slot',metadata->>'try_on_slot');
 garment text; placement text; variant_placement text;
begin
 garment:=try_on_slot_for(explicit_slot,array[attrs->>'product_type',category]);
 if garment is not null then
  if wearable_jewelry_slot(attrs->>'product_type') is not null then return null; end if;
  if variant_attrs ? 'product_type' and try_on_slot_for(null,array[variant_attrs->>'product_type']) is distinct from garment
   then return null; end if;
  return garment;
 end if;
 placement:=wearable_jewelry_slot(attrs->>'product_type');
 if placement is null or explicit_slot is not null or try_on_slot_for(null,array[category]) is not null then return null; end if;
 if variant_attrs ? 'product_type' then
  variant_placement:=wearable_jewelry_slot(variant_attrs->>'product_type');
  if variant_placement is distinct from placement then return null; end if;
 end if;
 return placement;
end $$;

insert into public.app_schema_migrations(id,checksum) values('0140_wearable_slots_candidate','a9b46f3d8d68c8b2e810b303a602704bed10e726331236aa6e822fd75a51dc89');

create table ai_wearable_items (
 generation_id uuid not null references ai_agent_app_tasks(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 position integer not null check(position between 0 and 5),
 source text not null check(source in ('work','favorite','cart')), source_id uuid not null,
 slot text not null check(slot in ('top','bottom','outerwear','one_piece','outerwear_bottom','hand','ear','neck')),
 garment_key uuid not null, snapshot_json text not null check(octet_length(snapshot_json)<=524288),
 primary key(generation_id,position), unique(generation_id,source,source_id),
 unique(generation_id,slot), unique(generation_id,garment_key),
 check((snapshot_json::jsonb->>'source'=source and snapshot_json::jsonb->>'id'=source_id::text
  and snapshot_json::jsonb->>'slot'=slot and snapshot_json::jsonb->>'garmentKey'=garment_key::text) is true)
);
create function wearable_item_authorized(item ai_wearable_items) returns boolean language plpgsql stable as $$
declare snap jsonb:=item.snapshot_json::jsonb; valid boolean; read_table text; versions integer; checksum text;
begin
 if item.source='work' then
  if to_regnamespace('saved_work') is null then read_table:='public.ai_private_results';
  else
   execute 'select count(*),min(checksum) from saved_work.schema_version where version=1' into versions,checksum;
   if versions<>1 or checksum<>'56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57' then return false; end if;
   read_table:='saved_work.private_results';
  end if;
  execute format($q$select exists(select 1 from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
   join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
   join %s r on r.generation_id=j.id and r.user_id=j.user_id
   where j.id=$1 and j.user_id=$2 and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
    and exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)
    and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    and $3->'asset'->>'kind'='private_result' and $3->'asset'->'record'->>'sha256'=r.sha256
    and $3->'asset'->'record'->>'objectKey'=r.object_key and $3->'asset'->'record'->>'storageIdentity'=r.storage_identity
    and $3->'asset'->'record'->>'contentType'=r.content_type and ($3->'asset'->'record'->>'byteLength')::integer=r.byte_length
    and ($3->'version'->>'expiresAt')::timestamptz=r.expires_at and ($3->'asset'->'record'->>'expiresAt')::timestamptz<=r.expires_at
    and $3->'designBrief'=s.brief_json::jsonb and $3->'version'->>'identitySha256'=s.identity_sha256
    and $3->'version'->>'taskId'=s.task_id::text and ($3->'version'->>'taskVersion')::integer=s.task_version
    and $3->'version'->>'qualityReviewId'=s.quality_review_id::text and $4=wearable_work_slot(s.brief_json::jsonb))$q$,read_table)
   into valid using item.source_id,item.user_id,snap,item.slot;
 else
  select exists(select 1 from products product join stores store on store.id=product.store_id
   left join product_variants variant on variant.id=nullif(snap->>'variantId','')::uuid and variant.product_id=product.id
   where product.id=(snap->>'productId')::uuid and product.status='active' and product.resource_type='product'
    and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
    
    and exists(
      select 1 from product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))

    and product.updated_at=(snap->'version'->>'productUpdatedAt')::timestamptz and product.price_version::text=snap->'version'->>'priceVersion'
    and snap->'version'->'attributes'=coalesce(product.catalog_attributes,'{}'::jsonb)
    and snap->'version'->'variantAttributes'=coalesce(variant.attributes,'{}'::jsonb)
    and item.slot=wearable_catalog_slot(coalesce(product.catalog_attributes,'{}'::jsonb),coalesce(variant.attributes,'{}'::jsonb),
      coalesce(product.metadata,'{}'::jsonb),product.category)
    and snap->'asset'->>'kind'='catalog' and snap->'asset'->>'url'=(case when variant.id is not null then variant.image_url else product.cover_url end)
    and (case when snap->>'variantId' is null then item.source='favorite' or not exists(select 1 from product_variants where product_id=product.id)
      else variant.id is not null and variant.updated_at=(snap->'version'->>'variantUpdatedAt')::timestamptz
       and variant.price_version::text=snap->'version'->>'variantPriceVersion' end)
    and (case when item.source='favorite' then snap->>'variantId' is null and product.id=item.source_id and exists(select 1 from product_favorites f
      where f.product_id=product.id and f.user_id=item.user_id and f.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz)
     else exists(select 1 from cart_items c where c.id=item.source_id and c.user_id=item.user_id and c.product_id=product.id
      and c.variant_id is not distinct from variant.id and c.updated_at=(snap->'version'->>'relationUpdatedAt')::timestamptz
      and c.customization=snap->'version'->'customization') end)) into valid;
 end if;
 return coalesce(valid,false) and exists(select 1 from profiles where id=item.user_id and account_status='active');
end $$;
create function guard_wearable_item() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id
  where a.generation_id=NEW.generation_id and a.user_id=NEW.user_id and a.agent='display' and j.status='queued'
   and j.attempt_count=0 and not j.provider_invoked and j.input->'display_agent'->>'mode'='wearable_v1'
   and j.input->'display_agent'->'items'->NEW.position=jsonb_build_object('source',NEW.source,'id',NEW.source_id::text,'slot',NEW.slot))
  then raise exception 'AI_WEARABLE_ADMISSION_AUTHORITY_INVALID'; end if;
 if not wearable_item_authorized(NEW) then raise exception 'AI_WEARABLE_SOURCE_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger wearable_item_guard before insert or update or delete on ai_wearable_items for each row execute function guard_wearable_item();
create function check_wearable_admission() returns trigger language plpgsql as $$
declare intent jsonb; amount integer;
begin
 select input->'display_agent' into intent from ai_generation_jobs where id=NEW.generation_id;
 if intent->>'mode' is distinct from 'wearable_v1' then return null; end if;
 select count(*) into amount from ai_wearable_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if NEW.agent<>'display' or amount not between 1 and 6 or amount<>jsonb_array_length(intent->'items')
  or exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot='one_piece')
   and exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot in('top','bottom','outerwear_bottom'))
  or exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot='outerwear_bottom')
   and exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot in('outerwear','bottom'))
 then raise exception 'AI_WEARABLE_ADMISSION_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger wearable_admission_complete after insert on ai_agent_app_tasks
 deferrable initially deferred for each row execute function check_wearable_admission();

insert into public.app_schema_migrations(id,checksum) values('0141_wearable_items_candidate','1c265e5814c16cb478970dcd0719c0e3298e2d1afe5581ff31c2c0118db5f6f0');

create table ai_wearable_source_grants (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references profiles(id) on delete restrict,
 source text not null check(source in ('work','favorite','cart')), source_id uuid not null,
 snapshot_json text not null check(octet_length(snapshot_json)<=524288 and jsonb_typeof(snapshot_json::jsonb)='object'),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 check((snapshot_json::jsonb->>'source'=source and snapshot_json::jsonb->>'id'=source_id::text) is true)
);
create function wearable_source_grant_authorized(g ai_wearable_source_grants) returns boolean language plpgsql stable as $$
declare snap jsonb:=g.snapshot_json::jsonb; item ai_wearable_items;
begin
 if g.expires_at<=clock_timestamp() then return false; end if;
 item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;
 item.slot:=snap->>'slot'; item.garment_key:=(snap->>'garmentKey')::uuid; item.snapshot_json:=g.snapshot_json;
 if item.slot is null or item.slot not in ('top','bottom','outerwear','one_piece','outerwear_bottom','hand','ear','neck')
  or item.garment_key is null then return false; end if;
 if g.source='work' and (snap->'asset'->'record'->>'sha256' is distinct from g.sha256
  or snap->'asset'->'record'->>'contentType' is distinct from g.content_type
  or (snap->'asset'->'record'->>'expiresAt')::timestamptz<g.expires_at) then return false; end if;
 return wearable_item_authorized(item);
end $$;
create function guard_wearable_source_grant() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SOURCE_GRANT_IMMUTABLE'; end if;
 NEW.created_at:=clock_timestamp();
 if NEW.expires_at>NEW.created_at+interval '1 hour' or not wearable_source_grant_authorized(NEW)
  then raise exception 'AI_WEARABLE_SOURCE_MEDIA_UNAVAILABLE'; end if;
 return NEW;
end $$;
create trigger wearable_source_grant_guard before insert or update or delete on ai_wearable_source_grants
 for each row execute function guard_wearable_source_grant();
create index wearable_source_grants_expiry on ai_wearable_source_grants(expires_at);

insert into public.app_schema_migrations(id,checksum) values('0142_wearable_source_grants_candidate','693303af57fbbcb86ecd07547a79e8b6fa1c9151dc882a5003fedbfb7da487dc');

alter table ai_display_agent_submissions drop constraint display_source_kind_binding;
alter table ai_display_agent_submissions add constraint display_source_kind_binding check((
 jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text and request_body::jsonb->>'project_id'=project_id::text
 and intent_json::jsonb->>'projectId'=project_id::text
 and (case when confirmation_id is not null then intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text and not (intent_json::jsonb ? 'mode')
  else (intent_json::jsonb->>'mode'='try_on' and request_body::jsonb ? 'try_on' or
        intent_json::jsonb->>'mode'='wearable_v1' and request_body::jsonb ? 'wearable')
    and not(request_body::jsonb ? 'design_asset') and not(request_body::jsonb ? 'design_brief') end)) is true);
drop trigger display_agent_submission_try_on_guard on ai_display_agent_submissions;
create trigger display_agent_submission_try_on_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='try_on') execute function guard_try_on_submission();
drop trigger display_agent_submission_v2_guard on ai_display_agent_submissions;
create trigger display_agent_submission_v2_guard before insert on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='try_on') execute function guard_try_on_v2_submission();
create function guard_wearable_submission() returns trigger language plpgsql as $$
declare body jsonb:=NEW.request_body::jsonb; intent jsonb:=NEW.intent_json::jsonb; req jsonb:=body->'wearable'; amount integer;
begin
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.confirmation_id,NEW.scope_hash,NEW.idempotency_key,NEW.intent_json,NEW.request_body,NEW.request_fingerprint,NEW.design_reference_expires_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.confirmation_id,OLD.scope_hash,OLD.idempotency_key,OLD.intent_json,OLD.request_body,OLD.request_fingerprint,OLD.design_reference_expires_at)
   then raise exception 'AI_DISPLAY_SUBMISSION_IMMUTABLE'; end if;
  if OLD.state='prepared' then
   if NEW.state<>'dispatching' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
  else
   if row(NEW.dispatch_token,NEW.dispatch_attempt,NEW.dispatch_worker) is distinct from row(OLD.dispatch_token,OLD.dispatch_attempt,OLD.dispatch_worker)
    or not((OLD.state='dispatching' and NEW.state in('outcome_unknown','bound')) or (OLD.state='outcome_unknown' and NEW.state='bound')) then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
   return NEW;
  end if;
 elsif NEW.state<>'prepared' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
 select count(*) into amount from ai_wearable_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if amount not between 1 and 6 or jsonb_array_length(req->'items') is distinct from amount
  or (intent->>'mode'='wearable_v1' and req->>'contract_version'='wearable_display_v1' and req->>'scene'=intent->>'scene'
    and req->>'view'=intent->>'view' and req->'person'->>'content_sha256' ~ '^[a-f0-9]{64}$'
    and (case when intent->>'overallGenerationId' is null then not(req ? 'overall_anchor')
      else req->'overall_anchor'->>'content_sha256' ~ '^[a-f0-9]{64}$' end)) is not true
  or exists(select 1 from ai_wearable_items i where i.generation_id=NEW.generation_id and (not wearable_item_authorized(i)
    or (req->'items'->i.position->>'item_id'=i.garment_key::text and req->'items'->i.position->>'slot'=i.slot
      and req->'items'->i.position->'image'->>'content_sha256' ~ '^[a-f0-9]{64}$'
      and (case when i.source='work' then req->'items'->i.position->'image'->>'content_sha256'=i.snapshot_json::jsonb->'asset'->'record'->>'sha256'
        and req->'items'->i.position->'design_brief'=i.snapshot_json::jsonb->'designBrief'
       else not(req->'items'->i.position ? 'design_brief') end)) is not true))
  or (intent->>'overallGenerationId' is not null and not exists(
   select 1 from ai_generation_jobs parent join ai_private_results r on r.generation_id=parent.id and r.user_id=parent.user_id
    join ai_display_publications p on p.generation_id=parent.id and p.user_id=parent.user_id and p.state='published'
    join ai_display_agent_submissions parent_submission on parent_submission.generation_id=parent.id
      and parent_submission.user_id=parent.user_id and parent_submission.state='bound'
    where parent.id=(intent->>'overallGenerationId')::uuid and parent.user_id=NEW.user_id and parent.status='completed'
     and r.state='active' and r.expires_at>clock_timestamp() and parent.storage_path=r.object_key
     and parent.image_url='/api/ai/private-results/'||parent.id::text||'/content'
     and not exists(select 1 from ai_display_result_reviews review where review.generation_id=parent.id)
     and req->'overall_anchor'->>'content_sha256'=r.sha256
     and req->'person'->>'content_sha256'=parent_submission.request_body::jsonb->'wearable'->'person'->>'content_sha256'
     and parent.input->'display_agent'->>'mode'='wearable_v1' and parent.input->'display_agent'->>'view'='overall'
     and parent.input->'display_agent'->>'projectId'=intent->>'projectId' and parent.input->'display_agent'->>'modelId'=intent->>'modelId'
     and parent.input->'display_agent'->>'scene'=intent->>'scene' and parent.input->'display_agent'->'items'=intent->'items'
     and (select count(*) from ai_wearable_items i where i.generation_id=parent.id and i.user_id=NEW.user_id)=amount
     and not exists(select 1 from ai_wearable_items current_item left join ai_wearable_items parent_item
       on parent_item.generation_id=parent.id and parent_item.user_id=NEW.user_id and parent_item.position=current_item.position
       where current_item.generation_id=NEW.generation_id and (current_item.snapshot_json is distinct from parent_item.snapshot_json
        or req->'items'->current_item.position->'image'->>'content_sha256' is distinct from
          parent_submission.request_body::jsonb->'wearable'->'items'->current_item.position->'image'->>'content_sha256'))))
  or not exists(select 1 from ai_generation_jobs j join profiles owner on owner.id=j.user_id
   join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
   join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene' and j.status='processing'
    and j.lease_until>clock_timestamp() and owner.account_status='active' and (NEW.state='prepared' or j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker)
    and j.input->'display_agent'=intent and cr.status='reserved' and cr.credits=j.estimated_credits
    and cr.price_version=j.billing_price_version and cost.status='started' and NEW.design_reference_expires_at>clock_timestamp()
    and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id))
 then raise exception 'AI_WEARABLE_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_wearable_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='wearable_v1') execute function guard_wearable_submission();
do $$ declare definition text; prior text:=$needle$(case when s.intent_json::jsonb->>'mode'='try_on' then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$needle$; begin
 definition:=pg_get_functiondef('guard_display_publication()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_WEARABLE_PRIOR_PUBLICATION_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$(case when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$replacement$);
end $$;

insert into public.app_schema_migrations(id,checksum) values('0143_wearable_submission_candidate','7553c58c41702b0278d4c3c9d7d024ce8e378c17f59ab74149687f5dd245a584');

create function vehicle_product_key(value text) returns uuid language sql immutable strict as $$
 with h as (select encode(sha256(convert_to('ido-try-on-garment-v1:'||value,'UTF8')),'hex') v)
 select (substr(v,1,8)||'-'||substr(v,9,4)||'-5'||substr(v,14,3)||'-a'||substr(v,18,3)||'-'||substr(v,21,12))::uuid from h
$$;
create function vehicle_product_source_authorized(owner uuid, intent jsonb, snapshot text) returns boolean language plpgsql stable as $$
declare snap jsonb; src text; source_id uuid; valid boolean:=false; read_table text; versions integer; checksum text;
begin
 if snapshot is null or octet_length(snapshot)>524288 then return false; end if;
 snap:=snapshot::jsonb; src:=intent->'item'->>'source'; source_id:=(intent->'item'->>'id')::uuid;
 if src not in('work','favorite','cart') or jsonb_typeof(snap)<>'object' or snap->>'source' is distinct from src
  or snap->>'id' is distinct from source_id::text then return false; end if;
 if src='work' then
  if to_regnamespace('saved_work') is null then read_table:='public.ai_private_results'; else
   execute 'select count(*),min(checksum) from saved_work.schema_version where version=1' into versions,checksum;
   if versions<>1 or checksum<>'56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57' then return false; end if;
   read_table:='saved_work.private_results';
  end if;
  execute format($q$select exists(select 1 from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
   join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
   join %s r on r.generation_id=j.id and r.user_id=j.user_id
   where j.id=$1 and j.user_id=$2 and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
    and exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)
    and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    and $3->>'productId' is null and $3->>'variantId' is null and $3->'asset'->>'kind'='private_result'
    and $3->'asset'->'record'->>'generationId'=j.id::text and $3->'asset'->'record'->>'userId'=j.user_id::text
    and $3->'asset'->'record'->>'sha256'=r.sha256 and $3->'asset'->'record'->>'objectKey'=r.object_key
    and $3->'asset'->'record'->>'storageIdentity'=r.storage_identity and $3->'asset'->'record'->>'contentType'=r.content_type
    and ($3->'asset'->'record'->>'byteLength')::integer=r.byte_length
    and ($3->'version'->>'expiresAt')::timestamptz=r.expires_at and ($3->'asset'->'record'->>'expiresAt')::timestamptz<=r.expires_at
    and $3->'version'->'designBrief'=s.brief_json::jsonb and $3->'version'->>'identitySha256'=s.identity_sha256
    and $3->'version'->>'taskId'=s.task_id::text and ($3->'version'->>'taskVersion')::integer=s.task_version
    and $3->'version'->>'qualityReviewId'=s.quality_review_id::text
    and coalesce(nullif(s.brief_json::jsonb->'identity_fingerprint'->>'specialist_skill_id',''),
      nullif(s.brief_json::jsonb->'category_capability'->>'specialist_skill_id',''))='category.vehicle_wrap.body_wrap'
    and coalesce(nullif(s.brief_json::jsonb->'identity_fingerprint'->>'specialist_skill_id',''),'category.vehicle_wrap.body_wrap')='category.vehicle_wrap.body_wrap'
    and coalesce(nullif(s.brief_json::jsonb->'category_capability'->>'specialist_skill_id',''),'category.vehicle_wrap.body_wrap')='category.vehicle_wrap.body_wrap'
    and coalesce(s.brief_json::jsonb->'category_capability'->>'family','vehicle_wrap')='vehicle_wrap'
    and coalesce(s.brief_json::jsonb->'category_capability'->>'subcategory','body_wrap')='body_wrap'
    and s.brief_json::jsonb->'catalog_attributes'->>'try_on_slot' is null and s.brief_json::jsonb->>'try_on_slot' is null
    and try_on_slot_for(null,array[s.brief_json::jsonb->>'product_type']) is null
    and try_on_slot_for(null,array[s.brief_json::jsonb->'identity_fingerprint'->>'product_form']) is null
    and ($3->>'productKey')::uuid=vehicle_product_key('work:'||j.id::text||':'||r.sha256))$q$,read_table)
   into valid using source_id,owner,snap;
 else
  select exists(select 1 from products product join stores store on store.id=product.store_id
   left join product_variants variant on variant.id=nullif(snap->>'variantId','')::uuid and variant.product_id=product.id
   where product.id=(snap->>'productId')::uuid and product.status='active' and product.resource_type='product'
    and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
    
    and exists(
      select 1 from product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))

    and product.updated_at=(snap->'version'->>'productUpdatedAt')::timestamptz and product.price_version::text=snap->'version'->>'priceVersion'
    and snap->>'title'=product.name and snap->'version'->'attributes'=coalesce(product.catalog_attributes,'{}'::jsonb)
    and snap->'version'->'variantAttributes'=coalesce(variant.attributes,'{}'::jsonb)
    and lower(trim(product.catalog_attributes->>'product_type')) in('车身改色膜','汽车改色膜','body_wrap')
    and product.catalog_attributes->>'try_on_slot' is null and product.metadata->>'try_on_slot' is null
    and variant.attributes->>'try_on_slot' is null and try_on_slot_for(null,array[product.category]) is null
    and (not (coalesce(variant.attributes,'{}'::jsonb) ? 'product_type') or lower(trim(variant.attributes->>'product_type')) in('车身改色膜','汽车改色膜','body_wrap'))
    and snap->'asset'->>'kind'='catalog' and snap->'asset'->>'url'=(case when variant.id is not null then variant.image_url else product.cover_url end)
    and (case when snap->>'variantId' is null then src='favorite' or not exists(select 1 from product_variants where product_id=product.id)
      else variant.id is not null and variant.updated_at=(snap->'version'->>'variantUpdatedAt')::timestamptz
       and variant.price_version::text=snap->'version'->>'variantPriceVersion' end)
    and (case when src='favorite' then snap->>'variantId' is null and product.id=source_id and exists(select 1 from product_favorites f
      where f.product_id=product.id and f.user_id=owner and f.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz)
     else exists(select 1 from cart_items c where c.id=source_id and c.user_id=owner and c.product_id=product.id
      and c.variant_id is not distinct from variant.id and c.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz
      and c.updated_at=(snap->'version'->>'relationUpdatedAt')::timestamptz and c.customization=snap->'version'->'customization') end)
    and (snap->>'productKey')::uuid=vehicle_product_key('catalog:'||product.id::text||':'||coalesce(variant.id::text,'base')||':'||(snap->'asset'->>'url'))) into valid;
 end if;
 return coalesce(valid,false) and exists(select 1 from profiles where id=owner and account_status='active');
end $$;
create function check_vehicle_product_admission() returns trigger language plpgsql as $$
declare job ai_generation_jobs%rowtype; intent jsonb;
begin
 select * into job from ai_generation_jobs where id=NEW.generation_id; intent:=job.input->'display_agent';
 if intent->>'mode' is distinct from 'vehicle_product_v1' then return null; end if;
 if NEW.agent<>'display' or jsonb_typeof(job.input->'vehicle_product_source')<>'string'
  or not vehicle_product_source_authorized(NEW.user_id,intent,job.input->>'vehicle_product_source')
 then raise exception 'AI_VEHICLE_SOURCE_AUTHORITY_INVALID'; end if;
 return null;
end $$;
create constraint trigger vehicle_product_admission_complete after insert on ai_agent_app_tasks
 deferrable initially deferred for each row execute function check_vehicle_product_admission();

insert into public.app_schema_migrations(id,checksum) values('0144_vehicle_product_admission_candidate','d9e762fe8495a132178e3885a9260694664fcf8891dd02decc3814838b8b20b5');

alter table ai_display_agent_submissions drop constraint display_source_kind_binding;
alter table ai_display_agent_submissions add constraint display_source_kind_binding check((
 jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text and request_body::jsonb->>'project_id'=project_id::text
 and intent_json::jsonb->>'projectId'=project_id::text
 and (case when confirmation_id is not null then intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text and not (intent_json::jsonb ? 'mode')
  else (intent_json::jsonb->>'mode'='try_on' and request_body::jsonb ? 'try_on' or
        intent_json::jsonb->>'mode'='wearable_v1' and request_body::jsonb ? 'wearable' or
        intent_json::jsonb->>'mode'='vehicle_product_v1' and request_body::jsonb ? 'vehicle_catalog_film' and request_body::jsonb ? 'vehicle_transfer')
    and not(request_body::jsonb ? 'design_asset') and not(request_body::jsonb ? 'design_brief') end)) is true);
create function guard_vehicle_product_submission() returns trigger language plpgsql as $$
declare body jsonb:=NEW.request_body::jsonb; intent jsonb:=NEW.intent_json::jsonb; film jsonb:=body->'vehicle_catalog_film'; vehicle jsonb:=body->'vehicle_transfer';
begin
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.confirmation_id,NEW.scope_hash,NEW.idempotency_key,NEW.intent_json,NEW.request_body,NEW.request_fingerprint,NEW.design_reference_expires_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.confirmation_id,OLD.scope_hash,OLD.idempotency_key,OLD.intent_json,OLD.request_body,OLD.request_fingerprint,OLD.design_reference_expires_at)
   then raise exception 'AI_DISPLAY_SUBMISSION_IMMUTABLE'; end if;
  if OLD.state='prepared' then
   if NEW.state<>'dispatching' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
  else
   if row(NEW.dispatch_token,NEW.dispatch_attempt,NEW.dispatch_worker) is distinct from row(OLD.dispatch_token,OLD.dispatch_attempt,OLD.dispatch_worker)
    or not((OLD.state='dispatching' and NEW.state in('outcome_unknown','bound')) or (OLD.state='outcome_unknown' and NEW.state='bound')) then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
   return NEW;
  end if;
 elsif NEW.state<>'prepared' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
 if (intent->>'mode'='vehicle_product_v1' and film->>'contract_version'='vehicle_catalog_film_v1'
  and film->>'content_sha256' ~ '^[a-f0-9]{64}$' and vehicle->>'contract_version'='vehicle_transfer_v1'
  and vehicle->>'content_sha256'=intent->'vehicle'->>'sha256'
  and body->'options'->>'scene_description'=intent->>'scene' and body->'options'->>'generate_scene'='true'
  and body->'options'->>'auto_select_outputs'='false' and body->'options'->>'generate_model_display'='false'
  and body->'options'->>'generate_poster'='false') is not true
  or not exists(select 1 from ai_generation_jobs j join profiles owner on owner.id=j.user_id
   join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
   join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene' and j.status='processing'
    and j.lease_until>clock_timestamp() and owner.account_status='active' and (NEW.state='prepared' or j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker)
    and j.input->'display_agent'=intent and cr.status='reserved' and cr.credits=j.estimated_credits
    and cr.price_version=j.billing_price_version and cost.status='started' and NEW.design_reference_expires_at>clock_timestamp()
    and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id)
    and vehicle_product_source_authorized(j.user_id,intent,j.input->>'vehicle_product_source')
    and film->>'item_id'=(j.input->>'vehicle_product_source')::jsonb->>'productKey'
    and (case when intent->'item'->>'source'='work' then film->>'content_sha256'=(j.input->>'vehicle_product_source')::jsonb->'asset'->'record'->>'sha256'
      else true end))
 then raise exception 'AI_VEHICLE_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_vehicle_product_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='vehicle_product_v1') execute function guard_vehicle_product_submission();
do $$ declare definition text; prior text:=$needle$(case when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$needle$; begin
 definition:=pg_get_functiondef('guard_display_publication()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_VEHICLE_PRIOR_PUBLICATION_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$(case when s.intent_json::jsonb->>'mode'='vehicle_product_v1' then '["scene"]'::jsonb when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$replacement$);
end $$;

insert into public.app_schema_migrations(id,checksum) values('0145_vehicle_product_submission_candidate','f92d3ce4081e5fdfb2ac076f676f4845f270b8444949b87fbf7453f197fc0eed');

do $$ declare definition text; prior text:=$needle$ item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;$needle$; begin
 definition:=pg_get_functiondef('try_on_source_grant_authorized(ai_try_on_source_grants)'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_VEHICLE_PRIOR_GRANT_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$
 if snap ? 'productKey' and not(snap ? 'slot') then
  if g.source='work' and (snap->'asset'->'record'->>'sha256' is distinct from g.sha256
   or snap->'asset'->'record'->>'contentType' is distinct from g.content_type
   or (snap->'asset'->'record'->>'expiresAt')::timestamptz<g.expires_at) then return false; end if;
  return vehicle_product_source_authorized(g.owner_id,jsonb_build_object('item',jsonb_build_object('source',g.source,'id',g.source_id::text)),g.snapshot_json);
 end if;
 item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;$replacement$);
end $$;

insert into public.app_schema_migrations(id,checksum) values('0146_vehicle_product_grants_candidate','2ef9eff18c3f6e9d4d239f06643c20a3adeb0d6c15254fb9d2cae2c940137b85');

do $$ begin
 if exists(select 1 from pg_roles where rolname='ido_display_source_eraser_v1') then
  raise exception 'DISPLAY_ERASER_ROLE_ALREADY_EXISTS';
 end if;
end $$;
create role ido_display_source_eraser_v1 nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
grant usage on schema public to ido_display_source_eraser_v1;
grant select on profiles,account_deletion_requests to ido_display_source_eraser_v1;
grant update(account_status) on profiles to ido_display_source_eraser_v1;
grant update(status) on account_deletion_requests to ido_display_source_eraser_v1;
grant select,delete on ai_wearable_items,ai_wearable_source_grants,ai_try_on_source_grants to ido_display_source_eraser_v1;

do $$ declare definition text; prior text; replacement text; begin
 prior:=$needle$ if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and current_user='ido_display_source_eraser_v1' and exists(
  select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=OLD.user_id and p.account_status='deletion_executing' and r.status='executing') then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;$new$;
 definition:=pg_get_functiondef('public.guard_wearable_item()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_ITEM_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);

 prior:=$needle$ if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and (OLD.expires_at<=clock_timestamp() or (current_user='ido_display_source_eraser_v1' and exists(
  select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=OLD.owner_id and p.account_status='deletion_executing' and r.status='executing'))) then return OLD; end if;$new$;
 definition:=pg_get_functiondef('public.guard_wearable_source_grant()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_WEARABLE_GRANT_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);

 prior:=$needle$ if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and (OLD.expires_at<=clock_timestamp() or (current_user='ido_display_source_eraser_v1'
  and OLD.snapshot_json::jsonb ? 'productKey' and not(OLD.snapshot_json::jsonb ? 'slot') and exists(
   select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
   where p.id=OLD.owner_id and p.account_status='deletion_executing' and r.status='executing'))) then return OLD; end if;$new$;
 definition:=pg_get_functiondef('public.guard_try_on_source_grant()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_VEHICLE_GRANT_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);
end $$;

create function public.erase_display_sources_v1(request uuid, owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare wearable integer; wearable_grants integer; vehicle_grants integer; previous_account text:=current_setting('app.account_id',true);
begin
 if request is null or owner is null then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 perform set_config('app.account_id',owner::text,true);
 if not exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and r.id=request and p.account_status='deletion_executing' and r.status='executing' for update of p,r)
  then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 delete from public.ai_wearable_source_grants where owner_id=owner; get diagnostics wearable_grants=row_count;
 delete from public.ai_try_on_source_grants where owner_id=owner and snapshot_json::jsonb ? 'productKey'
  and not(snapshot_json::jsonb ? 'slot'); get diagnostics vehicle_grants=row_count;
 delete from public.ai_wearable_items where user_id=owner; get diagnostics wearable=row_count;
 perform set_config('app.account_id',coalesce(previous_account,''),true);
 return jsonb_build_object('wearableItems',wearable,'wearableGrants',wearable_grants,'vehicleGrants',vehicle_grants);
end $$;
revoke all on function public.erase_display_sources_v1(uuid,uuid) from public;
grant create on schema public to ido_display_source_eraser_v1;
alter function public.erase_display_sources_v1(uuid,uuid) owner to ido_display_source_eraser_v1;
revoke create on schema public from ido_display_source_eraser_v1;

insert into public.app_schema_migrations(id,checksum) values('0147_display_source_erasure_candidate','19346eec1b2daeb5f4c24c0b27f4aeca135992ee9f5828c3159bd3e91f8965fe');

grant select,update(input,prompt) on ai_generation_jobs to ido_display_source_eraser_v1;
grant select,update(intent_json,request_body,request_fingerprint) on ai_display_agent_submissions to ido_display_source_eraser_v1;
grant select on ai_agent_app_tasks to ido_display_source_eraser_v1;
grant select,delete on ai_agent_app_drafts to ido_display_source_eraser_v1;

create function public.display_erasure_intent(project uuid, mode text) returns jsonb language sql immutable strict as $$
 select jsonb_build_object('mode',mode,'projectId',project::text)
$$;
create function public.display_erasure_request(owner uuid, project uuid, mode text) returns jsonb language sql immutable strict as $$
 select jsonb_build_object('user_id',owner::text,'project_id',project::text) ||
  case mode when 'wearable_v1' then jsonb_build_object('wearable','{}'::jsonb)
   when 'vehicle_product_v1' then jsonb_build_object('vehicle_catalog_film','{}'::jsonb,'vehicle_transfer','{}'::jsonb)
   else '{}'::jsonb end
$$;
create function public.display_erasure_owner_authorized(owner uuid) returns boolean language sql stable as $$
 select current_user='ido_display_source_eraser_v1' and exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and p.account_status='deletion_executing' and r.status='executing')
$$;
create function public.display_erasure_job_update(oldrow public.ai_generation_jobs,newrow public.ai_generation_jobs) returns boolean language sql stable as $$
 select public.display_erasure_owner_authorized(oldrow.user_id)
  and oldrow.status in ('completed','failed','cancelled') and oldrow.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (to_jsonb(newrow)-'input'-'prompt')=(to_jsonb(oldrow)-'input'-'prompt')
  and newrow.prompt='[erased]' and newrow.input=jsonb_build_object('display_agent',public.display_erasure_intent(oldrow.project_id,oldrow.input->'display_agent'->>'mode'))
$$;
create function public.display_erasure_submission_update(oldrow public.ai_display_agent_submissions,newrow public.ai_display_agent_submissions) returns boolean language sql stable as $$
 select public.display_erasure_owner_authorized(oldrow.user_id)
  and oldrow.intent_json::jsonb->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (to_jsonb(newrow)-'intent_json'-'request_body'-'request_fingerprint')=(to_jsonb(oldrow)-'intent_json'-'request_body'-'request_fingerprint')
  and newrow.intent_json=public.display_erasure_intent(oldrow.project_id,oldrow.intent_json::jsonb->>'mode')::text
  and newrow.request_body=public.display_erasure_request(oldrow.user_id,oldrow.project_id,oldrow.intent_json::jsonb->>'mode')::text
  and newrow.request_fingerprint=encode(sha256(convert_to(newrow.request_body,'UTF8')),'hex')
$$;
do $$ declare name text; definition text; anchor text:=E'\nbegin\n'; extra text; begin
 foreach name in array array['guard_agent_routed_generation','guard_display_generation_terminal','guard_display_review_completion'] loop
  definition:=pg_get_functiondef(format('public.%I()',name)::regprocedure);
  if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_JOB_GUARD_CHANGED'; end if;
  extra:=anchor||E' if TG_OP=''UPDATE'' and public.display_erasure_job_update(OLD,NEW) then return NEW; end if;\n';
  execute replace(definition,anchor,extra);
 end loop;
 foreach name in array array['guard_display_agent_submission','guard_wearable_submission','guard_vehicle_product_submission'] loop
  definition:=pg_get_functiondef(format('public.%I()',name)::regprocedure);
  if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_SUBMISSION_GUARD_CHANGED'; end if;
  extra:=anchor||E' if TG_OP=''UPDATE'' and public.display_erasure_submission_update(OLD,NEW) then return NEW; end if;\n';
  execute replace(definition,anchor,extra);
 end loop;
 definition:=pg_get_functiondef('public.guard_agent_app_dispatch_deadline()'::regprocedure);
 if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_DEADLINE_GUARD_CHANGED'; end if;
 extra:=anchor||E' if TG_TABLE_NAME=''ai_display_agent_submissions'' then\n  if TG_OP=''UPDATE'' and public.display_erasure_submission_update(OLD,NEW) then return NEW; end if;\n end if;\n';
 execute replace(definition,anchor,extra);
end $$;

create function public.erase_display_payloads_v1(request uuid, owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare jobs integer; submissions integer; drafts integer; previous_account text:=current_setting('app.account_id',true);
begin
 if request is null or owner is null then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 perform set_config('app.account_id',owner::text,true);
 if not exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and r.id=request and p.account_status='deletion_executing' and r.status='executing' for update of p,r)
  then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 if exists(select 1 from public.ai_generation_jobs j where j.user_id=owner and j.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and j.status not in ('completed','failed','cancelled')) then raise exception 'DISPLAY_ERASER_TASKS_PENDING'; end if;
 delete from public.ai_agent_app_drafts d where d.user_id=owner and d.command_json::jsonb->'body'->'input'->>'mode' in ('wearable_v1','vehicle_product_v1');
 get diagnostics drafts=row_count;
 update public.ai_display_agent_submissions s set
  request_body=public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text,
  request_fingerprint=encode(sha256(convert_to(public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text,'UTF8')),'hex'),
  intent_json=public.display_erasure_intent(s.project_id,s.intent_json::jsonb->>'mode')::text
 where s.user_id=owner and s.intent_json::jsonb->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (s.intent_json<>public.display_erasure_intent(s.project_id,s.intent_json::jsonb->>'mode')::text
   or s.request_body<>public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text); get diagnostics submissions=row_count;
 update public.ai_generation_jobs j set prompt='[erased]',
  input=jsonb_build_object('display_agent',public.display_erasure_intent(j.project_id,j.input->'display_agent'->>'mode'))
 where j.user_id=owner and j.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (j.prompt<>'[erased]' or j.input<>jsonb_build_object('display_agent',public.display_erasure_intent(j.project_id,j.input->'display_agent'->>'mode'))); get diagnostics jobs=row_count;
 perform set_config('app.account_id',coalesce(previous_account,''),true);
 return jsonb_build_object('jobs',jobs,'submissions',submissions,'drafts',drafts);
end $$;
revoke all on function public.erase_display_payloads_v1(uuid,uuid) from public;
grant create on schema public to ido_display_source_eraser_v1;
alter function public.erase_display_payloads_v1(uuid,uuid) owner to ido_display_source_eraser_v1;
revoke create on schema public from ido_display_source_eraser_v1;

insert into public.app_schema_migrations(id,checksum) values('0148_display_payload_erasure_candidate','12cd545b60e3512af050597fdfb2a088564287c0a81e795c1fa9fdf27e07c5b3');

create schema message_center;
revoke all on schema message_center from public;
create table message_center.version(id integer primary key check(id=1), checksum text not null);
create table message_center.conversations(
 id uuid primary key default gen_random_uuid(), a uuid not null references public.profiles(id) on delete cascade,
 b uuid not null references public.profiles(id) on delete cascade,
 a_role text not null check(a_role in('creator','customer','merchant')), b_role text not null check(b_role in('creator','customer','merchant')),
 context_type text not null check(context_type in('content','product','order')),
 context_id uuid not null, next_sequence bigint not null default 0 check(next_sequence>=0),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 check(a<b), unique(a,b,context_type,context_id)
);
create table message_center.participants(
 conversation_id uuid not null references message_center.conversations(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade, read_sequence bigint not null default 0 check(read_sequence>=0),
 primary key(conversation_id,user_id)
);
create index message_participant_user on message_center.participants(user_id,conversation_id);
create table message_center.messages(
 id uuid primary key default gen_random_uuid(), conversation_id uuid not null references message_center.conversations(id) on delete cascade,
 sequence bigint not null check(sequence>0), sender_id uuid not null references public.profiles(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 1000), created_at timestamptz not null default clock_timestamp(),
 unique(conversation_id,sequence)
);
create index message_sender_time on message_center.messages(sender_id,created_at desc);
create table message_center.receipts(
 user_id uuid not null references public.profiles(id) on delete cascade, key uuid not null,
 conversation_id uuid references message_center.conversations(id) on delete cascade, operation text not null,
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'), result jsonb not null,
 created_at timestamptz not null default clock_timestamp(), primary key(user_id,key)
);
alter table message_center.conversations enable row level security;
alter table message_center.participants enable row level security;
alter table message_center.messages enable row level security;
alter table message_center.receipts enable row level security;
create policy conversation_member on message_center.conversations using(nullif(current_setting('app.account_id',true),'')::uuid in(a,b));
create policy participant_owner on message_center.participants for select using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create policy participant_read_update on message_center.participants for update using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create policy participant_insert_member on message_center.participants for insert with check(exists(select 1 from message_center.conversations c where c.id=conversation_id and user_id in(c.a,c.b)));
create policy message_member on message_center.messages using(exists(select 1 from message_center.conversations c where c.id=conversation_id and nullif(current_setting('app.account_id',true),'')::uuid in(c.a,c.b)));
create policy message_receipt_owner on message_center.receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create function message_center.erase_on_deleted_profile() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.account_status='deleted' and old.account_status is distinct from new.account_status then
  delete from message_center.conversations where a=new.id or b=new.id;
  delete from message_center.receipts where user_id=new.id;
 end if;
 return new;
end $$;
revoke all on function message_center.erase_on_deleted_profile() from public;
create trigger message_center_profile_erasure after update of account_status on public.profiles
 for each row execute function message_center.erase_on_deleted_profile();
create function message_center.generation_notice() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.status='completed' and old.status is distinct from new.status and new.mode='live'
   and exists(select 1 from public.profiles where id=new.user_id and account_status='active') then
  insert into public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
  values('message-generation:'||new.id::text,'notification.generation','ai_generation',new.id,new.user_id,
   jsonb_build_object('type','ai_generation_completed','title','生成结果已就绪','body','点击查看本次生成效果。','data',jsonb_build_object('generation_id',new.id)))
  on conflict(event_key) do nothing;
 end if;
 return new;
end $$;
revoke all on function message_center.generation_notice() from public;
create trigger message_center_generation_notice after update of status on public.ai_generation_jobs
 for each row execute function message_center.generation_notice();

insert into message_center.version values(1,'2ea7059b0355c15f90e2f259d8f40930b55b2b5823fb01c3834413e009757d8d');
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

insert into ai_experience_policy.schema_version values(1,'7d99c0366ca02b056563af2608fe642234cfcec1b07090a3eae9577d0a05340a');
-- Explicit installation only. No default policy, historical grants or paid-balance rewrite.
create schema ai_experience_runtime;
revoke all on schema ai_experience_runtime from public;
create table ai_experience_runtime.schema_version(version integer primary key check(version=1),checksum text not null);
alter table public.ai_generation_jobs add column billing_failure_policy text not null default 'provider_invoked'
 check(billing_failure_policy in ('provider_invoked','delivered'));
create table ai_experience_runtime.cycles(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at)
);
create table ai_experience_runtime.grants(
 order_id uuid primary key references public.orders(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 policy_version integer not null references ai_experience_policy.releases(version),
 creation integer not null check(creation>=0), display integer not null check(display>=0),
 granted_at timestamptz not null, expires_at timestamptz not null, month_key text not null,
 paid_goods_fen bigint not null check(paid_goods_fen>0)
);
create index grants_user on ai_experience_runtime.grants(user_id,expires_at);
create table ai_experience_runtime.reservations(
 generation_id uuid not null references public.ai_generation_jobs(id) on delete cascade deferrable initially deferred,
 attempt integer not null check(attempt>0), user_id uuid not null references public.profiles(id) on delete cascade,
 feature text not null check(feature in ('creation','display')),
 source text not null check(source in ('daily','purchase','credits')),
 order_id uuid, policy_version integer not null references ai_experience_policy.releases(version),
 cycle_start timestamptz not null, cycle_end timestamptz not null,
 admitted_at timestamptz not null, state text not null default 'reserved' check(state in ('reserved','consumed','released')),
 primary key(generation_id,attempt), check((source='purchase')=(order_id is not null))
);
create index reservations_user on ai_experience_runtime.reservations(user_id,feature,cycle_start,state);
create index reservations_rate on ai_experience_runtime.reservations(user_id,admitted_at);
create table ai_experience_runtime.refusals(
 intent_id uuid primary key, user_id uuid not null references public.profiles(id) on delete cascade,
 code text not null check(code in ('AI_EXPERIENCE_LIMIT','AI_EXPERIENCE_RATE_LIMIT')), retry_at timestamptz
);
create function ai_experience_runtime.sponsored(target uuid, generation_attempt integer) returns boolean
language sql stable as $$select exists(select 1 from ai_experience_runtime.reservations
 where generation_id=target and attempt=generation_attempt and source<>'credits')$$;

-- Escrow units in ai_credit_accounts.reserved_credits still reconcile with the existing
-- reservation evidence. Sponsored units never debit or refund the user's paid balance.
create function ai_experience_runtime.settle() returns trigger language plpgsql as $$begin
 update ai_experience_runtime.reservations set state=case when NEW.status='charged' then 'consumed' else 'released' end
 where generation_id=NEW.generation_id and attempt=NEW.attempt_count and state='reserved';
 return null;
end $$;
create trigger experience_settlement after update of status on public.ai_credit_reservations
 for each row when(OLD.status='reserved' and NEW.status in ('charged','released')) execute function ai_experience_runtime.settle();

-- A verified, completed physical order produces at most one grant. All surfaces and
-- automatic receipt completion share this authoritative transition. Refund clawback is deferred.
create function ai_experience_runtime.purchase_completed() returns trigger language plpgsql as $$
declare r ai_experience_policy.releases%rowtype; at_time timestamptz:=clock_timestamp(); month text; amount bigint;
begin
 if NEW.status<>'completed' or OLD.status='completed' or NEW.payment_status<>'paid' or NEW.currency<>'CNY'
  or NEW.paid_at is null or NEW.completed_at is null then return null; end if;
 select * into r from ai_experience_policy.releases where cancelled_at is null and effective_at<=at_time
  order by effective_at desc,version desc limit 1;
 if not found or not (r.policy->'purchase'->>'enabled')::boolean then return null; end if;
 if not exists(select 1 from public.payments p join public.payment_provider_events e on e.payment_id=p.id and e.order_id=p.order_id
  where p.order_id=NEW.id and p.status='succeeded' and p.currency='CNY' and p.amount_minor=round(NEW.total*100)::bigint
  and e.outcome='succeeded' and e.provider=p.provider and e.provider_payment_id=p.provider_payment_id
  and e.currency=p.currency and e.amount_minor=p.amount_minor
  and (e.verification_method='provider_query' or e.verification_method='webhook_signature' and e.signature_verified))
 then return null; end if;
 amount:=round(greatest(0,NEW.total-NEW.shipping_fee)*100)::bigint;
 if amount<(r.policy->'purchase'->>'minimumPaidFen')::bigint then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('experience-purchase:'||NEW.user_id::text,0));
 month:=to_char(at_time at time zone 'Asia/Shanghai','YYYY-MM');
 if (select count(*) from ai_experience_runtime.grants where user_id=NEW.user_id and month_key=month)
  >=(r.policy->'purchase'->>'monthlyOrderCap')::integer then return null; end if;
 insert into ai_experience_runtime.grants(order_id,user_id,policy_version,creation,display,granted_at,expires_at,month_key,paid_goods_fen)
 values(NEW.id,NEW.user_id,r.version,(r.policy->'purchase'->>'creation')::integer,(r.policy->'purchase'->>'display')::integer,
  at_time,at_time+make_interval(days=>(r.policy->'purchase'->>'expiresDays')::integer),month,amount) on conflict(order_id) do nothing;
 return null;
end $$;
create trigger experience_purchase after update of status on public.orders for each row execute function ai_experience_runtime.purchase_completed();

-- Existing erasure owns the profile transition after pending jobs are reconciled.
-- Erase these additional per-user counters in that same transaction as well.
create function ai_experience_runtime.erase_account() returns trigger language plpgsql security definer
set search_path=pg_catalog,ai_experience_runtime as $$begin
 delete from ai_experience_runtime.refusals where user_id=NEW.id;
 delete from ai_experience_runtime.reservations where user_id=NEW.id;
 delete from ai_experience_runtime.grants where user_id=NEW.id;
 delete from ai_experience_runtime.cycles where user_id=NEW.id;
 return null;
end $$;
create trigger experience_account_erasure after update of account_status on public.profiles
 for each row when(NEW.account_status='deleted' and OLD.account_status is distinct from NEW.account_status)
 execute function ai_experience_runtime.erase_account();

-- Extend the installed, guarded functions, preserving all authority checks. Each exact
-- anchor must occur once: an unknown baseline aborts this entire installation.
do $$declare spec record; body text; old_text text; new_text text;
begin
 for spec in select * from (values
  ('settle_agent_app_termination()', 'available_credits=available_credits+NEW.credits',
   'available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end'),
  ('settle_agent_app_failure()', 'available_credits=available_credits+NEW.credits',
   'available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end'),
  ('guard_agent_app_failure()', 'NEW.undelivered_policy:=route.undelivered_policy;',
   'NEW.undelivered_policy:=case when exists(select 1 from ai_experience_runtime.reservations where generation_id=NEW.generation_id) then ''release_undelivered_v1'' else route.undelivered_policy end;')
 ) as patches(signature,old_text,new_text) loop
  select pg_get_functiondef(spec.signature::regprocedure) into body;
  old_text:=spec.old_text; new_text:=spec.new_text;
  if (length(body)-length(replace(body,old_text,'')))/length(old_text)<>1 then raise exception 'EXPERIENCE_RUNTIME_BASELINE_CHANGED: %',spec.signature; end if;
  execute replace(body,old_text,new_text);
 end loop;
end $$;
revoke all on all functions in schema ai_experience_runtime from public;

insert into ai_experience_runtime.schema_version values(1,'f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99');
grant execute on function public.erase_display_sources_v1(uuid,uuid), public.erase_display_payloads_v1(uuid,uuid) to postgres;
do $assert$ begin if not coalesce(((select jsonb_agg(jsonb_build_object('id',id,'checksum',checksum) order by id) from public.app_schema_migrations)='[{"id":"0001_public_read_models","checksum":"22ef2adf34a02ab28dc22dc1fbb24e5b0db0f1916a91311e06693f80bd338ac5"},{"id":"0002_account_identity_privacy","checksum":"406dd8b22dc75dd87d9ac4199cb82be96a9843bced8cb27d3da1d29d697f8d8e"},{"id":"0003_merchant_catalog_manufacturing","checksum":"bcdfee1cefd7611c83acaa9e98e6a83867a1d83748d5748c5a64e815ef376b2d"},{"id":"0004_product_inventory_governance","checksum":"828795f5135eb8d7eb9c13249c9c6261fa945278fd8b49b02c59fb44ab14a263"},{"id":"0005_ai_generation_pipeline","checksum":"51c06623c4a0f8a1fc0f6c7700227b1f93a6d5872d72c6278af42350a40312ed"},{"id":"0006_commerce_orders_outbox","checksum":"b42732f3a0efd6e8c9f2788f70606f45dca85a63b2ba6ac4857d08d4cc9f3b3b"},{"id":"0007_content_community","checksum":"19b96067661a049ed17b79e36b5fde2354546ebceaa3484f70a1c72553608d4d"},{"id":"0008_after_sales_settlements","checksum":"7ffad44468d305a3ac7ae38bd7776429206d282b88862585fa2e734a66715fad"},{"id":"0009_platform_governance","checksum":"c0c0ee1ff2ba0f59cb6e99c7403a1944d8faba1aa1894acfb8e4423bd23c0ce1"},{"id":"0010_observability_release","checksum":"0b18886b7b5888ab3d4124ca8cb1ed6fba0662f8a172ccb59bbaa62d971ab45c"},{"id":"0011_legacy_data_continuity","checksum":"eda1963de2b960424925ebdf4b5e223f348518dc9c2a5d4c8678886acb8e8c14"},{"id":"0012_checkout_authority","checksum":"0b8997decb80bb215736908f2864ea7ec4b542325fb2b258d8eb1d8c1dbf1bf7"},{"id":"0013_content_publication_authority","checksum":"380333f9d2d5fdbc637c8f3a9ad27e09e3230bd2a867ccef85ae481451bcc476"},{"id":"0014_payment_authority","checksum":"2fb648aed551548d9984e51ba3f03b756e959b0538ff36fd3634de7ba6e4f440"},{"id":"0015_payment_anomaly_observability","checksum":"054bcc1b69ae61dd0cf14f2d441cb677ce554d6a4c57517adce50d89742ff537"},{"id":"0016_payment_anomaly_alert_outbox","checksum":"b040c1e53ec6c2e7c10e33520faf2482a877fc42aaa661c50ce170552c4c2d8a"},{"id":"0017_payment_operations_observability","checksum":"1e1071be06473045abb22547a8dd41fd171328fa88cb181d5fbd49aa49426bd1"},{"id":"0018_payment_query_scheduler","checksum":"dc0891e21660bc119fdb9adaed03ce1b02f7a2ca45c2fc56e2b78eaf2f13978c"},{"id":"0019_checkout_submission_recovery","checksum":"84e631457a192b4110f1f9734f3c3e16b168db8e4dfa1080bfb8bb46e56f4494"},{"id":"0020_after_sales_read_pagination","checksum":"a60d5de28ff6686a35ef620c8604ea8ac2dbdb79ce369ba7fb732e5d97e33445"},{"id":"0021_settlement_batch_read_pagination","checksum":"436438f060a3ba586ed7c35dc4e4559933deb6890c09a458545d32bf2c3a2993"},{"id":"0022_settlement_reconciliation_read_pagination","checksum":"f20133ae8133d46aed9619f6ae18d4c6150d26260832d93ab1ca7f401872271f"},{"id":"0023_settlement_adjustment_read_pagination","checksum":"7648bf0b76c694e38f5f044fb16054286caf7131b39a507002d005e019b3716a"},{"id":"0024_settlement_reconciliation_export_audit","checksum":"24b5a244478d3f6d42b0afc2a6921cf2da0e3aeb333701873c0cb250c2c46107"},{"id":"0025_settlement_reconciliation_import_batching","checksum":"ceb82b21a23e913d0e05be3225a645748bcbe210e965f1ffca4e3d1164eb6cd2"},{"id":"0026_merchant_settlement_report_pagination","checksum":"66c1062051fe930d3b7ffa361b267ead7087d60167acb8b6b7a10f4830a575ef"},{"id":"0027_settlement_batch_creation_hardening","checksum":"6169def779331f859d6a8bd347e2499db55eaef3e79d8969c70639ca3906f9fc"},{"id":"0028_settlement_batch_action_hardening","checksum":"6864ac569e4c323ab06b478597446d57af6713a4569c83ce99314da8d84cc5a2"},{"id":"0029_settlement_adjustment_action_hardening","checksum":"c3571b18ef9f43290ca29bc2f76bc4770dbc6b11eefa0fe141c2f4db25c9b804"},{"id":"0030_settlement_adjustment_creation_hardening","checksum":"fc32d8f4ec12edb82022252600d257b30822e35028ec225d42a8b370562eaa51"},{"id":"0031_refund_command_recovery","checksum":"30aa7cc9e0088d77131d4fa18159f6430852f4bf59f291c99148fc39e631b497"},{"id":"0032_refund_inventory_authority","checksum":"d1fba60c6851bbd77b7ea26360cf0fb5c3688e8c26eef0b17c4483a50f1d2289"},{"id":"0033_refund_inventory_operations_read","checksum":"a196472a235fb255e798de0256b75785aeba25019e983f4f218334f20e6368e0"},{"id":"0034_refund_inventory_item_authority","checksum":"14590f63e32fe1c462715736edd772f185b3b7546999ec95f13764ba3125a3ad"},{"id":"0035_refund_inventory_compensation","checksum":"bbfcf7e96e5094b4c125c004d13921ed041dbdfbb085eed686d67412d4f94ade"},{"id":"0036_refund_inventory_remediation_alert_scheduler","checksum":"2e932049f9f8b1caff09a3e4ee808e2b066ef81bf85b044af27d2f43a5901bd4"},{"id":"0037_alert_delivery_lease_fencing","checksum":"ce095ff3e9a68512ec267539408a55a50c66432f06a16dfe9bfa051e4a124c79"},{"id":"0038_alert_requeue_receipts","checksum":"f8578ea13e6cf172563e24c27db4dda3220013f1bbd3dc9cba730b68a5a20e3a"},{"id":"0039_observability_ingest_receipts","checksum":"148a737074a3152f5d071f94cd627e826230c4135c4fcf13ecec0cd75aeca841"},{"id":"0040_experience_metric_minute_rollups","checksum":"1447e5dae0144809125c3e7b3a848564e12bd50bb34b713314520b1a004e34c8"},{"id":"0041_conversion_funnel_daily_rollups","checksum":"3b8935d4f26cac32b1b5e950357abd98173f2fdc59d278fdfb8a5ee08946c9bd"},{"id":"0042_merchant_policy_option_pagination","checksum":"889c4a00c81d04af2125f7bbfa40cf46f885ae16bdf337c60c69da7332f11022"},{"id":"0043_product_policy_binding_authority","checksum":"6aeb0863ee7e74b978ced3dfe6c8cd97a2b918bd00d0d3854d1d82ebb018a461"},{"id":"0044_merchant_product_read_pagination","checksum":"b7c32c0af235ca29e55dc1398b925fbc9a37d4765d5e8031de4126b416900ab6"},{"id":"0045_product_review_queue_pagination","checksum":"d0fad55a6b7a66f70133c95ab8de5b773a398420b6087e175f2af1c4bbfa1dcc"},{"id":"0046_content_safety_read_pagination","checksum":"c8399f9264e97966efd686ed0740fc29432d4bada99ace1a75effb0960296372"},{"id":"0047_content_safety_authorization_audit","checksum":"ef75b800c68f8f284741f697415015ff23c2e0767c2cb2e0085ae3be82c1e1d2"},{"id":"0048_product_review_authorization_audit","checksum":"7c0560b27b17c6fdc6379acad9bc23c1aa9c4531ed5ac9e7e9d9f6063e631d06"},{"id":"0049_merchant_store_authorization_audit","checksum":"215143bb6ab0fbd190774c4cf160aeac2f341813d3e4bbfa68858079539d0ce4"},{"id":"0050_merchant_store_governance_pagination","checksum":"964177d7d4b441e682c5efb9c93f3d651b0da144fab39fe38d999db46eb3ddc8"},{"id":"0051_merchant_product_variant_hardening","checksum":"3c6b5b8d1f8fb26945c063ef94b740dda27cb4c4b36c2d8c25bee5b798d7136e"},{"id":"0052_product_category_authority","checksum":"897388bdd925f2fb53ab42dd29877b6336d235d8d8cd7c0de02598253e7c3181"},{"id":"0053_merchant_catalog_task_read_authority","checksum":"40982e59af315c6c28ece166ce1fa4d4d0c65aeabfd05557ca92a9d58f4bf9fa"},{"id":"0054_merchant_inventory_read_pagination","checksum":"ecbdb341862cbef3dd562a331ea89022404aa8404541e64c0ea91db076ca2b42"},{"id":"0055_order_operations_read_pagination","checksum":"37fc4d95026bef4661c75041086565356e9ac55100208b9d3396fd10f528e271"},{"id":"0056_order_operations_mutation_receipts","checksum":"af7cec42a743c916dbff624b9412bf8b160625639e90769afd78865556b9e0f6"},{"id":"0057_notification_read_write_authority","checksum":"8e96334b4e4cbf2f93f90be2b677b59e2c112685feff884e06708182b6f033d5"},{"id":"0058_notification_outbox_delivery_authority","checksum":"61aff1b709c33cfab4ea97e9996877b0a1c310d43a82975522da4bab6a21897f"},{"id":"0059_owned_collections_authority","checksum":"ef4984a994881da090e83b932274faa6ec86b44ef1e792a597726b0060a0bfca"},{"id":"0060_checkout_collections_authority","checksum":"4d7351d05a90a3266d3ff9496bc6a975a847e7821368f3e2b057b900fcf0c0c5"},{"id":"0061_after_sales_idempotency_authority","checksum":"55cdb6342f143c2592bc87e93e20992e502a11589ef35ec4727b0a27f17b4825"},{"id":"0062_after_sale_message_read_authority","checksum":"1c76388600ed4f07f1c354d3c148a5ef763ecbcc4101e220095161a9759d5f52"},{"id":"0063_ai_display_admission_authority","checksum":"5d98d2ad0387310938deeb225738bdb01ebb2b61988758a262dfcbedab01d673"},{"id":"0064_ai_design_generation_authority","checksum":"5269621a316db62863f76835acfbb56851dbe35963d6bc0f55bece73b0b761f9"},{"id":"0065_ai_design_retry_authority","checksum":"d200c3cf0af0cbb9cf8f510d15217b428eb05475161325ec41aaef2a7e006517"},{"id":"0066_ai_design_apply_authority","checksum":"3142551ecb319f9fa583a7eb3e1fcb7bccecc7e93b449c5392a1e44de13083c9"},{"id":"0067_ai_design_cancel_authority","checksum":"6057ccefd5a3af28f3c71a354e929db6185ddabc138057ef1a002f4dcd916b44"},{"id":"0068_ai_design_reset_authority","checksum":"e74a8bb9c48a06af6c3209707d5e722ff712def319fc962056664057fb16eafd"},{"id":"0069_ai_design_intent_authority","checksum":"680a952eadc6934ac7ef767f2fa3a99a1449c9389c71900120650a058d8fcbf6"},{"id":"0070_ai_design_strategies_authority","checksum":"c4414feae4415a77ae88b06c685ee4a6b8572806147434a873b2a1688c1e8251"},{"id":"0071_ai_design_session_create_authority","checksum":"0c91ef009fa5c1b7723805e4f9049e9018dba5d997d22451d09d9b826b58f960"},{"id":"0072_ai_template_usage_authority","checksum":"c042b0e36b93dec0691c124a6b8b94d30fda71d024ac80d14b494b7c1f29a9f4"},{"id":"0073_ai_display_cancel_authority","checksum":"ce011745554a8e2c4d5e8945276cc58b9028e3ba5807bc76e30d10c0f62b2279"},{"id":"0074_ai_generation_cancel_authority","checksum":"6b90e430cd903dc7642348574963568a8f0fe1351f823e7d094765f0698cb398"},{"id":"0075_ai_manual_task_operation_authority","checksum":"f61e3a6ea5e7492314b76352c21e02f045de7f312c8174a489a75054565ad3a3"},{"id":"0076_ai_manual_task_read_pagination","checksum":"26bd6133655f81f0f617405dd743019bb607c5cadbb88f67134546791ec4d97a"},{"id":"0077_ai_manual_task_event_read_pagination","checksum":"c2bf42d532dfe863ff7b7782b5f2c97392d4580d9ac4604f14b8a3953dc9b043"},{"id":"0078_ai_generation_operations_read_pagination","checksum":"e1eda5fe0ba0f2b656c345099772921609174638a5a47ca5027de57bf36c5990"},{"id":"0079_ai_generation_evidence_read_authority","checksum":"e8e13e7e0de5ff9b064cbf755094a29ea80ea80eef75caaa170277afa8de3b2c"},{"id":"0080_ai_generation_lease_fencing","checksum":"8fa17a66e53e04f93248ba031ff9eb7fabc07b4929fd0bac8448e37d8ef92c4f"},{"id":"0081_ai_guide_command_authority","checksum":"c39558661a9a143a48e5428158f2580b10d8f86adb2b91f9d4c63bd2b09c70f9"},{"id":"0082_ai_guide_operation_authority","checksum":"01ceed06a53edb4ee4efac1f9f7e7cde5d2f3749fad9de1a473cbe9af12058c1"},{"id":"0083_ai_guide_incident_task_authority","checksum":"de3f7be4be119396ee5f026c29c1bd1f0a4281dfb782dfcef5390efd7105a858"},{"id":"0084_ai_manual_task_type_pagination","checksum":"9de5e9f05714ae3839a7c415e5e389d98e06b3af4c7ceea114802039877099b6"},{"id":"0085_ai_manual_task_operations_sla","checksum":"147a2b30b8fd08ef76a131dd6935e7de6df5cc7d4df9f209558092f6c3b909ee"},{"id":"0086_ai_manual_task_source_authority","checksum":"9c542b7997319cc56c790757587113afefa0ef535486aa0e28991951c7659de1"},{"id":"0087_ai_generation_failure_attempt_authority","checksum":"8aa0b37b0f71f657a41607dfb57fc26c8d5ab1df34de6b172a57eb9928ec4a5f"},{"id":"0088_ai_display_session_create_receipt_authority","checksum":"f73c9529f6f8298142129b87dac5427a8ce1dac3a0c05d13a1bc8b1a679ebf94"},{"id":"0089_ai_display_angle_admission_receipt_authority","checksum":"581bd40a229ae9564fe8391346de5cf46efc1a9f9e1450886c5fd80282449a8c"},{"id":"0090_ai_template_usage_event_result_authority","checksum":"4d596051d8bbcea617855ea220018e3ea3cb8222d563e262822e77894dbe4d75"},{"id":"0091_ai_manual_task_operation_receipt_authority","checksum":"bdba5c6c8bd4e4277fd2ef72352b5d1919824d6e60c5d842f0df52ead135ef81"},{"id":"0092_ai_generation_failure_reason_authority","checksum":"ca8e5d89a5480f756b0f78eabcc213765333ca519541c0cf20a69ac48b99fb7a"},{"id":"0093_ai_generation_job_state_authority","checksum":"087d3052f8048b89d7b196df283e404d7071be2924a12486c9902740eb19cf17"},{"id":"0094_creative_agent_submission_candidate","checksum":"d4fc1b7cb49503a2478a2bc3da86e66d7ca5e00142068045e69fd07e309b5c77"},{"id":"0095_creative_agent_observation_candidate","checksum":"791a77e96881e36ab61279f3898bc1efe91a7065721dd4625c18c76ff1fd2d90"},{"id":"0096_ai_private_result_candidate","checksum":"5047bea3c4d3fda3539bf3b915e4eb79f3d1b105fd808c43b18ee5b2c0e34b4f"},{"id":"0097_ai_private_publication_candidate","checksum":"a53b28fb315672758a6ded789389ad5dc53ccdec088583ee2ea44dba163942b1"},{"id":"0098_creative_agent_private_result_candidate","checksum":"3e80d84a930df630547a4a927a5ba8265591815cfdf30add84b1c1be53659076"},{"id":"0099_ai_private_cleanup_candidate","checksum":"b03e2ff9e602ce25c91f01e2c2006da6e2b6ccaf0faa62a13c72d4fdfedac26b"},{"id":"0100_ai_private_recovery_candidate","checksum":"87fa890341fecbd600388106aba4b204365c64d5437ebe7b7983f002b2a5af28"},{"id":"0101_ai_private_operations_candidate","checksum":"17c40057016bc594e709fa7d186568fcc62bde46b285aa45bb932587b24a4386"},{"id":"0102_ai_private_storage_identity_candidate","checksum":"aa6db39a8313a66c744a47ac32e6aa59b96470f63a0e2a1adb518df586efff53"},{"id":"0103_confirmed_design_candidate","checksum":"b465bcaa41b2144f0cc351a5c1c44033ba82de68465c28feca0f2ad3be09e09d"},{"id":"0104_display_agent_submission_candidate","checksum":"922757940bfa5ca7912c8f0f0fb25e3d2e4bffea3fb88dfe20350125402ea4bf"},{"id":"0105_display_agent_result_candidate","checksum":"e12addac0cac305f612ae5711c580250e0d451fc54df266587691c765dd4a7e8"},{"id":"0106_display_agent_cleanup_candidate","checksum":"6d35423d15e8f9defe2f88015d71af30380d0870685388a2fade7cdca321d57e"},{"id":"0107_display_agent_review_candidate","checksum":"a6193a3b57d5b22381ff314c7541999cd803e8f3baea5d3e5a177772713c62b7"},{"id":"0108_agent_app_task_candidate","checksum":"369727e59cb8b6329931f65eff8446bf034723d74af7e4ee272dccdc4bf2ca48"},{"id":"0109_agent_app_termination_candidate","checksum":"58c62fb111a282ef5666be215b1b4fe00ecccf18ff5019438635e249dbb9ff13"},{"id":"0110_agent_app_failure_candidate","checksum":"b19e3fd9f9b264d8d852bdf4a4b9ff84687e6f21e31609078639280140ba5846"},{"id":"0111_agent_app_media_candidate","checksum":"8be1741d42472c9ced19db2e260874e23d1e6af1566d2869ae0cc12b9d09d7e9"},{"id":"0112_agent_safety_review_candidate","checksum":"5e4a2a42a798d391c0b22009cf8a67bfbf2c89e44ba964ebfeef27acdbb29b04"},{"id":"0113_agent_company_asset_candidate","checksum":"81cc9cc4f3a7913a412eb5330f8587ccebdd0aca03f0023740efbb12fbb62bb7"},{"id":"0114_agent_app_history_candidate","checksum":"3b8541944d40596fe828ab4480722364a8b77d4f0266a9a68e3b54d4697430ef"},{"id":"0115_agent_app_draft_candidate","checksum":"41169620c1425a2fb78a27493ee37128697f5f988473047f957e7d58446cc8c7"},{"id":"0116_oss_private_storage_candidate","checksum":"e2ea94d1fd77a8ebc57735130489753430710b395811061185b984e773780d55"},{"id":"0117_designer_session_candidate","checksum":"7c24954e19cb35d39aff05e7ec1d42bb1281eb51efd92a7c6a2dbd769dc652ba"},{"id":"0118_personal_try_on_media_candidate","checksum":"d3871e7e8534a7cc23a406a72e0847558dcc54f17c1381a642e56277bb6e587b"},{"id":"0119_display_try_on_candidate","checksum":"d4f10acf486143c945cfbe1f93801ae29b7701347a30501d8e8a5f9ea8b49c54"},{"id":"0120_agent_held_adjudication_candidate","checksum":"e889ba0080db55b99f93fe2897f171ebb055f36812c778b701c6bc8d3db1a165"},{"id":"0121_display_try_on_v2_candidate","checksum":"0ef1bfec4372ee16f308af4eb480183c8d660fdfd110e404b2971577e95949ee"},{"id":"0122_platform_supervision","checksum":"a471f60dadb0d67818a923fb81b05680b8bd813e29ea9243b523d5874515365e"},{"id":"0123_management_account_domains","checksum":"0f1c3aed65f8efec0974d85cd14800a0f2a6d5529e903a47d4971a3cbe0f5fe4"},{"id":"0135_designer_purchase_versions","checksum":"c21fb2d466c46d54eb24331bc5cbba18dd2ce56ff0157e0fdbaa025035dafb68"},{"id":"0136_designer_delivery_jobs","checksum":"7a853d58bc157bb0107de1f240e6b481fdae2d72c923a4620ac54618355a73b3"},{"id":"0137_designer_order_deliveries","checksum":"684b030c23da2cd6edccb2d780005082d1013b41bc274ca2b2fbb9b96d5df163"},{"id":"0138_designer_order_intents","checksum":"0f43c498b439fee35079d283917a7145d5807d40ab968afeee8160fa71c316f1"},{"id":"0140_wearable_slots_candidate","checksum":"a9b46f3d8d68c8b2e810b303a602704bed10e726331236aa6e822fd75a51dc89"},{"id":"0141_wearable_items_candidate","checksum":"1c265e5814c16cb478970dcd0719c0e3298e2d1afe5581ff31c2c0118db5f6f0"},{"id":"0142_wearable_source_grants_candidate","checksum":"693303af57fbbcb86ecd07547a79e8b6fa1c9151dc882a5003fedbfb7da487dc"},{"id":"0143_wearable_submission_candidate","checksum":"7553c58c41702b0278d4c3c9d7d024ce8e378c17f59ab74149687f5dd245a584"},{"id":"0144_vehicle_product_admission_candidate","checksum":"d9e762fe8495a132178e3885a9260694664fcf8891dd02decc3814838b8b20b5"},{"id":"0145_vehicle_product_submission_candidate","checksum":"f92d3ce4081e5fdfb2ac076f676f4845f270b8444949b87fbf7453f197fc0eed"},{"id":"0146_vehicle_product_grants_candidate","checksum":"2ef9eff18c3f6e9d4d239f06643c20a3adeb0d6c15254fb9d2cae2c940137b85"},{"id":"0147_display_source_erasure_candidate","checksum":"19346eec1b2daeb5f4c24c0b27f4aeca135992ee9f5828c3159bd3e91f8965fe"},{"id":"0148_display_payload_erasure_candidate","checksum":"12cd545b60e3512af050597fdfb2a088564287c0a81e795c1fa9fdf27e07c5b3"}]'::jsonb),false) then raise exception 'UNIFIED_SCHEMA_CHECK_0'; end if; end $assert$;
do $assert$ begin if not coalesce(((select count(*)=1 and min(checksum)='2ea7059b0355c15f90e2f259d8f40930b55b2b5823fb01c3834413e009757d8d' from message_center.version)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_1'; end if; end $assert$;
do $assert$ begin if not coalesce(((select count(*)=1 and min(version)=1 and min(checksum)='7d99c0366ca02b056563af2608fe642234cfcec1b07090a3eae9577d0a05340a' from ai_experience_policy.schema_version)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_2'; end if; end $assert$;
do $assert$ begin if not coalesce(((select count(*)=1 and min(version)=1 and min(checksum)='f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99' from ai_experience_runtime.schema_version)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_3'; end if; end $assert$;
do $assert$ begin if not coalesce(((select count(*)=4 from pg_tables where schemaname='message_center' and tablename in('conversations','participants','messages','receipts') and rowsecurity)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_4'; end if; end $assert$;
do $assert$ begin if not coalesce(((select count(*)=2 from pg_trigger where not tgisinternal and tgenabled='O' and (tgrelid='public.profiles'::regclass and tgname='message_center_profile_erasure' or tgrelid='public.ai_generation_jobs'::regclass and tgname='message_center_generation_notice'))),false) then raise exception 'UNIFIED_SCHEMA_CHECK_5'; end if; end $assert$;
do $assert$ begin if not coalesce(((select not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls) from pg_roles where rolname='ido_display_source_eraser_v1')),false) then raise exception 'UNIFIED_SCHEMA_CHECK_6'; end if; end $assert$;
do $assert$ begin if not coalesce((not exists(select 1 from pg_auth_members where roleid='ido_display_source_eraser_v1'::regrole)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_7'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='erase_display_sources_v1' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='d026c52290fe717b9085840221e888a45944d1d1bac8fc3eb378c6a3011e4abc' and has_function_privilege('postgres',p.oid,'EXECUTE') and p.prosecdef and pg_get_userbyid(p.proowner)='ido_display_source_eraser_v1' and 'search_path=pg_catalog, public'=any(p.proconfig) and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))),false) then raise exception 'UNIFIED_SCHEMA_CHECK_8'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='display_erasure_intent' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='eb52d32e7dbcde64f0a4f6eca3b5caf25c3b409cec6f398a80ef5459e457eb6f' and has_function_privilege('postgres',p.oid,'EXECUTE') and not p.prosecdef)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_9'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='display_erasure_request' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='ac74797e7ab624f9bdee4d4877e06e1e75d868a0945dbb764d7f96a8dd05a7e8' and has_function_privilege('postgres',p.oid,'EXECUTE') and not p.prosecdef)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_10'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='display_erasure_owner_authorized' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='b44bdf1eb8043b7b35b62cd825ef16aaac5f88623c086d863b9a0f3cdd8cbbf2' and has_function_privilege('postgres',p.oid,'EXECUTE') and not p.prosecdef)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_11'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='display_erasure_job_update' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a06217ff2adc298727ee2d5698c2d9afcd1ebbcfcbd8ad0c42a60ec5589ca697' and has_function_privilege('postgres',p.oid,'EXECUTE') and not p.prosecdef)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_12'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='display_erasure_submission_update' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='e5a8ba76055d14f0634bb1c07769847c0512bcdc79bececcebcd841e3d7ddf21' and has_function_privilege('postgres',p.oid,'EXECUTE') and not p.prosecdef)),false) then raise exception 'UNIFIED_SCHEMA_CHECK_13'; end if; end $assert$;
do $assert$ begin if not coalesce((exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='erase_display_payloads_v1' and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='6bbdb08e8d7614f46782e456e3cd3584bdd21ae7bac6ac16c49f035852768c0f' and has_function_privilege('postgres',p.oid,'EXECUTE') and p.prosecdef and pg_get_userbyid(p.proowner)='ido_display_source_eraser_v1' and 'search_path=pg_catalog, public'=any(p.proconfig) and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))),false) then raise exception 'UNIFIED_SCHEMA_CHECK_14'; end if; end $assert$;

do $assert$ begin if not coalesce(((select count(*)=0 from ai_experience_policy.releases)),false) then raise exception 'UNIFIED_POLICY_MUST_REMAIN_INACTIVE'; end if; end $assert$;
select json_build_object('status','unified-schema-installed','schema','0148_display_payload_erasure_candidate','migrations',9,'messageCenter',true,'experiencePolicy',true,'experienceRuntime',true,'policyActivated',false);
COMMIT;
