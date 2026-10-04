import hashlib
import json
import os
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
commands = {
 'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'],
 'mobile-types': ['node', 'node_modules/typescript/bin/tsc', '--noEmit', '-p', 'apps/mobile/tsconfig.json', '--pretty', 'false'],
 'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'],
 'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'],
 'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'],
 'architecture': ['node', 'scripts/check-architecture.mjs'],
 'payment-contracts': ['node', '--test', 'apps/mobile/scripts/payment-contracts.test.mjs', 'apps/mobile/scripts/payment-confirmation.test.mjs',
                       'apps/mobile/scripts/payment-presentation.test.mjs', 'apps/mobile/scripts/wechatpay-action.test.mjs',
                       'apps/mobile/scripts/wechatpay-handoff.test.mjs', 'apps/mobile/scripts/alipay-action.test.mjs',
                       'apps/mobile/scripts/alipay-handoff.test.mjs', 'apps/mobile/scripts/alipay-main-adapter.test.mjs',
                       'apps/mobile/scripts/alipay-runtime.test.mjs', 'apps/mobile/scripts/commerce-read-session.test.mjs'],
 'mobile-lifecycle': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts',
                      'apps/mobile/tests/commerce-read-lifecycle.test.tsx', 'apps/mobile/tests/alipay-main-payment.test.tsx',
                      'apps/mobile/tests/refund-order-client-contracts.test.tsx', 'apps/mobile/tests/payment-missing-intent-recovery.test.tsx', '--reporter=dot'],
}
name = sys.argv[1]
started = time.time()
result = subprocess.run(commands[name], cwd=root, env=os.environ.copy(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(stage / (name + '.txt')).write_bytes(result.stdout)
record = {'kind': 'execution_metadata', 'name': name, 'command': commands[name], 'cwd': str(root),
          'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - started, 2), 'rawLog': name + '.txt',
          'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
if name == 'full-lint' and result.returncode in {0, 1}:
    data = json.loads(result.stdout.decode('utf-8-sig'))
    compact = {'files': len(data), 'errors': sum(f['errorCount'] for f in data), 'warnings': sum(f['warningCount'] for f in data),
               'diagnostics': [{'file': pathlib.Path(f['filePath']).relative_to(root).as_posix(), 'ruleId': m.get('ruleId'),
                                'severity': m['severity'], 'line': m.get('line'), 'message': m['message']} for f in data for m in f['messages']]}
    (stage / 'lint-results.json').write_text(json.dumps(compact, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    record.update({k: compact[k] for k in ['files', 'errors', 'warnings']})
else:
    print(result.stdout.decode('utf-8', errors='replace')[-1800:])
print(json.dumps(record, ensure_ascii=False))
sys.exit(result.returncode)
