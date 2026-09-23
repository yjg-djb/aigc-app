"""Configure a private, independently verified installer for this exact bundle.

The bootstrap verifies BOTH this source and maintenance-installation.py before
calling configure. Nothing is imported from a manifest-selected path.
"""
from pathlib import Path

ROOT=Path('/srv/ido-mobile-candidate-v1/ai-operations-maintenance-20260923-v1')
EXTRA=frozenset('management/'+name for name in (
    'ai-operations-installation.py','ai-operations-maintenance-entry.py','ai-operations-host.py',
    'ai-operations-container-owner.py','ai-operations-host-readback.py','ai-operations-activation-entry.ts',
    'ai-operations-activation-worker.ts','ai-operations-activation-channel.ts','ai-operations-activation-channel.py',
    'ai-operations-review-dispatch.py','ai-operations-review-worker.mjs','ai-operations-snapshot.py',
    'derive-ai-operations-runtime.py','stage-ai-operations-runtime.py','switch-management-login-runtime.py')) | frozenset((
    'server/candidates/ai-operations-activation.ts','server/candidates/ai-operations-review-bridge.ts'))

def configure(installer):
    installer.ROOT=ROOT
    installer.FILES=installer.FILES|EXTRA
    installer.FORMAT='ido-ai-operations-maintenance-v1'
    installer.MANIFEST='ai-operations-maintenance-manifest.json'
    return installer
