"""Bounded controller contract; deliberately no production host or credentials.

Host methods must verify immutable runtime/config hashes and persist dispatch
claims before mutations. An ambiguous migration response is reconciled by audit,
never retried. Any failure leaves admission closed for explicit recovery.
"""

import re

from app.models.invocations import digest


def authorization_digest(plan):
    for side in ("before", "after"):
        runtime = plan["runtime"][side]
        if (
            not re.fullmatch(r"sha256:[a-f0-9]{64}", runtime["agent_image"])
            or not re.fullmatch(r"[a-f0-9]{64}", runtime["manifest_sha256"])
            or runtime["policy_version"] != str(plan[side + "_version"])
        ):
            raise ValueError("REVIEW_SWITCH_DELIVERY_INVALID")
    return digest(plan)


def switch(host, plan, authorization):
    operation = authorization_digest(plan)
    if authorization != operation:
        raise ValueError("REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
    host.verify_delivery(plan)
    # Durable exclusive claim prevents duplicate/restarted switch invocations.
    host.claim(operation)
    try:
        host.close_admission()
        host.drain()
        host.stop_workers()
        host.verify_stopped()
        host.verify_paused_snapshot(plan["before"])
        host.record("migration-dispatch", plan["fingerprint"])
        try:
            host.migrate(plan["sql"])
        except Exception:
            # Exact audit fingerprint plus current binding state is required.
            # Readback failure also leaves the gate closed; no SQL resubmission.
            if not host.committed(
                plan["event_key"], plan["fingerprint"], plan["after"]
            ):
                raise
        host.verify_paused_snapshot(plan["after"])
        host.select_verified_runtime(plan["runtime"]["after"])
        host.start_workers()
        host.verify_health_and_policy(plan["after"], plan["runtime"]["after"])
        host.record("healthy-before-reopen", plan["fingerprint"])
        host.reopen_admission()
        host.record("complete", plan["fingerprint"])
    except BaseException:
        host.close_admission()
        raise
    return {"status": "switched", "paidCalls": 0}
