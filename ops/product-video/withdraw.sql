-- Withdraw only this new post; retain all assets, interaction data and audit events.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('product-video-20261007-v1',0));
SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' FOR UPDATE;
DO $guard$ BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR NOT EXISTS(SELECT 1 FROM creation_projects WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4' AND payload->>'source'='product-video-20261007-v1'
 AND publication_status='published' AND publication_version=1)
 THEN RAISE EXCEPTION 'ROLLBACK_TARGET_CHANGED'; END IF;
END $guard$;
UPDATE creation_projects SET status='withdrawn',publication_status='withdrawn',visibility='private',publication_version=2,updated_at=now()
 WHERE id='8b0ac706-f89b-5302-bf32-e6cc733a43b4';
INSERT INTO content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint)
 VALUES('bc8561f6-7caf-5a30-9aae-a1f1bae9574a','8b0ac706-f89b-5302-bf32-e6cc733a43b4','system','staging_fixture_withdraw','published','withdrawn',1,2,
 '撤回本次商品介绍视频','product-video-20261007-v1:withdraw','3d1de6adbaec3369b1804505ed27052e9fa2f4c3d0178fe8584b6b0cb4203907');
COMMIT;
