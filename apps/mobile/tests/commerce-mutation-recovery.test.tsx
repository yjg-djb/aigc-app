import { StrictMode, Suspense, useLayoutEffect, type ReactNode } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from '../src/platform/network/apiClient.ts';
import { createSessionBoundCommerceReadRepository, createSessionBoundCommerceMutationRepository, createSessionBoundCommerceCheckoutRepository,
  type CommerceMutationRepository } from '../src/shared/commerce/commerceSessionRepository.ts';
import { assertAddressMutationAuthority } from '../src/shared/commerce/commerceMutationAuthority.ts';
import type { CommerceAddress, CommerceAddressInput } from '../src/shared/commerce/commerceTypes.ts';
import { AppState, nativeEvents } from './native-test-boundary';

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock('../src/shared/api/mobileApi.ts', () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error('Missing client'); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error('Missing client'); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock('../src/shared/config/mobileRuntime.ts', () => ({ mobileApiConfiguration: { status: 'configured', baseUrl: 'https://synthetic.invalid' } }));
import { ScreenFocusContext } from '../src/platform/navigation/ScreenFocus.tsx';
import { useCommerceMutationController } from '../src/features/commerce/useCommerceMutationController.ts';

const binding = 'synthetic-commerce-recovery-account-A', other = 'synthetic-commerce-recovery-account-B';
let credential = binding, focused = true;
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const fetcher = vi.fn<Fetch>(), accepted = vi.fn();
const receiverScope = {};
const receiver = { resource: 'addresses' as const, sessionBinding: binding, scope: receiverScope, isCurrent: () => true,
  accept: (value: readonly CommerceAddress[]) => { accepted(value); return true; } };
function useRecoveryController() { return useCommerceMutationController(binding, receiver); }
const input: CommerceAddressInput = { recipient: 'Synthetic recipient', phone: '13800000000', province: 'Synthetic', city: 'Synthetic', district: '', detail: 'Synthetic local test only', isDefault: true };
const wire = { id: '95000000-0000-4000-8000-000000000001', recipient: input.recipient, phone: input.phone,
  province: input.province, city: input.city, district: input.district, detail: input.detail, is_default: true,
  created_at: '2026-10-05T00:00:00.001Z', updated_at: '2026-10-05T00:00:00.001Z' };
const keyOf = (options?: RequestInit) => new Headers(options?.headers).get('Idempotency-Key') ?? '';
const methods = () => fetcher.mock.calls.map(([, options]) => options?.method);
const keys = () => fetcher.mock.calls.filter(([, options]) => options?.method !== 'GET').map(([, options]) => keyOf(options));
function response(data: unknown, status = 200, key?: string) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-commerce-receipt',
    ...(key ? { 'X-Idempotency-Key': key, 'X-Idempotency-Replayed': 'false' } : {}) } });
}
function success(_url: RequestInfo | URL, options?: RequestInit) {
  return Promise.resolve(options?.method === 'GET' ? response({ items: [wire], item_limit: 20 }) : response(wire, 201, keyOf(options)));
}
const reject = (status: number) => response({ code: 'SYNTHETIC_REJECTED', message: 'Synthetic refusal' }, status);
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function command() {
  let written: CommerceAddress | null = null;
  return { fingerprint: JSON.stringify(input), operation: 'commerce-address-create' as const, successMessage: 'Synthetic confirmed address',
    mutate: async (key: string, repository: CommerceMutationRepository) => { written = await repository.createAddress(input, key); },
    readAuthority: (repository: CommerceMutationRepository) => repository.listAddresses(),
    verifyAuthority: (addresses: readonly CommerceAddress[]) => assertAddressMutationAuthority(input, written, addresses, 'create'),
    acceptAuthority: accepted,
  };
}
beforeEach(() => {
  credential = binding; focused = true; AppState.currentState = 'active'; accepted.mockReset();
  fetcher.mockReset().mockRejectedValue(new TypeError('Synthetic unknown transport'));
  boundary.client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 12000 },
    metadata: { platform: 'ios', version: 'synthetic-phase35' }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: `synthetic-token-${credential}`, sessionBinding: credential }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it('accepts one verified address write only after its matching authority', async () => {
  fetcher.mockImplementation(success); const hook = renderHook(useRecoveryController, { wrapper: StrictMode });
  await act(async () => { expect(await hook.result.current.execute(command())).toBe('success'); });
  expect(methods()).toEqual(['POST', 'GET']); expect(accepted).toHaveBeenCalledOnce();
});

it('retains an address receipt and recovers a failed read using GET only', async () => {
  fetcher.mockImplementationOnce(success); const hook = renderHook(useRecoveryController, { wrapper });
  await act(async () => { await hook.result.current.execute(command()); });
  expect(methods()).toEqual(['POST', 'GET']);
  fetcher.mockImplementation(success);
  await act(async () => { expect(await hook.result.current.retry()).toBe('success'); });
  expect(methods()).toEqual(['POST', 'GET', 'GET']); expect(accepted).toHaveBeenCalledOnce();
});

it.each([403, 409])('does not forget an unknown address creation after a later %s', async status => {
  const hook = renderHook(useRecoveryController, { wrapper });
  await act(async () => { await hook.result.current.execute(command()); });
  const key = keys()[0]; expect(key).toBeTruthy();
  fetcher.mockImplementationOnce(async () => reject(status));
  await act(async () => { await hook.result.current.retry(); });
  expect(hook.result.current.feedback).toMatchObject({ status: 'failure', retryPolicy: 'same-key' });
  const before = keys().length;
  await act(async () => { hook.result.current.reset(); await hook.result.current.execute(command()); });
  expect(keys()).toHaveLength(before);
  fetcher.mockImplementation(success);
  await act(async () => { expect(await hook.result.current.retry()).toBe('success'); });
  expect(keys()).toEqual([key, key, key]);
});

it.each([403, 409])('keeps the received write proof through authority %s and never rewrites', async status => {
  fetcher.mockImplementationOnce(success).mockImplementationOnce(async () => reject(status));
  const hook = renderHook(useRecoveryController, { wrapper });
  await act(async () => { await hook.result.current.execute(command()); });
  expect(hook.result.current.feedback).toMatchObject({ status: 'failure', retryPolicy: 'same-key' });
  fetcher.mockImplementation(success);
  await act(async () => { expect(await hook.result.current.retry()).toBe('success'); });
  expect(methods()).toEqual(['POST', 'GET', 'GET']);
});

it('does not send an old view address under credentials that already belong to another account', async () => {
  fetcher.mockImplementation(success); const hook = renderHook(useRecoveryController, { wrapper });
  credential = other;
  await act(async () => { await hook.result.current.execute(command()); });
  expect(fetcher).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
});

it.each(['read', 'mutation', 'checkout'] as const)('binds the %s capability to its expected actual credential session', async kind => {
  if (!boundary.client) throw Error('Missing client');
  const client = boundary.client; credential = other; fetcher.mockImplementation(success);
  const run = kind === 'read' ? () => createSessionBoundCommerceReadRepository(client, binding, () => binding).listAddresses()
    : kind === 'mutation' ? () => createSessionBoundCommerceMutationRepository(client, binding, () => binding).createAddress(input, '95000000-0000-4000-8000-000000000002')
    : () => createSessionBoundCommerceCheckoutRepository(client, binding, () => binding).listAddresses();
  const outcome = await run().then(() => null, (error: unknown) => error);
  expect(fetcher).not.toHaveBeenCalled(); expect(outcome).toMatchObject({ code: 'REQUEST_SESSION_CHANGED' });
});

it('rejects an action while its screen is hidden', async () => {
  focused = false; fetcher.mockImplementation(success); const hook = renderHook(useRecoveryController, { wrapper });
  await act(async () => { expect(await hook.result.current.execute(command())).toBe('failure'); });
  expect(fetcher).not.toHaveBeenCalled();
});

it('retains an unknown original request across Suspense hide and reveal', async () => {
  const observed: { controller: ReturnType<typeof useRecoveryController> | null } = { controller: null };
  const blocker = new Promise<void>(() => {});
  function Harness({ suspended }: { suspended: boolean }) {
    const controller = useRecoveryController();
    useLayoutEffect(() => { observed.controller = controller; });
    if (suspended) throw blocker;
    return null;
  }
  const tree = (suspended: boolean) => <Suspense fallback={<span>Waiting</span>}><Harness suspended={suspended}/></Suspense>;
  const view = render(tree(false));
  const current = () => { if (!observed.controller) throw Error('Missing controller'); return observed.controller; };
  await act(async () => { await current().execute(command()); });
  const key = keys()[0]; view.rerender(tree(true)); view.rerender(tree(false));
  expect(current().canRetrySameKey).toBe(true); fetcher.mockImplementation(success);
  await act(async () => { expect(await current().retry()).toBe('success'); });
  expect(keys()).toEqual([key, key]);
});
