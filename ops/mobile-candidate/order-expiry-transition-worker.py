"""Verified service-user transition worker for the fixed expiry runtime pair.

Outer loader must verify this module and installed source files. This module
neither starts services nor supplies maintenance authorization.
"""
import hashlib
from pathlib import Path
import types

ROOT = Path(__file__).parent
raw = (ROOT / 'session-review-transition-worker.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '98bd2e74323a900c05c453813476a59cf3a5aea1e86b704729677bdcd3fce12b':
    raise ValueError('ORDER_EXPIRY_WORKER_CHANGED')
BASE = types.ModuleType('private_expiry_transition_worker')
exec(compile(raw, 'verified-expiry-transition-worker', 'exec'), BASE.__dict__)
BEFORE = Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1/runtime')
AFTER = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1/runtime')
TOOLS = Path('/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1/mobile-candidate')
BASE.PINS = {
    'old-runtime': (BEFORE / 'linux-runtime.py', '6adddfefe58d0fd75fe58533abaac837cbdab3bc16777e72df8210c3a6edb6e6'),
    'new-runtime': (AFTER / 'linux-runtime.py', '05cf9804e5521ed755b63a772ce15e8b43cc04f51d032dd625e57dda9c16fa67'),
    'old-state': (BEFORE / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'new-state': (AFTER / 'linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
    'transition': (TOOLS / 'order-expiry-state-transition.py', 'f98725023f5d7287d2f99460f0adbb1eba95e6cfb4d3922450f36662e1581a85'),
    'channel': (TOOLS / 'session-review-transition-channel.py', 'e3fab7441fdf408965024d097bd74f052ed1df84e2a7b1b8b4c69adb365a2f67'),
}
PINS = BASE.PINS
load_sources = BASE.load_sources
StateTransitionWorker = BASE.StateTransitionWorker
