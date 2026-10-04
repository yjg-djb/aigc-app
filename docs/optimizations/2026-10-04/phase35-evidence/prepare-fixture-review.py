import pathlib

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
names = ['commerce-read-session.test.mjs', 'commerce-mutation-session.test.mjs', 'checkout-session.test.mjs']
for name in names:
    relative = pathlib.Path('apps/mobile/scripts') / name
    source = (actual / relative).read_text(encoding='utf-8')
    if name != 'checkout-session.test.mjs':
        old = 'return "synthetic-other-token"; } }),'
        assert source.count(old) == 1
        source = source.replace(old, 'return "synthetic-other-token"; } }, () => binding),')
    old = 'assert.equal(options.auth, "required");'
    assert source.count(old) == 1
    source = source.replace(old, old + ' assert.equal(options.expectedSessionBinding, binding);')
    target = stage / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(source, encoding='utf-8', newline='\n')
print('Prepared 3 existing script fixtures; no actual files changed.')
