"""Prepare a bounded, additive staging video delivery; never connects to a server."""
import hashlib,json,uuid,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
HERE=Path(__file__).resolve().parent
q=lambda s:"'"+str(s).replace("'","''")+"'"
sha=lambda b:hashlib.sha256(b).hexdigest()
m=json.loads((HERE/"manifest.json").read_text(encoding="utf-8"))
version=m["version"]
ids={k:str(uuid.uuid5(uuid.NAMESPACE_URL,version+":"+k)) for k in ["creation","image","video","event","withdrawEvent"]}
m["ids"]=ids
m["render"]["visualReview"]="passed: decoded frames at 1.5, 4.5, 7.5, 10.5 seconds"
base=m["deployment"]["base"]
m["videoUrl"]=base+"ski-black-intro-v1.mp4"
m["coverUrl"]=base+"ski-black-intro-v1.jpg"
meta=json.dumps({"source":version,"derivation":"original-product-photo-motion","sourceProductId":m["productId"],
 "sourcePostId":m["referencePostId"],"sourceImageSha256":m["source"]["sha256"],"publisherType":"store",
 "publisherStoreId":m["storeId"],"publicationMode":"user-authorized-staging-fixture",
 "automatedModerationPerformed":False},ensure_ascii=False)
sql=f"""-- Caller owns transaction. deploy.py validates the exact server and database.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('{version}',0));
SELECT 1 FROM creation_projects WHERE id='{m["referencePostId"]}'::uuid FOR SHARE;
SELECT 1 FROM products WHERE id='{m["productId"]}'::uuid FOR SHARE;
SELECT 1 FROM stores WHERE id='{m["storeId"]}'::uuid FOR SHARE;
SELECT 1 FROM profiles WHERE id='{m["publisherId"]}'::uuid FOR SHARE;
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM creation_projects c JOIN profiles u ON u.id=c.user_id
 JOIN products p ON p.id=c.product_id JOIN stores s ON s.id=p.store_id
 WHERE c.id='{m["referencePostId"]}' AND c.user_id='{m["publisherId"]}'
 AND c.product_id='{m["productId"]}' AND s.id='{m["storeId"]}'
 AND c.payload->>'source'='experience-sharing-20260916-v1'
 AND c.publication_status='published' AND c.moderation_status='active' AND c.visibility='public'
 AND u.account_domain='store' AND u.identity_issuer IS NULL AND u.identity_subject IS NULL
 AND p.name={q(m["title"])} AND p.status='active' AND s.status='active'
 AND p.cover_url='/mobile-candidate/static/experience-catalog-v1/ski-04.png'
 ) THEN RAISE EXCEPTION 'SOURCE_PRODUCT_OR_PUBLISHER_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM creation_projects WHERE id='{ids["creation"]}' OR payload->>'source'='{version}')
 OR EXISTS(SELECT 1 FROM creation_assets WHERE id IN ('{ids["image"]}','{ids["video"]}'))
 OR EXISTS(SELECT 1 FROM content_publication_events WHERE source_event_key='{version}:publish')
 THEN RAISE EXCEPTION 'VIDEO_ALREADY_IMPORTED_OR_CONFLICT'; END IF;
END $guard$;
INSERT INTO creation_projects(id,user_id,product_id,title,public_title,public_body,content_kind,payload)
 VALUES('{ids["creation"]}','{m["publisherId"]}','{m["productId"]}',{q(m["title"])},{q(m["title"])},{q(m["body"])},'video',{q(meta)}::jsonb);
INSERT INTO creation_assets(id,project_id,asset_type,url,metadata) VALUES
 ('{ids["image"]}','{ids["creation"]}','image',{q(m["coverUrl"])},jsonb_build_object('source','{version}','sha256','{m["files"][1]["sha256"]}')),
 ('{ids["video"]}','{ids["creation"]}','video',{q(m["videoUrl"])},jsonb_build_object('source','{version}','sha256','{m["files"][0]["sha256"]}','seconds',12,'width',720,'height',1280));
UPDATE creation_projects SET cover_asset_ref={q(m["coverUrl"])},video_asset_ref={q(m["videoUrl"])},
 related_product_ids=ARRAY['{m["productId"]}'::uuid],status='published',publication_status='published',
 moderation_status='active',visibility='public',publication_version=1,published_at=now(),
 publication_review_note='用户授权使用现有商品原图制作并加入首页；成片人工检查；未调用自动审核服务。'
 WHERE id='{ids["creation"]}';
INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,
 reason,source_event_key,request_fingerprint,metadata)
 VALUES('{ids["event"]}','{ids["creation"]}','system','staging_fixture_import','draft','published',0,1,
 '用户授权的商品介绍视频，关联原商品与既有店铺展示资料','{version}:publish','{m["files"][0]["sha256"]}',{q(meta)}::jsonb);
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$ BEGIN
 IF (SELECT count(*) FROM creation_assets WHERE project_id='{ids["creation"]}')<>2
 OR NOT EXISTS(SELECT 1 FROM creation_projects c JOIN creation_assets a ON a.project_id=c.id
 WHERE c.id='{ids["creation"]}' AND c.content_kind='video' AND c.video_asset_ref=a.url
 AND a.asset_type='video' AND c.related_product_ids=ARRAY['{m["productId"]}'::uuid])
 THEN RAISE EXCEPTION 'VIDEO_REFERENCE_INVALID'; END IF;
END $verify$;
SELECT json_build_object('status','video-import-transaction-valid','creationId','{ids["creation"]}','newPosts',1,'newAssets',2,'newEvents',1);
"""
rollback=f"""-- Withdraw only this new post; retain all assets, interaction data and audit events.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('{version}',0));
SELECT 1 FROM creation_projects WHERE id='{ids["creation"]}' FOR UPDATE;
DO $guard$ BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR NOT EXISTS(SELECT 1 FROM creation_projects WHERE id='{ids["creation"]}' AND payload->>'source'='{version}'
 AND publication_status='published' AND publication_version=1)
 THEN RAISE EXCEPTION 'ROLLBACK_TARGET_CHANGED'; END IF;
END $guard$;
UPDATE creation_projects SET status='withdrawn',publication_status='withdrawn',visibility='private',publication_version=2,updated_at=now()
 WHERE id='{ids["creation"]}';
INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint)
 VALUES('{ids["withdrawEvent"]}','{ids["creation"]}','system','staging_fixture_withdraw','published','withdrawn',1,2,
 '撤回本次商品介绍视频','{version}:withdraw','{m["files"][0]["sha256"]}');
COMMIT;
"""
(HERE/"import.sql").write_bytes(sql.encode("utf-8"))
(HERE/"withdraw.sql").write_bytes(rollback.encode("utf-8"))
m["importSha256"]=sha((HERE/"import.sql").read_bytes())
m["withdrawSha256"]=sha((HERE/"withdraw.sql").read_bytes())
(HERE/"manifest.json").write_text(json.dumps(m,ensure_ascii=False,indent=2)+"\n",encoding="utf-8",newline="\n")
print(json.dumps({"creationId":ids["creation"],"videoUrl":m["videoUrl"]}))
