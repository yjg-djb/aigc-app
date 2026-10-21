"""Sealed, bounded R11 database observation; no migration, cleanup or switch.

Only fixed public metadata and aggregate counts leave the process. An open-runtime
observation does not prove writer stability, rollback compatibility or readiness.
"""

import hashlib
import json
import os
import re
import selectors
import signal
import socket
import stat
import subprocess
import sys
import time
from pathlib import PurePosixPath

EXPECTED = {'format': 'ido-review11-database-observation-inputs-v1', 'sourceCommit': '631f201c90eafcd9560931a756e0b5f4a7f4556c', 'ledger': [{'id': '0001_public_read_models', 'checksum': '22ef2adf34a02ab28dc22dc1fbb24e5b0db0f1916a91311e06693f80bd338ac5'}, {'id': '0002_account_identity_privacy', 'checksum': '406dd8b22dc75dd87d9ac4199cb82be96a9843bced8cb27d3da1d29d697f8d8e'}, {'id': '0003_merchant_catalog_manufacturing', 'checksum': 'bcdfee1cefd7611c83acaa9e98e6a83867a1d83748d5748c5a64e815ef376b2d'}, {'id': '0004_product_inventory_governance', 'checksum': '828795f5135eb8d7eb9c13249c9c6261fa945278fd8b49b02c59fb44ab14a263'}, {'id': '0005_ai_generation_pipeline', 'checksum': '51c06623c4a0f8a1fc0f6c7700227b1f93a6d5872d72c6278af42350a40312ed'}, {'id': '0006_commerce_orders_outbox', 'checksum': 'b42732f3a0efd6e8c9f2788f70606f45dca85a63b2ba6ac4857d08d4cc9f3b3b'}, {'id': '0007_content_community', 'checksum': '19b96067661a049ed17b79e36b5fde2354546ebceaa3484f70a1c72553608d4d'}, {'id': '0008_after_sales_settlements', 'checksum': '7ffad44468d305a3ac7ae38bd7776429206d282b88862585fa2e734a66715fad'}, {'id': '0009_platform_governance', 'checksum': 'c0c0ee1ff2ba0f59cb6e99c7403a1944d8faba1aa1894acfb8e4423bd23c0ce1'}, {'id': '0010_observability_release', 'checksum': '0b18886b7b5888ab3d4124ca8cb1ed6fba0662f8a172ccb59bbaa62d971ab45c'}, {'id': '0011_legacy_data_continuity', 'checksum': 'eda1963de2b960424925ebdf4b5e223f348518dc9c2a5d4c8678886acb8e8c14'}, {'id': '0012_checkout_authority', 'checksum': '0b8997decb80bb215736908f2864ea7ec4b542325fb2b258d8eb1d8c1dbf1bf7'}, {'id': '0013_content_publication_authority', 'checksum': '380333f9d2d5fdbc637c8f3a9ad27e09e3230bd2a867ccef85ae481451bcc476'}, {'id': '0014_payment_authority', 'checksum': '2fb648aed551548d9984e51ba3f03b756e959b0538ff36fd3634de7ba6e4f440'}, {'id': '0015_payment_anomaly_observability', 'checksum': '054bcc1b69ae61dd0cf14f2d441cb677ce554d6a4c57517adce50d89742ff537'}, {'id': '0016_payment_anomaly_alert_outbox', 'checksum': 'b040c1e53ec6c2e7c10e33520faf2482a877fc42aaa661c50ce170552c4c2d8a'}, {'id': '0017_payment_operations_observability', 'checksum': '1e1071be06473045abb22547a8dd41fd171328fa88cb181d5fbd49aa49426bd1'}, {'id': '0018_payment_query_scheduler', 'checksum': 'dc0891e21660bc119fdb9adaed03ce1b02f7a2ca45c2fc56e2b78eaf2f13978c'}, {'id': '0019_checkout_submission_recovery', 'checksum': '84e631457a192b4110f1f9734f3c3e16b168db8e4dfa1080bfb8bb46e56f4494'}, {'id': '0020_after_sales_read_pagination', 'checksum': 'a60d5de28ff6686a35ef620c8604ea8ac2dbdb79ce369ba7fb732e5d97e33445'}, {'id': '0021_settlement_batch_read_pagination', 'checksum': '436438f060a3ba586ed7c35dc4e4559933deb6890c09a458545d32bf2c3a2993'}, {'id': '0022_settlement_reconciliation_read_pagination', 'checksum': 'f20133ae8133d46aed9619f6ae18d4c6150d26260832d93ab1ca7f401872271f'}, {'id': '0023_settlement_adjustment_read_pagination', 'checksum': '7648bf0b76c694e38f5f044fb16054286caf7131b39a507002d005e019b3716a'}, {'id': '0024_settlement_reconciliation_export_audit', 'checksum': '24b5a244478d3f6d42b0afc2a6921cf2da0e3aeb333701873c0cb250c2c46107'}, {'id': '0025_settlement_reconciliation_import_batching', 'checksum': 'ceb82b21a23e913d0e05be3225a645748bcbe210e965f1ffca4e3d1164eb6cd2'}, {'id': '0026_merchant_settlement_report_pagination', 'checksum': '66c1062051fe930d3b7ffa361b267ead7087d60167acb8b6b7a10f4830a575ef'}, {'id': '0027_settlement_batch_creation_hardening', 'checksum': '6169def779331f859d6a8bd347e2499db55eaef3e79d8969c70639ca3906f9fc'}, {'id': '0028_settlement_batch_action_hardening', 'checksum': '6864ac569e4c323ab06b478597446d57af6713a4569c83ce99314da8d84cc5a2'}, {'id': '0029_settlement_adjustment_action_hardening', 'checksum': 'c3571b18ef9f43290ca29bc2f76bc4770dbc6b11eefa0fe141c2f4db25c9b804'}, {'id': '0030_settlement_adjustment_creation_hardening', 'checksum': 'fc32d8f4ec12edb82022252600d257b30822e35028ec225d42a8b370562eaa51'}, {'id': '0031_refund_command_recovery', 'checksum': '30aa7cc9e0088d77131d4fa18159f6430852f4bf59f291c99148fc39e631b497'}, {'id': '0032_refund_inventory_authority', 'checksum': 'd1fba60c6851bbd77b7ea26360cf0fb5c3688e8c26eef0b17c4483a50f1d2289'}, {'id': '0033_refund_inventory_operations_read', 'checksum': 'a196472a235fb255e798de0256b75785aeba25019e983f4f218334f20e6368e0'}, {'id': '0034_refund_inventory_item_authority', 'checksum': '14590f63e32fe1c462715736edd772f185b3b7546999ec95f13764ba3125a3ad'}, {'id': '0035_refund_inventory_compensation', 'checksum': 'bbfcf7e96e5094b4c125c004d13921ed041dbdfbb085eed686d67412d4f94ade'}, {'id': '0036_refund_inventory_remediation_alert_scheduler', 'checksum': '2e932049f9f8b1caff09a3e4ee808e2b066ef81bf85b044af27d2f43a5901bd4'}, {'id': '0037_alert_delivery_lease_fencing', 'checksum': 'ce095ff3e9a68512ec267539408a55a50c66432f06a16dfe9bfa051e4a124c79'}, {'id': '0038_alert_requeue_receipts', 'checksum': 'f8578ea13e6cf172563e24c27db4dda3220013f1bbd3dc9cba730b68a5a20e3a'}, {'id': '0039_observability_ingest_receipts', 'checksum': '148a737074a3152f5d071f94cd627e826230c4135c4fcf13ecec0cd75aeca841'}, {'id': '0040_experience_metric_minute_rollups', 'checksum': '1447e5dae0144809125c3e7b3a848564e12bd50bb34b713314520b1a004e34c8'}, {'id': '0041_conversion_funnel_daily_rollups', 'checksum': '3b8935d4f26cac32b1b5e950357abd98173f2fdc59d278fdfb8a5ee08946c9bd'}, {'id': '0042_merchant_policy_option_pagination', 'checksum': '889c4a00c81d04af2125f7bbfa40cf46f885ae16bdf337c60c69da7332f11022'}, {'id': '0043_product_policy_binding_authority', 'checksum': '6aeb0863ee7e74b978ced3dfe6c8cd97a2b918bd00d0d3854d1d82ebb018a461'}, {'id': '0044_merchant_product_read_pagination', 'checksum': 'b7c32c0af235ca29e55dc1398b925fbc9a37d4765d5e8031de4126b416900ab6'}, {'id': '0045_product_review_queue_pagination', 'checksum': 'd0fad55a6b7a66f70133c95ab8de5b773a398420b6087e175f2af1c4bbfa1dcc'}, {'id': '0046_content_safety_read_pagination', 'checksum': 'c8399f9264e97966efd686ed0740fc29432d4bada99ace1a75effb0960296372'}, {'id': '0047_content_safety_authorization_audit', 'checksum': 'ef75b800c68f8f284741f697415015ff23c2e0767c2cb2e0085ae3be82c1e1d2'}, {'id': '0048_product_review_authorization_audit', 'checksum': '7c0560b27b17c6fdc6379acad9bc23c1aa9c4531ed5ac9e7e9d9f6063e631d06'}, {'id': '0049_merchant_store_authorization_audit', 'checksum': '215143bb6ab0fbd190774c4cf160aeac2f341813d3e4bbfa68858079539d0ce4'}, {'id': '0050_merchant_store_governance_pagination', 'checksum': '964177d7d4b441e682c5efb9c93f3d651b0da144fab39fe38d999db46eb3ddc8'}, {'id': '0051_merchant_product_variant_hardening', 'checksum': '3c6b5b8d1f8fb26945c063ef94b740dda27cb4c4b36c2d8c25bee5b798d7136e'}, {'id': '0052_product_category_authority', 'checksum': '897388bdd925f2fb53ab42dd29877b6336d235d8d8cd7c0de02598253e7c3181'}, {'id': '0053_merchant_catalog_task_read_authority', 'checksum': '40982e59af315c6c28ece166ce1fa4d4d0c65aeabfd05557ca92a9d58f4bf9fa'}, {'id': '0054_merchant_inventory_read_pagination', 'checksum': 'ecbdb341862cbef3dd562a331ea89022404aa8404541e64c0ea91db076ca2b42'}, {'id': '0055_order_operations_read_pagination', 'checksum': '37fc4d95026bef4661c75041086565356e9ac55100208b9d3396fd10f528e271'}, {'id': '0056_order_operations_mutation_receipts', 'checksum': 'af7cec42a743c916dbff624b9412bf8b160625639e90769afd78865556b9e0f6'}, {'id': '0057_notification_read_write_authority', 'checksum': '8e96334b4e4cbf2f93f90be2b677b59e2c112685feff884e06708182b6f033d5'}, {'id': '0058_notification_outbox_delivery_authority', 'checksum': '61aff1b709c33cfab4ea97e9996877b0a1c310d43a82975522da4bab6a21897f'}, {'id': '0059_owned_collections_authority', 'checksum': 'ef4984a994881da090e83b932274faa6ec86b44ef1e792a597726b0060a0bfca'}, {'id': '0060_checkout_collections_authority', 'checksum': '4d7351d05a90a3266d3ff9496bc6a975a847e7821368f3e2b057b900fcf0c0c5'}, {'id': '0061_after_sales_idempotency_authority', 'checksum': '55cdb6342f143c2592bc87e93e20992e502a11589ef35ec4727b0a27f17b4825'}, {'id': '0062_after_sale_message_read_authority', 'checksum': '1c76388600ed4f07f1c354d3c148a5ef763ecbcc4101e220095161a9759d5f52'}, {'id': '0063_ai_display_admission_authority', 'checksum': '5d98d2ad0387310938deeb225738bdb01ebb2b61988758a262dfcbedab01d673'}, {'id': '0064_ai_design_generation_authority', 'checksum': '5269621a316db62863f76835acfbb56851dbe35963d6bc0f55bece73b0b761f9'}, {'id': '0065_ai_design_retry_authority', 'checksum': 'd200c3cf0af0cbb9cf8f510d15217b428eb05475161325ec41aaef2a7e006517'}, {'id': '0066_ai_design_apply_authority', 'checksum': '3142551ecb319f9fa583a7eb3e1fcb7bccecc7e93b449c5392a1e44de13083c9'}, {'id': '0067_ai_design_cancel_authority', 'checksum': '6057ccefd5a3af28f3c71a354e929db6185ddabc138057ef1a002f4dcd916b44'}, {'id': '0068_ai_design_reset_authority', 'checksum': 'e74a8bb9c48a06af6c3209707d5e722ff712def319fc962056664057fb16eafd'}, {'id': '0069_ai_design_intent_authority', 'checksum': '680a952eadc6934ac7ef767f2fa3a99a1449c9389c71900120650a058d8fcbf6'}, {'id': '0070_ai_design_strategies_authority', 'checksum': 'c4414feae4415a77ae88b06c685ee4a6b8572806147434a873b2a1688c1e8251'}, {'id': '0071_ai_design_session_create_authority', 'checksum': '0c91ef009fa5c1b7723805e4f9049e9018dba5d997d22451d09d9b826b58f960'}, {'id': '0072_ai_template_usage_authority', 'checksum': 'c042b0e36b93dec0691c124a6b8b94d30fda71d024ac80d14b494b7c1f29a9f4'}, {'id': '0073_ai_display_cancel_authority', 'checksum': 'ce011745554a8e2c4d5e8945276cc58b9028e3ba5807bc76e30d10c0f62b2279'}, {'id': '0074_ai_generation_cancel_authority', 'checksum': '6b90e430cd903dc7642348574963568a8f0fe1351f823e7d094765f0698cb398'}, {'id': '0075_ai_manual_task_operation_authority', 'checksum': 'f61e3a6ea5e7492314b76352c21e02f045de7f312c8174a489a75054565ad3a3'}, {'id': '0076_ai_manual_task_read_pagination', 'checksum': '26bd6133655f81f0f617405dd743019bb607c5cadbb88f67134546791ec4d97a'}, {'id': '0077_ai_manual_task_event_read_pagination', 'checksum': 'c2bf42d532dfe863ff7b7782b5f2c97392d4580d9ac4604f14b8a3953dc9b043'}, {'id': '0078_ai_generation_operations_read_pagination', 'checksum': 'e1eda5fe0ba0f2b656c345099772921609174638a5a47ca5027de57bf36c5990'}, {'id': '0079_ai_generation_evidence_read_authority', 'checksum': 'e8e13e7e0de5ff9b064cbf755094a29ea80ea80eef75caaa170277afa8de3b2c'}, {'id': '0080_ai_generation_lease_fencing', 'checksum': '8fa17a66e53e04f93248ba031ff9eb7fabc07b4929fd0bac8448e37d8ef92c4f'}, {'id': '0081_ai_guide_command_authority', 'checksum': 'c39558661a9a143a48e5428158f2580b10d8f86adb2b91f9d4c63bd2b09c70f9'}, {'id': '0082_ai_guide_operation_authority', 'checksum': '01ceed06a53edb4ee4efac1f9f7e7cde5d2f3749fad9de1a473cbe9af12058c1'}, {'id': '0083_ai_guide_incident_task_authority', 'checksum': 'de3f7be4be119396ee5f026c29c1bd1f0a4281dfb782dfcef5390efd7105a858'}, {'id': '0084_ai_manual_task_type_pagination', 'checksum': '9de5e9f05714ae3839a7c415e5e389d98e06b3af4c7ceea114802039877099b6'}, {'id': '0085_ai_manual_task_operations_sla', 'checksum': '147a2b30b8fd08ef76a131dd6935e7de6df5cc7d4df9f209558092f6c3b909ee'}, {'id': '0086_ai_manual_task_source_authority', 'checksum': '9c542b7997319cc56c790757587113afefa0ef535486aa0e28991951c7659de1'}, {'id': '0087_ai_generation_failure_attempt_authority', 'checksum': '8aa0b37b0f71f657a41607dfb57fc26c8d5ab1df34de6b172a57eb9928ec4a5f'}, {'id': '0088_ai_display_session_create_receipt_authority', 'checksum': 'f73c9529f6f8298142129b87dac5427a8ce1dac3a0c05d13a1bc8b1a679ebf94'}, {'id': '0089_ai_display_angle_admission_receipt_authority', 'checksum': '581bd40a229ae9564fe8391346de5cf46efc1a9f9e1450886c5fd80282449a8c'}, {'id': '0090_ai_template_usage_event_result_authority', 'checksum': '4d596051d8bbcea617855ea220018e3ea3cb8222d563e262822e77894dbe4d75'}, {'id': '0091_ai_manual_task_operation_receipt_authority', 'checksum': 'bdba5c6c8bd4e4277fd2ef72352b5d1919824d6e60c5d842f0df52ead135ef81'}, {'id': '0092_ai_generation_failure_reason_authority', 'checksum': 'ca8e5d89a5480f756b0f78eabcc213765333ca519541c0cf20a69ac48b99fb7a'}, {'id': '0093_ai_generation_job_state_authority', 'checksum': '087d3052f8048b89d7b196df283e404d7071be2924a12486c9902740eb19cf17'}, {'id': '0094_creative_agent_submission_candidate', 'checksum': 'd4fc1b7cb49503a2478a2bc3da86e66d7ca5e00142068045e69fd07e309b5c77'}, {'id': '0095_creative_agent_observation_candidate', 'checksum': '791a77e96881e36ab61279f3898bc1efe91a7065721dd4625c18c76ff1fd2d90'}, {'id': '0096_ai_private_result_candidate', 'checksum': '5047bea3c4d3fda3539bf3b915e4eb79f3d1b105fd808c43b18ee5b2c0e34b4f'}, {'id': '0097_ai_private_publication_candidate', 'checksum': 'a53b28fb315672758a6ded789389ad5dc53ccdec088583ee2ea44dba163942b1'}, {'id': '0098_creative_agent_private_result_candidate', 'checksum': '3e80d84a930df630547a4a927a5ba8265591815cfdf30add84b1c1be53659076'}, {'id': '0099_ai_private_cleanup_candidate', 'checksum': 'b03e2ff9e602ce25c91f01e2c2006da6e2b6ccaf0faa62a13c72d4fdfedac26b'}, {'id': '0100_ai_private_recovery_candidate', 'checksum': '87fa890341fecbd600388106aba4b204365c64d5437ebe7b7983f002b2a5af28'}, {'id': '0101_ai_private_operations_candidate', 'checksum': '17c40057016bc594e709fa7d186568fcc62bde46b285aa45bb932587b24a4386'}, {'id': '0102_ai_private_storage_identity_candidate', 'checksum': 'aa6db39a8313a66c744a47ac32e6aa59b96470f63a0e2a1adb518df586efff53'}, {'id': '0103_confirmed_design_candidate', 'checksum': 'b465bcaa41b2144f0cc351a5c1c44033ba82de68465c28feca0f2ad3be09e09d'}, {'id': '0104_display_agent_submission_candidate', 'checksum': '922757940bfa5ca7912c8f0f0fb25e3d2e4bffea3fb88dfe20350125402ea4bf'}, {'id': '0105_display_agent_result_candidate', 'checksum': 'e12addac0cac305f612ae5711c580250e0d451fc54df266587691c765dd4a7e8'}, {'id': '0106_display_agent_cleanup_candidate', 'checksum': '6d35423d15e8f9defe2f88015d71af30380d0870685388a2fade7cdca321d57e'}, {'id': '0107_display_agent_review_candidate', 'checksum': 'a6193a3b57d5b22381ff314c7541999cd803e8f3baea5d3e5a177772713c62b7'}, {'id': '0108_agent_app_task_candidate', 'checksum': '369727e59cb8b6329931f65eff8446bf034723d74af7e4ee272dccdc4bf2ca48'}, {'id': '0109_agent_app_termination_candidate', 'checksum': '58c62fb111a282ef5666be215b1b4fe00ecccf18ff5019438635e249dbb9ff13'}, {'id': '0110_agent_app_failure_candidate', 'checksum': 'b19e3fd9f9b264d8d852bdf4a4b9ff84687e6f21e31609078639280140ba5846'}, {'id': '0111_agent_app_media_candidate', 'checksum': '8be1741d42472c9ced19db2e260874e23d1e6af1566d2869ae0cc12b9d09d7e9'}, {'id': '0112_agent_safety_review_candidate', 'checksum': '5e4a2a42a798d391c0b22009cf8a67bfbf2c89e44ba964ebfeef27acdbb29b04'}, {'id': '0113_agent_company_asset_candidate', 'checksum': '81cc9cc4f3a7913a412eb5330f8587ccebdd0aca03f0023740efbb12fbb62bb7'}, {'id': '0114_agent_app_history_candidate', 'checksum': '3b8541944d40596fe828ab4480722364a8b77d4f0266a9a68e3b54d4697430ef'}, {'id': '0115_agent_app_draft_candidate', 'checksum': '41169620c1425a2fb78a27493ee37128697f5f988473047f957e7d58446cc8c7'}, {'id': '0116_oss_private_storage_candidate', 'checksum': 'e2ea94d1fd77a8ebc57735130489753430710b395811061185b984e773780d55'}, {'id': '0117_designer_session_candidate', 'checksum': '7c24954e19cb35d39aff05e7ec1d42bb1281eb51efd92a7c6a2dbd769dc652ba'}, {'id': '0118_personal_try_on_media_candidate', 'checksum': 'd3871e7e8534a7cc23a406a72e0847558dcc54f17c1381a642e56277bb6e587b'}, {'id': '0119_display_try_on_candidate', 'checksum': 'd4f10acf486143c945cfbe1f93801ae29b7701347a30501d8e8a5f9ea8b49c54'}, {'id': '0120_agent_held_adjudication_candidate', 'checksum': 'e889ba0080db55b99f93fe2897f171ebb055f36812c778b701c6bc8d3db1a165'}, {'id': '0121_display_try_on_v2_candidate', 'checksum': '0ef1bfec4372ee16f308af4eb480183c8d660fdfd110e404b2971577e95949ee'}, {'id': '0122_platform_supervision', 'checksum': 'a471f60dadb0d67818a923fb81b05680b8bd813e29ea9243b523d5874515365e'}, {'id': '0123_management_account_domains', 'checksum': '0f1c3aed65f8efec0974d85cd14800a0f2a6d5529e903a47d4971a3cbe0f5fe4'}, {'id': '0135_designer_purchase_versions', 'checksum': 'c21fb2d466c46d54eb24331bc5cbba18dd2ce56ff0157e0fdbaa025035dafb68'}, {'id': '0136_designer_delivery_jobs', 'checksum': '7a853d58bc157bb0107de1f240e6b481fdae2d72c923a4620ac54618355a73b3'}, {'id': '0137_designer_order_deliveries', 'checksum': '684b030c23da2cd6edccb2d780005082d1013b41bc274ca2b2fbb9b96d5df163'}, {'id': '0138_designer_order_intents', 'checksum': '0f43c498b439fee35079d283917a7145d5807d40ab968afeee8160fa71c316f1'}], 'ledgerSha256': 'ad3d22ef4b70638b9b8ee169c0ad81e13e1f412d63e2d66070ffd61cceba37b6', 'catalogs': {'recommendation': {'sql': "SELECT json_build_object('tables',coalesce(json_agg(t ORDER BY name),'[]')) FROM (\n SELECT c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls,pg_get_userbyid(c.relowner) owner,\n (SELECT json_agg(json_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)\n  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) columns,\n (SELECT json_agg(json_build_array(k.conname,k.contype,pg_get_constraintdef(k.oid),k.convalidated) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid) constraints,\n (SELECT json_agg(json_build_array(ic.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ic.relname) FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid WHERE i.indrelid=c.oid) indexes,\n (SELECT json_agg(json_build_array(a.grantee=0,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable) ORDER BY a.grantee,a.privilege_type) FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a) grants,\n (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid) policies\n FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals')\n) t;\n", 'expected': {'tables': [{'columns': [['user_id', 'uuid', True, None], ['creation_id', 'uuid', True, None], ['created_at', 'timestamp with time zone', True, 'now()']], 'constraints': [['content_recommendation_dismissals_creation_id_fkey', 'f', 'FOREIGN KEY (creation_id) REFERENCES creation_projects(id) ON DELETE CASCADE', True], ['content_recommendation_dismissals_pkey', 'p', 'PRIMARY KEY (user_id, creation_id)', True], ['content_recommendation_dismissals_user_id_fkey', 'f', 'FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE', True]], 'force_rls': False, 'grants': [[False, 'postgres', 'DELETE', False], [False, 'postgres', 'INSERT', False], [False, 'postgres', 'REFERENCES', False], [False, 'postgres', 'SELECT', False], [False, 'postgres', 'TRIGGER', False], [False, 'postgres', 'TRUNCATE', False], [False, 'postgres', 'UPDATE', False]], 'indexes': [['content_recommendation_dismissals_pkey', 'CREATE UNIQUE INDEX content_recommendation_dismissals_pkey ON public.content_recommendation_dismissals USING btree (user_id, creation_id)', True, True]], 'kind': 'r', 'name': 'content_recommendation_dismissals', 'owner': 'postgres', 'policies': 0, 'rls': True}, {'columns': [['session_id', 'uuid', True, None], ['creation_id', 'uuid', True, None], ['publication_version', 'bigint', True, None], ['position', 'integer', True, None], ['served_at', 'timestamp with time zone', False, None], ['watch_ms', 'integer', True, '0'], ['product_opened', 'boolean', True, 'false']], 'constraints': [['content_recommendation_items_creation_id_fkey', 'f', 'FOREIGN KEY (creation_id) REFERENCES creation_projects(id) ON DELETE CASCADE', True], ['content_recommendation_items_pkey', 'p', 'PRIMARY KEY (session_id, creation_id)', True], ['content_recommendation_items_position_check', 'c', 'CHECK ((("position" >= 1) AND ("position" <= 100)))', True], ['content_recommendation_items_session_id_fkey', 'f', 'FOREIGN KEY (session_id) REFERENCES content_recommendation_sessions(id) ON DELETE CASCADE', True], ['content_recommendation_items_session_id_position_key', 'u', 'UNIQUE (session_id, "position")', True], ['content_recommendation_items_watch_ms_check', 'c', 'CHECK (((watch_ms >= 0) AND (watch_ms <= 120000)))', True]], 'force_rls': False, 'grants': [[False, 'postgres', 'DELETE', False], [False, 'postgres', 'INSERT', False], [False, 'postgres', 'REFERENCES', False], [False, 'postgres', 'SELECT', False], [False, 'postgres', 'TRIGGER', False], [False, 'postgres', 'TRUNCATE', False], [False, 'postgres', 'UPDATE', False]], 'indexes': [['content_recommendation_items_content', 'CREATE INDEX content_recommendation_items_content ON public.content_recommendation_items USING btree (creation_id, session_id)', True, True], ['content_recommendation_items_pkey', 'CREATE UNIQUE INDEX content_recommendation_items_pkey ON public.content_recommendation_items USING btree (session_id, creation_id)', True, True], ['content_recommendation_items_session_id_position_key', 'CREATE UNIQUE INDEX content_recommendation_items_session_id_position_key ON public.content_recommendation_items USING btree (session_id, "position")', True, True]], 'kind': 'r', 'name': 'content_recommendation_items', 'owner': 'postgres', 'policies': 0, 'rls': True}, {'columns': [['id', 'uuid', True, None], ['viewer_id', 'uuid', False, None], ['personalized', 'boolean', True, None], ['analytics', 'boolean', True, None], ['preference_version', 'bigint', True, None], ['created_at', 'timestamp with time zone', True, 'now()'], ['expires_at', 'timestamp with time zone', True, "(now() + '00:30:00'::interval)"]], 'constraints': [['content_recommendation_sessions_pkey', 'p', 'PRIMARY KEY (id)', True], ['content_recommendation_sessions_viewer_id_fkey', 'f', 'FOREIGN KEY (viewer_id) REFERENCES profiles(id) ON DELETE CASCADE', True]], 'force_rls': False, 'grants': [[False, 'postgres', 'DELETE', False], [False, 'postgres', 'INSERT', False], [False, 'postgres', 'REFERENCES', False], [False, 'postgres', 'SELECT', False], [False, 'postgres', 'TRIGGER', False], [False, 'postgres', 'TRUNCATE', False], [False, 'postgres', 'UPDATE', False]], 'indexes': [['content_recommendation_sessions_expiry', 'CREATE INDEX content_recommendation_sessions_expiry ON public.content_recommendation_sessions USING btree (created_at)', True, True], ['content_recommendation_sessions_owner', 'CREATE INDEX content_recommendation_sessions_owner ON public.content_recommendation_sessions USING btree (viewer_id, created_at DESC)', True, True], ['content_recommendation_sessions_pkey', 'CREATE UNIQUE INDEX content_recommendation_sessions_pkey ON public.content_recommendation_sessions USING btree (id)', True, True]], 'kind': 'r', 'name': 'content_recommendation_sessions', 'owner': 'postgres', 'policies': 0, 'rls': True}]}, 'sqlSha256': 'e884a71d95f25f7a690e06f1f73b8681c00e36285c8bcae750a6496c678614dd', 'catalogSha256': 'c9296b027f8e9c689ec633933eb9f3afd5178f16c4f034f7da32a8829a0a3bf3'}, 'viewingHistory': {'sql': "SELECT json_build_object('tables',coalesce(json_agg(t ORDER BY name),'[]')) FROM (\n SELECT c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls,pg_get_userbyid(c.relowner) owner,\n (SELECT json_agg(json_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)\n  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) columns,\n (SELECT json_agg(json_build_array(k.conname,k.contype,pg_get_constraintdef(k.oid),k.convalidated) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid) constraints,\n (SELECT json_agg(json_build_array(ic.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready) ORDER BY ic.relname) FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid WHERE i.indrelid=c.oid) indexes,\n (SELECT json_agg(json_build_array(a.grantee=0,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable) ORDER BY a.grantee,a.privilege_type) FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a) grants,\n (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid) policies\n FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN('viewing_history')\n) t;\n", 'expected': {'tables': [{'name': 'viewing_history', 'kind': 'r', 'rls': True, 'force_rls': False, 'owner': 'postgres', 'columns': [['user_id', 'uuid', True, None], ['resource_type', 'text', True, None], ['resource_id', 'uuid', True, None], ['viewed_at', 'timestamp with time zone', True, 'now()']], 'constraints': [['viewing_history_pkey', 'p', 'PRIMARY KEY (user_id, resource_type, resource_id)', True], ['viewing_history_resource_type_check', 'c', "CHECK ((resource_type = ANY (ARRAY['product'::text, 'content'::text])))", True], ['viewing_history_user_id_fkey', 'f', 'FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE', True]], 'indexes': [['viewing_history_expiry', 'CREATE INDEX viewing_history_expiry ON public.viewing_history USING btree (viewed_at)', True, True], ['viewing_history_pkey', 'CREATE UNIQUE INDEX viewing_history_pkey ON public.viewing_history USING btree (user_id, resource_type, resource_id)', True, True], ['viewing_history_recent', 'CREATE INDEX viewing_history_recent ON public.viewing_history USING btree (user_id, viewed_at DESC, resource_type DESC, resource_id DESC)', True, True]], 'grants': [[False, 'postgres', 'DELETE', False], [False, 'postgres', 'INSERT', False], [False, 'postgres', 'REFERENCES', False], [False, 'postgres', 'SELECT', False], [False, 'postgres', 'TRIGGER', False], [False, 'postgres', 'TRUNCATE', False], [False, 'postgres', 'UPDATE', False]], 'policies': 0}]}, 'sqlSha256': '7deae2b44e6c7309032d605cc4b868b51da86b6067ada0d20d01314286da60c7', 'catalogSha256': 'c3f8f6e96acdc2513f8b9c7951ef89a996925bda300e0c6eeec18eef6dc2fdca'}}, 'activitySql': "SELECT json_build_object(\n  'jobs', (\n    SELECT count(*) FROM public.ai_generation_jobs\n    WHERE status IN ('queued', 'processing', 'cancel_requested')\n  ),\n  'agent', (\n    SELECT count(*) FROM public.agent_runtime_tasks\n    WHERE status IN ('queued', 'running')\n  ),\n  'text', (\n    SELECT count(*) FROM public.ai_designer_turns\n    WHERE state IN ('queued', 'running')\n  ),\n  'personal', (\n    SELECT count(*) FROM public.ai_personal_try_on_media\n    WHERE state IN ('reviewing', 'publishing')\n  ),\n  'pendingPayments', (\n    SELECT count(*) FROM public.payments WHERE status = 'pending'\n  ),\n  'queries', (\n    SELECT count(*) FROM public.payment_query_jobs\n    WHERE status IN ('scheduled', 'leased', 'retry_wait', 'processing', 'running')\n  ),\n  'refunds', (\n    SELECT count(*) FROM public.payment_refunds WHERE status IN ('pending', 'processing')\n  ),\n  'refundCommands', (\n    SELECT count(*) FROM public.payment_refund_commands\n    WHERE status IN ('pending', 'scheduled', 'leased', 'retry_wait', 'processing')\n  ),\n  'creativeCompletedWithoutConfirmedSource', (\n    SELECT count(*) FROM public.ai_agent_app_tasks a\n    JOIN public.ai_generation_jobs j ON j.id = a.generation_id\n    WHERE a.agent = 'creative' AND j.status = 'completed'\n      AND NOT EXISTS (\n        SELECT 1 FROM public.ai_confirmed_design_sources s WHERE s.generation_id = j.id\n      )\n  ),\n  'creativeDeliveryEligibleAnyScope', (\n    SELECT count(*) FROM public.ai_agent_app_tasks a\n    JOIN public.ai_generation_jobs j ON j.id = a.generation_id\n    JOIN public.profiles p ON p.id = a.user_id AND p.account_status = 'active'\n    WHERE a.agent = 'creative' AND j.status = 'completed'\n      AND a.next_check_at <= current_timestamp\n      AND (a.reason IS NULL OR a.reason NOT IN (\n        'AI_AGENT_UPSTREAM_FAILED',\n        'AI_AGENT_INPUT_REVIEW_REQUIRED',\n        'AI_AGENT_CONTENT_REVIEW_REQUIRED'\n      ))\n      AND NOT EXISTS (\n        SELECT 1 FROM public.ai_confirmed_design_sources s WHERE s.generation_id = j.id\n      )\n      AND NOT EXISTS (\n        SELECT 1 FROM public.ai_display_result_reviews r WHERE r.generation_id = j.id\n      )\n      AND NOT EXISTS (\n        SELECT 1 FROM public.ai_agent_app_failures f WHERE f.generation_id = j.id\n      )\n      AND NOT EXISTS (\n        SELECT 1 FROM public.ai_private_results r\n        WHERE r.generation_id = j.id\n          AND (r.state = 'revoked' OR r.expires_at <= current_timestamp)\n      )\n  ),\n  'designerOutcomeUnknown', (\n    SELECT count(*) FROM public.ai_designer_turns WHERE state = 'outcome_unknown'\n  ),\n  'designerGenerationIntentsPending', (\n    SELECT count(*) FROM designer_generation.intents WHERE state = 'pending'\n  ),\n  'creativeSubmissionsPrepared', (\n    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'prepared'\n  ),\n  'creativeSubmissionsDispatching', (\n    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'dispatching'\n  ),\n  'creativeSubmissionsOutcomeUnknown', (\n    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'outcome_unknown'\n  ),\n  'displaySubmissionsPrepared', (\n    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'prepared'\n  ),\n  'displaySubmissionsDispatching', (\n    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'dispatching'\n  ),\n  'displaySubmissionsOutcomeUnknown', (\n    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'outcome_unknown'\n  ),\n  'purchaseIntentsPrepared', (\n    SELECT count(*) FROM public.designer_order_intents WHERE state = 'prepared'\n  ),\n  'generationJobsUnknownState', (\n    SELECT count(*) FROM public.ai_generation_jobs\n    WHERE status IS NULL OR status NOT IN (\n      'queued', 'processing', 'completed', 'failed', 'cancel_requested', 'cancelled'\n    )\n  ),\n  'engineTasksUnknownState', (\n    SELECT count(*) FROM public.agent_runtime_tasks\n    WHERE status IS NULL OR status NOT IN ('queued', 'running', 'completed', 'failed')\n  ),\n  'designerTurnsUnknownState', (\n    SELECT count(*) FROM public.ai_designer_turns\n    WHERE state IS NULL OR state NOT IN (\n      'queued', 'running', 'completed', 'failed', 'outcome_unknown'\n    )\n  ),\n  'designerGenerationIntentsUnknownState', (\n    SELECT count(*) FROM designer_generation.intents\n    WHERE state IS NULL OR state NOT IN ('pending', 'admitted', 'rejected', 'needs_clarification')\n  ),\n  'creativeSubmissionsUnknownState', (\n    SELECT count(*) FROM public.ai_agent_submissions\n    WHERE state IS NULL OR state NOT IN ('prepared', 'dispatching', 'outcome_unknown', 'bound')\n  ),\n  'displaySubmissionsUnknownState', (\n    SELECT count(*) FROM public.ai_display_agent_submissions\n    WHERE state IS NULL OR state NOT IN ('prepared', 'dispatching', 'outcome_unknown', 'bound')\n  ),\n  'purchaseIntentsUnknownState', (\n    SELECT count(*) FROM public.designer_order_intents\n    WHERE state IS NULL OR state NOT IN ('prepared', 'resolved', 'expired')\n  )\n);\n", 'activityKeys': ['jobs', 'agent', 'text', 'personal', 'pendingPayments', 'queries', 'refunds', 'refundCommands', 'creativeCompletedWithoutConfirmedSource', 'creativeDeliveryEligibleAnyScope', 'designerOutcomeUnknown', 'designerGenerationIntentsPending', 'creativeSubmissionsPrepared', 'creativeSubmissionsDispatching', 'creativeSubmissionsOutcomeUnknown', 'displaySubmissionsPrepared', 'displaySubmissionsDispatching', 'displaySubmissionsOutcomeUnknown', 'purchaseIntentsPrepared', 'generationJobsUnknownState', 'engineTasksUnknownState', 'designerTurnsUnknownState', 'designerGenerationIntentsUnknownState', 'creativeSubmissionsUnknownState', 'displaySubmissionsUnknownState', 'purchaseIntentsUnknownState'], 'activitySqlSha256': '20e5b7906f9d8b9704b7cf4343427b618754414bc05b5b470a46b71df815c95e', 'sourcePins': {'ido-ai-engine/backend/app/schemas/tasks.py': {'bytes': 2180, 'sha256': '4e58467f9d2c8a3034336c2e3e56436aa9648c487244089de72c26ab3907aa1b'}, 'ops/creation-review10-release-20261020/viewing-history-catalog.json': {'bytes': 2512, 'sha256': 'f5705b76a3f019fe6e434596aed113a31bfedef47380d8e2c0290f96e89bc0bf'}, 'ops/creation-review10-release-20261020/viewing-history-catalog.sql': {'bytes': 1338, 'sha256': '7deae2b44e6c7309032d605cc4b868b51da86b6067ada0d20d01314286da60c7'}, 'ops/feed-recommendations/catalog.sql': {'bytes': 1421, 'sha256': 'e884a71d95f25f7a690e06f1f73b8681c00e36285c8bcae750a6496c678614dd'}, 'ops/feed-recommendations/schema-catalog.json': {'bytes': 8329, 'sha256': '01c25e52a0c8fe6ce60757bfd9cbe3d7cbd470f83491762356446434aae55b0c'}, 'ops/mobile-candidate/session-review-database.py': {'bytes': 5800, 'sha256': '96d59151cb7cb253f1c4d500dee44878ea3f3db7a4a8abd5579245f49b002259'}, 'server/api/routes/ai-private-operations-candidate-routes.ts': {'bytes': 3330, 'sha256': '791f713c065b838bffb7fd6f094f3497e2308407bd5ae79fcbaf11dff34c5957'}, 'server/candidates/agent-app-migrations.ts': {'bytes': 6275, 'sha256': 'c3836d750029c90deca1977dbd2e74608813c3c504e8f81ecd527ee8cb52745d'}, 'server/candidates/agent-app-runtime.ts': {'bytes': 21086, 'sha256': 'e5e6e3d87e966bece8e088a8577b7cd12a83fdbcb87f5e3c3a6f502e050e624f'}, 'server/candidates/designer-delivery-jobs-migrations.ts': {'bytes': 1496, 'sha256': '634a78663fea288d304edec4de05915ca9966a870df25ce8cafb6f4d2ef0ef1c'}, 'server/candidates/designer-order-deliveries-migrations.ts': {'bytes': 1508, 'sha256': '09e9d2a21029a0861370450ede68772273626ceef7423bc0a1765fb226280a04'}, 'server/candidates/designer-order-intents-migrations.ts': {'bytes': 1334, 'sha256': '5d8d31439c4bd898784630a93d35abf2c50179a93c3458aec8a0c2d701b09595'}, 'server/candidates/designer-purchase-version-migrations.ts': {'bytes': 1806, 'sha256': '2cf9a2f09555e9a37c1865be20ebb75834f907b3755e1475e13da52d3e6f7115'}, 'server/candidates/private-operations-runtime.ts': {'bytes': 5013, 'sha256': '0734a9da889d3c94cabd646e68c02ccf033c9f112864f6e8efd015aee423ac79'}, 'server/context/account.ts': {'bytes': 8747, 'sha256': '3af77918903d4e5929d99adc9b35819377c3be8f0feabfdf523c1a3c25f0685e'}, 'server/context/agent-app-task.ts': {'bytes': 7517, 'sha256': '16b66f4a60a7307838ae0c1189097e832a0edb1fd31de3529c294d84342c7a03'}, 'server/context/ai-generation-safety-text.ts': {'bytes': 12805, 'sha256': '394424f6370938746cbd8307d26f2c637d715a83f4e9293c92be10e5839b3ebd'}, 'server/context/ai-generation.ts': {'bytes': 44358, 'sha256': '20c6d53819b1ea0129985986f4ba5bf7bda55e608cec415b5cbdf551852d3f7e'}, 'server/context/ai-guide.ts': {'bytes': 9233, 'sha256': 'af3accc51900170f60ec095b3f8e9bcc491b799db1586128e43422e904f4cec7'}, 'server/context/ai-private-cleanup.ts': {'bytes': 1755, 'sha256': '16cc7e5e3a4fbdb967a42abc41f8517c681baa964e6bd017c94218d54bba276a'}, 'server/context/ai-private-operations.ts': {'bytes': 2874, 'sha256': 'c9adc145ab9902c62ea707f3b284dd0134e03697bff93cf92c7d358e7af1986a'}, 'server/context/ai-private-result.ts': {'bytes': 3496, 'sha256': '5ae4ebe91156b2858feaaea3b74232b6a0cf2433adf5d21465dca7247950fd21'}, 'server/context/ai-private-storage-identity.ts': {'bytes': 2560, 'sha256': 'b3d341a1bc023d2dcee687375b000bd8a5399d7f065c2b6fb467b9fb895d9582'}, 'server/context/creative-agent-design.ts': {'bytes': 2693, 'sha256': '4645adc1492fd9bf9a56f8716c90dbeae6ceb3c6cea9cb955cf492f1f2cc0b0d'}, 'server/context/creative-agent-submission.ts': {'bytes': 6681, 'sha256': 'd58d059d1e227d18cc34e0778b1172da114301565a819386fd53ff2892072f63'}, 'server/context/creative-agent-task.ts': {'bytes': 5834, 'sha256': '5d3619e62f46c7277a402834c51d2a70282264b262f5ccc2ad771ceadc8c40b5'}, 'server/context/design-styles.ts': {'bytes': 9581, 'sha256': 'e330f0ec29df4515e1f0cc3e7017689ab22812e3ad349b5fcebf1413bfcb3fe1'}, 'server/context/design-text.ts': {'bytes': 4363, 'sha256': '7615e4f75b6e4f970f0bc2865071e1f32e100d862a59ace3e309e02186c76ae3'}, 'server/context/design-zones.ts': {'bytes': 22648, 'sha256': '4cd0f8383f929ed7888a974a7953c6e7f9474ab41659768daeeb98c0e4c387b9'}, 'server/context/display-agent-command.ts': {'bytes': 7535, 'sha256': '688a7aa97a15b91ea44762a13222db3476ab682d6c10dbf40825ab22a5fe6e4f'}, 'server/context/display-agent-submission.ts': {'bytes': 9126, 'sha256': 'da45683c1b458da6b0e666661ff2e160224103ae6cfae7af9c284b867a7fc0f5'}, 'server/context/display-try-on.ts': {'bytes': 7916, 'sha256': '2e559cce62cf116a951ca25802bc11ec60404c7b1778324f396bcc34f34159af'}, 'server/context/manufacturing-constraints.ts': {'bytes': 12590, 'sha256': '45303cd174762ecb2df2d83fb2be7f9487b53196d26caf6f58fc05e0edf5cc47'}, 'server/context/public-catalog.ts': {'bytes': 21158, 'sha256': 'b27eb36b9cdac9903c0393bf7561c6ab90d31c83a2b42d243c23398c8d10ae4b'}, 'server/core/database.ts': {'bytes': 772, 'sha256': '7dfcba8c3716955197e92e7f2a5571ee3681c6e4dee969eb63c23fd4ba4d03aa'}, 'server/orchestration/ai-private-operations-service.ts': {'bytes': 1516, 'sha256': '942fa840030127025a1d41a2381f4078bf2d0847f5131b5f9f0c01630467fb0c'}, 'server/storage/postgres/agent-app-draft-candidate.ts': {'bytes': 996, 'sha256': 'cdbe7619c6395afe79e5f140c6d0d0d879c0b8e0cff7e89b1eed6569f9958cec'}, 'server/storage/postgres/agent-app-failure-candidate.ts': {'bytes': 14478, 'sha256': 'a3b36455e94d06ca254274093a2ad7d1e255b9518985957ff43da7e232c17086'}, 'server/storage/postgres/agent-app-history-candidate.ts': {'bytes': 748, 'sha256': '726f6b0f2f95bb255fddd3b0bd574084ee73702c69a1d784f954f11bbf7f2076'}, 'server/storage/postgres/agent-app-media-candidate.ts': {'bytes': 2913, 'sha256': '679523d9b97b23d74155482b54cffbfa00a9867f8c52b8c48fc21781585c12c2'}, 'server/storage/postgres/agent-app-task-candidate.ts': {'bytes': 7000, 'sha256': '38504ccd634bee1b291cb1be935354df57a766102d81f11e5d31f891fd3f9dc9'}, 'server/storage/postgres/agent-app-task-repository.ts': {'bytes': 21827, 'sha256': '8b25ce1da087d4b060016f4f02ac3dc52f5ef2bd149ff65f992e2c84a562a357'}, 'server/storage/postgres/agent-app-termination-candidate.ts': {'bytes': 16221, 'sha256': 'ed37b2d5f8e05955a396647207f8280d25dda25a17d5f766f5d8ee0b1ef7babc'}, 'server/storage/postgres/agent-company-asset-candidate.ts': {'bytes': 5671, 'sha256': '70aaea50f493497f7bff198a0b627acdd6607b0d7532fbe118bd03ba0c909704'}, 'server/storage/postgres/agent-held-adjudication-candidate.ts': {'bytes': 647, 'sha256': '9a154fc9c7cc7e85c690f60e3b04d3bda4bb9f799f339bfd284bf8e4dea464cd'}, 'server/storage/postgres/agent-held-adjudication.sql': {'bytes': 15865, 'sha256': 'e889ba0080db55b99f93fe2897f171ebb055f36812c778b701c6bc8d3db1a165'}, 'server/storage/postgres/agent-safety-review-candidate.ts': {'bytes': 2700, 'sha256': 'b124b6cadbe774a47d37a3ee8b3ff81b6de2a4d468e503d1d8e0ea67ac2f095a'}, 'server/storage/postgres/ai-private-cleanup-candidate.ts': {'bytes': 4341, 'sha256': '1d75f686934058b36b48a94bfbd6b58f8092445ae6ba25d21720db8fe20431d2'}, 'server/storage/postgres/ai-private-cleanup-repository.ts': {'bytes': 8635, 'sha256': '8d979a2bfb71182fd85e3daf32ac9c8be751268541eb15bc5f9d896b131e8580'}, 'server/storage/postgres/ai-private-operations-candidate.ts': {'bytes': 4412, 'sha256': 'e90421436483d88c3e30cb5ff39506e72ef2d76afc3d629614dde7cc066c7210'}, 'server/storage/postgres/ai-private-operations-repository.ts': {'bytes': 5435, 'sha256': '5f36e5d79cbb1f483189f5fab960e45568a7485fce3b4800320c7924f8aecba0'}, 'server/storage/postgres/ai-private-publication-candidate.ts': {'bytes': 2121, 'sha256': 'f8194fc5c2571acab0c50dc8fd4b80d4f632f0f4d6727159baf3909a737188a1'}, 'server/storage/postgres/ai-private-recovery-candidate.ts': {'bytes': 3713, 'sha256': '5c55b8d9d035b0c698f1d386fe45080b13e4e128a025394878f75cdade4e611c'}, 'server/storage/postgres/ai-private-result-candidate.ts': {'bytes': 3139, 'sha256': '68ddb5e63b31ce576c27c75f00d275d8ffb4c1d60db14b77552f51fd7a28f71e'}, 'server/storage/postgres/ai-private-storage-identity-candidate.ts': {'bytes': 2639, 'sha256': '2780cee3d2ec1b00331b5ea7d8f2f6e2b9b758350dda753f993062f0fa58b398'}, 'server/storage/postgres/catalog-read-repository.ts': {'bytes': 27731, 'sha256': '8d67299be9d482957fbd0a16f430abfc37ac811acf3d72953dec8454d577400f'}, 'server/storage/postgres/confirmed-design-candidate.ts': {'bytes': 3673, 'sha256': '7890874aeb0c83b433603a32905fe59169024b579c0ff31ddc2174ee6629c638'}, 'server/storage/postgres/creative-agent-observation-candidate.ts': {'bytes': 3100, 'sha256': '1eb2642786befd3b7fe1fec02bb44587c9f2107bdd905b73231f745d80c4273e'}, 'server/storage/postgres/creative-agent-private-result-candidate.ts': {'bytes': 3028, 'sha256': '93f91929267903d10a81ac11947f2f10f1c3cdde7b796645a660488913ce392b'}, 'server/storage/postgres/creative-agent-submission-candidate.ts': {'bytes': 3940, 'sha256': '9ccfc5cce6765f85878f3ecc84adcd2c221934282ca393da3be82e4746e5e061'}, 'server/storage/postgres/designer-delivery-jobs-candidate.ts': {'bytes': 562, 'sha256': '0de4ee925d3a1f52e8d60d3c461b79a0251368673ab58c103c6158208fc2e3b8'}, 'server/storage/postgres/designer-delivery-jobs.sql': {'bytes': 4157, 'sha256': '7a853d58bc157bb0107de1f240e6b481fdae2d72c923a4620ac54618355a73b3'}, 'server/storage/postgres/designer-generation-schema.ts': {'bytes': 5488, 'sha256': '273406fcc1664ffb20b8407b9904564c268234a9c7137fa518910854af194220'}, 'server/storage/postgres/designer-order-deliveries-candidate.ts': {'bytes': 571, 'sha256': 'f6236d2ffbdd07a75f5bcc11ea77b09314b7b7de62d9e467757ca6fbfb11cbdc'}, 'server/storage/postgres/designer-order-deliveries.sql': {'bytes': 6770, 'sha256': '684b030c23da2cd6edccb2d780005082d1013b41bc274ca2b2fbb9b96d5df163'}, 'server/storage/postgres/designer-order-intents-candidate.ts': {'bytes': 539, 'sha256': '8fd6b94ba1fd102ca200f2ffdae02c6c196ad7e2cd1f8522ecd024c920088704'}, 'server/storage/postgres/designer-order-intents.sql': {'bytes': 2985, 'sha256': '0f43c498b439fee35079d283917a7145d5807d40ab968afeee8160fa71c316f1'}, 'server/storage/postgres/designer-purchase-version-candidate.ts': {'bytes': 666, 'sha256': 'ce1fbb89031e385343609aae2c07f05d806fa2355e526bc1d2e65d3241b0e405'}, 'server/storage/postgres/designer-purchase-version.sql': {'bytes': 4508, 'sha256': 'c21fb2d466c46d54eb24331bc5cbba18dd2ce56ff0157e0fdbaa025035dafb68'}, 'server/storage/postgres/designer-session-candidate.ts': {'bytes': 4160, 'sha256': 'b42348f9e20c2d27ed2a1ec7597749f896576654ca3448d85715f280dd1a2aa3'}, 'server/storage/postgres/designer-session-repository.ts': {'bytes': 29758, 'sha256': '907b4622698f0bc8bd748b2f7cc96b2e0f3fa15382819408dff919c939c2698f'}, 'server/storage/postgres/display-agent-cleanup-candidate.ts': {'bytes': 3878, 'sha256': '582f1e844a476e98b1164380d4b3683f15e624acad5ff74187692621479fa239'}, 'server/storage/postgres/display-agent-result-candidate.ts': {'bytes': 6628, 'sha256': '997414351444f5dff9a9e5b8a00a6b29b85fd1512d7fbd1b617f82418093dbe5'}, 'server/storage/postgres/display-agent-review-candidate.ts': {'bytes': 2479, 'sha256': '8b680809551bd31cdb35c17a086d3be04598c5cf56586292e320e1c2ce55452d'}, 'server/storage/postgres/display-agent-submission-candidate.ts': {'bytes': 6662, 'sha256': '8e3d020d42ad80976e2ad74d2373414f1281eeda19c612e98614ecdf2d5ee6e0'}, 'server/storage/postgres/display-try-on-candidate.ts': {'bytes': 15123, 'sha256': 'a7a0586531b84e0b4c719ccb93a05d02eae5f1ea18d9d4c2984b8bc9b15c34b8'}, 'server/storage/postgres/display-try-on-v2-candidate.ts': {'bytes': 548, 'sha256': '8cc1facb574cee7e7d21df0a4f22763e4a325fdf4dcc31ec4fb915d219807f4d'}, 'server/storage/postgres/display-try-on-v2.sql': {'bytes': 3474, 'sha256': '0ef1bfec4372ee16f308af4eb480183c8d660fdfd110e404b2971577e95949ee'}, 'server/storage/postgres/management-account-migration.ts': {'bytes': 2862, 'sha256': 'd889a41d635bcf6d83dd8691379b6b04051270f4ad25b866f5ebdb6f6a6b1040'}, 'server/storage/postgres/manufacturing-constraints-repository.ts': {'bytes': 2834, 'sha256': '0ddeaebb4a47ecac94241f4b0c2365f8ff740df1f959e04839676290137ee82c'}, 'server/storage/postgres/migrations.ts': {'bytes': 3775, 'sha256': 'c49c760476ad811934bad40f17371ef2847845a70fa515cbb1afe73e9e13d846'}, 'server/storage/postgres/oss-private-storage-candidate.ts': {'bytes': 893, 'sha256': '049a83a36f2d490ad07a0539dc497b7296bbde51c8903597fc1d2d79a1dfd2c1'}, 'server/storage/postgres/platform-supervision-migration.ts': {'bytes': 4341, 'sha256': '4871e88a9d9042b21c82ea2b991d12c5dab9bbfe2b4be2cd2df89a5343240b86'}, 'server/storage/postgres/runtime-schema-gate.ts': {'bytes': 4107, 'sha256': '673da4715f01b76770d64c05a4607f0dd85dbe2479c8ed3ff1556984e1f5e752'}, 'server/storage/postgres/schema-migrations.ts': {'bytes': 333315, 'sha256': '959faf47223f8978c6c2bbdbae2969616690d89cf8163a75279bf08baa9e5219'}, 'server/storage/postgres/try-on-person-media-candidate.ts': {'bytes': 9060, 'sha256': '77a7885098849d74d3f9e98750b99605bbbb3072b0efb8c8d1fb3edbc429de9f'}, 'server/storage/postgres/try-on-source-grant-sql.ts': {'bytes': 2477, 'sha256': '1f498f2403510fab071063ee70687f2bd706c187fda7896a9c60c04d65ce0ce2'}}}
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
ID = "34bcd68236c945dcaa6c181b1d505867"
PROJECT = "ido-mobile-candidate-v1"
AUTHORITY = "646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946"
BEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"
MANIFEST = BEFORE + "/ai-deployment-manifest.json"
TEMPLATE = BEFORE + "/runtime/linux-runtime-template.json"
STATE_DIRECTORY = "/var/lib/ido-mobile-candidate-v1"
STATE = STATE_DIRECTORY + "/state.json"
PARENT_SHA = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"
TEMPLATE_SHA = "bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6"
DB_IMAGE = "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b"
DATABASE = "ido_mobile_candidate_" + ID
SCHEMA = "0138_designer_order_intents"
CONFIG_PARENT = "/var/lib/ido-ai-deployment-" + ID
CONFIG = CONFIG_PARENT + "/.review11-database-no-docker-config"
ENVIRONMENT = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
ROLES = {
    "container": {"edge", "api", "agent", "identity", "app-db", "identity-db"},
    "network": {"edge", "backend", "app-data", "identity-data", "ai-egress"},
    "volume": {"app-db", "identity-db"},
}
LABELS = {"io.ido.mobile-candidate-deployment": ID, "io.ido.mobile-candidate-role": "app-db"}
LABEL_FORMAT = (
    '"deployment":{{json (index .Labels "io.ido.mobile-candidate-deployment")}},'
    '"role":{{json (index .Labels "io.ido.mobile-candidate-role")}}'
)
CONTAINER_FORMAT = (
    '{"id":{{json .ID}},"name":{{json .Name}},"image":{{json .Image}},'
    '"configuredImage":{{json .Config.Image}},"running":{{json .State.Running}},'
    '"paused":{{json .State.Paused}},"restarting":{{json .State.Restarting}},'
    '"oomKilled":{{json .State.OOMKilled}},"dead":{{json .State.Dead}},'
    '"started":{{json .State.StartedAt}},"restartCount":{{json .RestartCount}},'
    '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
    '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}},'
    '"mounts":{{json .Mounts}},"configuredMounts":{{json .HostConfig.Mounts}},'
    '"networkMode":{{json .HostConfig.NetworkMode}},'
    '"networks":{{json .NetworkSettings.Networks}},'
    '"portBindings":{{json .HostConfig.PortBindings}}}'
)
VOLUME_FORMAT = (
    '{"name":{{json .Name}},"driver":{{json .Driver}},"scope":{{json .Scope}},'
    '"mountpoint":{{json .Mountpoint}},"created":{{json .CreatedAt}},'
    '"optionCount":{{len .Options}},' + LABEL_FORMAT + "}"
)
NETWORK_FORMAT = (
    '{"id":{{json .ID}},"name":{{json .Name}},"driver":{{json .Driver}},'
    '"scope":{{json .Scope}},"internal":{{json .Internal}},' + LABEL_FORMAT + "}"
)


def require(ok, code):
    if ok is not True:
        raise ValueError("REVIEW11_DATABASE_" + code)


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def same(left, right, code):
    require(canonical(left) == canonical(right), code)


def decode(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, "JSON")
            result[key] = value
        return result

    def invalid(_value):
        raise ValueError("REVIEW11_DATABASE_JSON")

    try:
        value = json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise ValueError("REVIEW11_DATABASE_JSON") from None
    require(type(value) is dict, "JSON")
    return value


def signature(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_uid,
        info.st_gid,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def account():
    """Resolve the fixed historical supervisor account without importing pwd on Windows."""
    import pwd

    try:
        value = pwd.getpwnam("ecs-user")
    except KeyError:
        raise ValueError("REVIEW11_DATABASE_ACCOUNT") from None
    require(
        value.pw_name == "ecs-user"
        and type(value.pw_uid) is int
        and value.pw_uid > 0
        and type(value.pw_gid) is int
        and value.pw_gid > 0
        and value.pw_dir == "/home/ecs-user",
        "ACCOUNT",
    )
    return value


class Snapshot:
    """Three fixed files, held descriptors and every ancestor checked without writes."""

    def __init__(self):
        self.owner = account()
        self.dirs, self.files, self.fds = {}, {}, []

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        for fd in reversed(self.fds):
            os.close(fd)

    def directory(self, path):
        if path in self.dirs:
            return self.dirs[path][0]
        part = PurePosixPath(path)
        parent = None if path == "/" else self.directory(str(part.parent))
        name = "/" if parent is None else part.name
        fd = os.open(
            name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent
        )
        self.fds.append(fd)
        info = os.fstat(fd)
        if path == STATE_DIRECTORY:
            require(
                stat.S_ISDIR(info.st_mode)
                and info.st_uid == self.owner.pw_uid
                and info.st_gid == self.owner.pw_gid
                and stat.S_IMODE(info.st_mode) == 0o700,
                "STATE_DIRECTORY",
            )
        else:
            require(
                stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                "DIRECTORY",
            )
        self.dirs[path] = (fd, parent, name, signature(info)[:5])
        return fd

    def read(self, path):
        require(path in (MANIFEST, TEMPLATE, STATE), "FILE_SCOPE")
        if path in self.files:
            return self.files[path][4]
        item = PurePosixPath(path)
        parent = self.directory(str(item.parent))
        fd = os.open(
            item.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent
        )
        self.fds.append(fd)
        before = os.fstat(fd)
        require(
            stat.S_ISREG(before.st_mode)
            and before.st_nlink == 1
            and not before.st_mode & 0o022
            and 0 < before.st_size <= 131072,
            "FILE",
        )
        if path == STATE:
            require(
                before.st_uid == self.owner.pw_uid
                and before.st_gid == self.owner.pw_gid
                and stat.S_IMODE(before.st_mode) == 0o600
                and before.st_size <= 16384,
                "STATE_FILE",
            )
        else:
            require(before.st_uid == 0, "FILE")
        raw = self.read_fd(fd, before.st_size)
        self.files[path] = (fd, parent, item.name, signature(before), raw)
        self.verify()
        return raw

    @staticmethod
    def read_fd(fd, size):
        os.lseek(fd, 0, os.SEEK_SET)
        chunks, remaining = [], size + 1
        while remaining:
            block = os.read(fd, min(remaining, 65536))
            if not block:
                break
            chunks.append(block)
            remaining -= len(block)
        raw = b"".join(chunks)
        require(len(raw) == size, "FILE_CHANGED")
        return raw

    def verify(self):
        require(account() == self.owner, "ACCOUNT_CHANGED")
        for fd, parent, name, original in self.dirs.values():
            require(
                original
                == signature(os.fstat(fd))[:5]
                == signature(os.stat(name, dir_fd=parent, follow_symlinks=False))[:5],
                "DIRECTORY_CHANGED",
            )
        for fd, parent, name, original, raw in self.files.values():
            require(
                original
                == signature(os.fstat(fd))
                == signature(os.stat(name, dir_fd=parent, follow_symlinks=False)),
                "FILE_CHANGED",
            )
            require(
                self.read_fd(fd, len(raw)) == raw and original == signature(os.fstat(fd)),
                "FILE_CHANGED",
            )


def valid_select(sql):
    require(
        type(sql) is str
        and 0 < len(sql.encode()) <= 32768
        and re.match(r"(?is)^SELECT\b", sql.strip()) is not None
        and sql.count(";") == 1
        and sql.rstrip().endswith(";")
        and "\\" not in sql
        and "\x00" not in sql,
        "SQL_SCOPE",
    )
    return sql.strip()[:-1]


def inputs(value):
    require(
        type(value) is dict
        and set(value)
        == {
            "format",
            "sourceCommit",
            "ledger",
            "ledgerSha256",
            "catalogs",
            "activitySql",
            "activityKeys",
            "activitySqlSha256",
            "sourcePins",
        },
        "UNSEALED",
    )
    require(
        value["format"] == "ido-review11-database-observation-inputs-v1"
        and value["sourceCommit"] == SOURCE,
        "SOURCE",
    )
    ledger = value["ledger"]
    require(type(ledger) is list and 0 < len(ledger) <= 1000, "LEDGER_INPUT")
    previous = ""
    for row in ledger:
        require(
            type(row) is dict
            and set(row) == {"id", "checksum"}
            and type(row["id"]) is str
            and re.fullmatch(r"[0-9]{4}_[a-z0-9_]{1,123}", row["id"]) is not None
            and row["id"] > previous
            and type(row["checksum"]) is str
            and re.fullmatch("[a-f0-9]{64}", row["checksum"]) is not None,
            "LEDGER_INPUT",
        )
        previous = row["id"]
    require(previous == SCHEMA and sha(canonical(ledger)) == value["ledgerSha256"], "LEDGER_INPUT")
    catalogs = value["catalogs"]
    require(
        type(catalogs) is dict and set(catalogs) == {"recommendation", "viewingHistory"},
        "CATALOG_INPUT",
    )
    for key, names in {
        "recommendation": [
            "content_recommendation_dismissals",
            "content_recommendation_items",
            "content_recommendation_sessions",
        ],
        "viewingHistory": ["viewing_history"],
    }.items():
        row = catalogs[key]
        require(
            type(row) is dict and set(row) == {"sql", "expected", "sqlSha256", "catalogSha256"},
            "CATALOG_INPUT",
        )
        valid_select(row["sql"])
        require(
            sha(row["sql"].encode()) == row["sqlSha256"]
            and sha(canonical(row["expected"])) == row["catalogSha256"],
            "CATALOG_INPUT",
        )
        expected = row["expected"]
        require(
            type(expected) is dict
            and set(expected) == {"tables"}
            and type(expected["tables"]) is list
            and all(type(t) is dict for t in expected["tables"])
            and [t.get("name") for t in expected["tables"]] == names,
            "CATALOG_INPUT",
        )
    valid_select(value["activitySql"])
    keys = value["activityKeys"]
    require(
        type(keys) is list
        and 1 <= len(keys) <= 64
        and len(set(keys)) == len(keys)
        and all(
            type(k) is str and re.fullmatch("[A-Za-z][A-Za-z0-9]{0,79}", k) is not None
            for k in keys
        )
        and sha(value["activitySql"].encode()) == value["activitySqlSha256"],
        "ACTIVITY_INPUT",
    )
    pins = value["sourcePins"]
    require(type(pins) is dict and 0 < len(pins) <= 600, "SOURCE_PINS")
    for name, pin in pins.items():
        require(
            type(name) is str
            and re.fullmatch(r"[A-Za-z0-9_./-]{1,300}", name) is not None
            and PurePosixPath(name).as_posix() == name
            and not name.startswith("/")
            and ".." not in PurePosixPath(name).parts
            and type(pin) is dict
            and set(pin) == {"bytes", "sha256"}
            and type(pin["bytes"]) is int
            and 0 < pin["bytes"] <= 4 * 1024 * 1024
            and type(pin["sha256"]) is str
            and re.fullmatch("[a-f0-9]{64}", pin["sha256"]) is not None,
            "SOURCE_PINS",
        )
    require(len(canonical(value)) <= 262144, "INPUT_LIMIT")
    return value


def sql_for(expected):
    expected = inputs(expected)
    identity_sql = """SELECT json_build_object('database',current_database(),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'currentUser',current_user,'sessionUser',session_user,
 'readOnly',current_setting('transaction_read_only'),
 'isolation',current_setting('transaction_isolation'),'rowSecurity',current_setting('row_security'),
 'superuser',current_setting('is_superuser'),'inRecovery',pg_is_in_recovery())"""
    ledger_sql = (
        "SELECT coalesce(json_agg(json_build_object('id',id,'checksum',checksum) "
        "ORDER BY id),'[]'::json) FROM (SELECT id,checksum FROM public.app_schema_migrations "
        f"ORDER BY id LIMIT {len(expected['ledger']) + 1}) ledger_rows"
    )
    parts = {
        "identity": identity_sql,
        "ledger": ledger_sql,
        "recommendation": valid_select(expected["catalogs"]["recommendation"]["sql"]),
        "viewingHistory": valid_select(expected["catalogs"]["viewingHistory"]["sql"]),
        "activity": valid_select(expected["activitySql"]),
    }
    ctes = ",\n".join(f'"{key}"(value) AS ({sql})' for key, sql in parts.items())
    fields = ",".join(f"'{key}',(SELECT value FROM \"{key}\")" for key in parts)
    return (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
        "SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s';\n"
        "SET LOCAL idle_in_transaction_session_timeout='10s';\n"
        "SET LOCAL search_path=pg_catalog,public; SET LOCAL timezone='UTC';\n"
        "SET LOCAL row_security=off;\nWITH "
        + ctes
        + "\nSELECT json_build_object("
        + fields
        + ", 'snapshotTime',to_char(current_timestamp at time zone 'UTC',"
        '\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\'));\nROLLBACK;\n'
    ).encode()


def validate_result(raw, expected):
    value = decode(raw)
    require(
        set(value)
        == {"identity", "ledger", "recommendation", "viewingHistory", "activity", "snapshotTime"},
        "RESULT_SHAPE",
    )
    same(
        value["identity"],
        {
            "database": DATABASE,
            "systemIdentifier": "7683155203019587622",
            "databaseOid": "16384",
            "currentUser": "postgres",
            "sessionUser": "postgres",
            "readOnly": "on",
            "isolation": "repeatable read",
            "rowSecurity": "off",
            "superuser": "on",
            "inRecovery": False,
        },
        "IDENTITY",
    )
    same(value["ledger"], expected["ledger"], "LEDGER")
    for name in ("recommendation", "viewingHistory"):
        same(value[name], expected["catalogs"][name]["expected"], "CATALOG")
    activity = value["activity"]
    require(
        type(activity) is dict
        and set(activity) == set(expected["activityKeys"])
        and all(type(n) is int and 0 <= n <= 9223372036854775807 for n in activity.values()),
        "ACTIVITY_COUNTS",
    )
    require(
        type(value["snapshotTime"]) is str
        and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z",
            value["snapshotTime"],
        )
        is not None,
        "SNAPSHOT_TIME",
    )
    return activity, value["snapshotTime"]


def name(role):
    return PROJECT + "-" + ID + "-" + role


def validate_state(value):
    require(
        set(value)
        == {
            "format",
            "executionId",
            "authoritySha256",
            "runtimeTemplateSha256",
            "revision",
            "status",
            "resources",
            "pending",
        },
        "STATE",
    )
    require(
        value["format"] == "ido-linux-supervisor-state-v1"
        and value["executionId"] == ID
        and value["authoritySha256"] == AUTHORITY
        and value["runtimeTemplateSha256"] == TEMPLATE_SHA
        and value["status"] == "ready"
        and value["pending"] is None
        and type(value["revision"]) is int
        and 1 <= value["revision"] <= 2147483647,
        "STATE",
    )
    resources = value["resources"]
    require(type(resources) is dict and set(resources) == set(ROLES), "STATE")
    for kind, roles in ROLES.items():
        rows = resources[kind]
        require(
            type(rows) is dict and set(rows) == roles and len(set(rows.values())) == len(rows),
            "STATE",
        )
        for role, item in rows.items():
            require(
                type(item) is str
                and (
                    item == name(role)
                    if kind == "volume"
                    else re.fullmatch("[a-f0-9]{64}", item) is not None
                ),
                "STATE",
            )
    return resources


def no_config(snapshot):
    parent = snapshot.directory(CONFIG_PARENT)
    require(stat.S_IMODE(os.fstat(parent).st_mode) == 0o700, "DOCKER_CONFIG_PARENT")
    try:
        os.stat(PurePosixPath(CONFIG).name, dir_fd=parent, follow_symlinks=False)
    except FileNotFoundError:
        snapshot.verify()
        return
    raise ValueError("REVIEW11_DATABASE_DOCKER_CONFIG")


def run(snapshot, args, data=b"", timeout=20, limit=131072):
    """Fixed caller argv, bounded stdin/stdout; stderr never leaves the subprocess."""
    no_config(snapshot)
    require(type(data) is bytes and len(data) <= 131072, "COMMAND_INPUT_LIMIT")
    process = None
    try:
        process = subprocess.Popen(
            ["/usr/bin/docker", "--config", CONFIG, "--host", "unix:///var/run/docker.sock", *args],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=ENVIRONMENT,
            start_new_session=True,
        )
        os.set_blocking(process.stdin.fileno(), False)
        os.set_blocking(process.stdout.fileno(), False)
        output, sent, ended = bytearray(), 0, time.monotonic() + timeout
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            if data:
                selector.register(process.stdin, selectors.EVENT_WRITE)
            else:
                process.stdin.close()
            while selector.get_map():
                remaining = ended - time.monotonic()
                require(remaining > 0, "COMMAND_TIMEOUT")
                events = selector.select(remaining)
                require(bool(events), "COMMAND_TIMEOUT")
                for key, _event in events:
                    if key.fileobj is process.stdin:
                        sent += os.write(process.stdin.fileno(), data[sent : sent + 4096])
                        if sent == len(data):
                            selector.unregister(process.stdin)
                            process.stdin.close()
                    else:
                        chunk = os.read(process.stdout.fileno(), min(4096, limit + 1 - len(output)))
                        if not chunk:
                            selector.unregister(process.stdout)
                        output.extend(chunk)
                        require(len(output) <= limit, "COMMAND_OUTPUT_LIMIT")
        require(process.wait(timeout=max(0.001, ended - time.monotonic())) == 0, "COMMAND_FAILED")
        no_config(snapshot)
        return bytes(output)
    except subprocess.TimeoutExpired:
        raise ValueError("REVIEW11_DATABASE_COMMAND_TIMEOUT") from None
    finally:
        if process is not None:
            if process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait(timeout=2)
            for stream in (process.stdin, process.stdout):
                if stream is not None:
                    stream.close()


class Docker:
    def __init__(self, snapshot):
        self.snapshot = snapshot

    def inspect(self, kind, identifier):
        formats = {
            "container": CONTAINER_FORMAT,
            "volume": VOLUME_FORMAT,
            "network": NETWORK_FORMAT,
        }
        require(
            kind in formats
            and (
                identifier == name("app-db")
                if kind == "volume"
                else re.fullmatch("[a-f0-9]{64}", identifier) is not None
            ),
            "COMMAND_SCOPE",
        )
        return decode(
            run(self.snapshot, ["inspect", "--type", kind, "--format", formats[kind], identifier])
        )

    def query(self, identifier, sql):
        require(
            re.fullmatch("[a-f0-9]{64}", identifier) is not None and sql == sql_for(EXPECTED),
            "COMMAND_SCOPE",
        )
        return run(
            self.snapshot,
            [
                "exec",
                "-i",
                "--user",
                "postgres",
                identifier,
                "psql",
                "-X",
                "--no-password",
                "-h",
                "/var/run/postgresql",
                "-p",
                "5432",
                "-U",
                "postgres",
                "-d",
                DATABASE,
                "-qAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-v",
                "VERBOSITY=sqlstate",
            ],
            sql,
        )


def binding(docker, resources, template):
    service = template["compose"]["services"]["app-db"]
    volume_spec, network_spec = template["volumes"]["app-db"], template["networks"]["app-data"]
    require(
        service["image"] == DB_IMAGE
        and service["container_name"] == name("app-db")
        and service["networks"] == ["app-data"]
        and volume_spec["name"] == name("app-db")
        and network_spec["name"] == name("app-data"),
        "TEMPLATE_SCOPE",
    )
    container = docker.inspect("container", resources["container"]["app-db"])
    volume = docker.inspect("volume", resources["volume"]["app-db"])
    network = docker.inspect("network", resources["network"]["app-data"])
    for key, value in {
        "id": resources["container"]["app-db"],
        "name": "/" + name("app-db"),
        "image": DB_IMAGE,
        "configuredImage": DB_IMAGE,
        "running": True,
        "paused": False,
        "restarting": False,
        "oomKilled": False,
        "dead": False,
        "deployment": ID,
        "role": "app-db",
        "networkMode": name("app-data"),
    }.items():
        same(container.get(key), value, "CONTAINER")
    require(
        type(container.get("restartCount")) is int
        and container["restartCount"] >= 0
        and type(container.get("started")) is str
        and 0 < len(container["started"]) <= 80,
        "CONTAINER",
    )
    same(container.get("portBindings") or {}, {}, "CONTAINER_PORTS")
    for key, value in {
        "name": name("app-db"),
        "driver": "local",
        "scope": "local",
        "optionCount": 0,
        "deployment": ID,
        "role": "app-db",
    }.items():
        same(volume.get(key), value, "VOLUME")
    require(
        type(volume.get("mountpoint")) is str
        and volume["mountpoint"].startswith("/")
        and type(volume.get("created")) is str
        and 0 < len(volume["created"]) <= 80,
        "VOLUME",
    )
    for key, value in {
        "id": resources["network"]["app-data"],
        "name": name("app-data"),
        "driver": "bridge",
        "scope": "local",
        "internal": network_spec["internal"],
        "deployment": ID,
        "role": "app-data",
    }.items():
        same(network.get(key), value, "NETWORK")
    networks = container.get("networks")
    require(type(networks) is dict and set(networks) == {name("app-data")}, "NETWORK")
    same(networks[name("app-data")].get("NetworkID"), network["id"], "NETWORK")
    expected_mounts = {}
    for item in service["volumes"]:
        require(item["target"] not in expected_mounts, "TEMPLATE_SCOPE")
        if item["type"] == "volume":
            require(
                item["source"] == "app-db"
                and item["target"] == "/var/lib/postgresql/data"
                and not item.get("read_only", False),
                "TEMPLATE_SCOPE",
            )
            expected_mounts[item["target"]] = {
                "Type": "volume",
                "Source": volume["mountpoint"],
                "Name": name("app-db"),
                "Driver": "local",
                "RW": True,
            }
        else:
            require(
                item["type"] == "bind"
                and item["read_only"] is True
                and item["target"] == "/candidate-start.sh"
                and item["source"] == BEFORE + "/release/" + ID + "/service-start.sh",
                "TEMPLATE_SCOPE",
            )
            expected_mounts[item["target"]] = {
                "Type": "bind",
                "Source": item["source"],
                "RW": False,
                "Propagation": "rprivate",
            }
    require(set(expected_mounts) == {"/var/lib/postgresql/data", "/candidate-start.sh"}, "MOUNTS")
    mounts = container.get("mounts")
    require(
        type(mounts) is list
        and len(mounts) == len(expected_mounts)
        and {m.get("Destination") for m in mounts} == set(expected_mounts),
        "MOUNTS",
    )
    for item in mounts:
        for key, value in expected_mounts[item["Destination"]].items():
            same(item.get(key), value, "MOUNTS")
    configured = container.get("configuredMounts")
    require(
        type(configured) is list
        and len(configured) == len(expected_mounts)
        and {m.get("Target") for m in configured} == set(expected_mounts),
        "MOUNTS",
    )
    for item in configured:
        require(set(item).issubset({"Type", "Source", "Target", "ReadOnly"}), "MOUNTS")
        expected = expected_mounts[item["Target"]]
        same(item.get("Type"), expected["Type"], "MOUNTS")
        same(item.get("Source"), expected.get("Name", expected["Source"]), "MOUNTS")
        same(item.get("ReadOnly", False), not expected["RW"], "MOUNTS")
    return {"container": container, "volume": volume, "network": network}


def collect(snapshot, docker, expected):
    expected = inputs(expected)
    parent_raw, template_raw, state_raw = (snapshot.read(p) for p in (MANIFEST, TEMPLATE, STATE))
    require(sha(parent_raw) == PARENT_SHA and sha(template_raw) == TEMPLATE_SHA, "RUNTIME_PIN")
    parent, template, state = decode(parent_raw), decode(template_raw), decode(state_raw)
    same(
        parent["files"]["runtime/linux-runtime-template.json"],
        {"bytes": len(template_raw), "sha256": TEMPLATE_SHA},
        "TEMPLATE_PIN",
    )
    require(parent["newTemplateSha256"] == TEMPLATE_SHA, "TEMPLATE_PIN")
    resources = validate_state(state)
    before = binding(docker, resources, template)
    snapshot.verify()
    raw = docker.query(resources["container"]["app-db"], sql_for(expected))
    activity, timestamp = validate_result(raw, expected)
    snapshot.verify()
    after = binding(docker, resources, template)
    same(after, before, "BINDING_CHANGED")
    snapshot.verify()
    return {
        "format": "ido-review11-database-observation-v1",
        "status": "creation-review11-database-observed",
        "partialScope": "database-identity-ledger-four-table-catalogs-activity",
        "sourceCommit": SOURCE,
        "observedSnapshotTimeUtc": timestamp,
        "parentManifestSha256": PARENT_SHA,
        "parentTemplateSha256": TEMPLATE_SHA,
        "ownerStateSha256": sha(state_raw),
        "ownerStateRevision": state["revision"],
        "databaseBindingSha256": sha(canonical(before)),
        "databaseImage": DB_IMAGE,
        "expectedInputsSha256": sha(canonical(expected)),
        "sourcePinsSha256": sha(canonical(expected["sourcePins"])),
        "ledger": {
            "matched": True,
            "entries": len(expected["ledger"]),
            "head": SCHEMA,
            "sha256": expected["ledgerSha256"],
        },
        "catalogs": {
            key: {
                "matched": True,
                "tables": len(row["expected"]["tables"]),
                "sha256": row["catalogSha256"],
            }
            for key, row in expected["catalogs"].items()
        },
        "activityCounts": activity,
        "activitySqlSha256": expected["activitySqlSha256"],
        "activityIsSnapshotObservationOnly": True,
        "singleReadOnlyTransaction": True,
        "fileAndDatabaseBindingsStableDuringObservation": True,
        "additionalBusinessCatalogsVerified": False,
        "writerStabilityVerified": False,
        "rollbackCompatibilityVerified": False,
        "formalPreflightPassed": False,
        "credentialsDecrypted": False,
        "rawRuntimeConfigurationEmitted": False,
        "rawDatabaseRowsEmitted": False,
        "filesWritten": 0,
        "databaseWrites": 0,
        "servicesChanged": False,
        "imagesBuilt": 0,
        "paidCalls": 0,
        "rolloutReady": False,
    }


def main():
    try:
        require(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01"
            and len(sys.argv) == 1,
            "HOST",
        )
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        with Snapshot() as snapshot:
            result = collect(snapshot, Docker(snapshot), EXPECTED)
        print(json.dumps(result, sort_keys=True, ensure_ascii=False))
        return 0
    except Exception as error:
        code = str(error) if type(error) is ValueError else ""
        if re.fullmatch(r"REVIEW11_DATABASE_[A-Z0-9_]{1,60}", code) is None:
            code = "REVIEW11_DATABASE_REFUSED"
        print(
            json.dumps(
                {
                    "status": "creation-review11-database-observation-refused",
                    "code": code,
                    "filesWritten": 0,
                    "databaseWrites": 0,
                    "servicesChanged": False,
                    "credentialsDecrypted": False,
                    "rawDatabaseRowsEmitted": False,
                    "formalPreflightPassed": False,
                    "rolloutReady": False,
                },
                sort_keys=True,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
