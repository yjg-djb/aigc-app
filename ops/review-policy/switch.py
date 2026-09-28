"""Bounded controller contract; deliberately no production host or credentials.

Host methods must verify immutable runtime/config hashes and persist dispatch
claims before mutations. An ambiguous migration response is reconciled by audit,
never retried. Any failure leaves admission closed for explicit recovery.
"""

import builtins
import hashlib
import importlib.util
import json
import re
from pathlib import Path


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                    ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def _drain_validator():
    spec = importlib.util.spec_from_file_location("review_policy_drain", Path(__file__).with_name("drain.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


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


def switch(host, plan, authorization, *, drain_validator=None):
    operation = authorization_digest(plan)
    if authorization != operation:
        raise ValueError("REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
    validator = _drain_validator() if drain_validator is None else drain_validator
    host.verify_delivery(plan)
    # Durable exclusive claim prevents duplicate/restarted switch invocations.
    host.claim(operation)
    try:
        host.close_admission()
        if plan.get("recovery", {}).get("entry") == "stopped":
            # There is no running app-db. The recovery lifecycle proves the
            # stopped entry, then reads policy/drain through verified takeover.
            if host.verify_stopped_entry() is not True:
                raise ValueError("REVIEW_STOPPED_ENTRY_UNPROVEN")
        else:
            validator.require_drained(host.drain())
        host.stop_workers()
        host.verify_stopped()
        # The existing supervisor also stops app-db. Use the verified takeover
        # owner for post-stop reads/migration, never the former container name.
        host.prepare_database()
        # Re-read after stopping workers: the first snapshot is not a lasting fence.
        validator.require_drained(host.drain())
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
        # Retire maintenance helpers without removing business volumes before
        # runtime selection/start, which requires exclusive volume ownership.
        host.release_database()
        host.select_verified_runtime(plan["runtime"]["after"])
        host.start_workers()
        host.verify_health_and_policy(plan["after"], plan["runtime"]["after"])
        host.record("healthy-before-reopen", plan["fingerprint"])
        host.reopen_admission()
        host.record("complete", plan["fingerprint"])
    except BaseException as failure:
        try:
            host.close_admission()
        except BaseException as close_error:
            try:
                host.stop_failed_execution()
            except BaseException as stop_error:
                raise builtins.BaseExceptionGroup("REVIEW_SWITCH_AND_CLEANUP_FAILED",
                    [failure, close_error, stop_error]) from stop_error
            raise builtins.BaseExceptionGroup("REVIEW_SWITCH_AND_CLEANUP_FAILED", [failure, close_error]) from close_error
        try:
            host.stop_failed_execution()
        except BaseException as stop_error:
            raise builtins.BaseExceptionGroup("REVIEW_SWITCH_AND_CLEANUP_FAILED", [failure, stop_error]) from stop_error
        raise
    return {"status": "switched", "paidCalls": 0}
