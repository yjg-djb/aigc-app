"""Exact durable identity preservation, except the two approved consumer fields."""
import collections
import json

REALM = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'


def snapshot(audit, query):
    needle = 'row_to_json(t)::text'
    clause = 'FROM public."realm" t'
    def normalized(sql):
        # The audited module constructs one SELECT per table. Rewrite only the
        # known realm fragment; every other durable column remains fingerprinted.
        old = needle + ",'UTF8')),'hex') h " + clause
        replacement = "CASE WHEN t.name='"+REALM+"' THEN (to_jsonb(t)-'sso_idle_timeout'-'sso_max_lifespan')::text ELSE row_to_json(t)::text END"
        if clause in sql:
            if sql.count(old) != 1: raise ValueError('SESSION_AUDIT_SQL_CHANGED')
            sql = sql.replace(old, replacement + ",'UTF8')),'hex') h " + clause)
        return query(sql)
    return audit.snapshot(normalized)


def verify(audit, before, after, query):
    if before['metadata'] != after['metadata'] or before['tables'].keys() != after['tables'].keys():
        raise ValueError('SESSION_IDENTITY_SCHEMA_CHANGED')
    for table, rows in before['tables'].items():
        if table not in audit.VOLATILE and collections.Counter(rows) != collections.Counter(after['tables'][table]):
            raise ValueError('SESSION_IDENTITY_ROWS_CHANGED')
    value = json.loads(query("SELECT json_build_array(sso_idle_timeout,sso_max_lifespan,access_token_lifespan,revoke_refresh_token,refresh_token_max_reuse) FROM realm WHERE name='"+REALM+"';"))
    if value not in ([300,600,60,True,0], [2592000,7776000,60,True,0]):
        raise ValueError('SESSION_POLICY_UNEXPECTED')
    return 'applied' if value[0] == 2592000 else 'unchanged'
