"""Read-only PostgreSQL fingerprints. Values and identity rows never leave the DB.

The host owns an offline database, not a snapshot taken while login writes continue.
Only fingerprints are returned. Baselines remain in the host's private maintenance data.
"""
import collections
import hashlib
import json
import re

# Session/cache/event rows are expected to change during a Keycloak restart/login.
# Credentials, users, role mappings, realm settings, components/signing keys, and
# every pre-existing client row are deliberately NOT excluded.
VOLATILE = frozenset(('databasechangeloglock', 'jgroups_ping', 'event_entity', 'admin_event_entity',
    'offline_user_session', 'offline_client_session', 'user_session', 'client_session',
    'client_session_auth_status', 'client_session_note', 'client_user_session_note',
    'user_session_note', 'client_session_role', 'client_session_prot_mapper'))


def snapshot(query):
    tables = json.loads(query("SELECT coalesce(json_agg(tablename ORDER BY tablename),'[]') FROM pg_tables WHERE schemaname='public';"))
    if not 0 < len(tables) <= 250 or any(not re.fullmatch('[a-z_][a-z0-9_]*', t) for t in tables):
        raise ValueError('IDENTITY_TABLE_SET_INVALID')
    # One statement gives all row sets the same database snapshot and avoids one
    # Docker exec per table. Names are validated above, never interpolated input.
    statements = ["SELECT '" + table + "' name, coalesce(json_agg(h ORDER BY h),'[]') rows FROM "
        "(SELECT encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex') h FROM public.\"" + table + '\" t) x'
        for table in tables]
    result = json.loads(query('SELECT json_object_agg(name,rows) FROM (' + ' UNION ALL '.join(statements) + ') x;'))
    if set(result) != set(tables): raise ValueError('IDENTITY_TABLE_SET_CHANGED')
    for value in result.values():
        if len(value) > 50000 or any(not isinstance(v, str) or not re.fullmatch('[a-f0-9]{64}', v) for v in value):
            raise ValueError('IDENTITY_ROWS_EXCEED_AUDIT_LIMIT')
    metadata = json.loads(query("""SELECT json_build_object(
      'columns',(SELECT json_agg(c ORDER BY table_name,ordinal_position) FROM
        (SELECT table_name,column_name,row_number() OVER (PARTITION BY table_name ORDER BY ordinal_position) ordinal_position,
          data_type,udt_name,column_default,is_nullable,character_maximum_length,numeric_precision,numeric_scale,collation_name
          FROM information_schema.columns WHERE table_schema='public') c),
      'constraints',(SELECT json_agg(c ORDER BY conname,definition) FROM
        (SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='public'::regnamespace) c),
      'ownersAcl',(SELECT json_agg(c ORDER BY relname) FROM
        (SELECT relname,pg_get_userbyid(relowner) owner,relacl FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','S','v')) c),
      'sequences',(SELECT json_agg(s ORDER BY sequencename) FROM pg_sequences s WHERE schemaname='public'));"""))
    return {'tables': result, 'metadata': metadata}


def preserved(before, after):
    if before['metadata'] != after['metadata'] or before['tables'].keys() != after['tables'].keys():
        return False
    # Existing durable rows must still exist byte-for-byte. New target client rows
    # are checked independently by the exact-configuration management helper.
    return all(not (collections.Counter(rows) - collections.Counter(after['tables'][table]))
               for table, rows in before['tables'].items() if table not in VOLATILE)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


PAYMENT_IDLE_SQL = """BEGIN READ ONLY;
SET LOCAL statement_timeout='8s';
SELECT json_build_object(
 'pendingPayments',(SELECT count(*) FROM payments WHERE status='pending'),
 'queryJobs',(SELECT count(*) FROM payment_query_jobs WHERE status IN ('scheduled','leased','retry_wait')),
 'pendingRefunds',(SELECT count(*) FROM payment_refunds WHERE status IN ('pending','processing')),
 'refundCommands',(SELECT count(*) FROM payment_refund_commands WHERE status IN ('pending','scheduled','leased','retry_wait','processing')));
ROLLBACK;"""


def payment_idle(value):
    return isinstance(value, dict) and set(value) == {'pendingPayments', 'queryJobs', 'pendingRefunds', 'refundCommands'} and all(type(v) is int and v == 0 for v in value.values())
