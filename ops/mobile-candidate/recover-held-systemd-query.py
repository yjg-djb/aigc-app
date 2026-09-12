"""Preserve the v2 operator and exact path guard; request empty systemd fields explicitly."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import re

OPERATOR = Path('/srv/ido-mobile-candidate-v1/ai-held-forward-switch-20260913-v2/recover-held-forward-runtime-v2.py')
DELIVERY = '0d064ad1ff2585d1f0e0a8f06d87cc0da8d264d39ff1aaca7fd3d5b18dfba46f'
PROGRESS = 'd5ebf500219a7a72f04720bd37c14ba329a3016f535eb2215ad4b850cbbda1d7'

def with_empty_properties(original):
    def systemctl(*args, **kwargs):
        if (len(args) == 3 and args[0] == 'show'
                and args[1] in ('ido-mobile-candidate-v1.service', 'ido-mobile-candidate-v1-recovery.service')
                and args[2] == '--property=ExecStart,ExecStopPost'):
            args = (*args, '--all')
        return original(*args, **kwargs)
    return systemctl

def correct_empty_property_parser(derive):
    def verify_effective(runtime, old, authority):
        derive.verify_runtime(runtime, authority)
        for unit, commands in derive.expected_commands(runtime, authority).items():
            lines = old.systemctl('show', unit, '--property=ExecStart,ExecStopPost', '--all').decode().splitlines()
            derive.require(all('=' in line for line in lines))
            fields = dict(line.split('=', 1) for line in lines)
            derive.require(len(fields) == len(lines) and set(fields) <= set(commands))
            for name, expected in commands.items():
                # systemd may omit a requested empty command array, even with --all.
                # Missing nonempty commands and any unexpected commands still fail.
                if not expected:
                    derive.require(fields.get(name, '') == '')
                    continue
                derive.require(name in fields)
                value = fields[name]
                derive.require(value.count('{') == value.count('}') == 1)
                derive.require([part.strip() for part in re.findall(r'argv\[\]=([^;]+);', value)] == [expected])
                derive.require([part.strip() for part in re.findall(r'path=([^;]+);', value)] == ['/usr/bin/python3'])
    derive.verify_effective = verify_effective
    return derive

def main():
    assert os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01'
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=('check', 'apply', 'finish'))
    args = parser.parse_args()
    raw = OPERATOR.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == '16505672a1b7a3120b33aa796241ccc1411ce9cecd831933c9cb3b978b0b32dd'
    spec = importlib.util.spec_from_file_location('held_v2_query_fix', OPERATOR)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    pinned_load = module.load
    def load(path, pin):
        result = pinned_load(path, pin)
        return correct_empty_property_parser(result) if path == OPERATOR.parent / 'derive-held-forward-runtime-v2.py' else result
    module.load = load
    op = module.operator(DELIVERY)
    original = op.old.systemctl
    op.old.systemctl = with_empty_properties(original)
    try:
        op.acquire()
        if args.mode in ('check', 'apply'):
            assert hashlib.sha256(module.canonical(op.progress.value)).hexdigest() == PROGRESS
            assert not any(event['stage'] == 'start-intent' for event in op.progress.value[module.FIELD]['events'])
        # The original parser still compares every actual command/path byte-for-byte.
        descriptor = json.loads((OPERATOR.parent / 'delivery.json').read_bytes())
        derive = module.load(OPERATOR.parent / 'derive-held-forward-runtime-v2.py', descriptor['files']['derive-held-forward-runtime-v2.py']['sha256'])
        derive.verify_effective(op.n, op.old, op.authority)
        print(json.dumps({'status': 'effective-v2-commands-verified', 'emptyPropertiesExplicit': True}), flush=True)
        result = op.apply() if args.mode == 'apply' else op.finish() if args.mode == 'finish' else op.check()
        print(json.dumps(result), flush=True)
    finally:
        op.old.systemctl = original
        if op.progress:
            op.progress.close()

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        import re
        code = str(error)
        print(json.dumps({'status': 'held-query-fix-stopped', 'errorType': type(error).__name__,
            'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'HELD_QUERY_FIX_FAILED'}), flush=True)
        raise SystemExit(1)
