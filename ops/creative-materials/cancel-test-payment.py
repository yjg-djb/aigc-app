"""Void the sole user-confirmed test attempt; never assert a provider outcome."""
import hashlib
import json
import re

OPERATION = 'materials-test-void-20261008-v1'
AUDIT = 'user_test_void_20261008_v1'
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



def cancel(host,S,M):
    """One explicitly authorized staging test attempt; preserve all provider evidence."""
    host.lease()
    require(host.selected()=='before' and host.health.verify_ready('before',True) is True,'TEST_VOID_RUNTIME_CHANGED')
    require(not host.folder.exists() and not host.folder.is_symlink(),'TEST_VOID_ROLLOUT_ALREADY_STARTED')
    host.live_review()
    counts=host.db.database(host.db_module.IDLE_SQL)
    expected=dict.fromkeys(host.db_module.IDLE_KEYS,0);expected['pendingPayments']=1
    require(counts==expected and all(type(v) is int for v in counts.values()),'TEST_VOID_BUSY_OR_COUNT_CHANGED')
    require(host.db.database(S.PENDING_SQL)=={'pendingIntents':0},'TEST_VOID_GENERATION_BUSY')
    host.db.allowed[SNAPSHOT]='json'
    row=validate(host.db.database(SNAPSHOT))
    folder=host.C.PRIVATE/OPERATION
    require(not folder.exists() and not folder.is_symlink(),'TEST_VOID_ALREADY_CLAIMED_INSPECT_ONLY')
    sql=mutation(row)
    state=host.reader.read();bound=host.db.binding(state)
    folder.mkdir(mode=0o700);host.C.fsync_directory(folder.parent)
    host.C.write_new(folder/'intent.json',host.C.canonical(dict(operation=OPERATION,
        reference=row['reference'],fingerprint=row['fingerprint'],sqlSha256=hashlib.sha256(sql.encode()).hexdigest(),
        providerOutcome='not_asserted',authorization='User confirmed sole pending attempt is their unpaid test and requested disposal on 2026-10-08.')),0o400)
    host.lease()
    require(host.reader.read()==state and host.db.binding(state)==bound,'TEST_VOID_BINDING_CHANGED')
    host.C.docker(['exec','-i','--user','postgres',bound[0],'psql','-X','--no-password',
        '-h','/var/run/postgresql','-p','5432','-U','postgres','-d','ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867',
        '-qAt','-v','ON_ERROR_STOP=1'],sql.encode(),timeout=15,limit=8192)
    query=receipt_sql(row['reference']);host.db.allowed[query]='json'
    receipt=host.db.database(query)
    require(receipt==dict(status='failed',failureCode='USER_CONFIRMED_TEST_VOID',auditSaved=True,
        providerOutcome='not_asserted',orderStatus='cancelled',orderPaymentStatus='unpaid',remainingPending=0),
        'TEST_VOID_RESULT_REQUIRES_INSPECTION')
    require(host.db.verify_idle(host.reader.read()) is True,'TEST_VOID_POSTCHECK_NOT_IDLE')
    host.C.write_new(folder/'complete.json',host.C.canonical(receipt),0o400)
    return dict(status='user-confirmed-test-payment-voided',receipt=receipt,
        paymentRowsChanged=1,orderWrites=0,inventoryWrites=0,providerCalls=0,serviceRestarts=0,mobileBuilds=0)


def run(host,S,M):
    try:return cancel(host,S,M)
    except Exception as error:
        text=str(error);code=text if re.fullmatch('[A-Z0-9_]{1,100}',text) else type(error).__name__
        # An intent or lost response must never be reported as zero database writes.
        claimed=(host.C.PRIVATE/OPERATION/'intent.json').exists()
        return dict(status='test-payment-void-stopped',code=code,automaticRetry=False,
            databaseWrites='unconfirmed' if claimed else 0,providerCalls=0,serviceRestarts=0,mobileBuilds=0)
