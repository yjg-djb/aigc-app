"""Pure serve() control-flow reproduction; no Docker, Linux fixture or host use."""
import hashlib
import importlib.util
import json
from pathlib import Path
import types

SOURCE = Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112/staged-owner.py')
spec = importlib.util.spec_from_file_location('review_original_staged_owner', SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class StopEvent:
    flag = False

    def is_set(self):
        return self.flag

    def wait(self, seconds):
        return self.flag


event = StopEvent()
calls = []


def failed_check():
    calls.append('health-check-failed')
    event.flag = True  # SIGTERM races with a genuine health failure.
    raise ValueError('synthetic-health-failure')


def stopped():
    calls.append('stop-confirmed')
    return {'status': 'staged-stopped'}


owner = types.SimpleNamespace(start=lambda: calls.append('start'), check=failed_check, stop=stopped,
                              phase=types.SimpleNamespace(value={'phase': 'db-ready'}),
                              journal=types.SimpleNamespace(snapshot={'resources': {'container': {}, 'network': {}}}),
                              attachments={})
result = module.DbOnlyOwner.serve(owner, event)
proof = dict(sourceSha256=hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
             evidenceScope='pure-original-serve-control-flow-only', calls=calls,
             genuineFailureInjected=True, simultaneousStopRequested=True, result=result,
             originalFailureMasked=result['status'] == 'staged-owner-stopped',
             dockerCalled=False, hostExecution=False)
print(json.dumps(proof, sort_keys=True))
