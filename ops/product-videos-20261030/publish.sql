-- Caller owns BEGIN/COMMIT. Fixed staging publication only; no product import, schema or consumer write.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('product-videos-20261030-v1',0));
SELECT pg_advisory_xact_lock(hashtextextended('product-video-20261007-v1',0));
SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' FOR UPDATE;
SELECT 1 FROM stores WHERE id='2ac59846-e789-51cd-bbae-6a472829aacf' FOR SHARE;
SELECT 1 FROM profiles WHERE id='7c7490bc-9900-5516-84f1-2d7357fb7e87' FOR SHARE;
DO $guard$ BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM profiles u JOIN stores s ON s.id='2ac59846-e789-51cd-bbae-6a472829aacf' WHERE u.id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND u.display_name='雪线户外'
  AND u.account_domain='store' AND u.identity_issuer IS NULL AND u.identity_subject IS NULL AND s.owner_id IS NULL
  AND s.name='雪线户外' AND s.status='active' AND s.qualification_expires_at>statement_timestamp()) THEN RAISE EXCEPTION 'PUBLISHER_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM content_publication_events e JOIN creation_projects c ON c.id=e.creation_id JOIN products p ON p.id=c.product_id
  WHERE c.id='f5c17c41-47e8-56d5-94f1-5d12d397e1a5' AND c.user_id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND p.store_id='2ac59846-e789-51cd-bbae-6a472829aacf' AND e.actor_role='system' AND e.actor_id IS NULL
  AND e.action='staging_fixture_import' AND e.source_event_key='experience-sharing-20260916-v1:'||c.id::text
  AND e.metadata->>'source'='experience-sharing-20260916-v1' AND e.metadata->>'publisher_profile_id'=c.user_id::text
  AND e.metadata->>'store_id'=p.store_id::text AND e.metadata->>'product_id'=p.id::text) THEN RAISE EXCEPTION 'STORE_BINDING_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM stores WHERE owner_id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND status='active' AND qualification_expires_at>statement_timestamp()) THEN RAISE EXCEPTION 'PUBLISHER_AMBIGUOUS'; END IF;
 IF (SELECT count(distinct p.store_id) FROM content_publication_events e JOIN creation_projects c ON c.id=e.creation_id JOIN products p ON p.id=c.product_id JOIN stores st ON st.id=p.store_id
  WHERE c.user_id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND st.owner_id IS NULL AND st.status='active' AND st.qualification_expires_at>statement_timestamp()
  AND e.actor_role='system' AND e.actor_id IS NULL AND e.action='staging_fixture_import' AND e.source_event_key='experience-sharing-20260916-v1:'||c.id::text
  AND e.metadata->>'source'='experience-sharing-20260916-v1' AND e.metadata->>'publisher_profile_id'=c.user_id::text AND e.metadata->>'store_id'=p.store_id::text AND e.metadata->>'product_id'=p.id::text)<>1 THEN RAISE EXCEPTION 'PUBLISHER_AMBIGUOUS'; END IF;
 IF NOT EXISTS(SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' AND user_id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND product_id='ffa56306-6708-5dab-88c4-93800e359574'
  AND title='极夜黑滑雪服' AND content_kind='video' AND payload->>'source'='product-video-20261007-v1'
  AND moderation_status='active' AND ((publication_status='published' AND visibility='public' AND publication_version=1)
   OR (publication_status='withdrawn' AND visibility='private' AND publication_version=2))) THEN RAISE EXCEPTION 'OLD_VIDEO_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM products WHERE sku IN ('ZDY-JWL-001','ZDY-NECK-001','ZDY-BRACE-002','ZDY-HOME-001','ZDY-ELEC-001') AND status='active') THEN RAISE EXCEPTION 'CATALOG_CHANGED_REPLAN_ASSOCIATIONS'; END IF;
 IF EXISTS(SELECT 1 FROM creation_projects WHERE id IN ('9d5208c6-272d-565a-ad4f-2a98a0064dca','978a03df-31f6-517e-92da-4adc4fb02d7a','5d1210e6-18f1-5bd6-86f7-4e6197402710','34b3c924-6ed5-577c-b7bf-363bf059c5a7','68855473-91fa-509f-bc2b-73f47e962d7c') OR payload->>'source'='product-videos-20261030-v1')
  OR EXISTS(SELECT 1 FROM content_publication_events WHERE source_event_key LIKE 'product-videos-20261030-v1:%') THEN RAISE EXCEPTION 'BATCH_EXISTS_OR_CONFLICT'; END IF;
END $guard$;
DO $publish$ DECLARE item jsonb; BEGIN
 FOR item IN SELECT value FROM jsonb_array_elements('[{"sku": "ZDY-JWL-001", "title": "星轨回环戒指", "scene": "晨光佩戴", "creationId": "9d5208c6-272d-565a-ad4f-2a98a0064dca", "videoId": "fa6201ad-ae3e-53a4-b6f3-677179f733e1", "coverId": "8d536e49-b91b-52ee-b52d-65b93d8a7c17", "publishEventId": "821336e1-3ada-5af2-ae68-18576d978f7e", "withdrawEventId": "d5133000-44bb-5ab4-81b3-2890077e7f9a", "videoUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-jwl-001.mp4", "coverUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-jwl-001.jpg", "videoSha256": "bc447f891db1bd211e955a09f17e8621e6bb026a3ddccc6d85bd224c5eb51c85", "relatedProductIds": []}, {"sku": "ZDY-NECK-001", "title": "潮汐细线项链", "scene": "锁骨细节", "creationId": "978a03df-31f6-517e-92da-4adc4fb02d7a", "videoId": "64f69ebb-f490-5e7c-b874-943dca464c29", "coverId": "799ac936-57f8-5d11-befc-d60f24a76640", "publishEventId": "c879a860-9f52-5b7b-97c2-8eeea444ee27", "withdrawEventId": "7f428ae7-ca6f-5816-9165-2b869902a8dd", "videoUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-neck-001.mp4", "coverUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-neck-001.jpg", "videoSha256": "193be3f5ba6a8d0a4a2e5e9b0f9ebcf6708a5768855ffbd8ab38d264a13ec8d1", "relatedProductIds": []}, {"sku": "ZDY-BRACE-002", "title": "月相银珠手链", "scene": "晚间佩戴", "creationId": "5d1210e6-18f1-5bd6-86f7-4e6197402710", "videoId": "416084d3-5d70-54d3-b66d-61ab94dc071f", "coverId": "449ad8d2-a574-52c1-90c5-e1ed822b5c50", "publishEventId": "a8fccd1f-06ad-5278-b571-0d490f2d0764", "withdrawEventId": "a8847cd7-e8c5-5bf5-aaba-21ca2f3707ca", "videoUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-brace-002.mp4", "coverUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-brace-002.jpg", "videoSha256": "d8f9260152204aae01e1471577612cd8d451fe0085674848d8d5883814b6da73", "relatedProductIds": []}, {"sku": "ZDY-HOME-001", "title": "暮蓝云边家居睡衣", "scene": "窗边阅读", "creationId": "34b3c924-6ed5-577c-b7bf-363bf059c5a7", "videoId": "ad7563c1-5d1a-5c3e-a905-54be8a60cbc5", "coverId": "13c22d14-31bb-52f3-8301-3c3e1d3b46b5", "publishEventId": "963572ea-c886-5b72-9e98-2caf5509cc3c", "withdrawEventId": "09c802e6-fb80-5522-bc69-14e937188a03", "videoUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-home-001.mp4", "coverUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-home-001.jpg", "videoSha256": "abae042d8893fd72a40e643960f972c5ef7efcfc6aaca131bde91e9f56a13d81", "relatedProductIds": []}, {"sku": "ZDY-ELEC-001", "title": "星屿磁吸手机壳", "scene": "窗边桌面", "creationId": "68855473-91fa-509f-bc2b-73f47e962d7c", "videoId": "f6cdb3e9-b60f-558a-bb41-c9f10f7af790", "coverId": "d2fc1684-a926-592a-a0d0-83b66890d8cb", "publishEventId": "a9269b8f-1aaf-512a-bc30-58bf55bb4142", "withdrawEventId": "21a600e7-608d-596e-a2ae-b89d63c93d4f", "videoUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-elec-001.mp4", "coverUrl": "/mobile-candidate/static/product-videos-20261030-v1/zdy-elec-001.jpg", "videoSha256": "33db550017dfe241b7199d906cfb0eb5877c263e3497d0318cac247e79f203cd", "relatedProductIds": []}]'::jsonb) LOOP
 INSERT INTO creation_projects(id,user_id,product_id,title,public_title,public_body,content_kind,payload)
 VALUES((item->>'creationId')::uuid,'7c7490bc-9900-5516-84f1-2d7357fb7e87',NULL,item->>'title',item->>'title',(item->>'title')||' · '||(item->>'scene')||'。产品场景展示。','video',
 jsonb_build_object('source','product-videos-20261030-v1','sku',item->>'sku','publisherType','store','publisherStoreId','2ac59846-e789-51cd-bbae-6a472829aacf','sourceVideoSha256',item->>'videoSha256','visualMethod','camera-animation-existing-stills','humanActionGenerated',false,'automatedModerationPerformed',false));
 INSERT INTO creation_assets(id,project_id,asset_type,url,metadata) VALUES
 ((item->>'coverId')::uuid,(item->>'creationId')::uuid,'image',item->>'coverUrl',jsonb_build_object('source','product-videos-20261030-v1')),
 ((item->>'videoId')::uuid,(item->>'creationId')::uuid,'video',item->>'videoUrl',jsonb_build_object('source','product-videos-20261030-v1','sha256',item->>'videoSha256','seconds',8,'width',1080,'height',1920));
 UPDATE creation_projects SET cover_asset_ref=item->>'coverUrl',video_asset_ref=item->>'videoUrl',related_product_ids=ARRAY[]::uuid[],status='published',publication_status='published',
  moderation_status='active',visibility='public',publication_version=1,published_at=now(),publication_review_note='用户指定店铺发布；无对应商品，不创建或伪造关联商品。'
  WHERE id=(item->>'creationId')::uuid;
 INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint,metadata)
 VALUES((item->>'publishEventId')::uuid,(item->>'creationId')::uuid,'system','staging_fixture_import','draft','published',0,1,'用户授权发布现有五条产品场景视频',
  'product-videos-20261030-v1:'||(item->>'sku')||':publish',item->>'videoSha256',jsonb_build_object('source','product-videos-20261030-v1','publisherStoreId','2ac59846-e789-51cd-bbae-6a472829aacf','automatedModerationPerformed',false));
 END LOOP;
 IF EXISTS(SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' AND publication_status='published') THEN
  UPDATE creation_projects SET status='withdrawn',publication_status='withdrawn',visibility='private',publication_version=2,updated_at=now() WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4';
  INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint)
  VALUES('8a10bf25-34db-5c3f-98de-e73a926faea0','8b0ac706-f89b-5302-bf32-e6cc733a43b4','system','staging_fixture_withdraw','published','withdrawn',1,2,'用户要求下架旧视频，保留商品和历史互动','product-videos-20261030-v1:old:withdraw','e1ae560c22a18cf5bec786f86e99905520a96fabc025f7e5045ee602659610ce');
 END IF;
END $publish$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$ BEGIN
 IF (SELECT count(*) FROM creation_projects WHERE id IN ('9d5208c6-272d-565a-ad4f-2a98a0064dca','978a03df-31f6-517e-92da-4adc4fb02d7a','5d1210e6-18f1-5bd6-86f7-4e6197402710','34b3c924-6ed5-577c-b7bf-363bf059c5a7','68855473-91fa-509f-bc2b-73f47e962d7c') AND user_id='7c7490bc-9900-5516-84f1-2d7357fb7e87' AND product_id IS NULL AND related_product_ids=ARRAY[]::uuid[] AND publication_status='published' AND visibility='public')<>5
 OR (SELECT count(*) FROM creation_assets WHERE project_id IN ('9d5208c6-272d-565a-ad4f-2a98a0064dca','978a03df-31f6-517e-92da-4adc4fb02d7a','5d1210e6-18f1-5bd6-86f7-4e6197402710','34b3c924-6ed5-577c-b7bf-363bf059c5a7','68855473-91fa-509f-bc2b-73f47e962d7c'))<>10
 OR NOT EXISTS(SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' AND publication_status='withdrawn' AND visibility='private') THEN RAISE EXCEPTION 'PUBLICATION_INCOMPLETE'; END IF;
END $verify$;
SELECT json_build_object('status','five-videos-valid','newPosts',5,'newAssets',10,'linkedProducts',0,'oldVideoWithdrawn',true);
