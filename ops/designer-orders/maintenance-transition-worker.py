"""Fixed 0138 service-user worker bundle; outer host owns authorization and lease.

No CLI or deployment actions. Retains the verified worker/channel algorithms.
"""
import hashlib
from pathlib import Path
import types

raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-transition-worker.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '98bd2e74323a900c05c453813476a59cf3a5aea1e86b704729677bdcd3fce12b':
    raise ValueError('DESIGNER_TRANSITION_WORKER_CHANGED')
BASE = types.ModuleType('private_designer_transition_worker')
exec(compile(raw, 'verified-designer-transition-worker', 'exec'), BASE.__dict__)
BEFORE = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1/runtime')
AFTER = Path('/srv/ido-mobile-candidate-v1/designer-orders-0138-20260921-v1/runtime')
TOOLS = Path('/srv/ido-mobile-candidate-v1/designer-maintenance-tools-20260921-v1')
BASE.PINS = {
    'old-runtime': (BEFORE / 'linux-runtime.py', '05cf9804e5521ed755b63a772ce15e8b43cc04f51d032dd625e57dda9c16fa67'),
    'new-runtime': (AFTER / 'linux-runtime.py', '565f7dad3f8a824f65c73249f0670a79ccab36e945ab7ba3f7313f285d327ae5'),
    'old-state': (BEFORE / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'new-state': (AFTER / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'transition': (TOOLS / 'maintenance-state-transition.py', '0a814245714c1308785d4803a6f5c44ac07260320fbc5b8b4f7f45c45ad3c523'),
    'channel': (TOOLS / 'session-review-transition-channel.py', 'e3fab7441fdf408965024d097bd74f052ed1df84e2a7b1b8b4c69adb365a2f67'),
}
PINS = BASE.PINS
load_sources = BASE.load_sources
StateTransitionWorker = BASE.StateTransitionWorker
