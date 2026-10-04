import pathlib
previous = pathlib.Path(__file__).parent.parent / 'uiux42-phase29/run-check.py'
source = previous.read_text(encoding='utf-8')
start = source.index('commands = ')
end = source.index('\nname = ', start)
mobile = ['owned-publication-lifecycle', 'owned-publication-mutation-recovery', 'profile-owned-works', 'content-mutation-lifecycle', 'content-feed-lifecycle', 'screen-focus', 'navigation-session']
commands = {
    'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'],
    'mobile-types': ['node', 'node_modules/typescript/bin/tsc', '--noEmit', '-p', 'apps/mobile/tsconfig.json', '--pretty', 'false'],
    'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'],
    'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'],
    'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'],
    'architecture': ['node', 'scripts/check-architecture.mjs'],
    'mobile-lifecycle': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', *['apps/mobile/tests/' + name + '.test.tsx' for name in mobile], '--reporter=dot'],
    'content-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/mobile-owned-content-repository.test.ts', 'tests/unit/mobile-owned-content-page-continuity.test.ts', 'tests/unit/mobile-owned-content-mutation-authority.test.ts', 'tests/unit/mobile-content-mutation-recovery.test.ts', '--reporter=dot'],
    'mobile-contracts': ['node', '--test', 'apps/mobile/scripts/mobile-contracts.test.mjs'],
}
source = source[:start] + 'commands = ' + repr(commands) + source[end:]
(pathlib.Path(__file__).parent / 'run-check.py').write_text(source, encoding='utf-8')
