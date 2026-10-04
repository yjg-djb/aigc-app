import json
import os
import hashlib
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8')

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
commands = {'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'], 'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'], 'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'], 'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'], 'architecture': ['node', 'scripts/check-architecture.mjs'], 'runtime-lint': ['node', 'node_modules/eslint/bin/eslint.js', 'server/context/commerce.ts', 'server/storage/postgres/commerce-repository.ts', 'server/storage/postgres/payment-repository.ts', 'server/storage/postgres/refund-order-projection.ts', 'server/storage/postgres/after-sales-repository.ts', 'server/storage/postgres/alipay-refund-business-repository.ts', 'server/storage/postgres/wechatpay-refund-business-repository.ts', 'server/storage/postgres/alipay-refund-command-repository.ts', 'server/storage/postgres/wechatpay-refund-command-repository.ts', 'tests/unit/order-fulfillment-rollup.test.ts', 'apps/mobile/tests/refund-order-client-contracts.test.tsx', 'tests/unit/refund-order-projection.test.ts', 'tests/integration/refund-order-projection-postgres.test.ts', 'tests/fixtures/refund-order-projection.ts'], 'new-test-types': ['node', 'node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--noUncheckedIndexedAccess', '--skipLibCheck', '--allowImportingTsExtensions', '--resolveJsonModule', '--esModuleInterop', '--moduleResolution', 'bundler', '--module', 'esnext', '--target', 'es2023', '--jsx', 'react-jsx', '--lib', 'es2023,dom,dom.iterable', '--types', 'vite/client,vitest/globals,node', 'tests/unit/order-fulfillment-rollup.test.ts', 'tests/unit/refund-order-projection.test.ts', 'tests/integration/refund-order-projection-postgres.test.ts', 'tests/fixtures/refund-order-projection.ts'], 'refund-tests': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/order-fulfillment-rollup', 'tests/unit/refund-order', 'tests/unit/commerce.test.ts', 'tests/unit/commerce-routes', 'tests/unit/commerce-pagination', 'tests/unit/commerce-memory', 'tests/unit/order-operations-read-authority', 'tests/unit/payment-service', 'tests/unit/payment-routes', 'tests/unit/after-sales-refund-routing', 'tests/unit/alipay-refund', 'tests/unit/alipay-server-runtime', 'tests/unit/refund-finance-authorization', 'tests/unit/alipayRefund', 'tests/unit/alipayPaymentCandidate', 'tests/unit/alipayOrderService', 'tests/unit/alipayQuery', 'tests/unit/alipayNotificationContract', 'tests/unit/wechatpay-refund', 'tests/unit/wechatpayRefund', 'tests/unit/wechatpayPaymentFact', 'tests/unit/wechatpayPaymentCandidate', 'tests/unit/after-sales-action-receipt', 'tests/unit/after-sales-operations-controller', 'tests/unit/after-sales-operations-client', 'tests/unit/after-sales-routes', 'tests/unit/after-sale-approved-amount', 'tests/unit/after-sales-settlement', 'tests/unit/physical-commerce-candidate-scheduler', 'tests/unit/refund-command-scheduler', '--reporter=dot']}
name = sys.argv[1]
started = time.time()
env = os.environ.copy()
result = subprocess.run(commands[name], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(stage / (name + '.txt')).write_bytes(result.stdout)
record = {'kind': 'execution_metadata', 'name': name, 'command': commands[name], 'cwd': str(root),
          'exitCode': result.returncode, 'elapsedSeconds': round(time.time()-started, 2),
          'rawLog': name + '.txt', 'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
if name == 'full-lint' and result.returncode in [0, 1]:
    data = json.loads(result.stdout.decode('utf-8-sig'))
    compact = {'files': len(data), 'errors': sum(f['errorCount'] for f in data), 'warnings': sum(f['warningCount'] for f in data),
               'diagnostics': [{'file': pathlib.Path(f['filePath']).relative_to(root).as_posix(), 'ruleId': m.get('ruleId'),
                                'severity': m['severity'], 'line': m.get('line'), 'message': m['message']}
                               for f in data for m in f['messages']]}
    (stage / 'lint-results.json').write_text(json.dumps(compact, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    record.update({k: compact[k] for k in ['files', 'errors', 'warnings']})
else:
    print(result.stdout.decode('utf-8', errors='replace')[-1600:])
print(json.dumps(record, ensure_ascii=False))
sys.exit(result.returncode)
