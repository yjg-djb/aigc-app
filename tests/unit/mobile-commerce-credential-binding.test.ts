import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient } from '../../apps/mobile/src/platform/network/apiClient.ts';
import { createSessionBoundCommerceReadRepository, createSessionBoundCommerceMutationRepository, createSessionBoundCommerceCheckoutRepository } from '../../apps/mobile/src/shared/commerce/commerceSessionRepository.ts';

const binding = 'synthetic-commerce-credential-A', other = 'synthetic-commerce-credential-B';
const key = '96000000-0000-4000-8000-000000000001';
const input = { recipient: 'Synthetic recipient', phone: '13800000000', province: '', city: '', district: '', detail: 'Synthetic only', isDefault: true };
const address = { id: key, recipient: input.recipient, phone: input.phone, province: '', city: '', district: '', detail: input.detail,
  is_default: true, created_at: '2026-10-05T00:00:00.001Z', updated_at: '2026-10-05T00:00:00.001Z' };
type Credential = { readonly accessToken: string; readonly sessionBinding: string };
let credential: Credential, visibleBinding: string | null;
const fetcher = vi.fn<typeof success>(), readSession = vi.fn<() => Promise<Credential | null>>(), recover = vi.fn<(old: Credential) => Promise<Credential | null>>();
function client(): MobileApiClient {
  return createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 1000 },
    metadata: { platform: 'ios', version: 'synthetic-phase35' }, sessionProvider: { readAccessSession: readSession, recoverAccessSession: recover }, fetchImplementation: fetcher });
}
const capabilities = [
  { name: 'read', send: (api: MobileApiClient) => createSessionBoundCommerceReadRepository(api, binding, () => visibleBinding).listAddresses() },
  { name: 'mutation', send: (api: MobileApiClient) => createSessionBoundCommerceMutationRepository(api, binding, () => visibleBinding).createAddress(input, key) },
  { name: 'checkout', send: (api: MobileApiClient) => createSessionBoundCommerceCheckoutRepository(api, binding, () => visibleBinding).listAddresses() },
] as const;
function success(_url: RequestInfo | URL, options?: RequestInit) {
  const write = options?.method === 'POST';
  return Promise.resolve(new Response(JSON.stringify(write ? address : { items: [address], item_limit: 20 }), { status: write ? 201 : 200, headers: {
    'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-binding-response',
    ...(write ? { 'X-Idempotency-Key': key, 'X-Idempotency-Replayed': 'false' } : {}),
  } }));
}
function deferred<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>(resolve => { finish = resolve; });
  return { promise, resolve: (value: T) => finish(value) };
}
beforeEach(() => {
  credential = { accessToken: 'synthetic-token-A', sessionBinding: binding }; visibleBinding = binding;
  readSession.mockReset().mockImplementation(async () => credential); recover.mockReset().mockResolvedValue(null);
  fetcher.mockReset().mockImplementation(success);
});
afterEach(() => vi.useRealTimers());

describe.each(capabilities)('$name expected commerce credential', capability => {
  it('accepts a matching current credential and preserves the existing decoded payload', async () => {
    const result = await capability.send(client());
    expect(result).toEqual(capability.name === 'mutation' ? expect.objectContaining({ id: key, recipient: input.recipient })
      : [expect.objectContaining({ id: key, recipient: input.recipient })]);
    expect(fetcher).toHaveBeenCalledOnce(); expect(recover).not.toHaveBeenCalled();
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer synthetic-token-A');
  });

  it('refuses credentials already replaced before React updates its old owner', async () => {
    credential = { accessToken: 'synthetic-token-B', sessionBinding: other };
    await expect(capability.send(client())).rejects.toMatchObject({ code: 'REQUEST_SESSION_CHANGED', kind: 'authentication' });
    expect(fetcher).not.toHaveBeenCalled(); expect(recover).not.toHaveBeenCalled();
    expect(visibleBinding).toBe(binding);
  });

  it('refuses another account returned by an in-flight credential read before any send', async () => {
    const waiting = deferred<Credential | null>(); readSession.mockReturnValueOnce(waiting.promise);
    const result = capability.send(client()); const rejected = expect(result).rejects.toMatchObject({ code: 'REQUEST_SESSION_CHANGED' });
    credential = { accessToken: 'synthetic-token-B', sessionBinding: other }; waiting.resolve(credential);
    await rejected; expect(fetcher).not.toHaveBeenCalled(); expect(visibleBinding).toBe(binding);
  });

  it('does not accept a late response after the real credential changes without a React render', async () => {
    fetcher.mockImplementationOnce(async (url, options) => { credential = { accessToken: 'synthetic-token-B', sessionBinding: other }; return success(url, options); });
    await expect(capability.send(client())).rejects.toMatchObject({ code: 'REQUEST_SESSION_CHANGED' });
    expect(fetcher).toHaveBeenCalledOnce(); expect(recover).not.toHaveBeenCalled();
  });

  it('allows token renewal within the same account binding', async () => {
    credential = { accessToken: 'synthetic-renewed-token-A', sessionBinding: binding };
    await capability.send(client());
    expect(fetcher).toHaveBeenCalledOnce();
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer synthetic-renewed-token-A');
  });

  it('keeps an already closed React owner from acquiring credentials', async () => {
    visibleBinding = null;
    await expect(capability.send(client())).rejects.toMatchObject({ code: capability.name === 'read' ? 'COMMERCE_READ_SESSION_CHANGED' : 'COMMERCE_MUTATION_SESSION_CHANGED' });
    expect(readSession).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
  });
});
