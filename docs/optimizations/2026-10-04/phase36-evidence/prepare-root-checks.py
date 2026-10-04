import pathlib

stage=pathlib.Path(__file__).parent
source=(stage.parent/'uiux42-phase35/run-root-check.py').read_text(encoding='utf-8')
start=source.index("    'mobile-lifecycle':")
end=source.index("    'mobile-contracts':",start)
tests=['commerce-read-lifecycle','commerce-mutation-controller-lifecycle','public-product-cart-identity','commerce-mutation-recovery','commerce-authority-receiver']
command=['node','node_modules/vitest/vitest.mjs','run','--config','apps/mobile/tests/navigation-lifecycle.config.ts',*[f'apps/mobile/tests/{name}.test.tsx' for name in tests],'--reporter=verbose']
source=source[:start]+"    'mobile-lifecycle': "+repr(command)+',\n'+source[end:]
source=source.replace("'tests/unit/mobile-commerce-credential-binding.test.ts', '--reporter=verbose'", "'tests/unit/mobile-commerce-credential-binding.test.ts', 'tests/unit/mobile-commerce-mutation-authority.test.ts', 'tests/unit/mobile-commerce-mutation-recovery.test.ts', '--reporter=verbose'")
(stage/'run-root-check.py').write_text(source,encoding='utf-8')
print('Prepared planned phase36 runner; verify final new test paths before execution.')
