"""One read-only database observation; this is not a switch controller or writer barrier.

The exact delivered v2 collector supplies host/file/container/identity/ledger/catalog
checks. Only its activity query, keys and query digest change, together, in memory.
No SQL is accepted from arguments. The original uploaded file is never written.
"""

import copy
import hashlib
import os
import stat

BASE_PATH = "/home/ecs-user/creation-review11-database-observation-v2.py"
BASE_BYTES = 75683
BASE_SHA = "09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c"
BASE_COMMIT = "536b0369d4d9a547fa07b6100682136fcbbfd153"
EXPECTED_SHA = "e1c88bd2ae9afda04826b2bae211e88c68316a468e25046c03db6094d54b1cb8"
ACTIVITY_SHA = "20e5b7906f9d8b9704b7cf4343427b618754414bc05b5b470a46b71df815c95e"
PAYMENT_COMMIT = "efb1c6dcb3263323a836074bd8ad4e5f4f70e3db"
PAYMENT_SHA = "eafc25a7b096a4d3f753f97b6237f09e3f80d471aa7789f933836206ddeaba5b"
PAYMENT_SQL = (
    "SELECT json_build_object(\n"
    " 'pending',(SELECT count(*) FROM public.payments WHERE status='pending'),\n"
    " 'matchesPriorExpiryFilter',(SELECT count(*) FROM public.payments p "
    "JOIN public.orders o ON o.id=p.order_id\n"
    "  WHERE p.status='pending' AND o.status='cancelled' AND o.payment_status='unpaid'\n"
    "  AND p.provider_expires_at IS NOT NULL AND p.provider_expires_at "
    "< current_timestamp - interval '1 hour'\n"
    "  AND o.payment_due_at IS NOT NULL AND o.payment_due_at "
    "< current_timestamp - interval '1 hour'\n"
    "  AND NOT EXISTS(SELECT 1 FROM public.payment_query_jobs j WHERE j.payment_id=p.id\n"
    "   AND j.status IN('scheduled','leased','retry_wait','processing','running'))));\n"
)
TRANSACTION_SQL = """SELECT json_build_object(
 'activeClients',(SELECT count(*) FROM pg_catalog.pg_stat_activity
  WHERE datname=current_database() AND pid<>pg_backend_pid()
  AND backend_type='client backend' AND state='active'),
 'idleInTransaction',(SELECT count(*) FROM pg_catalog.pg_stat_activity
  WHERE datname=current_database() AND pid<>pg_backend_pid()
  AND backend_type='client backend' AND state='idle in transaction'),
 'idleInTransactionAborted',(SELECT count(*) FROM pg_catalog.pg_stat_activity
  WHERE datname=current_database() AND pid<>pg_backend_pid()
  AND backend_type='client backend' AND state='idle in transaction (aborted)'),
 'preparedTransactions',(SELECT count(*) FROM pg_catalog.pg_prepared_xacts
  WHERE database=current_database()));
"""
PAYMENT_KEYS = ("pending", "matchesPriorExpiryFilter")
TRANSACTION_KEYS = (
    "activeClients",
    "idleInTransaction",
    "idleInTransactionAborted",
    "preparedTransactions",
)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def configure(ns):
    original_expected = ns["inputs"](ns["EXPECTED"])
    ns["require"](sha(ns["canonical"](original_expected)) == EXPECTED_SHA, "GATES_BASE_INPUT")
    activity_sql = original_expected["activitySql"]
    ns["require"](
        sha(activity_sql.encode()) == ACTIVITY_SHA and sha(PAYMENT_SQL.encode()) == PAYMENT_SHA,
        "GATES_SQL_SOURCE",
    )
    base_keys = tuple(original_expected["activityKeys"])
    expected = copy.deepcopy(original_expected)
    # Each scalar SELECT is fixed and separately pinned. There is still one outer
    # statement under the original RR READ ONLY transaction, not three observations.
    expected["activitySql"] = (
        "SELECT "
        + " || ".join(
            "(" + ns["valid_select"](part) + ")::jsonb"
            for part in (activity_sql, PAYMENT_SQL, TRANSACTION_SQL)
        )
        + ";\n"
    )
    expected["activityKeys"] = [*base_keys, *PAYMENT_KEYS, *TRANSACTION_KEYS]
    expected["activitySqlSha256"] = sha(expected["activitySql"].encode())
    ns["inputs"](expected)
    expected_digest = sha(ns["canonical"](expected))
    source_evidence = {
        "baseCollector": {"commit": BASE_COMMIT, "bytes": BASE_BYTES, "sha256": BASE_SHA},
        "baseExpectedInputsSha256": EXPECTED_SHA,
        "activitySqlSha256": ACTIVITY_SHA,
        "paymentSql": {"commit": PAYMENT_COMMIT, "bytes": 656, "sha256": PAYMENT_SHA},
        "transactionSqlSha256": sha(TRANSACTION_SQL.encode()),
        "combinedActivitySqlSha256": expected["activitySqlSha256"],
        "paymentRuleSource": (
            "631f201c90eafcd9560931a756e0b5f4a7f4556c:"
            "ops/creation-review10-release-20261020/switch.py:31-38"
        ),
    }
    original_collect = ns["collect"]

    def observe(snapshot, docker, sealed):
        ns["require"](sha(ns["canonical"](sealed)) == expected_digest, "GATES_INPUT_CHANGED")
        result = original_collect(snapshot, docker, sealed)
        counts = result.pop("activityCounts")
        activity = {key: counts[key] for key in base_keys}
        payment = {key: counts[key] for key in PAYMENT_KEYS}
        transactions = {key: counts[key] for key in TRANSACTION_KEYS}
        ns["require"](
            payment["pending"] == activity["pendingPayments"]
            and payment["matchesPriorExpiryFilter"] <= payment["pending"],
            "GATES_PAYMENT_COUNTS",
        )
        remaining = payment["pending"] - payment["matchesPriorExpiryFilter"]
        blockers = [
            "ACTIVITY_NONZERO:" + key
            for key in base_keys
            if key != "pendingPayments" and activity[key] != 0
        ]
        if remaining:
            blockers.append("PAYMENT_RECONCILIATION_REQUIRED")
        blockers.extend(
            "TRANSACTION_NONZERO:" + key for key, count in transactions.items() if count
        )
        result.update(
            format="ido-review11-release-database-gates-v1",
            status="creation-review11-release-database-observed",
            partialScope="identity-ledger-four-table-catalogs-activity-payment-transactions",
            activityCounts=activity,
            paymentCounts=payment,
            transactionCounts=transactions,
            remainingPending=remaining,
            blockerCodes=blockers,
            blockingCountsPresent=bool(blockers),
            baseActivityCountsRechecked=True,
            observationOnly=True,
            writerBarrierEstablished=False,
            compatibilityScopeComplete=False,
            providerStatusVerified=False,
            automaticReleaseAuthorized=False,
            transactionStatisticsAreMvccRows=False,
            transactionStatisticsScope=(
                "current database client backends excluding this query, "
                "plus prepared transactions; "
                "observations cannot establish absence of future or other writers"
            ),
            unverifiedGates=["WRITER_BARRIER", "COMPLETE_COMPATIBILITY_SCAN", "FORMAL_PREFLIGHT"],
            supplementalSqlSources=copy.deepcopy(source_evidence),
            sourcePinsScope="inherited ledger/catalog sources; merged SQL separately pinned",
        )
        return result

    ns["EXPECTED"] = expected
    ns["collect"] = observe
    return ns


def load_base(raw):
    if type(raw) is not bytes or len(raw) != BASE_BYTES or sha(raw) != BASE_SHA:
        raise ValueError("REVIEW11_DATABASE_GATES_BASE_CHANGED")
    ns = {"__name__": "sealed_review11_release_database_base"}
    exec(compile(raw, "sealed-review11-database-observation-v2", "exec"), ns)
    return configure(ns)


def main():
    # Fixed upload reuse only; a later reviewed packager may pass these same held
    # bytes to load_base. No user-selected file, SQL or source tree is accepted.
    fd = os.open(BASE_PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size != BASE_BYTES:
            raise SystemExit("REVIEW11_DATABASE_GATES_BASE_FILE")
        raw = stream.read(BASE_BYTES + 1)
    return load_base(raw)["main"]()


if __name__ == "__main__":
    raise SystemExit(main())
