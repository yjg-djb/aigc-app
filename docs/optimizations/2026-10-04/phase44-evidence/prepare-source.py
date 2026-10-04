import pathlib,json,hashlib
stage=pathlib.Path(__file__).parent
path='apps/mobile/src/features/commerce/DesignerOrderPanel.tsx'
text=(stage/'original'/path).read_text(encoding='utf-8')
text=text.replace('useLayoutEffect, useRef, useState','useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore')
text=text.replace('type Pending =', 'import { createDesignerOrderCartCleanup } from "./designerOrderCartCleanup.ts";\n\ntype Pending =')
text=text.replace('  const [cartCleanupFailed, setCartCleanupFailed] = useState(false);\n  const cleanupIntent = useRef<{ orderId: string; key: string } | null>(null);', '''  const cleanup = useMemo(() => createDesignerOrderCartCleanup(binding), [binding]);
  const { failed: cartCleanupFailed, lease: cleanupLease } = useSyncExternalStore(cleanup.subscribe, cleanup.snapshot);
  useLayoutEffect(() => {
    if (!focused) return;
    let live = true;
    const fence = () => { if (!live || !isActive()) throw Error("ORDER_CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    const disconnect = cleanup.connect(client);
    return () => { live = false; disconnect(); };
  }, [cleanup, binding, focused, revision, apiClient, isActive]);''')
text=text.replace('      pending.current = null; setCaptured(null);', '      cleanup.discardPrepared(cleanupLease);\n      pending.current = null; setCaptured(null);')
text=text.replace('      setIntent(result); setUncertain(false);','      setIntent(result); setUncertain(false);\n      cleanup.observe(cleanupLease, result, operation === "inspect");')
text=text.replace('          pending.current = { input, address, quote };', '          cleanup.capture(cleanupLease, input.idempotencyKey, quote, cartItem);\n          pending.current = { input, address, quote };')
start=text.index('  useLayoutEffect(() => {\n    const orderId = intent?.order?.orderId;')
end=text.index('  const disabled = busy || !focused;',start)
text=text[:start]+text[end:]
(stage/path).write_text(text,encoding='utf-8')
before=(stage/'original'/path).read_text(encoding='utf-8').split('  return <View style={styles.card}>',1)[1]
after=text.split('  return <View style={styles.card}>',1)[1]
assert before==after
(stage/'presentation-comparison.json').write_text(json.dumps({'jsxAndStylesEqual':True,'sha256':hashlib.sha256(before.encode()).hexdigest()},indent=2)+'\n')
