import { StrictMode, Suspense, startTransition, useLayoutEffect } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient } from '../src/platform/network/apiClient.ts';
import type { MobileApiAccessSession } from '../src/platform/auth/sessionContract.ts';
import { useProductFavorite } from '../src/features/market/useProductFavorite.ts';
import { ScreenFocusContext } from '../src/platform/navigation/ScreenFocus.tsx';
import { AppState, nativeEvents } from './native-test-boundary';

const boundary = vi.hoisted(() => ({
  request: vi.fn<MobileApiClient['request']>(), requestWithMetadata: vi.fn<MobileApiClient['requestWithMetadata']>(),
  session: { status: 'authenticated', operation: null as string | null, sessionBinding: 'synthetic-product-favorite-A' as string | null,
    accountRead: { status: 'ready' }, account: { accountId: 'synthetic-account', profile: { accountStatus: 'active' } } },
}));
vi.mock('../src/shared/api/mobileApi.ts', () => ({ mobileApi: boundary }));
vi.mock('../src/platform/auth/MobileSessionProvider.tsx', () => ({ useMobileSession: () => boundary.session }));
const bindingA = 'synthetic-product-favorite-A', bindingB = 'synthetic-product-favorite-B';
const productA = '41000000-0000-4000-8000-000000000001', productB = '41000000-0000-4000-8000-000000000002';
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const fetcher = vi.fn<Fetch>(), openAccount = vi.fn();
const credentials = vi.fn<() => Promise<MobileApiAccessSession | null>>();
const key = (init?: RequestInit) => new Headers(init?.headers).get('Idempotency-Key') ?? '';
const writes = () => fetcher.mock.calls.filter(([, init]) => ['POST', 'DELETE'].includes(init?.method ?? ''));
const saved = new Map<string, boolean>(), receipts = new Map<string, unknown>();
const item = (productId: string, active: boolean) => ({ product_id: productId, active, created_at: active ? '2026-10-05T00:00:00.123Z' : null });
const response = (data: unknown, init?: RequestInit, status = 200) => new Response(JSON.stringify(data), { status, headers: {
  'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-favorite-recovery',
  ...(key(init) ? { 'X-Idempotency-Key': key(init), 'X-Idempotency-Replayed': String(receipts.has(key(init))) } : {}),
} });
const respond: Fetch = async (url, init) => {
  const pathname = new URL(String(url)).pathname, method = init?.method ?? 'GET';
  if (method !== 'GET') {
    if (receipts.has(key(init))) return response(receipts.get(key(init)), init, method === 'POST' ? 201 : 200);
    const body = JSON.parse(String(init?.body)) as { productId: string };
    saved.set(body.productId, method === 'POST'); const data = item(body.productId, method === 'POST');
    const result = response(data, init, method === 'POST' ? 201 : 200); receipts.set(key(init), data); return result;
  }
  const productId = pathname.split('/').at(-1)!; return response(item(productId, saved.get(productId) ?? false));
};
const error = (status: number, code: string) => response({ error: { code, message: 'Synthetic failure' } }, undefined, status);
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const flush = () => act(settle);
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }
function harness(strict = false) {
  const observed: { current: ReturnType<typeof useProductFavorite> | null } = { current: null };
  const blocker = new Promise<void>(() => {}); let focused = true, productId = productA;
  function Probe({ suspended, productId: currentProduct }: { suspended: boolean; productId: string }) { const favorite = useProductFavorite(currentProduct, openAccount);
    useLayoutEffect(() => { observed.current = favorite; }); if (suspended) throw blocker; return null; }
  const tree = (suspended: boolean) => { const child = <ScreenFocusContext.Provider value={focused}><Suspense fallback={<span>Suspended</span>}><Probe suspended={suspended} productId={productId} /></Suspense></ScreenFocusContext.Provider>;
    return strict ? <StrictMode>{child}</StrictMode> : child; };
  const view = render(tree(false));
  return { current: () => { if (!observed.current) throw Error('No committed favorite controller'); return observed.current; },
    rerender: () => view.rerender(tree(false)), hide: () => view.rerender(tree(true)), reveal: () => view.rerender(tree(false)),
    product: (value: string, suspended = false) => { productId = value; view.rerender(tree(suspended)); },
    focus: (value: boolean) => { focused = value; view.rerender(tree(false)); }, unmount: view.unmount };
}
async function ready(strict = false) { const h = harness(strict); await flush(); expect(h.current().saved).toBe(false); expect(h.current().busy).toBe(false); return h; }
beforeEach(() => {
  boundary.session.status = 'authenticated'; boundary.session.operation = null; boundary.session.sessionBinding = bindingA;
  boundary.session.accountRead.status = 'ready'; boundary.session.account.profile.accountStatus = 'active'; AppState.currentState = 'active';
  saved.clear(); receipts.clear(); openAccount.mockReset(); fetcher.mockReset().mockImplementation(respond);
  credentials.mockReset().mockImplementation(async () => boundary.session.sessionBinding ? { accessToken: 'synthetic-only', sessionBinding: boundary.session.sessionBinding } : null);
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 12000 },
    metadata: { platform: 'ios', version: 'synthetic-phase41' }, sessionProvider: {
      readAccessSession: credentials,
      recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it('saves a visible product only after its typed receipt and current GET', async () => {
  const h = await ready(); fetcher.mockClear(); act(() => h.current().toggle()); await flush();
  expect(h.current()).toMatchObject({ saved: true, pending: false, error: null, busy: false });
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'GET']);
});
it('retries only the authority GET after the exact write receipt was accepted', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockRejectedValueOnce(new TypeError('Synthetic offline'));
  act(() => h.current().toggle()); await flush(); expect(h.current()).toMatchObject({ pending: true, saved: false });
  act(() => h.current().toggle()); await flush(); expect(writes()).toHaveLength(1);
  expect(h.current()).toMatchObject({ saved: true, pending: false, error: null });
});
it.each([403, 409])('retains the original unknown intent after a later %s refusal', async status => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic lost receipt'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]);
  fetcher.mockResolvedValueOnce(error(status, 'SYNTHETIC_REFUSAL')); act(() => h.current().toggle()); await flush();
  expect(h.current().pending).toBe(true); act(() => h.current().toggle()); await flush();
  expect(writes().map(([, init]) => key(init))).toEqual([original, original, original]);
});
it.each(['verify', 'refresh'])('keeps unknown payload and key through same-account %s without automatic writes', async operation => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]), old = h.current();
  boundary.session.operation = operation; h.rerender(); await flush(); const count = fetcher.mock.calls.length;
  act(() => { old.toggle(); h.current().toggle(); }); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
  boundary.session.operation = null; h.rerender(); await flush(); expect(writes()).toHaveLength(1);
  act(() => h.current().toggle()); await flush(); expect(writes().map(([, init]) => key(init))).toEqual([original, original]);
});
it('keeps acknowledged recovery across offline authorization and then uses GET only', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockRejectedValueOnce(new TypeError('Synthetic offline'));
  act(() => h.current().toggle()); await flush(); boundary.session.accountRead.status = 'offline'; h.rerender(); await flush();
  boundary.session.accountRead.status = 'ready'; h.rerender(); await flush(); expect(writes()).toHaveLength(1);
  act(() => h.current().toggle()); await flush(); expect(writes()).toHaveLength(1); expect(h.current().pending).toBe(false);
});
it.each(['focus', 'suspense'] as const)('closes an effective old callback across %s reconnect', async kind => {
  const h = await ready(), old = h.current();
  if (kind === 'focus') { h.focus(false); h.focus(true); } else { h.hide(); h.reveal(); }
  await flush(); const count = fetcher.mock.calls.length; act(() => old.toggle()); await flush();
  expect(fetcher).toHaveBeenCalledTimes(count); act(() => h.current().toggle()); await flush(); expect(writes()).toHaveLength(1);
});
it('does not revive A callbacks after product A to B to A', async () => {
  const h = await ready(), old = h.current(); h.product(productB); await flush(); h.product(productA); await flush();
  const count = fetcher.mock.calls.length; act(() => old.toggle()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
});

it('allows a new explicit intent after a first definite refusal, without claiming success', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockResolvedValueOnce(error(403, 'FAVORITE_FORBIDDEN'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]);
  expect(h.current()).toMatchObject({ saved: false, pending: false, busy: false }); expect(h.current().error).not.toBeNull();
  act(() => h.current().toggle()); await flush(); expect(key(writes()[1]?.[1])).not.toBe(original); expect(h.current().saved).toBe(true);
});
it('keeps a malformed receipt unconfirmed and retries the same original key', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(async (_url, init) => response(item(productB, true), init, 201));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]);
  expect(fetcher).toHaveBeenCalledTimes(1); expect(h.current()).toMatchObject({ saved: false, pending: true });
  act(() => h.current().toggle()); await flush(); expect(writes().map(([, init]) => key(init))).toEqual([original, original]);
});
it('retains an accepted receipt when a subsequent authority GET is forbidden', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockResolvedValueOnce(error(403, 'FAVORITE_FORBIDDEN'));
  act(() => h.current().toggle()); await flush(); expect(h.current()).toMatchObject({ saved: false, pending: true });
  act(() => h.current().toggle()); await flush(); expect(writes()).toHaveLength(1); expect(h.current().saved).toBe(true);
});
it('a reconnect GET refusal cannot erase the earlier unknown operation', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]);
  h.focus(false); fetcher.mockResolvedValueOnce(error(403, 'FAVORITE_FORBIDDEN')); h.focus(true); await flush();
  expect(h.current().pending).toBe(true); act(() => h.current().toggle()); await flush();
  expect(writes().map(([, init]) => key(init))).toEqual([original, original]);
});
it('preserves the existing current-GET semantics when another device removes an acknowledged favorite', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockImplementationOnce(async () => { saved.set(productA, false); return response(item(productA, false)); });
  act(() => h.current().toggle()); await flush(); expect(h.current()).toMatchObject({ saved: false, pending: false, error: null });
  expect(writes()).toHaveLength(1); act(() => h.current().toggle()); await flush(); expect(writes().every(([, init]) => init?.method === 'POST')).toBe(true);
});
it('aborts an acknowledged authority read in background and recovers by GET without an automatic write', async () => {
  const h = await ready(); fetcher.mockClear(); const stale = deferred<Response>();
  fetcher.mockImplementationOnce(respond).mockImplementationOnce(() => stale.promise);
  act(() => h.current().toggle()); await flush(); const options = fetcher.mock.calls.at(-1)?.[1];
  act(() => { AppState.currentState = 'background'; nativeEvents.activity.forEach(listener => listener('background')); }); await flush();
  expect(options?.signal?.aborted).toBe(true); stale.resolve(response(item(productA, false))); await flush();
  act(() => { AppState.currentState = 'active'; nativeEvents.activity.forEach(listener => listener('active')); }); await flush();
  expect(writes()).toHaveLength(1); expect(h.current().pending).toBe(true);
  act(() => h.current().toggle()); await flush(); expect(writes()).toHaveLength(1); expect(h.current()).toMatchObject({ pending: false, saved: true });
});
it('preserves the original in-flight write through temporary authorization loss and ignores its late result', async () => {
  const h = await ready(); fetcher.mockClear(); const stale = deferred<Response>(); fetcher.mockImplementationOnce(() => stale.promise);
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]), options = writes()[0]?.[1];
  boundary.session.operation = 'verify'; h.rerender(); await flush(); expect(options?.signal?.aborted).toBe(true);
  boundary.session.operation = null; h.rerender(); await flush(); const fresh = deferred<Response>(); fetcher.mockImplementationOnce(() => fresh.promise);
  act(() => h.current().toggle()); await flush(); expect(h.current().busy).toBe(true);
  stale.resolve(response(item(productA, true), options, 201)); await flush(); expect(h.current().busy).toBe(true);
  const latest = writes()[1]; if (!latest) throw Error('No retry'); fresh.resolve(await respond(...latest)); await flush();
  expect(writes().map(([, init]) => key(init))).toEqual([original, original]); expect(h.current().pending).toBe(false);
});
it('discards the old pending operation after a real sign-out rather than retaining it through null ownership', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]), old = h.current();
  boundary.session.status = 'signed-out'; boundary.session.sessionBinding = null; h.rerender(); await flush();
  boundary.session.status = 'authenticated'; boundary.session.sessionBinding = bindingA; h.rerender(); await flush();
  expect(h.current().pending).toBe(false); const count = fetcher.mock.calls.length; act(() => old.toggle()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
  act(() => h.current().toggle()); await flush(); expect(key(writes()[1]?.[1])).not.toBe(original);
});
it('isolates actual account A to B to A and never lets the old effective callback use new credentials', async () => {
  const h = await ready(), old = h.current(); boundary.session.sessionBinding = bindingB; h.rerender(); await flush();
  boundary.session.sessionBinding = bindingA; h.rerender(); await flush(); const count = fetcher.mock.calls.length;
  act(() => old.toggle()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
});
it('keeps StrictMode explicit writes single-flight and rejects an effective prior lease callback', async () => {
  const h = await ready(true), old = h.current(); h.hide(); h.reveal(); await flush(); fetcher.mockClear();
  act(() => { old.toggle(); h.current().toggle(); h.current().toggle(); }); await flush(); expect(writes()).toHaveLength(1);
});
it('an uncommitted Suspense product change does not close the current product lease', async () => {
  const h = await ready(), current = h.current();
  act(() => startTransition(() => h.product(productB, true))); await flush(); fetcher.mockClear();
  act(() => current.toggle()); await flush(); expect(writes()).toHaveLength(1);
  expect(JSON.parse(String(writes()[0]?.[1]?.body))).toMatchObject({ productId: productA });
  h.product(productA); await flush(); expect(h.current().saved).toBe(true);
});
it('does not dispatch requests from a controller after unmount', async () => {
  const h = await ready(), old = h.current(); h.unmount(); const count = fetcher.mock.calls.length;
  act(() => old.toggle()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
});
it('keeps pending memory but blocks both reads and writes for a deleted account', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().toggle()); await flush(); const original = key(writes()[0]?.[1]);
  boundary.session.account.profile.accountStatus = 'deleted'; h.rerender(); await flush(); const count = fetcher.mock.calls.length;
  act(() => h.current().toggle()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
  boundary.session.account.profile.accountStatus = 'active'; h.rerender(); await flush(); act(() => h.current().toggle()); await flush();
  expect(writes().map(([, init]) => key(init))).toEqual([original, original]);
});
it('does not send A product intent using B credentials that are discovered before dispatch', async () => {
  const h = await ready(); fetcher.mockClear(); credentials.mockResolvedValue({ accessToken: 'synthetic-B', sessionBinding: bindingB });
  act(() => h.current().toggle()); await flush(); expect(fetcher).not.toHaveBeenCalled(); expect(h.current().saved).toBe(false);
});
it('a delayed credential read for a closed lease cannot dispatch or release the next lease flight', async () => {
  const h = await ready(); fetcher.mockClear(); const access = deferred<MobileApiAccessSession | null>();
  credentials.mockImplementationOnce(() => access.promise); act(() => h.current().toggle()); await flush();
  h.focus(false); h.focus(true); await flush(); const current = deferred<Response>(); fetcher.mockImplementationOnce(() => current.promise);
  act(() => h.current().toggle()); await flush(); expect(h.current().busy).toBe(true);
  access.resolve({ accessToken: 'synthetic-only', sessionBinding: bindingA }); await flush();
  expect(writes()).toHaveLength(1); expect(h.current().busy).toBe(true);
  const call = writes()[0]; if (!call) throw Error('Missing current request'); current.resolve(await respond(...call)); await flush();
  expect(h.current()).toMatchObject({ saved: true, pending: false, busy: false });
});
