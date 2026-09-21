"""Fixed read-only successor SQL over the runtime's actual bound app-db ID.

Verified loader supplies runtime/state modules and lease/authorization guard.
No arbitrary SQL, network credentials, migrations or writable transaction.
"""
import hashlib
import json
from pathlib import Path
import re
import types

raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-database.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '96d59151cb7cb253f1c4d500dee44878ea3f3db7a4a8abd5579245f49b002259':
    raise ValueError('DESIGNER_SUCCESSOR_DATABASE_CHANGED')
BASE = types.ModuleType('private_designer_successor_database')
exec(compile(raw, 'verified-designer-successor-database', 'exec'), BASE.__dict__)
TEMPLATE = '3a1420f599bb0e3e040852d16ed4374241a9d87c2ead4c7afb93106005893096'
SCHEMA = '0138_designer_order_intents'
# Extracted from fixed image 9c96fb8fcf49...; 127 exact id:checksum rows.
LEDGER = {'count': 127, 'head': SCHEMA, 'sha256': 'ed4de846f83f986f75656c3c0fb029bc61a39048b9a468b5bc8e33f1f3d67b63'}
SQL = """SELECT pg_advisory_xact_lock(1908202608);
SELECT json_build_object(
 'identity',json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname),
 'ledger',(SELECT json_build_object('count',count(*),'head',max(id),
   'sha256',encode(sha256(convert_to(string_agg(id||':'||checksum,chr(10) ORDER BY id),'UTF8')),'hex'))
   FROM (SELECT id,checksum FROM public.app_schema_migrations ORDER BY id LIMIT 128) bounded))
FROM pg_catalog.pg_control_system() c CROSS JOIN pg_catalog.pg_database d
WHERE d.datname=pg_catalog.current_database();"""


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_SUCCESSOR_DATABASE_REFUSED')


class SuccessorDatabase(BASE.Database):
    def __init__(self, common, runtime, read_state, guard, expected_identity):
        require(re.fullmatch('[a-f0-9]{64}', expected_identity) is not None)
        require(runtime['manifest']['newTemplateSha256'] == TEMPLATE and runtime['manifest']['schema'] == SCHEMA)
        require(runtime['state'].RUNTIME.TEMPLATE_SHA256 == TEMPLATE)
        require(callable(read_state) and callable(guard))
        self.C, self.runtimes, self.read_state, self.guard = common, {'after': runtime}, read_state, guard
        self.expected_identity, self.allowed = expected_identity, {SQL: 'json'}

    def readback(self):
        value = self.database(SQL)
        require(set(value) == {'identity', 'ledger'})
        identity, ledger = value['identity'], value['ledger']
        require(type(identity) is list and len(identity) == 4 and all(type(v) is str for v in identity))
        require(identity[0] == 'ido-designer-maintenance-database-v1'
                and re.fullmatch('[0-9]{1,20}', identity[1]) is not None
                and re.fullmatch('[0-9]{1,10}', identity[2]) is not None
                and identity[3] == 'ido_mobile_candidate_' + BASE.ID)
        require(hashlib.sha256(json.dumps(identity, separators=(',', ':')).encode()).hexdigest() == self.expected_identity)
        require(type(ledger) is dict and ledger == LEDGER and type(ledger['count']) is int)
        return {'state': 'target', 'schema': SCHEMA, 'databaseIdentity': self.expected_identity, 'admissionOpened': False}
