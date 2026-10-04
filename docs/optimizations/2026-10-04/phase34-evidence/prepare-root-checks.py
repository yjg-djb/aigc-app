import pathlib

stage=pathlib.Path(__file__).parent
source=(stage.parent/'uiux42-phase33/run-root-check.py').read_text(encoding='utf-8')
start=source.index("    'mobile-lifecycle':")
end=source.index("    'mobile-contracts':",start)
tests=['designer-draft-initialization','designer-drafts','designer-controller','designer-session-lifecycle','product-attributes']
command=['node','node_modules/vitest/vitest.mjs','run','--config','apps/mobile/tests/navigation-lifecycle.config.ts',*[f'apps/mobile/tests/{name}.test.tsx' for name in tests],'--reporter=verbose']
source=source[:start]+"    'mobile-lifecycle': "+repr(command)+',\n'+source[end:]
(stage/'run-root-check.py').write_text(source,encoding='utf-8')
print('Prepared actual-path phase34 check runner without executing tests.')
