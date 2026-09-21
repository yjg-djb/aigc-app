"""Expiry events in the original Progress file and lock, preserving old history.

The baseline is a read-only verified live digest, not a runtime option.
No CLI, new lock, service invocation or automatic baseline adoption.
"""
import hashlib
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).parent
PIN = '95bd6a06bf5756160736ae5d3d318d6dd2848393d782d3d805709c6ffc582011'
raw = (ROOT / 'session-review-switch-journal.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != PIN:
    raise ValueError('ORDER_EXPIRY_JOURNAL_ALGORITHM_CHANGED')
old = b"'ido-session-review-switch-v1'"
if raw.count(old) != 2:
    raise ValueError('ORDER_EXPIRY_JOURNAL_FORMAT_CHANGED')
raw = raw.replace(old, b"'ido-order-expiry-switch-v1'")
BASE = types.ModuleType('private_order_expiry_journal')
exec(compile(raw, 'verified-order-expiry-journal', 'exec'), BASE.__dict__)
BASE.FIELD = 'orderExpirySwitch'
BASE.BASELINE_REVISION = 225
BASE.BASELINE_SHA = '4933195f7c8a265b651c65b8bd46f9ddc770922bd7b13a5140d57f58d3cc73a0'
spec = importlib.util.spec_from_file_location('expiry_journal_plan', ROOT / 'order-expiry-switch.py')
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)
FIELD = BASE.FIELD
canonical = BASE.canonical


class SwitchJournal(BASE.SwitchJournal):
    def __init__(self, common, progress, plan):
        BASE.require(plan == binding.PLAN)
        super().__init__(common, progress, plan)
