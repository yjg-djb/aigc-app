"""Bind the switch core's database methods to the verified phase-specific owner.

Lifecycle is supplied by the sealed host controller. This wrapper cannot create
containers, pause operations, stop processes or grant deployment authorization.
"""
import copy


def require(value):
    if value is not True:
        raise ValueError("REVIEW_HOST_DATABASE_BINDING_MISMATCH")


class DatabasePhaseHost:
    def __init__(self, lifecycle, plan, authorization, database):
        self.lifecycle = lifecycle
        self.plan = copy.deepcopy(plan)
        self.authorization = authorization
        self.database = database

    def __getattr__(self, name):
        return getattr(self.lifecycle, name)

    def verify_delivery(self, plan):
        require(plan == self.plan)
        return self.lifecycle.verify_delivery(copy.deepcopy(self.plan))

    def drain(self):
        return self.database().drain()

    def verify_paused_snapshot(self, expected):
        require(expected in (self.plan["before"], self.plan["after"]))
        return self.database().verify_snapshot(expected)

    def migrate(self, sql):
        require(sql == self.plan["sql"])
        return self.database().migrate(copy.deepcopy(self.plan), self.authorization,
            stopped=self.lifecycle.stopped_writers, claim=self.lifecycle.claim_migration)

    def committed(self, event_key, fingerprint, after):
        require((event_key, fingerprint, after) ==
                (self.plan["event_key"], self.plan["fingerprint"], self.plan["after"]))
        return self.database().committed(copy.deepcopy(self.plan))
