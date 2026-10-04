import hashlib
import json
from pathlib import Path
import subprocess

actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = Path(__file__).resolve().parent
paths = ['apps/mobile/src/shared/commerce/designerCartClient.ts', 'apps/mobile/src/features/commerce/useDesignerProduct.ts']
records = []
for relative in paths:
    data = (actual / relative).read_bytes()
    original = stage / 'original' / relative
    original.parent.mkdir(parents=True, exist_ok=True)
    if original.exists(): assert original.read_bytes() == data
    else: original.write_bytes(data)
    records.append({'path':relative,'sha256':hashlib.sha256(data).hexdigest()})
head = subprocess.check_output(['git','-c','safe.directory='+str(actual),'-C',str(actual),'rev-parse','HEAD'], text=True).strip()
(stage / 'source-provenance.json').write_text(json.dumps({'capturedHead':head,'baselineRunHead':'9e01a6ecace376b103511983b9486d6bd46878df','sources':records},indent=2)+'\n',encoding='utf-8')
relative = paths[0]
s = (stage/'original'/relative).read_text(encoding='utf-8')
s = s.replace('export function createDesignerCartClient', 'export type DesignerCartAddReceipt = Readonly<{ id: string; revision: string }>;\nexport function createDesignerCartClient')
start = s.index('  return { list,')
end = s.index('    async remove(', start)
s = s[:start] + '''  async function addReceipt(quote: PurchaseQuote, key: string): Promise<DesignerCartAddReceipt> {
    const input = { operation: "add", designVersionId: uuid(quote.designVersionId), variantId: quote.variantId === null ? null : uuid(quote.variantId), quantity: integer(quote.quantity, 1, 99), expectedQuoteVersion: hash(quote.quoteVersion), idempotencyKey: uuid(key) };
    const receipt = record(await request(input), ["id", "revision"]);
    return Object.freeze({ id: uuid(receipt.id), revision: uuid(receipt.revision) });
  }
  async function confirmAdd(quote: PurchaseQuote, receipt: DesignerCartAddReceipt): Promise<DesignerCartItem> {
    const expected = { id: uuid(receipt.id), revision: uuid(receipt.revision), designVersionId: uuid(quote.designVersionId),
      variantId: quote.variantId === null ? null : uuid(quote.variantId), quantity: integer(quote.quantity, 1, 99) };
    const item = (await list()).find(row => row.id === expected.id);
    if (!item || item.revision !== expected.revision || item.designVersionId !== expected.designVersionId || item.variantId !== expected.variantId || item.quantity !== expected.quantity) return invalid("DESIGNER_CART_READBACK_MISMATCH");
    return item;
  }
  return { list, addReceipt, confirmAdd,
    async add(quote: PurchaseQuote, key: string) { return confirmAdd(quote, await addReceipt(quote, key)); },
''' + s[end:]
dest = stage / relative; dest.parent.mkdir(parents=True,exist_ok=True); dest.write_text(s,encoding='utf-8',newline='\n')
relative = paths[1]
s = (stage/'original'/relative).read_text(encoding='utf-8')
s = s.replace('useLayoutEffect, useRef, useState', 'useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore')
s = s.replace('import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";\n', '').replace('import { MobileApiError } from "../../platform/network/apiError.ts";\n', '')
s = s.replace('export function useDesignerProduct', 'import { createDesignerCartAddRecovery } from "./designerCartAddRecovery.ts";\n\nexport function useDesignerProduct')
start = s.index('  const [cartState,')
end = s.index('  const scope = ', start)
s = s[:start] + '''  const ownerKey = JSON.stringify([binding, confirmed.confirmationId, confirmed.source.accountId, confirmed.source.projectId, confirmed.source.agent,
    confirmed.source.id, confirmed.design.taskId, confirmed.design.taskVersion, confirmed.design.identitySha256,
    cartItem?.id, cartItem?.revision, cartItem?.designVersionId, cartItem?.generationId, cartItem?.variantId, cartItem?.quantity]);
  const cart = useMemo(() => createDesignerCartAddRecovery(ownerKey), [ownerKey]);
  const cartSnapshot = useSyncExternalStore(cart.subscribe, cart.snapshot);
  const lease = cartSnapshot.lease;
''' + s[end:]
s = s.replace('; setCartState(current => current === "error" || current === "adding" ? "error" : "idle")', '')
s = s.replace('    const ticket = ++epoch.current; cartFlight.current = false;', '    const ticket = ++epoch.current;')
needle='  useLayoutEffect(() => {\n    const ticket = ++epoch.current;'
s=s.replace(needle, '''  useLayoutEffect(() => {
    if (focused) return cart.connect();
  }, [cart, focused, revision, scope]);
  useLayoutEffect(() => {
    const ticket = ++epoch.current;''')
start=s.index('  async function add()')
s=s[:start]+'''  const owns = () => focused && cart.owns(lease) && isActive();
  async function add() {
    if (!owns()) return;
    const fence = () => { if (!owns()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    const result = await cart.add(lease, shownQuote, binding, client);
    if (result === "rejected" && owns()) { setQuote(null); setQuoteError(true); }
  }
  return { product, quote: shownQuote, error, quoteError, variant, quantity, cartState: cartSnapshot.state,
    cartUncertain: cartSnapshot.uncertain, active: focused,
    choose: (id: string) => { if (owns() && cart.canEdit(lease)) { setVariant(id); setQuote(null); cart.reset(lease); } },
    changeQuantity: (next: number) => { if (owns() && cart.canEdit(lease) && Number.isInteger(next) && next >= 1 && next <= 99) { setQuantity(next); setQuote(null); cart.reset(lease); } },
    retry: () => { if (owns()) setAttempt(value => value + 1); },
    refreshPrice: () => { if (owns() && cart.canEdit(lease)) { setQuote(null); setPriceAttempt(value => value + 1); } }, add,
  };
}
'''
dest=stage/relative;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_text(s,encoding='utf-8',newline='\n')
