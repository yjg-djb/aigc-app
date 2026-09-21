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
    'new-runtime': (AFTER / 'linux-runtime.py', '30ebd7ea4598b3918ce50a80880250182a2535086b21165acd3e0b618d17e86a'),
    'old-state': (BEFORE / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'new-state': (AFTER / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'transition': (TOOLS / 'designer-orders/maintenance-state-transition.py', '34b273e4384bccf5d8af9b2d6df3cb7eb09c4ca9ee6c73b54444098ffc07ec48'),
    'channel': (TOOLS / 'mobile-candidate/session-review-transition-channel.py', 'e3fab7441fdf408965024d097bd74f052ed1df84e2a7b1b8b4c69adb365a2f67'),
}
PINS = BASE.PINS
load_sources = BASE.load_sources
StateTransitionWorker = BASE.StateTransitionWorker

# Keep the bounded root reader's filesystem/owner checks unchanged. Only its
# two accepted template hashes differ from the original maintenance release.
raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-host.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != 'b6d35bf16b67de035a85f57846c0d0fcc6995c26ded2682f70a30dfa5e0674be':
    raise ValueError('DESIGNER_STATE_READER_CHANGED')
HOST = types.ModuleType('private_designer_state_reader')
exec(compile(raw, 'verified-designer-state-reader', 'exec'), HOST.__dict__)
HOST.TEMPLATES = {
    'before': '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0',
    'after': '05be9a3f7aee42183a4a681edbff2c349f0592cad97e5682f9126ee01eaad263',
}


def state_reader(sources):
    modules = load_sources(sources)
    return HOST.StateReader({'before': modules['old-state'], 'after': modules['new-state']})
