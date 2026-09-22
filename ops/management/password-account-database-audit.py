"""Exact durable additions for the initial three password accounts.

The host must hold the database offline and supply its verified baseline and
private journal. This does not authorize maintenance or reopening admission.
Existing profile components are deliberately unsupported by this initial path.
No password hashes, salts or credential contents leave PostgreSQL.
"""
import collections
import hashlib
import json
import re


def require(value):
    if value is not True:
        raise ValueError('ACCOUNT_DATABASE_AUDIT_REFUSED')


def literal(value):
    require(isinstance(value, str) and len(value) <= 8192)
    return "convert_from(decode('" + value.encode().hex() + "','hex'),'UTF8')"


def exact_additions(before, after, allowed, volatile):
    """Neither removals nor arbitrary new durable rows are permitted."""
    require(before['metadata'] == after['metadata'])
    require(before['tables'].keys() == after['tables'].keys())
    require(set(allowed) <= before['tables'].keys() and not set(allowed) & set(volatile))
    for table, rows in before['tables'].items():
        if table in volatile:
            continue
        added = allowed.get(table, [])
        require(all(isinstance(item, str) and re.fullmatch('[a-f0-9]{64}', item) is not None for item in added))
        require(collections.Counter(after['tables'][table]) == collections.Counter(rows) + collections.Counter(added))
    return True


def verify(query, before, after, targets, receipt, profile_intent, volatile):
    require(receipt['status'] == 'private-accounts-created-admin-revoked' and receipt['adminRevoked'] is True)
    require(len(targets) == 3 and {t['domain'] for t in targets} == {'consumer', 'store', 'platform'})
    require(len(receipt['accounts']) == 3)
    require(len({a['subject'] for a in receipt['accounts']}) == 3)
    allowed = {}

    def rows(table, predicate, fields):
        require(table in {'user_entity', 'credential', 'user_required_action', 'user_role_mapping', 'component', 'component_config'})
        result = json.loads(query("SELECT coalesce(json_agg(json_build_object('hash',encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex')," + fields + ")),'[]') FROM public." + table + ' t WHERE ' + predicate + ';'))
        allowed.setdefault(table, []).extend(row['hash'] for row in result)
        return result

    for target in targets:
        require(target['realm'] == ('ido-candidate-34bcd68236c945dcaa6c181b1d505867' if target['domain'] == 'consumer' else 'ido-' + target['domain']))
        account = [a for a in receipt['accounts'] if a['domain'] == target['domain']]
        require(len(account) == 1)
        account = account[0]
        require(account['realm'] == target['realm'] and account['username'] == target['username'])
        subject = account['subject']
        require(isinstance(subject, str) and re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', subject) is not None)
        sid = literal(subject)
        user = rows('user_entity', 't.id=' + sid,
            "'valid',t.realm_id=(SELECT id FROM realm WHERE name=" + literal(target['realm']) + ") AND t.username=" + literal(target['username']) +
            " AND t.first_name=" + literal(target['displayName']) + " AND t.last_name=" + literal(target['domain']) +
            " AND t.enabled AND NOT t.email_verified AND t.email IS NULL AND t.federation_link IS NULL AND t.service_account_client_link IS NULL AND t.not_before=0")
        require(len(user) == 1 and user[0]['valid'] is True)
        credentials = rows('credential', 't.user_id=' + sid, "'type',t.type,'priority',t.priority")
        require(len(credentials) == 1 and credentials[0]['type'] == 'password' and credentials[0]['priority'] == 10)
        actions = rows('user_required_action', 't.user_id=' + sid, "'action',t.required_action")
        expected = ['UPDATE_PASSWORD'] if target['domain'] == 'consumer' else ['CONFIGURE_TOTP', 'UPDATE_PASSWORD']
        require(sorted(a['action'] for a in actions) == sorted(expected))
        roles = rows('user_role_mapping', 't.user_id=' + sid,
            "'valid',EXISTS(SELECT 1 FROM keycloak_role r JOIN realm d ON d.id=r.realm_id WHERE r.id=t.role_id AND d.name=" + literal(target['realm']) + " AND r.name=" + literal('default-roles-' + target['realm']) + " AND NOT r.client_role)")
        require(len(roles) == 1 and roles[0]['valid'] is True)

    consumer = next(t for t in targets if t['domain'] == 'consumer')
    require(profile_intent['realm'] == consumer['realm'] and profile_intent['operation'] == 'make-email-optional' and profile_intent['maximumUpdates'] == 1)
    digest = lambda value: hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    require(digest(profile_intent['before']) == profile_intent['beforeSha256'])
    expected_profile = json.loads(json.dumps(profile_intent['before']))
    emails = [a for a in expected_profile['attributes'] if a['name'] == 'email']
    require(len(emails) == 1 and set(emails[0]['required']) == {'roles'})
    require(bool(emails[0]['required']['roles']) and set(emails[0]['required']['roles']) <= {'user', 'admin'})
    del emails[0]['required']
    require(digest(expected_profile) == profile_intent['afterSha256'])
    components = rows('component', "t.realm_id=(SELECT id FROM realm WHERE name=" + literal(consumer['realm']) + ") AND t.provider_type='org.keycloak.userprofile.UserProfileProvider'",
        "'id',t.id,'name',t.name,'provider',t.provider_id,'parent',t.parent_id,'realm',t.realm_id,'subType',t.sub_type")
    require(len(components) == 1)
    component = components[0]
    require(component['name'] is None and component['provider'] == 'declarative-user-profile' and component['parent'] == component['realm'] and component['subType'] is None)
    configs = rows('component_config', 't.component_id=' + literal(component['id']), "'name',t.name,'value',t.value")
    require(len(configs) == 1 and configs[0]['name'] == 'kc.user.profile.config' and json.loads(configs[0]['value']) == expected_profile)
    # Exact reconciliation also rejects retained bootstrap-admin rows, unrelated
    # accounts, roles, profile settings and any modification to old credentials.
    exact_additions(before, after, allowed, volatile)
    return {'status': 'password-account-database-audit-passed', 'accounts': 3,
            'existingDurableRowsUnchanged': True, 'onlyDeclaredAdditions': True,
            'hostLifecycleAcceptance': False}
