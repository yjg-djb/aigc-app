"""Read-only payment expiry observation using the already uploaded, pinned v2 collector."""

import copy
import hashlib
import os
import stat

BASE_SHA = "09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c"
BASE_PATH = "/home/ecs-user/creation-review11-database-observation-v2.py"
SQL = (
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


def configure(ns):
    expected = copy.deepcopy(ns["EXPECTED"])
    expected["activitySql"] = SQL
    expected["activityKeys"] = ["pending", "matchesPriorExpiryFilter"]
    expected["activitySqlSha256"] = hashlib.sha256(SQL.encode()).hexdigest()
    ns["EXPECTED"] = ns["inputs"](expected)
    original = ns["collect"]

    def observe(snapshot, docker, sealed):
        result = original(snapshot, docker, sealed)
        counts = result.pop("activityCounts")
        ns["require"](counts["matchesPriorExpiryFilter"] <= counts["pending"], "PAYMENT_COUNTS")
        result.update(
            format="ido-review11-payment-expiry-observation-v1",
            status="creation-review11-payment-expiry-observed",
            partialScope="database-identity-ledger-four-table-catalogs-payment-expiry",
            paymentCounts=counts,
            remainingPending=counts["pending"] - counts["matchesPriorExpiryFilter"],
            baseActivityCountsRechecked=False,
            providerStatusVerified=False,
            automaticReleaseAuthorized=False,
            baseCollectorSha256=BASE_SHA,
            paymentRuleSource=(
                "631f201c90eafcd9560931a756e0b5f4a7f4556c:"
                "ops/creation-review10-release-20261020/switch.py:31-38"
            ),
            sourcePinsScope=(
                "inherited database ledger and catalog; payment rule separately referenced"
            ),
        )
        return result

    ns["collect"] = observe
    return ns


def main():
    fd = os.open(BASE_PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size != 75683:
            raise SystemExit("PAYMENT_OBSERVATION_BASE_FILE")
        raw = stream.read(75684)
    if hashlib.sha256(raw).hexdigest() != BASE_SHA:
        raise SystemExit("PAYMENT_OBSERVATION_BASE_CHANGED")
    ns = {"__name__": "sealed_review11_payment_base"}
    exec(compile(raw, "sealed-review11-database-observation-v2", "exec"), ns)
    return configure(ns)["main"]()


if __name__ == "__main__":
    raise SystemExit(main())
