"""Row fingerprints for the continuous-AI maintenance backup owner.

The caller must hold the SAME exported read-only snapshot for pg_dump and these
queries, as in backup-rehearsal.Snapshot. This module never opens connections,
backs up, restores, changes settings or substitutes for encrypted dump checks.
"""
import hashlib
import json
import re


def fingerprint(snapshot):
    tables = json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) "
        "ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname IN ('public','ai_operations');"))
    if not 0 < len(tables) <= 550 or any(not isinstance(pair,list) or len(pair)!=2
        or pair[0] not in ('public','ai_operations') or not re.fullmatch('[a-z_][a-z0-9_]*',pair[1]) for pair in tables):
        raise ValueError('AI_BACKUP_TABLE_SET_INVALID')
    parts = []
    for schema, table in tables:
        name = schema + '.' + table
        parts.append("SELECT '" + name + "' name,count(*) n,encode(sha256(convert_to("
            "coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM "
            "(SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h "
            'FROM "' + schema + '"."' + table + '" r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM (" + ' UNION ALL '.join(parts) + ') t;'))
    encoded = json.dumps(rows,sort_keys=True,separators=(',',':')).encode()
    return {'format':'ido-ai-operations-snapshot-v1','tables':len(rows),'rows':sum(row['n'] for row in rows),
            'operationsTables':sum(pair[0]=='ai_operations' for pair in tables),'sha256':hashlib.sha256(encoded).hexdigest()}


def configure_backup_owner(backup):
    """Explicitly opt a NEW maintenance instance into both namespaces.

    The owner must use this before BOTH source fingerprint and restored fingerprint.
    Existing installed backup operators remain byte-for-byte unchanged.
    """
    if not callable(getattr(backup,'fingerprint',None)) or not callable(getattr(backup,'restore',None)):
        raise ValueError('AI_BACKUP_OWNER_REQUIRED')
    backup.fingerprint = fingerprint
