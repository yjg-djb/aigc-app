import pathlib

stage = pathlib.Path(__file__).parent
source = (stage.parent / 'uiux42-phase32/run-root-check.py').read_text(encoding='utf-8')
start = source.index("    'mobile-lifecycle':")
end = source.index("    'mobile-contracts':", start)
tests = ['public-content-mutation-recovery', 'content-mutation-lifecycle', 'content-feed-lifecycle', 'content-subpages-presentation', 'public-entity-lifecycle', 'profile-owned-works', 'owned-publication-lifecycle', 'owned-publication-mutation-recovery']
command = ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', *[f'apps/mobile/tests/{name}.test.tsx' for name in tests], '--reporter=verbose']
source = source[:start] + "    'mobile-lifecycle': " + repr(command) + ',\n' + source[end:]
source = source.replace("'tests/unit/mobile-public-content-authority-read.test.ts', '--reporter=verbose'", "'tests/unit/mobile-public-content-authority-read.test.ts', 'tests/unit/mobile-public-content-comment-continuity.test.ts', 'tests/unit/mobile-public-content-feed-continuity.test.ts', '--reporter=verbose'")
source = source.replace("'elapsedSeconds': round(time.time() - started, 2), 'rawLog':", "'head': subprocess.check_output(['git','rev-parse','HEAD'], cwd=root, text=True).strip(),\n          'elapsedSeconds': round(time.time() - started, 2), 'rawLog':")
(stage / 'run-root-check.py').write_text(source, encoding='utf-8')
print('Prepared root checks; no actual source or tests executed.')
