"""Write crowdfunding-install.sql and crowdfunding-catalog.sql for creation-review-28 from the committed server schema.

The DDL is taken verbatim from server/storage/postgres/crowdfunding-schema.ts (the text the API verifies at startup),
wrapped in a guard: the exact live database, an advisory lock, and refusal when any of the five tables already exists.
crowdfunding-catalog.json is produced separately by running both files in a postgres:16 container (catalog_review28.sh).
Run from the repository root.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parents[1]
ID = '34bcd68236c945dcaa6c181b1d505867'
TABLES = ('community_settings', 'community_settings_events', 'crowdfunding_campaigns', 'crowdfunding_events', 'crowdfunding_reservations')

ts = (ROOT/'server/storage/postgres/crowdfunding-schema.ts').read_text(encoding='utf-8').replace('\r\n', '\n')
ddl = re.search(r'export const crowdfundingSchema = `([\s\S]*?)`;', ts).group(1)
assert all(word not in ddl.lower() for word in ('drop table', 'drop index', 'delete from', 'truncate', 'update public', 'app_schema_migrations', 'grant '))
listed = "','".join(TABLES)
install = f"""BEGIN;
SET LOCAL search_path=public;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_{ID}' THEN RAISE EXCEPTION 'CROWDFUNDING_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crowdfunding-schema-v1',0));
 IF EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('{listed}')) THEN RAISE EXCEPTION 'CROWDFUNDING_ALREADY_PRESENT'; END IF;
END$$;
{ddl}SELECT 'crowdfunding-installed';
COMMIT;
"""
(OUT/'crowdfunding-install.sql').write_text(install, encoding='utf-8', newline='\n')
vh = (ROOT/'ops/creation-review27-release-20261104/viewing-history-catalog.sql').read_text(encoding='utf-8').replace('\r\n', '\n')
assert vh.count("c.relname IN('viewing_history')") == 1
(OUT/'crowdfunding-catalog.sql').write_text(vh.replace("c.relname IN('viewing_history')", f"c.relname IN('{listed}')"), encoding='utf-8', newline='\n')
print('written', len(install))
