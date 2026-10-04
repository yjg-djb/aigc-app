"""Only stage-test API adaptation; original baseline fixture stays archived."""
from pathlib import Path
p = Path(__file__).resolve().parent / "apps/mobile/tests/commerce-mutation-recovery.test.tsx"
s = p.read_text(encoding="utf-8")
s = s.replace("const fetcher = vi.fn<typeof fetch>(), accepted = vi.fn();", "type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;\nconst fetcher = vi.fn<Fetch>(), accepted = vi.fn();\nconst receiverScope = {};\nconst receiver = { resource: 'addresses' as const, sessionBinding: binding, scope: receiverScope, isCurrent: () => true,\n  accept: (value: readonly CommerceAddress[]) => { accepted(value); return true; } };\nfunction useRecoveryController() { return useCommerceMutationController(binding, receiver); }")
s = s.replace("() => useCommerceMutationController(binding)", "useRecoveryController")
s = s.replace("ReturnType<typeof useCommerceMutationController>", "ReturnType<typeof useRecoveryController>")
s = s.replace("controller = useCommerceMutationController(binding);", "controller = useRecoveryController();")
p.write_text(s, encoding="utf-8")
