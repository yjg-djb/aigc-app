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
commands = {
    'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'],
    'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'],
    'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'],
    'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'],
    'architecture': ['node', 'scripts/check-architecture.mjs'],
    'runtime-lint': ['node', 'node_modules/eslint/bin/eslint.js', 'scripts/check-designer-order-resources.mjs', 'server/candidates/designer-order-resource-check.ts', 'server/candidates/designer-order-runtime.ts', 'server/candidates/designer-purchase-schema-check.ts', 'server/storage/postgres/designer-cart-schema.ts', 'server/storage/postgres/saved-work-purchase-schema.ts', 'tests/unit/designer-order-resource-check.test.ts', 'tests/unit/designer-purchase-schema-check.test.ts', 'tests/integration/designer-purchase-source-postgres.test.ts'],
    'new-test-types': ['node', 'node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--noUncheckedIndexedAccess', '--skipLibCheck', '--allowImportingTsExtensions', '--resolveJsonModule', '--esModuleInterop', '--moduleResolution', 'bundler', '--module', 'esnext', '--target', 'es2023', '--jsx', 'react-jsx', '--lib', 'es2023,dom,dom.iterable', '--types', 'vite/client,vitest/globals,node', 'tests/unit/designer-order-resource-check.test.ts', 'tests/unit/designer-purchase-schema-check.test.ts'],
    'resource-tests': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/designer-order', 'tests/unit/designer-purchase-schema-check.test.ts', '--reporter=dot'],
    'public-health': ['node', str(stage / 'observe-public-health.mjs')],
}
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
