"""Fixed public maintenance queries against the bound running app database.

No arbitrary SQL, credentials, review dispatch, retries or writes. Verified
renewal/window modules, runtime templates and a lease/authorization guard are
provided by the outer host loader.
"""
import json
import re

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
ACCEPTANCE = 'eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711'
IDLE_SQL = """SELECT json_build_object(
 'jobs',(SELECT count(*) FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),
 'agent',(SELECT count(*) FROM agent_runtime_tasks WHERE status IN('queued','running')),
 'text',(SELECT count(*) FROM ai_designer_turns WHERE state IN('queued','running')),
 'personal',(SELECT count(*) FROM ai_personal_try_on_media WHERE state IN('reviewing','publishing')),
 'pendingPayments',(SELECT count(*) FROM payments WHERE status='pending'),
 'queries',(SELECT count(*) FROM payment_query_jobs WHERE status IN('scheduled','leased','retry_wait','processing','running')),
 'refunds',(SELECT count(*) FROM payment_refunds WHERE status IN('pending','processing')),
 'refundCommands',(SELECT count(*) FROM payment_refund_commands WHERE status IN('pending','scheduled','leased','retry_wait','processing')));"""
IDLE_KEYS = {'jobs', 'agent', 'text', 'personal', 'pendingPayments', 'queries', 'refunds', 'refundCommands'}
ROW_SQL = ("SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') "
           "FROM ai_agent_safety_reviews r WHERE data_id='" + ACCEPTANCE + "';")
PREFIX = ("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
          "SET LOCAL statement_timeout='8s';\nSET LOCAL lock_timeout='2s';\n"
          "SET LOCAL idle_in_transaction_session_timeout='10s';\n"
          "SET LOCAL search_path=pg_catalog,public;\n")


def require(value):
    if value is not True:
        raise ValueError('SESSION_DATABASE_REFUSED')


def queries(renewal, window):
    from types import SimpleNamespace
    captured = []
    def capture(sql):
        captured.append(sql)
        return {'scope': renewal.SCOPE} if len(captured) == 1 else {}
    # Reuse exact queries of the verified renewal module, with no database I/O.
    renewal.snapshot(SimpleNamespace(database=capture))
    require(len(captured) == 2 and window.ACCEPTANCE == ACCEPTANCE)
    result = {sql: 'json' for sql in [*captured, window.SQL, IDLE_SQL]}
    result[ROW_SQL] = 'digest'
    require(len(result) == 5)
    return result


def decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result)
            result[key] = value
        return result
    def invalid(value):
        raise ValueError('SESSION_DATABASE_REFUSED')
    value = json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)
    require(type(value) is dict)
    return value


class Database:
    def __init__(self, common, runtimes, read_state, guard, renewal, window):
        require(set(runtimes) == {'before', 'after'})
        self.C, self.runtimes, self.read_state, self.guard = common, runtimes, read_state, guard
        self.allowed = queries(renewal, window)

    def binding(self, state):
        candidates = [r for r in self.runtimes.values()
                      if r['manifest']['newTemplateSha256'] == state.get('runtimeTemplateSha256')]
        require(len(candidates) == 1)
        runtime = candidates[0]
        runtime['state'].validate(state, ID, AUTHORITY)
        require(state['status'] == 'ready' and state['pending'] is None)
        identifier = state['resources']['container']['app-db']
        require(type(identifier) is str and re.fullmatch('[a-f0-9]{64}', identifier) is not None)
        value = self.C.inspect('container', identifier)
        require(value['Id'] == identifier and value['Image'] == runtime['template']['compose']['services']['app-db']['image']
                and value['State']['Running'] is True and value['State']['OOMKilled'] is False
                and value['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                and value['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'app-db'
                and type(value['RestartCount']) is int and value['RestartCount'] >= 0
                and type(value['State']['StartedAt']) is str and bool(value['State']['StartedAt']))
        return identifier, value['Image'], value['RestartCount'], value['State']['StartedAt']

    def database(self, sql):
        require(type(sql) is str and sql in self.allowed)
        require(self.guard())
        before = self.read_state()
        bound = self.binding(before)
        raw = self.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
                             '-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres',
                             '-d', 'ido_mobile_candidate_' + ID, '-qAt', '-v', 'ON_ERROR_STOP=1'],
                            (PREFIX + sql + '\nROLLBACK;\n').encode(), timeout=15, limit=65536)
        require(type(raw) is bytes and 0 < len(raw) <= 65536)
        require(self.guard())
        require(self.read_state() == before and self.binding(before) == bound)
        if self.allowed[sql] == 'digest':
            value = raw.decode('ascii').strip()
            require(re.fullmatch('[a-f0-9]{64}', value) is not None)
            return value
        return decode(raw)

    def verify_idle(self, observed):
        require(self.read_state() == observed)
        value = self.database(IDLE_SQL)
        require(set(value) == IDLE_KEYS and all(type(count) is int and count == 0 for count in value.values()))
        require(self.read_state() == observed)
        return True
