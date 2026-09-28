"""Read-only evidence from an already established, guarded maintenance owner.

This module cannot start a database, release a helper, retry SQL or authorize
recovery. Its caller must establish the stopped-writer and owned-source boundary.
"""
import copy

ROLES = {"app-db", "identity-db"}


def require(value, code="REVIEW_POSTSTOP_REFUSED"):
    if value is not True:
        raise ValueError(code)


def bindings(databases, guard):
    require(set(databases) == ROLES and guard() is True)
    result = {role: db.binding() for role, db in databases.items()}
    require(len({bound[0]["containerId"] for bound in result.values()}) == 2, "REVIEW_POSTSTOP_DATABASES_NOT_DISTINCT")
    require(len({db.expected_identity for db in databases.values()}) == 2, "REVIEW_POSTSTOP_IDENTITIES_NOT_DISTINCT")
    require(guard() is True)
    return result


def verify_identities(databases, guard):
    bound = bindings(databases, guard)
    for role in ("app-db", "identity-db"):
        require(databases[role].verify_identity() is True)
        require(bindings(databases, guard) == bound, "REVIEW_POSTSTOP_SOURCE_CHANGED")
    return bound


def collect(databases, guard, prior, idle_module, drain, digest):
    frozen = copy.deepcopy(prior)
    require(databases["app-db"].expected_identity == frozen["host"]["database_identity"] and
            databases["identity-db"].expected_identity == frozen["host"]["identity_database_identity"])
    bound = verify_identities(databases, guard)
    # App identity, original audit, current policy, AI drain and legacy business
    # counters share ONE repeatable-read transaction. The two DBs are not a
    # distributed snapshot; identity-db is checked again around that app read.
    evidence = databases["app-db"].transition_evidence(frozen, idle_module=idle_module)
    require(bindings(databases, guard) == bound, "REVIEW_POSTSTOP_SOURCE_CHANGED")
    require(databases["identity-db"].verify_identity() is True)
    require(bindings(databases, guard) == bound, "REVIEW_POSTSTOP_SOURCE_CHANGED")
    require(evidence["audit_state"] in ("committed", "absent", "conflict"))
    policy, counters = evidence["policy"], evidence["global_idle"]
    require(type(policy["settings"]["enabled"]) is bool)
    require(type(counters) is dict and set(counters) == idle_module.IDLE_KEYS and
            all(type(n) is int and 0 <= n <= 2**53 - 1 for n in counters.values()))
    assessment = drain.assess(evidence["drain"])
    global_blockers = [{"kind": key, "count": counters[key]} for key in sorted(counters) if counters[key]]
    report = {"status": "review-policy-poststop-evidence", "priorOperation": digest(frozen),
        "databaseVerified": True, "databaseIdentities": {role: db.expected_identity for role, db in databases.items()},
        "sourceSha256": digest(bound), "policySha256": digest(policy),
        "commit": {"committed": "committed", "absent": "unproven", "conflict": "conflict"}[evidence["audit_state"]],
        "policyMatch": "before" if policy == frozen["before"] else "after" if policy == frozen["after"] else "changed",
        "paused": policy["settings"]["enabled"] is False, "drain": copy.deepcopy(evidence["drain"]),
        "aiDrained": assessment["drained"], "aiBlockers": assessment["blockers"],
        "globalIdle": not global_blockers, "globalBlockers": global_blockers,
        "databaseWrites": 0, "containersChanged": False, "automaticRetry": False,
        "resumeAuthorized": False, "deploymentAuthorized": False}
    require(guard() is True)
    return {"report": report, "privatePolicySnapshot": copy.deepcopy(policy)}
