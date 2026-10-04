import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient } from '../src/platform/network/apiClient.ts';
import type { MobileApiAccessSession } from '../src/platform/auth/sessionContract.ts';
import { useNotificationCenter } from '../src/features/profile/useNotificationCenter.ts';
import { AppState } from './native-test-boundary';

const boundary = vi.hoisted(() => ({
  request: vi.fn<MobileApiClient['request']>(), requestWithMetadata: vi.fn<MobileApiClient['requestWithMetadata']>(),
  session: { status: 'authenticated', operation: null, sessionBinding: 'synthetic-notification-session-A', traceId: null,
    accountRead: { status: 'ready' }, account: { accountId: 'synthetic-account', profile: { accountStatus: 'active', displayName: 'Synthetic', bio: null, avatarUrl: null } } },
}));
vi.mock('../src/shared/api/mobileApi.ts', () => ({ mobileApi: boundary }));
vi.mock('../src/platform/auth/MobileSessionProvider.tsx', () => ({ useMobileSession: () => boundary.session }));
vi.mock('../src/shared/config/mobileRuntime.ts', () => ({ mobileApiConfiguration: { status: 'configured', baseUrl: 'https://synthetic.invalid' } }));

const bindingA = 'synthetic-notification-session-A', bindingB = 'synthetic-notification-session-B';
const id = '97000000-0000-4000-8000-000000000001';
const date = '2026-10-05T00:00:00.000Z';
let credential: MobileApiAccessSession;
let preferences: { follow_enabled: boolean; interaction_enabled: boolean; include_message_preview: boolean; version: number; updated_at: string | null };
const readAccessSession = vi.fn<() => Promise<MobileApiAccessSession | null>>(), recoverAccessSession = vi.fn<() => Promise<MobileApiAccessSession | null>>();
const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
function deferred<T>() { let finish!: (value: T) => void; return { promise: new Promise<T>(resolve => { finish = resolve; }), resolve: (value: T) => finish(value) }; }
function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input)).pathname, method = init?.method ?? 'GET';
  const sentAsB = new Headers(init?.headers).get('Authorization') === 'Bearer synthetic-notification-token-B';
  let data: unknown;
  if (path === '/api/notifications/preferences') {
    if (method === 'PATCH') preferences = { follow_enabled: false, interaction_enabled: true, include_message_preview: false, version: 2, updated_at: date };
    data = preferences;
  } else if (path === '/api/notifications/read') data = { ok: true, updated_count: 1, notification_ids: [id] };
  else data = { items: [{ id, type: 'system', title: sentAsB ? 'B private message' : 'A private message', body: 'synthetic body', is_read: false, created_at: date }], next_cursor: null, has_more: false, unread_count: 1 };
  const key = new Headers(init?.headers).get('Idempotency-Key');
  return Promise.resolve(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-notification-response',
    ...(key ? { 'X-Idempotency-Key': key, 'X-Idempotency-Replayed': 'false' } : {}) } }));
}
const patchCalls = () => fetcher.mock.calls.filter(call => call[1]?.method === 'PATCH');
const changeCredential = () => { credential = { accessToken: 'synthetic-notification-token-B', sessionBinding: bindingB }; };
const desired = { followEnabled: false, interactionEnabled: true, includeMessagePreview: false };
async function ready() {
  const hook = renderHook(() => useNotificationCenter());
  await waitFor(() => { expect(hook.result.current.state.status).toBe('content'); expect(hook.result.current.preferenceReadState.status).toBe('ready'); });
  return hook;
}
beforeEach(() => {
  boundary.session.sessionBinding = bindingA; boundary.session.status = 'authenticated'; AppState.currentState = 'active';
  credential = { accessToken: 'synthetic-notification-token-A', sessionBinding: bindingA };
  preferences = { follow_enabled: true, interaction_enabled: true, include_message_preview: false, version: 1, updated_at: null };
  readAccessSession.mockReset().mockImplementation(async () => credential); recoverAccessSession.mockReset().mockResolvedValue(null); fetcher.mockReset().mockImplementation(respond);
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 1000 }, metadata: { platform: 'ios', version: 'synthetic-phase38' },
    sessionProvider: { readAccessSession, recoverAccessSession }, fetchImplementation: fetcher });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(cleanup);

it('reads and decodes notifications and preferences for matching credentials', async () => {
  const hook = await ready();
  expect(hook.result.current.state).toMatchObject({ status: 'content', items: [{ title: 'A private message' }] });
  expect(fetcher).toHaveBeenCalledTimes(2); expect(recoverAccessSession).not.toHaveBeenCalled();
});

it('does not send initial GETs with B credentials while the committed page still belongs to A', async () => {
  changeCredential(); const hook = renderHook(() => useNotificationCenter());
  await waitFor(() => expect(hook.result.current.state.status).not.toBe('loading'));
  expect(fetcher).not.toHaveBeenCalled();
  expect(hook.result.current.state.status).toBe('authentication-required');
  expect(JSON.stringify(hook.result.current.state)).not.toContain('B private message');
});

it('rejects B returned by an in-flight first credential read before any HTTP dispatch', async () => {
  const waiting = deferred<MobileApiAccessSession | null>(); readAccessSession.mockReturnValue(waiting.promise);
  const hook = renderHook(() => useNotificationCenter());
  await act(async () => { changeCredential(); waiting.resolve(credential); });
  await waitFor(() => expect(hook.result.current.state.status).not.toBe('loading'));
  expect(fetcher).not.toHaveBeenCalled(); expect(hook.result.current.state.status).toBe('authentication-required');
});

it('does not accept B notifications on an explicit A-page reload', async () => {
  const hook = await ready(); fetcher.mockClear(); changeCredential();
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.state.status).not.toBe('loading'));
  expect(fetcher).not.toHaveBeenCalled(); expect(JSON.stringify(hook.result.current.state)).not.toContain('B private message');
});

it('does not send an A preference intent as B even when their preference versions match', async () => {
  const hook = await ready(); changeCredential();
  act(() => hook.result.current.updatePreferences(desired));
  await waitFor(() => expect(hook.result.current.preferenceMutation.status).not.toBe('submitting'));
  expect(patchCalls()).toHaveLength(0); expect(preferences.version).toBe(1);
  expect(hook.result.current.preferenceMutation.status).toBe('error');
});

it('does not send A notification identifiers to the read endpoint using B credentials', async () => {
  const hook = await ready(); changeCredential();
  act(() => hook.result.current.markLoadedUnread());
  await waitFor(() => expect(hook.result.current.readMutation.status).not.toBe('submitting'));
  expect(patchCalls()).toHaveLength(0); expect(hook.result.current.readMutation.status).toBe('error');
});

it('keeps a renewed token with the same binding valid for PATCH then authority GET', async () => {
  const hook = await ready(); fetcher.mockClear(); credential = { accessToken: 'synthetic-notification-renewed-A', sessionBinding: bindingA };
  act(() => hook.result.current.updatePreferences(desired));
  await waitFor(() => expect(hook.result.current.preferenceMutation.status).toBe('success'));
  expect(fetcher.mock.calls.map(call => call[1]?.method)).toEqual(['PATCH', 'GET']);
  expect(hook.result.current.preferences).toMatchObject({ ...desired, version: 2 });
  expect(recoverAccessSession).not.toHaveBeenCalled();
});

it('retains the existing guard against a credential change after a PATCH has been sent', async () => {
  const hook = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (url, options) => { const response = await respond(url, options); changeCredential(); return response; });
  act(() => hook.result.current.updatePreferences(desired));
  await waitFor(() => expect(hook.result.current.preferenceMutation.status).toBe('error'));
  expect(fetcher.mock.calls.map(call => call[1]?.method)).toEqual(['PATCH']); expect(hook.result.current.preferences?.version).toBe(1);
});

it('creates a newly bound notification repository once B is committed', async () => {
  const hook = await ready(); changeCredential(); boundary.session.sessionBinding = bindingB; hook.rerender();
  await waitFor(() => expect(hook.result.current.state).toMatchObject({ status: 'content', items: [{ title: 'B private message' }] }));
  act(() => hook.result.current.updatePreferences(desired));
  await waitFor(() => expect(hook.result.current.preferenceMutation.status).toBe('success'));
  expect(patchCalls()).toHaveLength(1);
});

it('does not read notification data for an unverified or signed-out visible session', async () => {
  boundary.session.status = 'unverified'; const hook = renderHook(() => useNotificationCenter());
  expect(hook.result.current.state.status).toBe('authentication-required'); expect(fetcher).not.toHaveBeenCalled();
  boundary.session.status = 'signed-out'; hook.rerender(); expect(fetcher).not.toHaveBeenCalled();
});
