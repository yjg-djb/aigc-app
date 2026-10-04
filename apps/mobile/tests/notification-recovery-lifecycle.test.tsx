import { StrictMode, Suspense, useLayoutEffect } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMobileApiClient, type MobileApiClient } from '../src/platform/network/apiClient.ts';
import { useNotificationCenter } from '../src/features/profile/useNotificationCenter.ts';
import { ScreenFocusContext } from '../src/platform/navigation/ScreenFocus.tsx';
import { AppState, nativeEvents } from './native-test-boundary';

const boundary = vi.hoisted(() => ({
  request: vi.fn<MobileApiClient['request']>(), requestWithMetadata: vi.fn<MobileApiClient['requestWithMetadata']>(),
  session: { status: 'authenticated', operation: null as string | null, sessionBinding: 'synthetic-notification-recovery-A', traceId: null,
    accountRead: { status: 'ready' }, account: { accountId: 'synthetic-account', profile: { accountStatus: 'active', displayName: 'Synthetic', bio: null, avatarUrl: null } } },
}));
vi.mock('../src/shared/api/mobileApi.ts', () => ({ mobileApi: boundary }));
vi.mock('../src/platform/auth/MobileSessionProvider.tsx', () => ({ useMobileSession: () => boundary.session }));
const bindingA = 'synthetic-notification-recovery-A', bindingB = 'synthetic-notification-recovery-B';
const id = '98000000-0000-4000-8000-000000000001', date = '2026-10-05T00:00:00.123Z';
const desired = { followEnabled: false, interactionEnabled: true, includeMessagePreview: false };
type Preferences = { follow_enabled: boolean; interaction_enabled: boolean; include_message_preview: boolean; version: number; updated_at: string | null };
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const fetcher = vi.fn<Fetch>();
let preferences: Preferences, isRead: boolean;
const receipts = new Map<string, unknown>();
const key = (init?: RequestInit) => new Headers(init?.headers).get('Idempotency-Key') ?? '';
const patches = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH');
const response = (data: unknown, init?: RequestInit, status = 200) => new Response(JSON.stringify(data), { status, headers: {
  'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-notification-recovery',
  ...(key(init) ? { 'X-Idempotency-Key': key(init), 'X-Idempotency-Replayed': String(receipts.has(key(init))) } : {}),
} });
const page = () => ({ items: [{ id, type: 'system', title: 'Synthetic notice', body: 'Synthetic only', is_read: isRead, created_at: date }], next_cursor: null, has_more: false, unread_count: isRead ? 0 : 1 });
const respond: Fetch = async (url, init) => {
  const pathname = new URL(String(url)).pathname, write = init?.method === 'PATCH';
  if (write && receipts.has(key(init))) return response(receipts.get(key(init)), init);
  let data: unknown;
  if (pathname === '/api/notifications/preferences') {
    if (write) preferences = { follow_enabled: false, interaction_enabled: true, include_message_preview: false, version: 2, updated_at: date };
    data = preferences;
  } else if (pathname === '/api/notifications/read') { isRead = true; data = { ok: true, updated_count: 1, notification_ids: [id] }; }
  else data = page();
  const reply = response(data, init); if (write) receipts.set(key(init), data); return reply;
};
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const flush = () => act(settle);
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }
function harness(strict = false) {
  const observed: { current: ReturnType<typeof useNotificationCenter> | null } = { current: null };
  const blocker = new Promise<void>(() => {});
  function Probe({ suspended }: { suspended: boolean }) { const center = useNotificationCenter();
    useLayoutEffect(() => { observed.current = center; }); if (suspended) throw blocker; return null; }
  let focused = true;
  const tree = (suspended: boolean) => { const child = <ScreenFocusContext.Provider value={focused}><Suspense fallback={<span>Suspended</span>}><Probe suspended={suspended} /></Suspense></ScreenFocusContext.Provider>;
    return strict ? <StrictMode>{child}</StrictMode> : child; };
  const view = render(tree(false));
  return { current: () => { if (!observed.current) throw Error('No committed notification controller'); return observed.current; },
    rerender: () => view.rerender(tree(false)), hide: () => view.rerender(tree(true)), reveal: () => view.rerender(tree(false)),
    focus: (value: boolean) => { focused = value; view.rerender(tree(false)); }, unmount: view.unmount };
}
async function ready(strict = false) { const h = harness(strict); await flush(); expect(h.current().state.status).toBe('content'); expect(h.current().preferenceReadState.status).toBe('ready'); return h; }
beforeEach(() => {
  boundary.session.status = 'authenticated'; boundary.session.operation = null; boundary.session.sessionBinding = bindingA;
  boundary.session.accountRead.status = 'ready'; boundary.session.account.profile.accountStatus = 'active'; AppState.currentState = 'active';
  preferences = { follow_enabled: true, interaction_enabled: true, include_message_preview: false, version: 1, updated_at: null }; isRead = false; receipts.clear();
  fetcher.mockReset().mockImplementation(respond);
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 12000 },
    metadata: { platform: 'ios', version: 'synthetic-phase39' }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: 'synthetic-only', sessionBinding: boundary.session.sessionBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it('confirms current preferences only after their exact receipt and authority GET', async () => {
  const h = await ready(); fetcher.mockClear(); act(() => h.current().updatePreferences(desired)); await flush();
  expect(h.current().preferenceMutation.status).toBe('success'); expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'GET']);
  expect(h.current().preferences).toMatchObject({ ...desired, version: 2 });
});

it.each(['preferences', 'read'] as const)('keeps the validated %s receipt and retries a failed authority read without another PATCH', async kind => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockRejectedValueOnce(new TypeError('Synthetic read offline'));
  act(() => kind === 'preferences' ? h.current().updatePreferences(desired) : h.current().markLoadedUnread()); await flush();
  expect(kind === 'preferences' ? h.current().preferenceMutation.status : h.current().readMutation.status).toBe('error');
  act(() => kind === 'preferences' ? h.current().retryPreferences() : h.current().retryRead()); await flush();
  expect(kind === 'preferences' ? h.current().preferenceMutation.status : h.current().readMutation.status).toBe('success');
  expect(patches()).toHaveLength(1);
});

it('retains an unknown original preference through same-account unverified and verified status', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().updatePreferences(desired)); await flush(); const originalKey = key(patches()[0]?.[1]);
  boundary.session.status = 'unverified'; h.rerender(); await flush(); const before = fetcher.mock.calls.length;
  act(() => h.current().retryPreferences()); await flush(); expect(fetcher).toHaveBeenCalledTimes(before);
  boundary.session.status = 'authenticated'; h.rerender(); await flush(); act(() => h.current().retryPreferences()); await flush();
  expect(h.current().preferenceMutation.status).toBe('success'); expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
});

it('keeps the preference acknowledgement across foreground focus return without rewriting', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockImplementationOnce(respond).mockRejectedValueOnce(new TypeError('Synthetic read offline'));
  act(() => h.current().updatePreferences(desired)); await flush(); h.focus(false); h.focus(true); await flush();
  expect(patches()).toHaveLength(1); act(() => h.current().retryPreferences()); await flush();
  expect(h.current().preferenceMutation.status).toBe('success'); expect(patches()).toHaveLength(1);
});

it('retains unknown preferences across committed Suspense hide and reconnect', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().updatePreferences(desired)); await flush(); const originalKey = key(patches()[0]?.[1]);
  h.hide(); h.reveal(); await flush(); act(() => h.current().retryPreferences()); await flush();
  expect(h.current().preferenceMutation.status).toBe('success'); expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
});

it('does not let an effective A callback operate the new A owner after A-B-A', async () => {
  const h = await ready(); const old = h.current();
  boundary.session.sessionBinding = bindingB; h.rerender(); await flush(); boundary.session.sessionBinding = bindingA; h.rerender(); await flush();
  fetcher.mockClear(); act(() => old.updatePreferences(desired)); await flush(); expect(fetcher).not.toHaveBeenCalled();
});

it('does not let a pre-mutation preference reread overwrite confirmed authority', async () => {
  const h = await ready(); const stale = { ...preferences }, late = deferred<Response>();
  fetcher.mockReturnValueOnce(late.promise); act(() => h.current().retryPreferenceRead()); await flush();
  act(() => h.current().updatePreferences(desired)); await flush(); expect(h.current().preferences?.version).toBe(2);
  await act(async () => { late.resolve(response(stale)); await settle(); }); expect(h.current().preferences?.version).toBe(2);
});

it('keeps unknown intent locked after a later version conflict and successful GET', async () => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().updatePreferences(desired)); await flush(); const originalKey = key(patches()[0]?.[1]);
  fetcher.mockImplementationOnce(async (_url, init) => response({ code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', message: 'Synthetic conflict' }, init, 409));
  act(() => h.current().retryPreferences()); await flush();
  act(() => h.current().updatePreferences({ ...desired, includeMessagePreview: true })); await flush();
  expect(patches()).toHaveLength(2); expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
});

it('does not dispatch mutation while the same raw account is undergoing verification', async () => {
  const h = await ready(); const old = h.current(); boundary.session.operation = 'verify'; boundary.session.accountRead.status = 'loading'; h.rerender(); await flush();
  fetcher.mockClear(); act(() => { old.markLoadedUnread(); h.current().updatePreferences(desired); }); await flush(); expect(fetcher).not.toHaveBeenCalled();
});

it.each(['retry', 'focus'] as const)('recovers an original definite version refusal using only GET after its failed refresh (%s)', async mode => {
  const h = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (_url, init) => response({ code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', message: 'Synthetic conflict' }, init, 409))
    .mockRejectedValueOnce(new TypeError('Synthetic conflict refresh offline'));
  act(() => h.current().updatePreferences(desired)); await flush(); expect(h.current().preferenceMutation.status).toBe('error');
  if (mode === 'focus') { h.focus(false); h.focus(true); await flush(); }
  act(() => h.current().retryPreferences()); await flush();
  expect(patches()).toHaveLength(1); expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', retryable: false } });
  act(() => h.current().updatePreferences({ ...desired, includeMessagePreview: true })); await flush(); expect(patches()).toHaveLength(2);
});

it.each(['forbidden', 'protocol'] as const)('keeps the existing retry control usable after a definite refusal and %s authority failure', async mode => {
  const h = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (_url, init) => response({ code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', message: 'Synthetic conflict' }, init, 409))
    .mockResolvedValueOnce(mode === 'forbidden' ? response({ code: 'SYNTHETIC_READ_FORBIDDEN', message: 'Synthetic only' }, undefined, 403) : response({ malformed: true }));
  act(() => h.current().updatePreferences(desired)); await flush();
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', authorityFailure: { retryable: true } });
  act(() => h.current().retryPreferences()); await flush(); expect(patches()).toHaveLength(1);
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', retryable: false } });
});

it.each([403, 409] as const)('does not let a later %i release an unknown read intent or accept replacement identifiers', async status => {
  const h = await ready(); fetcher.mockClear(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown read'));
  act(() => h.current().markLoadedUnread()); await flush(); const originalKey = key(patches()[0]?.[1]);
  fetcher.mockImplementationOnce(async (_url, init) => response({ code: 'SYNTHETIC_REFUSAL', message: 'Synthetic only' }, init, status));
  act(() => h.current().retryRead()); await flush();
  act(() => h.current().markLoadedUnread()); await flush(); expect(h.current().readMutation.status).toBe('success');
  expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey, originalKey]);
});

it('copies preference input so an unknown retry keeps the original payload', async () => {
  const h = await ready(); fetcher.mockClear(); const mutable = { ...desired };
  fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown')); act(() => h.current().updatePreferences(mutable)); await flush();
  mutable.followEnabled = true; mutable.includeMessagePreview = true;
  act(() => h.current().retryPreferences()); await flush();
  expect(patches()).toHaveLength(2); expect(patches()[1]?.[1]?.body).toBe(patches()[0]?.[1]?.body);
});

it('reports advanced preferences only with an exact original receipt and a newer current GET', async () => {
  const h = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(respond).mockResolvedValueOnce(response({ follow_enabled: true, interaction_enabled: false, include_message_preview: true, version: 3, updated_at: '2026-10-05T00:00:01.123Z' }));
  act(() => h.current().updatePreferences(desired)); await flush();
  expect(h.current().preferences?.version).toBe(3);
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_AUTHORITY_ADVANCED', retryable: false } });
  act(() => h.current().updatePreferences(desired)); await flush();
  expect(patches()).toHaveLength(2); expect(String(patches()[1]?.[1]?.body)).toContain('"expected_version":3');
});

it.each(['stale', 'mismatch'] as const)('retains the original receipt after %s preference authority, without another PATCH', async mode => {
  const h = await ready(); fetcher.mockClear(); const wrong = mode === 'stale' ? { ...preferences } : { ...preferences, version: 2, updated_at: date };
  fetcher.mockImplementationOnce(respond).mockResolvedValueOnce(response(wrong));
  act(() => h.current().updatePreferences(desired)); await flush(); expect(h.current().preferenceMutation.status).toBe('error');
  act(() => h.current().retryPreferences()); await flush(); expect(h.current().preferenceMutation.status).toBe('success'); expect(patches()).toHaveLength(1);
});

it('does not treat a wrong preference receipt as valid even if the following GET could match', async () => {
  const h = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (_url, init) => response({ ...preferences, version: 2, updated_at: date }, init));
  act(() => h.current().updatePreferences(desired)); await flush();
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH']);
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_RECEIPT_MISMATCH' } });
});

it('does not accept unread target authority after a valid read receipt and retries using GET only', async () => {
  const h = await ready(); fetcher.mockClear(); const unread = page();
  fetcher.mockImplementationOnce(respond).mockResolvedValueOnce(response(unread));
  act(() => h.current().markLoadedUnread()); await flush();
  expect(h.current().readMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_READ_AUTHORITY_INCOMPLETE' } });
  act(() => h.current().retryRead()); await flush(); expect(h.current().readMutation.status).toBe('success'); expect(patches()).toHaveLength(1);
});

it('does not clear the original read intent when a refreshed visible page is already read', async () => {
  const h = await ready(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (url, init) => { await respond(url, init); throw new TypeError('Synthetic receipt lost'); });
  act(() => h.current().markLoadedUnread()); await flush(); const originalKey = key(patches()[0]?.[1]);
  h.focus(false); h.focus(true); await flush(); expect(h.current().state).toMatchObject({ status: 'content', unreadCount: 0 });
  act(() => h.current().retryRead()); await flush(); expect(h.current().readMutation.status).toBe('success');
  expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
});

it('ignores a late failed preference reread after mutation authority is confirmed', async () => {
  const h = await ready(); const late = deferred<Response>(); fetcher.mockReturnValueOnce(late.promise);
  act(() => h.current().retryPreferenceRead()); await flush(); act(() => h.current().updatePreferences(desired)); await flush();
  await act(async () => { late.resolve(response({ code: 'SYNTHETIC_LATE_FAILURE', message: 'Synthetic only' }, undefined, 503)); await settle(); });
  expect(h.current().preferences?.version).toBe(2); expect(h.current().preferenceReadState.status).toBe('ready');
});

it('lets matching read authority supersede an older list reload still in flight', async () => {
  const h = await ready(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown')); act(() => h.current().markLoadedUnread()); await flush();
  const late = deferred<Response>(), unread = page(); fetcher.mockReturnValueOnce(late.promise); act(() => h.current().retry()); await flush();
  act(() => h.current().retryRead()); await flush(); expect(h.current().readMutation.status).toBe('success');
  await act(async () => { late.resolve(response(unread)); await settle(); }); expect(h.current().state).toMatchObject({ status: 'content', unreadCount: 0 });
});

it('aborts a pending preference authority request on background and ignores its late completion', async () => {
  const h = await ready(); fetcher.mockClear(); const late = deferred<Response>();
  fetcher.mockImplementationOnce(respond).mockReturnValueOnce(late.promise);
  act(() => h.current().updatePreferences(desired)); await flush(); const originalSignal = fetcher.mock.calls[1]?.[1]?.signal;
  act(() => { AppState.currentState = 'background'; nativeEvents.activity.forEach(fn => fn('background')); }); await flush(); expect(originalSignal?.aborted).toBe(true);
  act(() => { AppState.currentState = 'active'; nativeEvents.activity.forEach(fn => fn('active')); }); await flush();
  act(() => h.current().retryPreferences()); await flush(); await act(async () => { late.resolve(response({ ...preferences, version: 1 })); await settle(); });
  expect(h.current().preferenceMutation.status).toBe('success'); expect(h.current().preferences?.version).toBe(2); expect(patches()).toHaveLength(1);
});

it('does not revive effective callbacks after unmount', async () => {
  const h = await ready(), old = h.current(); h.unmount(); fetcher.mockClear();
  act(() => { old.retry(); old.retryPreferenceRead(); old.markLoadedUnread(); old.updatePreferences(desired); old.retryRead(); old.retryPreferences(); old.loadMore(); }); await flush();
  expect(fetcher).not.toHaveBeenCalled();
});

it('supports StrictMode with one explicit preference write and verified authority', async () => {
  const h = await ready(true); fetcher.mockClear(); act(() => h.current().updatePreferences(desired)); await flush();
  expect(h.current().preferenceMutation.status).toBe('success'); expect(patches()).toHaveLength(1);
});

it('does not regress a newer accepted preference GET when mutation authority arrives later', async () => {
  const h = await ready(); const late = deferred<Response>();
  fetcher.mockImplementationOnce(respond).mockReturnValueOnce(late.promise);
  act(() => h.current().updatePreferences(desired)); await flush();
  const newer = { ...preferences, version: 3, updated_at: '2026-10-05T00:00:01.123Z', follow_enabled: true };
  fetcher.mockResolvedValueOnce(response(newer)); act(() => h.current().retryPreferenceRead()); await flush(); expect(h.current().preferences?.version).toBe(3);
  await act(async () => { late.resolve(response(preferences)); await settle(); });
  expect(h.current().preferences?.version).toBe(3); expect(h.current().preferenceMutation.status).toBe('error');
  fetcher.mockResolvedValueOnce(response(newer)); act(() => h.current().retryPreferences()); await flush();
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_AUTHORITY_ADVANCED' } });
  expect(patches()).toHaveLength(1);
});

it('keeps pagination loading owned by its current visit when an old page settles', async () => {
  const h = await ready(), oldPage = deferred<Response>(), newPage = deferred<Response>();
  const first = { ...page(), next_cursor: 'synthetic_next_page', has_more: true };
  fetcher.mockResolvedValueOnce(response(first)); act(() => h.current().retry()); await flush();
  fetcher.mockReturnValueOnce(oldPage.promise); act(() => h.current().loadMore()); await flush(); expect(h.current().loadingMore).toBe(true);
  h.focus(false); fetcher.mockResolvedValueOnce(response(first)); h.focus(true); await flush();
  fetcher.mockReturnValueOnce(newPage.promise); act(() => h.current().loadMore()); await flush();
  const second = { ...page(), items: [{ ...page().items[0], id: '98000000-0000-4000-8000-000000000000', created_at: '2026-10-04T00:00:00.123Z' }] };
  await act(async () => { oldPage.resolve(response(second)); await settle(); }); expect(h.current().loadingMore).toBe(true);
  await act(async () => { newPage.resolve(response(second)); await settle(); });
  expect(h.current().loadingMore).toBe(false); expect(h.current().state).toMatchObject({ status: 'content', items: [{ id }, { id: '98000000-0000-4000-8000-000000000000' }] });
});

it('refuses a repeated page without changing the already loaded notification list', async () => {
  const h = await ready(), first = { ...page(), next_cursor: 'synthetic_next_page', has_more: true };
  fetcher.mockResolvedValueOnce(response(first)); act(() => h.current().retry()); await flush();
  fetcher.mockResolvedValueOnce(response(page())); act(() => h.current().loadMore()); await flush();
  expect(h.current().loadingMore).toBe(false); expect(h.current().pageFailure).not.toBeNull();
  expect(h.current().state).toMatchObject({ status: 'content', items: [{ id }] });
});

it('keeps a refused intent read-only if its authority refresh is interrupted by verification', async () => {
  const h = await ready(), late = deferred<Response>(); fetcher.mockClear();
  fetcher.mockImplementationOnce(async (_url, init) => response({ code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', message: 'Synthetic conflict' }, init, 409))
    .mockReturnValueOnce(late.promise);
  act(() => h.current().updatePreferences(desired)); await flush(); const signal = fetcher.mock.calls[1]?.[1]?.signal;
  boundary.session.operation = 'verify'; boundary.session.accountRead.status = 'loading'; h.rerender(); await flush(); expect(signal?.aborted).toBe(true);
  boundary.session.operation = null; boundary.session.accountRead.status = 'ready'; h.rerender(); await flush();
  expect(h.current().preferenceMutation.status).not.toBe('submitting'); expect(patches()).toHaveLength(1);
  act(() => h.current().retryPreferences()); await flush(); await act(async () => { late.resolve(response(preferences)); await settle(); });
  expect(h.current().preferenceMutation).toMatchObject({ status: 'error', failure: { code: 'NOTIFICATION_PREFERENCES_VERSION_CONFLICT', retryable: false } }); expect(patches()).toHaveLength(1);
});

it('does not let an old write completion clear the new same-account recovery flight', async () => {
  const h = await ready(), oldWrite = deferred<Response>(), newRead = deferred<Response>(); fetcher.mockClear();
  let receipt: Response | null = null;
  fetcher.mockImplementationOnce(async (url, init) => { receipt = await respond(url, init); return oldWrite.promise; });
  act(() => h.current().updatePreferences(desired)); await flush(); const originalKey = key(patches()[0]?.[1]);
  h.focus(false); h.focus(true); await flush();
  fetcher.mockImplementationOnce(respond).mockReturnValueOnce(newRead.promise); act(() => h.current().retryPreferences()); await flush();
  expect(h.current().preferenceMutation.status).toBe('submitting');
  await act(async () => { if (!receipt) throw Error('Missing original receipt'); oldWrite.resolve(receipt); await settle(); });
  expect(h.current().preferenceMutation.status).toBe('submitting');
  await act(async () => { newRead.resolve(response(preferences)); await settle(); });
  expect(h.current().preferenceMutation.status).toBe('success'); expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
});

it.each(['offline', 'deleted'] as const)('pauses the retained preference intent while the account is %s', async mode => {
  const h = await ready(); fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown'));
  act(() => h.current().updatePreferences(desired)); await flush(); const originalKey = key(patches()[0]?.[1]), old = h.current();
  if (mode === 'offline') boundary.session.accountRead.status = 'offline'; else boundary.session.account.profile.accountStatus = 'deleted';
  h.rerender(); await flush(); const before = fetcher.mock.calls.length;
  act(() => { old.retryPreferences(); h.current().retryPreferences(); h.current().updatePreferences(desired); }); await flush(); expect(fetcher).toHaveBeenCalledTimes(before);
  if (mode === 'offline') {
    boundary.session.accountRead.status = 'ready'; h.rerender(); await flush(); expect(patches()).toHaveLength(1);
    act(() => h.current().retryPreferences()); await flush(); expect(h.current().preferenceMutation.status).toBe('success'); expect(patches().map(([, init]) => key(init))).toEqual([originalKey, originalKey]);
  }
});
