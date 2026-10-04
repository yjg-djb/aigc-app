import pathlib
stage=pathlib.Path(__file__).parent
old=stage.parent/'uiux42-phase42'
entries="['apps/mobile/src/features/commerce/DesignerOrderPanel.tsx', 'apps/mobile/src/features/commerce/designerOrderCartCleanup.ts', 'apps/mobile/tests/designer-order-cart-cleanup.test.tsx']"
for kind in ['types','mobile-types','lint']:
    text=(old/f'check-staged-{kind}.cjs').read_text()
    start=text.index('const entries = '); end=text.index(';',start)
    text=text[:start]+'const entries = '+entries+text[end:]
    if kind != 'lint':
        needle='const overrides = new Map(entries.map(name => [normalize(path.join(actual, name)), path.join(__dirname, name)]));'
        text=text.replace(needle,needle+"\nconst dependency = 'apps/mobile/src/shared/commerce/designerCartClient.ts';\noverrides.set(normalize(path.join(actual, dependency)), path.join(__dirname, '../uiux42-phase43', dependency));")
    (stage/f'check-staged-{kind}.cjs').write_text(text)
