\set ON_ERROR_STOP 1
BEGIN;
DO $$ BEGIN IF current_database() !~ '^ido_verify_[a-z0-9_]+$' THEN RAISE EXCEPTION 'isolated fixture only'; END IF; END $$;
\ir upgrade.sql
\ir upgrade.sql
\ir commit-audit.sql
\ir upgrade.sql
\ir commit-audit.sql
SET LOCAL repair.issuer = 'https://identity.example.test/store';
SET LOCAL repair.subject = 'first';
SET LOCAL repair.shop = 'Test Workroom';
SET LOCAL repair.company = 'Test Company';
INSERT INTO profiles(id,account_domain,identity_issuer,identity_subject,display_name) VALUES
 ('1799f4b354705639995c07769784c4a6','store',current_setting('repair.issuer'),'first','Owner'),
 ('367c60b33e8c56c6a1070261083eb268','store',current_setting('repair.issuer'),'second','Other');
INSERT INTO stores(id,owner_id,name,slug,store_type,status,application) VALUES
 ('10000000-0000-4000-8000-000000000001','1799f4b354705639995c07769784c4a6','Test Workroom','test-workroom','merchant','draft','{"entity_name":"Test Company","entity_type":"company"}'),
 ('10000000-0000-4000-8000-000000000002','367c60b33e8c56c6a1070261083eb268','Other','test-other','merchant','draft','{}');
INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id)
 SELECT owner_id,'store',current_setting('repair.issuer'),'first','Owner',id FROM stores WHERE slug='test-workroom';
INSERT INTO trust_private_files(id,owner_id,store_id,purpose,file_name,content_type,byte_length,sha256,bytes,source_event_key)
 SELECT id,owner_id,id,'business_license','test.png','image/png',20,encode(sha256(repeat('a',20)::bytea),'hex'),repeat('a',20)::bytea,'shopfix:'||id
 FROM stores WHERE slug IN ('test-workroom','test-other');
\ir restore-license.sql
\ir restore-license.sql
SET LOCAL ido.book.actor='1799f4b354705639995c07769784c4a6';
SET LOCAL ido.book.issuer='https://identity.example.test/store';
SET LOCAL ido.book.subject='first';
SET LOCAL ido.book.domain='store';
SAVEPOINT original_draft;
SET LOCAL ROLE ido_management_operations;
SET LOCAL search_path=pg_catalog,ido_management_ops,pg_temp;
SET LOCAL ido.book.scope='store.onboarding.read';
DO $test$
DECLARE
 a jsonb; rev text; r text; k uuid:=gen_random_uuid(); shop text:='10000000-0000-4000-8000-000000000001';
 form jsonb:='{"name":"Test Workroom","store_type":"merchant","description":"Test","logo_url":"","application":{"license_file_id":"10000000-0000-4000-8000-000000000001"}}';
BEGIN
 SELECT state INTO STRICT a FROM ido_management_ops.onboarding();
 rev:=a->>'revision';
 ASSERT rev IS NOT NULL AND a->>'authorized'='false' AND a#>>'{store,application,license_file_id}'=shop;
 ASSERT (SELECT count(*) FROM ido_trust.store_read_file(shop::uuid))=1;
 ASSERT (SELECT count(*) FROM ido_trust.store_read_file('10000000-0000-4000-8000-000000000002'))=0;
 PERFORM set_config('ido.book.scope','store.onboarding.submit',true);
 SELECT outcome INTO STRICT r FROM ido_management_ops.submit_application('Owner',form,NULL,k,repeat('a',64));
 ASSERT r='changed';
 BEGIN
   PERFORM * FROM ido_management_ops.submit_application('Owner',jsonb_set(form,'{application,license_file_id}','"10000000-0000-4000-8000-000000000002"'),rev,k,repeat('a',64));
   RAISE EXCEPTION 'foreign file accepted';
 EXCEPTION WHEN SQLSTATE 'P4243' THEN NULL; END;
 FOR i IN 1..2 LOOP
   SELECT outcome,state INTO STRICT r,a FROM ido_management_ops.submit_application('Owner',form,rev,k,repeat('a',64));
   ASSERT r='ok' AND a#>>'{store,id}'=shop AND a#>>'{store,status}'='pending' AND a->>'authorized'='false';
 END LOOP;
 SELECT outcome INTO STRICT r FROM ido_management_ops.submit_application('Owner',form,rev,k,repeat('b',64));
 ASSERT r='changed';
 SELECT outcome INTO STRICT r FROM ido_management_ops.submit_application('Owner',form,rev,gen_random_uuid(),repeat('c',64));
 ASSERT r='bound';
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
SET LOCAL search_path=pg_catalog,public,pg_temp;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM stores WHERE owner_id='1799f4b354705639995c07769784c4a6')=1;
 ASSERT (SELECT status FROM stores WHERE slug='test-other')='draft';
END $$;
-- Seed an independent rejected fixture without faking an unaudited pending -> rejected review.
ROLLBACK TO original_draft;
UPDATE stores SET status='rejected',rejection_reason='Retry' WHERE slug='test-workroom';
SET LOCAL ROLE ido_management_operations;
SET LOCAL search_path=pg_catalog,ido_management_ops,pg_temp;
SET LOCAL ido.book.scope='store.onboarding.submit';
DO $$ DECLARE r text; rev text; BEGIN
 SELECT state->>'revision' INTO STRICT rev FROM ido_management_ops.onboarding();
 SELECT outcome INTO STRICT r FROM ido_management_ops.submit_application('Owner','{"name":"Test Workroom","store_type":"merchant","description":"Test","logo_url":"","application":{}}',rev,gen_random_uuid(),repeat('f',64));
 ASSERT r='ok';
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
SET LOCAL search_path=pg_catalog,public,pg_temp;
UPDATE management_accounts SET store_id='10000000-0000-4000-8000-000000000002' WHERE id='1799f4b354705639995c07769784c4a6';
UPDATE stores SET status='draft' WHERE slug='test-workroom';
SET LOCAL ROLE ido_management_operations;
DO $$ DECLARE r text; BEGIN
 SELECT outcome INTO STRICT r FROM ido_management_ops.submit_application('Owner','{"application":{}}',NULL,gen_random_uuid(),repeat('a',64));
 ASSERT r='bound';
END $$;
ROLLBACK;
\echo PASS: prebound draft, scoped license, pending replay, conflict, rejected resubmission and wrong binding
