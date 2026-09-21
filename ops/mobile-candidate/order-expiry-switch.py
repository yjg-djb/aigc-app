"""Fixed image-update switch binding. No CLI or implicit production Host.

Reuse the verified switch algorithm in a private module namespace; never change
the installed session-review plan. Host owns original deployment lock/journal,
backup creation and recovery, systemd selection and receipt/window verification.
"""
import copy
import hashlib
from pathlib import Path
import types

PLAN = {
    'beforeManifest': '8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378',
    'afterManifest': '426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5',
    'afterTemplate': '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0',
    'acceptanceId': 'eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711',
    'schema': '0123_management_account_domains',
    'beforeImage': 'sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563',
    'afterImage': 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e',
    'sourceCommit': '7b4a76a12a5a825b362c9db66dc986a0ec499c84',
    'imageArchiveSha256': '6da78a6f277f03b89089334b6c743340062b18355b5754a19b028d4602349491',
    'scope': 'order-expiry-image-only-0123',
}
FLOW_PIN = 'cecf1500974919a03d1b32c6fac31503fa75495b3f4a0bf43e15f6387b99b539'
raw = Path(__file__).with_name('session-review-switch-flow.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != FLOW_PIN:
    raise ValueError('ORDER_EXPIRY_FLOW_CHANGED')
FLOW = types.ModuleType('private_order_expiry_flow')
exec(compile(raw, 'verified-order-expiry-flow', 'exec'), FLOW.__dict__)
FLOW.PLAN = copy.deepcopy(PLAN)
SwitchFailed = FLOW.SwitchFailed


def require(value):
    if value is not True:
        raise ValueError('ORDER_EXPIRY_SWITCH_REFUSED')


class BoundHost:
    def __init__(self, host):
        self.host = host

    def __getattr__(self, name):
        return getattr(self.host, name)

    def assert_lease_and_plan(self, plan):
        require(plan == PLAN)
        require(self.host.assert_lease_and_plan(copy.deepcopy(PLAN)))
        require(self.host.verify_image_delivery(copy.deepcopy(PLAN)))
        return True

    def verify_restart_prerequisites(self, plan):
        self.assert_lease_and_plan(plan)
        require(self.host.verify_restart_prerequisites(copy.deepcopy(PLAN)))
        # Before stopping, check full ledger AND the independent Agent storage.
        # After stopping, Host must use preserved evidence from the same run.
        require(self.host.verify_schema_and_agent_storage(copy.deepcopy(PLAN)))
        return True

    def verify_all_stopped(self):
        require(self.host.verify_all_stopped())
        self.assert_lease_and_plan(PLAN)
        # Create once at the durable stop intent, or verify the existing bound
        # receipt on recovery. Partial/unknown backup attempts require handoff.
        require(self.host.ensure_final_backup(copy.deepcopy(PLAN)))
        require(self.host.verify_final_backup(copy.deepcopy(PLAN)))
        require(self.host.verify_all_stopped())
        return True

    def select_candidate_closed(self):
        self.assert_lease_and_plan(PLAN)
        self.verify_all_stopped()
        return self.host.select_candidate_closed()

    def start_candidate_once(self):
        self.assert_lease_and_plan(PLAN)
        self.verify_all_stopped()
        return self.host.start_candidate_once()


def execute(host, mode):
    return FLOW.execute(BoundHost(host), mode)
