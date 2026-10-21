"""Synthetic local PostgreSQL: projection-valid values rejected by aggregate budgets."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess

REPO = Path(r'C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
OPS = REPO / 'ops/creation-review11-release-20261021'
DOCKER = [r'C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host',
          'npipe:////./pipe/dockerDesktopLinuxEngine']


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), OPS / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def measure(value):
    stack = [(value, 0)]
    nodes = scalar = maximum_depth = maximum_key = maximum_bits = integer_count = 0
    while stack:
        current, depth = stack.pop()
        nodes += 1
        maximum_depth = max(maximum_depth, depth)
        kind = type(current)
        if kind is str:
            scalar += len(current.encode())
        elif kind is int:
            scalar += 320
            integer_count += 1
            maximum_bits = max(maximum_bits, current.bit_length())
        elif kind is dict:
            scalar += sum(len(key.encode()) + 4 for key in current)
            maximum_key = max([maximum_key, *map(len, current)])
            stack.extend((child, depth + 1) for child in current.values())
        elif kind is list:
            stack.extend((child, depth + 1) for child in current)
        else:
            scalar += 32
    return {'nodes': nodes, 'maximumDepth': maximum_depth, 'maximumKeyCharacters': maximum_key,
            'maximumIntegerBits': maximum_bits, 'integerCount': integer_count,
            'scalarBudgetBytes': scalar,
            'canonicalBytes': len(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                            separators=(',', ':')).encode())}


helper = load('test_database_activity_postgres')
fixture = load('test_process_snapshot_query')
query = load('process-snapshot-query')
aggregate = load('compatibility-process-scan')
transport = load('process-worker-transport')
helper.SCHEMA = fixture.SCHEMA
session = helper.LocalPostgres('')
session.docker = lambda args, data=None, timeout=20: subprocess.run(
    [*DOCKER, *args], input=data, capture_output=True, timeout=timeout)
deep = {}
for _ in range(60):
    deep = {'nested': deep}
cases = (
    ('small-integer-estimate', [{'numbers': [0] * 10000} for _ in range(8)]),
    ('node-count', [{'nodes': [None] * 110000} for _ in range(2)]),
    ('nesting-depth', [deep]),
    ('key-length', [{'k' * 257: 0}]),
    ('integer-bits', [{'integer': 1 << 1024}]),
)
results = []
try:
    session.start()
    for label, rows in cases:
        session.execute('DROP SCHEMA public CASCADE; CREATE SCHEMA public;' + fixture.SCHEMA)
        inserts = []
        for index, row in enumerate(rows, 1):
            inserts.append("('%s',%s::jsonb,'completed')" % (
                '00000000-0000-4000-8000-' + f'{index:012d}', fixture.json_literal(row)))
        session.execute('INSERT INTO public.agent_runtime_tasks VALUES ' + ','.join(inserts) + ';')
        value = json.loads(session.execute(query.build_transaction_sql()))
        snapshot = query.validate_projection_result(value)
        assert value['status'] == 'complete'
        caught = None
        try:
            aggregate.copy_json(snapshot)
        except aggregate.ScanRefused as error:
            caught = str(error)
        assert caught == 'REVIEW11_PROCESS_SCAN_INPUT_LIMIT'
        instance = object.__new__(transport.WorkerTransport)
        instance.aggregate = aggregate.__dict__
        caught_transport = None
        try:
            instance.bounded(snapshot)
        except transport.TransportRefused as error:
            caught_transport = str(error)
        assert caught_transport == 'REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE'
        results.append({'case': label, 'rows': len(rows), 'queryAccepted': True,
                        'aggregateCode': caught, 'transportCode': caught_transport,
                        'querySizeMeasurements': value['limits'], 'measurements': measure(snapshot)})
finally:
    session.close()
assert session.cleanup_confirmed
report = {'status': 'passed', 'cases': results, 'postgresVersion': session.version,
          'sourcePins': {name: hashlib.sha256((OPS / name).read_bytes()).hexdigest() for name in (
              'process-snapshot-query.py', 'compatibility-process-scan.py', 'process-worker-transport.py')},
          'productionCauseUniquelyIdentified': False,
          'scope': 'synthetic JSONB and real projection SQL; not semantic business DTO acceptance',
          'databaseAccessed': 'disposable local PostgreSQL only', 'serverAccessed': False,
          'imagePulls': 0, 'network': 'none', 'containerCleanupConfirmed': True, 'rolloutReady': False}
path = Path(__file__).with_name('input-budget-mismatch-validation.json')
path.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report))
