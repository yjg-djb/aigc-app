"""Policy database bridge for verified live or maintenance container sources.

No host discovery, credentials, container lifecycle, retries or executable CLI.
The sealed host loader supplies existing ownership guards and exact source modules.
"""
import copy
import hashlib
import json
import re


def require(value, code="REVIEW_DATABASE_REFUSED"):
    if value is not True:
        raise ValueError(code)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                    ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def rows(raw, count):
    require(type(raw) is bytes and 0 < len(raw) <= 262144)

    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value)
            value[key] = item
        return value

    def invalid(_value):
        raise ValueError("REVIEW_DATABASE_REFUSED")

    decoder = json.JSONDecoder(object_pairs_hook=unique, parse_constant=invalid)
    rest, result = raw.decode(), []
    while rest.strip():
        require(len(result) < count)
        item, end = decoder.raw_decode(rest.lstrip())
        result.append(item)
        rest = rest.lstrip()[end:]
    require(len(result) == count)
    return result


IDENTITY = """SELECT jsonb_build_array('ido-designer-maintenance-database-v1',
 c.system_identifier::text,d.oid::text,d.datname)
 FROM pg_catalog.pg_control_system() c CROSS JOIN pg_catalog.pg_database d
 WHERE d.datname=pg_catalog.current_database()"""
PREFIX = """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='2s';
SET LOCAL idle_in_transaction_session_timeout='10s';
SET LOCAL standard_conforming_strings=on;
SET LOCAL search_path=pg_catalog,public;
"""


class PolicyDatabase:
    def __init__(self, common, source, guard, expected_identity, scope, *, transition, drain, drain_sql):
        require(type(expected_identity) is str and re.fullmatch(r"[a-f0-9]{64}", expected_identity) is not None)
        require(type(scope) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,99}", scope) is not None)
        self.C, self.source, self.guard = common, source, guard
        self.expected_identity, self.scope = expected_identity, scope
        self.transition, self.validator, self.drain_sql = transition, drain, drain_sql

    def binding(self):
        # source() comes from the verified runtime reader or DatabaseTakeover.source.
        # That owner verifies labels, volume ownership and stopped application writers.
        require(self.guard() is True)
        source = copy.deepcopy(self.source())
        require(type(source) is dict and set(source) == {"containerId", "image", "user", "database"})
        for key, pattern in (("containerId", r"[a-f0-9]{64}"), ("image", r"sha256:[a-f0-9]{64}"),
                             ("user", r"[a-z][a-z0-9_]{0,62}"), ("database", r"[a-z][a-z0-9_]{0,62}")):
            require(type(source[key]) is str and re.fullmatch(pattern, source[key]) is not None)
        observed = copy.deepcopy(self.C.inspect("container", source["containerId"]))
        require(observed["Id"] == source["containerId"] and observed["Image"] == source["image"])
        require(observed["State"]["Running"] is True and observed["State"]["OOMKilled"] is False)
        require(type(observed["RestartCount"]) is int and observed["RestartCount"] >= 0)
        require(type(observed["State"]["StartedAt"]) is str and bool(observed["State"]["StartedAt"]))
        return source, (observed["Id"], observed["Image"], observed["RestartCount"], observed["State"]["StartedAt"])

    def _execute(self, sql, bound):
        require(self.binding() == bound, "REVIEW_DATABASE_SOURCE_CHANGED")
        source = bound[0]
        raw = self.C.docker(["exec", "-i", "--user", "postgres", source["containerId"], "psql",
            "-X", "--no-password", "-h", "/var/run/postgresql", "-p", "5432", "-U", source["user"],
            "-d", source["database"], "-qAt", "-v", "ON_ERROR_STOP=1"], sql.encode(), timeout=25, limit=262144)
        require(self.binding() == bound, "REVIEW_DATABASE_SOURCE_CHANGED")
        return raw

    def _identity(self, value, database):
        require(type(value) is list and len(value) == 4 and all(type(item) is str for item in value))
        require(value[0] == "ido-designer-maintenance-database-v1" and value[3] == database)
        require(re.fullmatch(r"[0-9]{1,20}", value[1]) is not None and re.fullmatch(r"[0-9]{1,10}", value[2]) is not None)
        actual = hashlib.sha256(json.dumps(value, separators=(",", ":")).encode()).hexdigest()
        require(actual == self.expected_identity, "REVIEW_DATABASE_IDENTITY_MISMATCH")

    def verify_identity(self):
        bound = self.binding()
        identity = rows(self._execute(PREFIX + IDENTITY + ";\nROLLBACK;", bound), 1)[0]
        self._identity(identity, bound[0]["database"])
        return True

    def snapshot(self):
        bound = self.binding()
        sql = PREFIX + IDENTITY + ";\n" + self.transition.snapshot_query(self.scope) + ";\n" + self.drain_sql + "\nROLLBACK;"
        identity, policy, drain = rows(self._execute(sql, bound), 3)
        self._identity(identity, bound[0]["database"])
        require(type(policy) is dict and set(policy) == {"schema", "settings", "allowance", "provision", "bindings"})
        require(type(policy["allowance"]) is dict and policy["allowance"].get("id") == self.scope)
        self.validator.assess(drain)
        return {"identity": identity, "policy": policy, "drain": drain}

    def drain(self):
        return self.snapshot()["drain"]

    def verify_snapshot(self, expected):
        require(self.snapshot()["policy"] == expected, "REVIEW_POLICY_STATE_CHANGED")
        return True

    def migrate(self, plan, authorization, *, stopped, claim):
        # This equality is a binding, not user consent. The outer controller must
        # receive approval for the complete delivery before supplying authorization.
        frozen = copy.deepcopy(plan)
        require(type(authorization) is str and authorization == digest(frozen), "REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
        require(frozen["before"]["allowance"]["id"] == self.scope and frozen["after"]["allowance"]["id"] == self.scope)
        require(frozen["before"]["settings"]["enabled"] is False and frozen["after"]["settings"]["enabled"] is False)
        sql = frozen["sql"]
        require(type(sql) is str and sql.startswith("BEGIN;\n") and sql.count("BEGIN;\n") == 1)
        require(stopped() is True, "REVIEW_WRITERS_NOT_STOPPED")
        observed = self.snapshot()
        require(observed["policy"] == frozen["before"], "REVIEW_POLICY_STATE_CHANGED")
        self.validator.require_drained(observed["drain"])
        bound = self.binding()
        identity = self.transition.literal(json.dumps(observed["identity"]))
        # The identity is checked again INSIDE the write transaction, before the
        # existing CAS migration. A different database can never be written first.
        check = """DO $database_identity$
DECLARE actual jsonb;
BEGIN
 """ + IDENTITY + " INTO actual;\n IF actual IS DISTINCT FROM " + identity + """::jsonb THEN
 RAISE EXCEPTION 'REVIEW_DATABASE_IDENTITY_MISMATCH'; END IF;
END $database_identity$;
"""
        require(stopped() is True, "REVIEW_WRITERS_NOT_STOPPED")
        # Exclusive, durable and fsynced by the existing host journal before SQL.
        require(claim(authorization) is True, "REVIEW_MIGRATION_ALREADY_CLAIMED")
        require(stopped() is True, "REVIEW_WRITERS_NOT_STOPPED")
        raw = self._execute(sql.replace("BEGIN;\n", "BEGIN;\n" + check, 1), bound)
        require(type(raw) is bytes and raw.strip() == b"", "REVIEW_MIGRATION_OUTPUT_INVALID")
        # No retry on timeout, cancellation, receipt loss or post-write drift.
        return True

    def audit_query(self, plan):
        key, fingerprint = plan["event_key"], plan["fingerprint"]
        require(type(key) is str and re.fullmatch(r"review-policy:[A-Za-z0-9._:-]{1,100}", key) is not None)
        require(type(fingerprint) is str and re.fullmatch(r"[a-f0-9]{64}", fingerprint) is not None)
        require(plan["before"]["allowance"]["id"] == self.scope and plan["after"]["allowance"]["id"] == self.scope)
        query = """SELECT coalesce(jsonb_agg(jsonb_build_object('fingerprint',metadata->>'fingerprint',
 'before',before_state,'after',after_state,'action',action,'permission',permission,'resource',resource_id)), '[]'::jsonb)
 FROM public.platform_admin_audit_events WHERE source_event_key=""" + self.transition.literal(key)
        expected = [{"fingerprint": fingerprint, "before": plan["before"], "after": plan["after"],
                     "action": "ai.policy.transition", "permission": "platform.ai.manage", "resource": self.scope}]
        return query, expected

    def committed(self, plan):
        frozen = copy.deepcopy(plan)
        audit, expected = self.audit_query(frozen)
        bound = self.binding()
        identity, actual, records = rows(self._execute(PREFIX + IDENTITY + ";\n" +
            self.transition.snapshot_query(self.scope) + ";\n" + audit + ";\nROLLBACK;", bound), 3)
        self._identity(identity, bound[0]["database"])
        return actual == frozen["after"] and records == expected

    def transition_evidence(self, plan, *, idle_module=None):
        """One RO snapshot: current policy/drain plus the exact historical audit.

        A matching historical audit does not imply the current policy is unchanged.
        Later usage is retained; the recovery plan must separately match current state.
        """
        audit, expected = self.audit_query(copy.deepcopy(plan))
        bound = self.binding()
        idle_sql = "" if idle_module is None else idle_module.IDLE_SQL + "\n"
        sql = (PREFIX + IDENTITY + ";\n" + self.transition.snapshot_query(self.scope) + ";\n" +
               self.drain_sql + "\n" + audit + ";\n" + idle_sql + "ROLLBACK;")
        values = rows(self._execute(sql, bound), 4 if idle_module is None else 5)
        identity, policy, drain, records = values[:4]
        self._identity(identity, bound[0]["database"])
        require(type(policy) is dict and set(policy) == {"schema", "settings", "allowance", "provision", "bindings"})
        require(type(policy["allowance"]) is dict and policy["allowance"].get("id") == self.scope)
        self.validator.assess(drain)
        require(type(records) is list)
        state = "committed" if records == expected else "absent" if records == [] else "conflict"
        result = {"policy": policy, "drain": drain, "audit_state": state}
        if idle_module is not None:
            counts = values[4]
            require(type(counts) is dict and set(counts) == idle_module.IDLE_KEYS and
                    all(type(n) is int and 0 <= n <= 2**53 - 1 for n in counts.values()), "REVIEW_GLOBAL_EVIDENCE_INVALID")
            result["global_idle"] = counts
        return result

    def verify_global_idle(self, verified_module):
        # SQL and key set come from the hash-verified original runtime module,
        # not a plan field or user-supplied query. Retain payment/refund/media gates.
        bound = self.binding()
        identity, counts = rows(self._execute(PREFIX + IDENTITY + ";\n" +
            verified_module.IDLE_SQL + "\nROLLBACK;", bound), 2)
        self._identity(identity, bound[0]["database"])
        require(type(counts) is dict and set(counts) == verified_module.IDLE_KEYS and
                all(type(count) is int and count == 0 for count in counts.values()), "REVIEW_GLOBAL_NOT_IDLE")
        return True
