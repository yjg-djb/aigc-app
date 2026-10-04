from pathlib import Path
stage = Path(__file__).resolve().parent
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
name = "apps/mobile/tests/commerce-mutation-controller-lifecycle.test.tsx"
source = (actual / name).read_text(encoding="utf-8")
original = stage / "original" / name
original.parent.mkdir(parents=True, exist_ok=True)
original.write_text(source, encoding="utf-8")
s = source.replace('import { StrictMode }', 'import { StrictMode, useMemo }')
s = s.replace('const authority = { version: "synthetic-server-version" };', 'const authority = { items: [], version: "synthetic-server-version" };\nconst accepted = vi.fn<(value: typeof authority) => void>();\nconst receiverScope = {};\nfunction useTestController(binding: string) {\n  const receiver = useMemo(() => ({ resource: "cart" as const, sessionBinding: binding, scope: receiverScope, isCurrent: () => true,\n    accept: (value: typeof authority) => { accepted(value); return true; } }), [binding]);\n  return useCommerceMutationController(binding, receiver);\n}')
s = s.replace('type Controller = ReturnType<typeof useCommerceMutationController>;', 'type Controller = ReturnType<typeof useTestController>;')
s = s.replace('() => useCommerceMutationController(accountA)', '() => useTestController(accountA)')
s = s.replace('useCommerceMutationController(binding), { initialProps:', 'useTestController(binding), { initialProps:')
for name in ['input', 'fresh', 'old', 'later']:
    s = s.replace(f'{name}.acceptAuthority', 'accepted')
s = s.replace('beforeEach(() => { api.request.mockReset();', 'beforeEach(() => { accepted.mockReset(); api.request.mockReset();')
marker = 'it("does not publish success when the authoritative GET fails after a verified write"'
head, tail = s.split(marker)
tail = tail.replace('toEqual([originalKey, originalKey]);', 'toEqual([originalKey]);')
s = head + marker + tail
# The receiver must consume the complete typed cart snapshot, rather than a
# narrow inferred empty-array tuple used only by the previous synthetic fixture.
s = s.replace('import type { CommerceMutationRepository }', 'import type { CommerceCartSnapshot } from "../src/shared/commerce/commerceTypes.ts";\nimport type { CommerceMutationRepository }')
s = s.replace('const authority = { items: [],', 'const authority: CommerceCartSnapshot = { items: [],')
(stage / "apps/mobile/tests/commerce-mutation-controller-lifecycle.test.tsx").write_text(s, encoding="utf-8")
