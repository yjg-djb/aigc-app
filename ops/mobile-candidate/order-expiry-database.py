"""Fixed read-only schema probe in the existing bound database adapter."""
import hashlib
from pathlib import Path
import types

raw = Path(__file__).with_name('session-review-database.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '96d59151cb7cb253f1c4d500dee44878ea3f3db7a4a8abd5579245f49b002259':
    raise ValueError('ORDER_EXPIRY_DATABASE_CHANGED')
BASE = types.ModuleType('private_expiry_database')
exec(compile(raw, 'verified-expiry-database', 'exec'), BASE.__dict__)
LEDGER_SHA = '98ded387167e0321f1fe8e68882e90fe8f597c50187748a7854a3fb793078838'
SCHEMA_SQL = """SELECT json_build_object(
 'count',count(*),'head',max(id),
 'sha256',encode(sha256(convert_to(string_agg(id||':'||checksum,chr(10) ORDER BY id),'UTF8')),'hex'),
 'agentTables',to_regclass('public.agent_runtime_tasks') IS NOT NULL
   AND to_regclass('public.agent_runtime_task_traces') IS NOT NULL,
 'agentGuard',EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
   JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE t.tgrelid=to_regclass('public.agent_runtime_tasks') AND t.tgname='agent_runtime_task_guard'
   AND NOT t.tgisinternal AND t.tgenabled IN('O','A')
   AND n.nspname='public' AND p.proname='guard_agent_runtime_task'))
 FROM (SELECT id,checksum FROM public.app_schema_migrations ORDER BY id LIMIT 124) ledger;"""
EXPECTED = {'count': 123, 'head': '0123_management_account_domains', 'sha256': LEDGER_SHA,
            'agentTables': True, 'agentGuard': True}


def validate_schema(value):
    BASE.require(type(value) is dict and value == EXPECTED and type(value['count']) is int
                 and value['agentTables'] is True and value['agentGuard'] is True)
    return True


class Database(BASE.Database):
    def __init__(self, *args):
        super().__init__(*args)
        self.allowed[SCHEMA_SQL] = 'json'

    def verify_schema(self):
        return validate_schema(self.database(SCHEMA_SQL))
