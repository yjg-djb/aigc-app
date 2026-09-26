"""Void the sole user-confirmed test attempt; never assert a provider outcome."""
import hashlib
import json
import os
import re
import socket
import sys
import types
from pathlib import Path

CONTROL = Path('/home/ecs-user/creation-display-rollout-v1.py')
CONTROL_SHA = 'be729f1321c76a24b982af06b94d80a39c387be7c37b552d03e98a504bc0dc22'
OPERATION = 'creation-display-test-void-20260927-v1'
AUDIT = 'user_test_void_20260927_v1'
FIELDS = """json_build_object(
 'payment',encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex'),
 'order',encode(sha256(convert_to(to_jsonb(o)::text,'UTF8')),'hex'),
 'queries',(SELECT coalesce(json_agg(to_jsonb(j) ORDER BY j.id),'[]'::json)
   FROM public.payment_query_jobs j WHERE j.payment_id=p.id))"""
SNAPSHOT = """SELECT json_build_object('candidates',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT encode(sha256(convert_to(p.id::text,'UTF8')),'hex') AS reference,
 encode(sha256(convert_to((""" + FIELDS + """)::text,'UTF8')),'hex') AS fingerprint,
 o.status AS "orderStatus",o.payment_status AS "orderPaymentStatus",
 (o.payment_anomaly IS NULL) AS "noAnomaly",(o.payment_due_at<=now()) AS expired,
 (p.completed_at IS NULL AND jsonb_typeof(p.metadata)='object'
   AND NOT p.metadata ? '""" + AUDIT + """') AS eligible,
 (SELECT count(*) FROM public.payment_provider_events e WHERE e.payment_id=p.id) AS events,
 (SELECT count(*) FROM public.payment_refunds r WHERE r.payment_id=p.id) AS refunds,
 (SELECT count(*) FROM public.payment_query_jobs j WHERE j.payment_id=p.id
   AND (j.status<>'dead_letter' OR j.lease_owner IS NOT NULL OR j.lease_until IS NOT NULL)) AS "unsafeQueries"
 FROM public.payments p JOIN public.orders o ON o.id=p.order_id
 WHERE p.status='pending' ORDER BY p.id LIMIT 2) r;"""


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def validate(snapshot):
    rows = snapshot.get('candidates')
    require(type(rows) is list and len(rows) == 1, 'TEST_PAYMENT_NOT_UNIQUE')
    row = rows[0]
    require(all(type(row.get(k)) is str and re.fullmatch('[a-f0-9]{64}', row[k]) is not None
                for k in ('reference', 'fingerprint')), 'TEST_PAYMENT_SNAPSHOT_INVALID')
    require(row.get('orderStatus') == 'cancelled' and row.get('orderPaymentStatus') == 'unpaid'
            and row.get('noAnomaly') is True and row.get('expired') is True, 'TEST_ORDER_NOT_CANCELLED_UNPAID_EXPIRED')
    require(row.get('eligible') is True and all(type(row.get(k)) is int and row[k] == 0
            for k in ('events', 'refunds', 'unsafeQueries')), 'TEST_PAYMENT_REQUIRES_REVIEW')
    return row


def mutation(row):
    validate({'candidates': [row]})
    return """BEGIN;
SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s';
SET LOCAL idle_in_transaction_session_timeout='10s'; SET LOCAL search_path=pg_catalog,public;
DO $void$
DECLARE p public.payments%ROWTYPE; o public.orders%ROWTYPE; actual text; changed integer;
BEGIN
 SELECT * INTO STRICT p FROM public.payments WHERE status='pending';
 IF encode(sha256(convert_to(p.id::text,'UTF8')),'hex') <> '""" + row['reference'] + """'
 THEN RAISE EXCEPTION 'TEST_PAYMENT_TARGET_CHANGED'; END IF;
 SELECT * INTO STRICT o FROM public.orders WHERE id=p.order_id FOR UPDATE;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p.id FOR UPDATE;
 PERFORM 1 FROM public.payment_query_jobs j WHERE j.payment_id=p.id ORDER BY j.id FOR UPDATE;
 SELECT encode(sha256(convert_to((""" + FIELDS + """)::text,'UTF8')),'hex') INTO actual;
 IF actual <> '""" + row['fingerprint'] + """' OR p.status IS DISTINCT FROM 'pending'
   OR o.status IS DISTINCT FROM 'cancelled' OR o.payment_status IS DISTINCT FROM 'unpaid'
   OR o.payment_anomaly IS NOT NULL OR o.payment_due_at IS NULL OR o.payment_due_at>now()
   OR p.completed_at IS NOT NULL OR jsonb_typeof(p.metadata) IS DISTINCT FROM 'object'
   OR p.metadata ? '""" + AUDIT + """'
   OR EXISTS(SELECT 1 FROM public.payment_provider_events e WHERE e.payment_id=p.id)
   OR EXISTS(SELECT 1 FROM public.payment_refunds r WHERE r.payment_id=p.id)
   OR EXISTS(SELECT 1 FROM public.payment_query_jobs j WHERE j.payment_id=p.id
     AND (j.status<>'dead_letter' OR j.lease_owner IS NOT NULL OR j.lease_until IS NOT NULL))
 THEN RAISE EXCEPTION 'TEST_PAYMENT_TARGET_CHANGED'; END IF;
 UPDATE public.payments SET status='failed',failure_code='USER_CONFIRMED_TEST_VOID',
   completed_at=transaction_timestamp(),updated_at=transaction_timestamp(),
   metadata=metadata||jsonb_build_object('""" + AUDIT + """',jsonb_build_object(
     'operation','""" + OPERATION + """','providerOutcome','not_asserted',
     'reason','User explicitly confirmed the sole pending attempt is their test and requested cancellation.',
     'recordedAt',transaction_timestamp(),'snapshotSha256',actual,
     'before',jsonb_build_object('status',p.status,'failure_code',p.failure_code,
       'completed_at',p.completed_at,'updated_at',p.updated_at),
     'beforeMetadataSha256',encode(sha256(convert_to(p.metadata::text,'UTF8')),'hex')))
 WHERE id=p.id;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'TEST_VOID_COUNT_INVALID'; END IF;
END $void$;
COMMIT;
"""


def receipt_sql(reference):
    require(re.fullmatch('[a-f0-9]{64}', reference) is not None, 'TEST_PAYMENT_REFERENCE_INVALID')
    return """SELECT json_build_object('status',p.status,'failureCode',p.failure_code,
 'auditSaved',p.metadata ? '""" + AUDIT + """','providerOutcome',p.metadata->'""" + AUDIT + """'->>'providerOutcome',
 'orderStatus',o.status,'orderPaymentStatus',o.payment_status,
 'remainingPending',(SELECT count(*) FROM public.payments WHERE status='pending'))
 FROM public.payments p JOIN public.orders o ON o.id=p.order_id
 WHERE encode(sha256(convert_to(p.id::text,'UTF8')),'hex')='""" + reference + """';"""


def load_host():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'TEST_VOID_WRONG_HOST')
    raw = CONTROL.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == CONTROL_SHA, 'TEST_VOID_CONTROLLER_CHANGED')
    control = types.ModuleType('verified_control')
    exec(compile(raw, str(CONTROL), 'exec'), control.__dict__)  # noqa: S102 - fixed digest of delivered controller.
    own = {name: control.module('void_' + name.replace('.', '_'), source, Path('/verified-memory') / name)
           for name, source in control.unpack().items()}
    helper, derive = own['stage-support.py'], own['derive-runtime.py']
    expected = derive.derive(lambda name: helper.safe_read(Path(derive.BEFORE) / name, protected=True))
    def installed(name, digest=None):
        content = helper.safe_read(control.OLD / name, protected=True)
        require(digest is None or control.sha(content) == digest, 'TEST_VOID_INSTALLED_TOOL_CHANGED')
        return control.module('void_installed_' + name.replace('/', '_'), content, control.OLD / name)
    installer = installed('designer-orders/maintenance-installation.py',
        'f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3')
    installed('management/ai-operations-installation.py',
        '5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c').configure(installer)
    sources = installer.verify(control.OLD_MANIFEST)
    def verified(name):
        require(installer.verify(control.OLD_MANIFEST) == sources, 'TEST_VOID_INSTALLED_TOOL_CHANGED')
        return control.module('void_verified_' + name.replace('/', '_'), sources[name], control.OLD / name)
    cls = own['rollout-switch.py'].host_class(verified('management/switch-management-login-runtime.py'),
        derive, expected, own['operations-support.py'], own['rollout-database.py'])
    return cls(verified('designer-orders/maintenance-host-entry.py'), installer, control.OLD_MANIFEST, derive)


def cancel(host):
    host.lease()
    require(host.selected() == 'before' and host.health.verify_ready('before', True) is True,
            'TEST_VOID_RUNTIME_CHANGED')
    require(not host.folder.exists(), 'TEST_VOID_ROLLOUT_ALREADY_STARTED')
    ledger = host.ledger_module.classify(host.db.database(host.ledger_module.SQL),
        host.entry.IDENTITIES['databaseIdentity'], 'ido_mobile_candidate_' + host.C.ID)
    require(ledger['state'] == 'target', 'TEST_VOID_DATABASE_CHANGED')
    counts = host.db.database(host.db_module.IDLE_SQL)
    expected = dict.fromkeys(host.db_module.IDLE_KEYS, 0)
    expected['pendingPayments'] = 1
    require(counts == expected and all(type(v) is int for v in counts.values()), 'TEST_VOID_BUSY_OR_COUNT_CHANGED')
    host.db.allowed[SNAPSHOT] = 'json'
    row = validate(host.db.database(SNAPSHOT))
    folder = host.C.PRIVATE / OPERATION
    require(not folder.exists() and not folder.is_symlink(), 'TEST_VOID_ALREADY_CLAIMED_INSPECT_ONLY')
    sql = mutation(row)
    state = host.reader.read()
    bound = host.db.binding(state)
    folder.mkdir(mode=0o700)
    host.C.fsync_directory(folder.parent)
    host.C.write_new(folder / 'intent.json', host.C.canonical({'operation': OPERATION,
        'reference': row['reference'], 'fingerprint': row['fingerprint'],
        'sqlSha256': hashlib.sha256(sql.encode()).hexdigest(), 'providerOutcome': 'not_asserted'}), 0o400)
    host.lease()
    require(host.reader.read() == state and host.db.binding(state) == bound, 'TEST_VOID_BINDING_CHANGED')
    host.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres', '-d', 'ido_mobile_candidate_' + host.C.ID,
        '-qAt', '-v', 'ON_ERROR_STOP=1'], sql.encode(), timeout=15, limit=8192)
    query = receipt_sql(row['reference'])
    host.db.allowed[query] = 'json'
    receipt = host.db.database(query)
    require(receipt == {'status': 'failed', 'failureCode': 'USER_CONFIRMED_TEST_VOID', 'auditSaved': True,
        'providerOutcome': 'not_asserted', 'orderStatus': 'cancelled', 'orderPaymentStatus': 'unpaid',
        'remainingPending': 0}, 'TEST_VOID_RESULT_REQUIRES_INSPECTION')
    require(host.db.verify_idle(host.reader.read()) is True, 'TEST_VOID_POSTCHECK_NOT_IDLE')
    host.C.write_new(folder / 'complete.json', host.C.canonical(receipt), 0o400)
    return {'status': 'user-confirmed-test-payment-voided', 'receipt': receipt,
        'providerCalls': 0, 'orderWrites': 0, 'inventoryWrites': 0, 'serviceRestarts': 0}


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['cancel-confirmed-test'], 'TEST_VOID_EXPLICIT_MODE_REQUIRED')
        host = load_host()
        try:
            print(json.dumps(cancel(host), sort_keys=True))
        finally:
            host.close()
    except Exception as error:  # noqa: BLE001 - redact failures at the CLI boundary and exit nonzero.
        code = str(error)
        print('TEST_VOID_STOPPED: ' + (code if re.fullmatch('[A-Z0-9_]{1,100}', code) else type(error).__name__)
              + '; preserve output; do not retry cancellation blindly.', file=sys.stderr)
        raise SystemExit(1) from None
