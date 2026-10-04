import { expect, it, vi } from 'vitest';
import { createMobileApiClient } from '../src/platform/network/apiClient.ts';
import type { MobileApiAccessSession } from '../src/platform/auth/sessionContract.ts';
import { createAccountWriteScope } from '../src/shared/account/accountWriteScope.ts';

const binding = 'synthetic-account-write-A', other = 'synthetic-account-write-B', key = '45000000-0000-4000-8000-000000000001';
const profile = { display_name: 'Synthetic A', bio: 'Synthetic bio', avatar_url: null, version: 2, account_status: 'active', updated_at: '2026-10-05T00:00:00Z' };
const preferences = { auto_save_creations: true, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false, discoverable_profile: true, version: 2, updated_at: '2026-10-05T00:00:00Z' };
const account = { profile, preferences, exports: [], deletion: null };
const profileInput = { displayName: profile.display_name, bio: profile.bio, avatarUrl: '', expectedVersion: 1, idempotencyKey: key };
const preferencesInput = { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: true, expectedVersion: 1, idempotencyKey: key };
type Operation = 'profile' | 'preferences' | 'verify';
function harness() {
  let credential: MobileApiAccessSession = { accessToken: 'synthetic-A', sessionBinding: binding };
  const readSummary = vi.fn(async () => ({ present: true, sessionBinding: binding }));
  const readAccessSession = vi.fn(async (): Promise<MobileApiAccessSession | null> => credential);
  const recoverAccessSession = vi.fn(async (): Promise<MobileApiAccessSession | null> => null);
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    return new Response(JSON.stringify(path.endsWith('/profile') ? profile : path.endsWith('/preferences') ? preferences : account), {
      status: 200, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-account-response',
        ...(init?.method === 'PATCH' ? { 'X-Idempotency-Key': key, 'X-Idempotency-Replayed': 'false' } : {}),
      },
    });
  });
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 1000 },
    metadata: { platform: 'ios', version: 'synthetic-phase45' }, sessionProvider: { readAccessSession, recoverAccessSession }, fetchImplementation: fetcher });
  const scope = createAccountWriteScope({ client, sessionBinding: binding, readSummary });
  const invoke = (operation: Operation) => operation === 'profile' ? scope.repository.updateProfile(profileInput)
    : operation === 'preferences' ? scope.repository.updatePreferences(preferencesInput) : scope.repository.verify();
  return { scope, invoke, fetcher, readSummary, readAccessSession, recoverAccessSession, setCredential: (value: MobileApiAccessSession) => { credential = value; } };
}
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }

it.each(['profile', 'preferences', 'verify'] as const)('accepts matching account credentials for %s and preserves strict authority verification', async operation => {
  const h = harness(); const result = await h.invoke(operation);
  expect(result.account).toMatchObject({ profile: { displayName: profile.display_name }, preferences: { version: 2 } });
  expect(h.fetcher.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, init?.method])).toEqual(operation === 'verify'
    ? [['/api/account', 'GET']] : [[`/api/account/${operation}`, 'PATCH'], ['/api/account', 'GET']]);
  expect(h.fetcher.mock.calls.every(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer synthetic-A')).toBe(true);
  expect(h.recoverAccessSession).not.toHaveBeenCalled(); h.scope.dispose();
});

it.each(['profile', 'preferences', 'verify'] as const)('blocks %s before HTTP when summary belongs to A but actual credentials already belong to B', async operation => {
  const h = harness(); h.setCredential({ accessToken: 'synthetic-B', sessionBinding: other });
  const result = await h.invoke(operation).then(value => ({ value }), error => ({ error }));
  expect(h.fetcher).not.toHaveBeenCalled(); expect(result).toMatchObject({ error: { code: 'REQUEST_SESSION_CHANGED' } }); h.scope.dispose();
});

it.each(['profile', 'preferences', 'verify'] as const)('blocks %s when its delayed initial credential snapshot resolves as B', async operation => {
  const h = harness(), access = deferred<MobileApiAccessSession | null>();
  h.readAccessSession.mockImplementationOnce(() => access.promise);
  const result = h.invoke(operation).then(value => ({ value }), error => ({ error }));
  await vi.waitFor(() => expect(h.readAccessSession).toHaveBeenCalledTimes(1));
  h.setCredential({ accessToken: 'synthetic-B', sessionBinding: other }); access.resolve({ accessToken: 'synthetic-B', sessionBinding: other });
  const settled = await result; expect(h.fetcher).not.toHaveBeenCalled(); expect(settled).toMatchObject({ error: { code: 'REQUEST_SESSION_CHANGED' } }); h.scope.dispose();
});

it.each(['profile', 'preferences'] as const)('does not read B authority after an accepted A %s PATCH', async operation => {
  const h = harness(); let reads = 0;
  h.readSummary.mockImplementation(async () => { if (++reads === 3) h.setCredential({ accessToken: 'synthetic-B', sessionBinding: other }); return { present: true, sessionBinding: binding }; });
  const result = await h.invoke(operation).then(value => ({ value }), error => ({ error }));
  expect(h.fetcher).toHaveBeenCalledTimes(1); expect(result).toMatchObject({ error: { code: 'REQUEST_SESSION_CHANGED' } });
  expect(new Headers(h.fetcher.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer synthetic-A'); h.scope.dispose();
});

it.each(['profile', 'preferences'] as const)('discards a delayed %s PATCH response after credentials change, with no authority GET', async operation => {
  const h = harness(), response = deferred<Response>(); h.fetcher.mockImplementationOnce(() => response.promise);
  const result = h.invoke(operation).then(value => ({ value }), error => ({ error }));
  await vi.waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(1));
  h.setCredential({ accessToken: 'synthetic-B', sessionBinding: other }); response.resolve(new Response('{}', { status: 200 }));
  expect(await result).toMatchObject({ error: { code: 'REQUEST_SESSION_CHANGED' } }); expect(h.fetcher).toHaveBeenCalledTimes(1); h.scope.dispose();
});

it.each(['profile', 'preferences'] as const)('allows token renewal for the same binding between %s receipt and GET', async operation => {
  const h = harness(); const original = h.fetcher.getMockImplementation(); if (!original) throw Error('Missing synthetic transport');
  h.fetcher.mockImplementationOnce(async (url, init) => { const result = await original(url, init); h.setCredential({ accessToken: 'synthetic-renewed-A', sessionBinding: binding }); return result; });
  expect(await h.invoke(operation)).toMatchObject({ idempotencyKey: key, account: { profile: { version: 2 } } });
  expect(h.fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'))).toEqual(['Bearer synthetic-A', 'Bearer synthetic-renewed-A']); h.scope.dispose();
});
