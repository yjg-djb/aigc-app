"""Prepare additive, explicitly labelled staging store posts; no network operations."""
import hashlib
import json
import uuid
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
VERSION = 'experience-sharing-20260916-v1'
NAMESPACE = uuid.UUID('9345e8a4-8cd3-4e5e-a081-96adfd011f74')
catalog = json.loads((HERE / 'catalog-manifest.json').read_text('utf-8'))
def uid(key): return str(uuid.uuid5(NAMESPACE, VERSION + ':' + key))
def quoted(value): return "'" + value.replace("'", "''") + "'"
stores = [{**s, 'publisher_id': uid('publisher:' + s['key']), 'public_logo': urlsplit(s['logo_url']).path} for s in catalog['stores']]
by_store = {s['id']: s for s in stores}
posts = []
for p in catalog['products']:
    shop = by_store[p['store_id']]
    description = p['description'].split('【体验商品】')[0]
    posts.append(dict(id=uid('post:' + p['sku']), publisher_id=shop['publisher_id'], store_id=shop['id'],
        product_id=p['id'], title=p['name'], body=f"{shop['name']}分享｜{description}\n点击关联商品查看配色、规格和测试价格。\n【店铺体验分享】AI 生成图片，仅用于体验流程，不实际发货。",
        cover_url=p['cover_url'], public_cover=urlsplit(p['cover_url']).path,
        asset_id=uid('asset:' + p['sku']), event_id=uid('event:' + p['sku'])))
old_version='466e0a58-4631-58bd-8c2f-0e99fdfd7e3a'
market_id=uid('market')
market_cache=uid('cache')
items=[]
for i,s in enumerate(stores):
    items.append(dict(id=uid('store-card:'+s['key']), key='experience-store-'+s['key'], type='store', sort=i*10,
        store_id=s['id'], title=s['name'], subtitle=s['description'], asset=s['public_logo'], payload={'source':VERSION,'testOnly':True}))
for i,c in enumerate(catalog['categories']):
    products=[p for p in catalog['products'] if p['category_id']==c['id']]
    items.append(dict(id=uid('topic:'+c['key']),key='experience-topic-'+c['key'],type='topic',sort=40+i*10,
        store_id=None,title=c['name']+' · 五款灵感',subtitle='AI 生成体验商品，探索配色与细节。',asset=urlsplit(products[0]['cover_url']).path,
        payload={'source':VERSION,'testOnly':True,'product_ids':[p['id'] for p in products],'store_ids':list(dict.fromkeys(p['store_id'] for p in products))}))
manifest={'version':VERSION,'stores':stores,'posts':posts,'marketId':market_id,'previousMarketId':old_version,'marketItems':items}
payload=quoted(json.dumps(manifest,ensure_ascii=False))
sql=f"""-- Staging experience fixtures authorized by the user. Caller owns transaction.
SET LOCAL lock_timeout='10s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('{VERSION}',0));
LOCK TABLE profiles,creation_projects,content_publication_events,creation_assets,market_experience_versions,market_experience_items,stores,products IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE experience_sharing_input AS SELECT {payload}::jsonb AS data;
CREATE TEMP TABLE experience_sharing_stores AS SELECT * FROM jsonb_to_recordset((SELECT data->'stores' FROM experience_sharing_input)) AS s(id uuid,name text,description text,logo_url text,publisher_id uuid,public_logo text);
CREATE TEMP TABLE experience_sharing_posts AS SELECT * FROM jsonb_to_recordset((SELECT data->'posts' FROM experience_sharing_input)) AS p(id uuid,publisher_id uuid,store_id uuid,product_id uuid,title text,body text,cover_url text,public_cover text,asset_id uuid,event_id uuid);
DO $guard$ BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR (SELECT id FROM app_schema_migrations ORDER BY id DESC LIMIT 1)<>'0123_management_account_domains' THEN RAISE EXCEPTION 'SHARING_DATABASE_SCHEMA_MISMATCH'; END IF;
 IF (SELECT count(*) FROM experience_sharing_posts)<>30 OR (SELECT count(*) FROM experience_sharing_stores)<>3 THEN RAISE EXCEPTION 'SHARING_INPUT_COUNT'; END IF;
 IF EXISTS(SELECT 1 FROM profiles p JOIN experience_sharing_stores s ON p.id=s.publisher_id) OR EXISTS(SELECT 1 FROM creation_projects p JOIN experience_sharing_posts s ON p.id=s.id) OR EXISTS(SELECT 1 FROM content_publication_events WHERE source_event_key LIKE '{VERSION}:%') OR EXISTS(SELECT 1 FROM market_experience_versions WHERE id='{market_id}') THEN RAISE EXCEPTION 'SHARING_ALREADY_PRESENT'; END IF;
 IF (SELECT count(*) FROM stores s JOIN experience_sharing_stores e ON e.id=s.id AND s.name=e.name AND s.owner_id IS NULL AND s.logo_url=e.logo_url AND s.status='active')<>3 THEN RAISE EXCEPTION 'SHARING_STORE_CHANGED'; END IF;
 IF (SELECT count(*) FROM products p JOIN experience_sharing_posts e ON e.product_id=p.id AND e.store_id=p.store_id AND e.cover_url=p.cover_url AND e.title=p.name AND p.status='active' AND p.metadata->>'source'='experience-20260916-v1')<>30 THEN RAISE EXCEPTION 'SHARING_PRODUCTS_CHANGED'; END IF;
 IF (SELECT max(version_no) FROM market_experience_versions)<>1 OR NOT EXISTS(SELECT 1 FROM market_experience_versions WHERE id='{old_version}' AND status='published' AND cache_version='61f8ba42-e881-52c1-acc9-e5099da8a79f') THEN RAISE EXCEPTION 'SHARING_MARKET_CHANGED'; END IF;
END $guard$;
-- Public store presentation profiles only: no issuer/subject, login credential or grant.
INSERT INTO profiles(id,display_name,bio,avatar_url,account_domain)
SELECT publisher_id,name,description||' 店铺体验分享展示身份，未开通登录。',public_logo,'store' FROM experience_sharing_stores;
-- Preserve the original image bytes, use same-origin paths accepted by public search.
UPDATE stores s SET logo_url=e.public_logo FROM experience_sharing_stores e WHERE s.id=e.id;
UPDATE products p SET cover_url=e.public_cover FROM experience_sharing_posts e WHERE p.id=e.product_id;
INSERT INTO creation_projects(id,user_id,product_id,title,public_title,public_body,cover_asset_ref,content_kind,status,publication_status,moderation_status,visibility,publication_version,related_product_ids,payload,published_at,publication_review_note)
SELECT id,publisher_id,product_id,title,title,body,public_cover,'product','published','published','active','public',1,ARRAY[product_id],
jsonb_build_object('source','{VERSION}','testOnly',true,'aiGenerated',true,'imageOrigin','built-in-image-gen','publisherType','store','publisherStoreId',store_id,'publisherProfileId',publisher_id,'productId',product_id,'coverAssetRef',public_cover,'publicationMode','user-authorized-staging-fixture'),now(),
'用户要求以体验店身份发布测试素材；生成图片已视觉检查。此记录为体验数据导入，不是短信登录或阿里云机审验收。'
FROM experience_sharing_posts;
INSERT INTO creation_assets(id,project_id,asset_type,url,metadata)
SELECT asset_id,id,'image',public_cover,jsonb_build_object('source','{VERSION}','testOnly',true,'aiGenerated',true) FROM experience_sharing_posts;
INSERT INTO content_publication_events(id,creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint,metadata)
SELECT event_id,id,NULL,'system','staging_fixture_import',NULL,'published',0,1,'用户明确授权体验店素材展示与商品关联；不代表真实商家登录发布或自动审核通过','{VERSION}:'||id,
md5(row_to_json(p)::text),jsonb_build_object('source','{VERSION}','publisher_profile_id',publisher_id,'store_id',store_id,'product_id',product_id,'automatedModerationPerformed',false,'testOnly',true) FROM experience_sharing_posts p;
-- New market version preserves the old edition unchanged for rollback.
INSERT INTO market_experience_versions(id,version_no,label,status,cache_version,layout,published_at)
VALUES('{market_id}',2,'日常穿搭与首饰 · 体验店精选','published','{market_cache}','{{"density":"compact","source":"{VERSION}"}}'::jsonb,now());
INSERT INTO market_experience_items(id,version_id,item_key,item_type,sort_order,store_id,title,subtitle,asset_url,payload,is_enabled)
SELECT gen_random_uuid(),'{market_id}',item_key,item_type,sort_order+200,store_id,title,subtitle,asset_url,payload,is_enabled FROM market_experience_items WHERE version_id='{old_version}';
INSERT INTO market_experience_items(id,version_id,item_key,item_type,sort_order,store_id,title,subtitle,asset_url,payload)
SELECT id,'{market_id}',key,type,sort,store_id,title,subtitle,asset,payload FROM jsonb_to_recordset((SELECT data->'marketItems' FROM experience_sharing_input)) AS i(id uuid,key text,type text,sort integer,store_id uuid,title text,subtitle text,asset text,payload jsonb);
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$ BEGIN
 IF EXISTS(SELECT 1 FROM creation_projects c JOIN experience_sharing_posts e ON c.id=e.id JOIN products p ON p.id=c.product_id WHERE c.user_id<>e.publisher_id OR p.store_id<>e.store_id OR c.related_product_ids<>ARRAY[e.product_id]) THEN RAISE EXCEPTION 'SHARING_ASSOCIATION_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM profiles p JOIN experience_sharing_stores e ON p.id=e.publisher_id WHERE p.identity_issuer IS NOT NULL OR p.identity_subject IS NOT NULL OR p.account_domain<>'store') THEN RAISE EXCEPTION 'SHARING_LOGIN_IDENTITY_UNEXPECTED'; END IF;
END $verify$;
SELECT json_build_object('version','{VERSION}','posts',(SELECT count(*) FROM creation_projects WHERE payload->>'source'='{VERSION}'),'publisherProfiles',3,'loginAccountsCreated',0,'marketVersion',2,'newMarketItems',9,'imageReferencesNormalized',33);
"""
(HERE/'sharing.sql').write_bytes(sql.encode('utf-8'))
manifest['sqlSha256']=hashlib.sha256(sql.encode()).hexdigest()
(HERE/'sharing-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n','utf-8')
print(json.dumps({'posts':len(posts),'storePublishers':len(stores),'marketItems':len(items),'sqlSha256':manifest['sqlSha256']}))
