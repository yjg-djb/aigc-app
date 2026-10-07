-- Caller owns transaction. deploy.py validates the exact server and database.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('product-video-20261007-v1',0));
SELECT 1 FROM creation_projects WHERE id='f5c17c41-47e8-56d5-94f1-5d12d397e1a5'::uuid FOR SHARE;
SELECT 1 FROM products WHERE id='ffa56306-6708-5dab-88c4-93800e359574'::uuid FOR SHARE;
SELECT 1 FROM stores WHERE id='2ac59846-e789-51cd-bbae-6a472829aacf'::uuid FOR SHARE;
SELECT 1 FROM profiles WHERE id='7c7490bc-9900-5516-84f1-2d7357fb7e87'::uuid FOR SHARE;
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM creation_projects c JOIN profiles u ON u.id=c.user_id
 JOIN products p ON p.id=c.product_id JOIN stores s ON s.id=p.store_id
 WHERE c.id='f5c17c41-47e8-56d5-94f1-5d12d397e1a5' AND c.user_id='7c7490bc-9900-5516-84f1-2d7357fb7e87'
 AND c.product_id='ffa56306-6708-5dab-88c4-93800e359574' AND s.id='2ac59846-e789-51cd-bbae-6a472829aacf'
 AND c.payload->>'source'='experience-sharing-20260916-v1'
 AND c.publication_status='published' AND c.moderation_status='active' AND c.visibility='public'
 AND u.account_domain='store' AND u.identity_issuer IS NULL AND u.identity_subject IS NULL
 AND p.name='极夜黑滑雪服' AND p.status='active' AND s.status='active'
 AND p.cover_url='/mobile-candidate/static/experience-catalog-v1/ski-04.png'
 ) THEN RAISE EXCEPTION 'SOURCE_PRODUCT_OR_PUBLISHER_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' OR payload->>'source'='product-video-20261007-v1')
 OR EXISTS(SELECT 1 FROM creation_assets WHERE id IN ('d3d3e6e4-712d-5572-a84b-224754612654','1d784ebb-e752-5c15-9065-965b024d3176'))
 OR EXISTS(SELECT 1 FROM content_publication_events WHERE source_event_key='product-video-20261007-v1:publish')
 THEN RAISE EXCEPTION 'VIDEO_ALREADY_IMPORTED_OR_CONFLICT'; END IF;
END $guard$;
INSERT INTO creation_projects(id,user_id,product_id,title,public_title,public_body,content_kind,payload)
 VALUES('8b0ac706-f89b-5302-bf32-e6cc733a43b4','7c7490bc-9900-5516-84f1-2d7357fb7e87','ffa56306-6708-5dab-88c4-93800e359574','极夜黑滑雪服','极夜黑滑雪服','连帽轮廓、拉链与拼接细节。点击关联商品，查看商品详情或定制同款。','video','{"source": "product-video-20261007-v1", "derivation": "original-product-photo-motion", "sourceProductId": "ffa56306-6708-5dab-88c4-93800e359574", "sourcePostId": "f5c17c41-47e8-56d5-94f1-5d12d397e1a5", "sourceImageSha256": "528546dbea9d7550490690ae10f62c726482dd157bab3f6d5de0c31b2f982067", "publisherType": "store", "publisherStoreId": "2ac59846-e789-51cd-bbae-6a472829aacf", "publicationMode": "user-authorized-staging-fixture", "automatedModerationPerformed": false}'::jsonb);
INSERT INTO creation_assets(id,project_id,asset_type,url,metadata) VALUES
 ('d3d3e6e4-712d-5572-a84b-224754612654','8b0ac706-f89b-5302-bf32-e6cc733a43b4','image','/mobile-candidate/static/product-videos-v1/ski-black-intro-v1.jpg',jsonb_build_object('source','product-video-20261007-v1','sha256','568514a967854eb939de0220cac19548cd5c3ed1d61f4ec62ec7e8caa9fdc0eb')),
 ('1d784ebb-e752-5c15-9065-965b024d3176','8b0ac706-f89b-5302-bf32-e6cc733a43b4','video','/mobile-candidate/static/product-videos-v1/ski-black-intro-v1.mp4',jsonb_build_object('source','product-video-20261007-v1','sha256','3d1de6adbaec3369b1804505ed27052e9fa2f4c3d0178fe8584b6b0cb4203907','seconds',12,'width',720,'height',1280));
UPDATE creation_projects SET cover_asset_ref='/mobile-candidate/static/product-videos-v1/ski-black-intro-v1.jpg',video_asset_ref='/mobile-candidate/static/product-videos-v1/ski-black-intro-v1.mp4',
 related_product_ids=ARRAY['ffa56306-6708-5dab-88c4-93800e359574'::uuid],status='published',publication_status='published',
 moderation_status='active',visibility='public',publication_version=1,published_at=now(),
 publication_review_note='用户授权使用现有商品原图制作并加入首页；成片人工检查；未调用自动审核服务。'
 WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4';
INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,
 reason,source_event_key,request_fingerprint,metadata)
 VALUES('b3f612fd-fbce-5258-a9a2-44952db844db','8b0ac706-f89b-5302-bf32-e6cc733a43b4','system','staging_fixture_import','draft','published',0,1,
 '用户授权的商品介绍视频，关联原商品与既有店铺展示资料','product-video-20261007-v1:publish','3d1de6adbaec3369b1804505ed27052e9fa2f4c3d0178fe8584b6b0cb4203907','{"source": "product-video-20261007-v1", "derivation": "original-product-photo-motion", "sourceProductId": "ffa56306-6708-5dab-88c4-93800e359574", "sourcePostId": "f5c17c41-47e8-56d5-94f1-5d12d397e1a5", "sourceImageSha256": "528546dbea9d7550490690ae10f62c726482dd157bab3f6d5de0c31b2f982067", "publisherType": "store", "publisherStoreId": "2ac59846-e789-51cd-bbae-6a472829aacf", "publicationMode": "user-authorized-staging-fixture", "automatedModerationPerformed": false}'::jsonb);
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$ BEGIN
 IF (SELECT count(*) FROM creation_assets WHERE project_id='8b0ac706-f89b-5302-bf32-e6cc733a43b4')<>2
 OR NOT EXISTS(SELECT 1 FROM creation_projects c JOIN creation_assets a ON a.project_id=c.id
 WHERE c.id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' AND c.content_kind='video' AND c.video_asset_ref=a.url
 AND a.asset_type='video' AND c.related_product_ids=ARRAY['ffa56306-6708-5dab-88c4-93800e359574'::uuid])
 THEN RAISE EXCEPTION 'VIDEO_REFERENCE_INVALID'; END IF;
END $verify$;
SELECT json_build_object('status','video-import-transaction-valid','creationId','8b0ac706-f89b-5302-bf32-e6cc733a43b4','newPosts',1,'newAssets',2,'newEvents',1);
