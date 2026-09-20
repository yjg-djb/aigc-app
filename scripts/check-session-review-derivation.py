"""Offline verification against a hash-pinned public deployment snapshot.

No remote calls, generated files, credential reads, installation or activation.
Snapshot values are base64 bytes keyed by manifest-relative file paths.
"""
import argparse
import base64
import importlib.util
import json
from pathlib import Path


def check(snapshot):
    source = Path(__file__).resolve().parents[1] / 'ops/mobile-candidate/derive-session-review-runtime.py'
    spec = importlib.util.spec_from_file_location('session_review_derivation', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if snapshot.stat().st_size > 32 * 1024 * 1024:
        raise ValueError('SNAPSHOT_TOO_LARGE')
    encoded = json.loads(snapshot.read_text(encoding='utf-8-sig'))
    if not isinstance(encoded, dict) or len(encoded) != 82:
        raise ValueError('SNAPSHOT_FILE_SET_INVALID')
    original = {k: base64.b64decode(v, validate=True) for k, v in encoded.items()}
    derived = module.derive(original.__getitem__)
    assert derived == module.derive(original.__getitem__), 'NONDETERMINISTIC_DERIVATION'
    assert set(derived) == set(original), 'FILE_SET_CHANGED'
    parent = json.loads(original[module.MANIFEST])
    manifest = json.loads(derived[module.MANIFEST])
    for field in ('images', 'schema', 'reviewAcceptanceRenewal', 'managementIntegration', 'newCallLimits'):
        assert manifest[field] == parent[field], 'UNRELATED_MANIFEST_CHANGE'
    assert b'SESSION_REVIEW_USE_BOUND_SWITCH_OPERATOR' in derived['deploy.py']
    # Every source file, including the large probe fixture, is integrity-bound.
    for name in original:
        corrupted = dict(original)
        corrupted[name] += b' '
        try:
            module.derive(corrupted.__getitem__)
        except ValueError:
            pass
        else:
            raise AssertionError('TAMPERED_SOURCE_ACCEPTED')
    return {'status': 'offline-verified-not-approved', 'files': len(derived),
            'changedFiles': sorted(k for k in derived if derived[k] != original[k]),
            'manifestSha256': module.sha(derived[module.MANIFEST]),
            'installerSha256': module.sha(derived['deploy.py']),
            'templateSha256': manifest['newTemplateSha256'],
            'tamperedInputsRejected': len(original), 'deterministic': True,
            'serverModified': False, 'moderationCalls': 0, 'deploymentReady': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.snapshot), sort_keys=True))
