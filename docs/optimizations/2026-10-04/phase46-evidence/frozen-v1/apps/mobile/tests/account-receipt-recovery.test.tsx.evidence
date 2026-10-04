import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createMobileApiClient } from '../src/platform/network/apiClient.ts';
import { createAccountWriteScope } from '../src/shared/account/accountWriteScope.ts';
import { createAccountEditSession } from '../src/shared/account/accountEditSession.ts';
import { useAccountWriteController } from '../src/features/account/useAccountWriteController.ts';
import { classifyMobileAccountMutationFailure } from '../src/platform/auth/accountMutationState.ts';
import type { MobileAccountCenter } from '../src/shared/account/accountSessionRepository.ts';

afterEach(cleanup);

const binding = 'synthetic-account-recovery-A', key = '46000000-0000-4000-8000-000000000001';
const profile = { display_name: 'Synthetic A', bio: 'Synthetic bio', avatar_url: null, version: 2, account_status: 'active', updated_at: '2026-10-05T00:00:00Z' };
const preferences = { auto_save_creations: true, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false, discoverable_profile: true, version: 2, updated_at: '2026-10-05T00:00:00Z' };
const profileInput = { displayName: profile.display_name, bio: profile.bio, avatarUrl: '', expectedVersion: 1, idempotencyKey: key };
const preferencesInput = { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: true, expectedVersion: 1, idempotencyKey: key };
type Operation = 'profile' | 'preferences';
function harness() {
  let account = { profile: { ...profile }, preferences: { ...preferences }, exports: [], deletion: null }, failRead = true;
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'GET' && failRead) throw new TypeError('Synthetic authority offline');
    const path = new URL(String(url)).pathname;
    return new Response(JSON.stringify(path.endsWith('/profile') ? profile : path.endsWith('/preferences') ? preferences : account), {
      status: 200, headers: { 'Content-Type': 'application/json', 'X-Request-Id': init?.method === 'PATCH' ? 'synthetic-write-receipt' : 'synthetic-authority',
        ...(init?.method === 'PATCH' ? { 'X-Idempotency-Key': new Headers(init.headers).get('Idempotency-Key') ?? '', 'X-Idempotency-Replayed': 'false' } : {}),
      },
    });
  });
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.invalid', timeoutMs: 1000 },
    metadata: { platform: 'ios', version: 'synthetic-phase46' }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: 'synthetic-A', sessionBinding: binding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
  const scope = createAccountWriteScope({ client, sessionBinding: binding, readSummary: async () => ({ present: true, sessionBinding: binding }) });
  const invoke = (operation: Operation, changed: Record<string, unknown> = {}) => operation === 'profile'
    ? scope.repository.updateProfile({ ...profileInput, ...changed }) : scope.repository.updatePreferences({ ...preferencesInput, ...changed });
  return { scope, fetcher, invoke, allowRead: () => { failRead = false; }, account: (value: typeof account) => { account = value; },
    patches: () => fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH') };
}

it.each(['profile', 'preferences'] as const)('recovers a verified %s receipt using only GET after an authority failure', async operation => {
  const h = harness(); await expect(h.invoke(operation)).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  const result = await h.invoke(operation); expect(h.patches()).toHaveLength(1);
  expect(result).toMatchObject({ idempotencyKey: key, mutationRequestId: 'synthetic-write-receipt', requestId: 'synthetic-authority' }); h.scope.dispose();
});
it.each(['profile', 'preferences'] as const)('refuses a changed %s payload under the acknowledged original key without another PATCH', async operation => {
  const h = harness(); await expect(h.invoke(operation)).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  const result = await h.invoke(operation, operation === 'profile' ? { displayName: 'Changed' } : { analyticsConsent: true }).then(value => ({ value }), error => ({ error }));
  expect(h.patches()).toHaveLength(1); expect(result).toMatchObject({ error: { code: 'ACCOUNT_MUTATION_RECOVERY_CONFLICT' } });
  await h.invoke(operation); expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it.each(['profile', 'preferences'] as const)('does not overwrite pending %s proof with another key', async operation => {
  const h = harness(); await expect(h.invoke(operation)).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  const result = await h.invoke(operation, { idempotencyKey: '46000000-0000-4000-8000-000000000002' }).then(value => ({ value }), error => ({ error }));
  expect(h.patches()).toHaveLength(1); expect(result).toMatchObject({ error: { code: 'ACCOUNT_MUTATION_RECOVERY_CONFLICT' } });
  await h.invoke(operation); expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it('does not reuse a profile proof for a preferences operation with the same key', async () => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  const result = await h.invoke('preferences').then(value => ({ value }), error => ({ error }));
  expect(h.patches()).toHaveLength(1); expect(result).toMatchObject({ error: { code: 'ACCOUNT_MUTATION_RECOVERY_CONFLICT' } });
  await h.invoke('profile'); expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it('keeps normalized equivalent profile input bound to the original receipt', async () => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  await h.invoke('profile', { displayName: ` ${profileInput.displayName} `, bio: ` ${profileInput.bio} `, avatarUrl: ' ' });
  expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it('uses the existing immutable edit-session command to recover an acknowledged write without another PATCH', async () => {
  const h = harness(), editor = createAccountEditSession(binding), attempt = editor.begin('profile', profileInput);
  if (!attempt || attempt.command.kind !== 'profile') throw Error('Missing original edit command');
  await expect(h.scope.repository.updateProfile(attempt.command.input)).rejects.toMatchObject({ kind: 'network' });
  editor.settle(attempt, 'unconfirmed'); const retry = editor.begin('profile', { ...profileInput, displayName: 'Do not submit this', expectedVersion: 10 });
  if (!retry || retry.command.kind !== 'profile') throw Error('Missing retry'); expect(retry.command).toBe(attempt.command);
  h.allowRead(); const result = await h.scope.repository.updateProfile(retry.command.input); editor.settle(retry, 'verified');
  expect(h.patches()).toHaveLength(1); expect(editor.pendingKind()).toBeNull(); expect(result.account.profile.version).toBe(2); h.scope.dispose(); editor.dispose();
});

function mutationReply(data: unknown, overrides: Record<string, string | null> = {}, status = 200) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-write-receipt', 'X-Idempotency-Key': key, 'X-Idempotency-Replayed': 'false' });
  for (const [name, value] of Object.entries(overrides)) { if (value === null) headers.delete(name); else headers.set(name, value); }
  return new Response(JSON.stringify(data), { status, headers });
}
function authorityReply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-authority', 'X-Trace-Id': 'synthetic-authority-trace' } });
}
function center(profileChanges: Partial<typeof profile> = {}, preferenceChanges: Partial<typeof preferences> = {}) {
  return { profile: { ...profile, ...profileChanges }, preferences: { ...preferences, ...preferenceChanges }, exports: [], deletion: null };
}
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }

it.each(['profile', 'preferences'] as const)('does not cache %s proof without the mutation Request ID', async operation => {
  const h = harness(); h.allowRead(); h.fetcher.mockResolvedValueOnce(mutationReply(operation === 'profile' ? profile : preferences, { 'X-Request-Id': null }));
  await expect(h.invoke(operation)).rejects.toMatchObject({ code: 'ACCOUNT_MUTATION_REQUEST_ID_MISSING' }); expect(h.fetcher).toHaveBeenCalledTimes(1);
  await h.invoke(operation); expect(h.patches()).toHaveLength(2); h.scope.dispose();
});
it.each([
  ['wrong status', () => mutationReply(profile, {}, 201)],
  ['wrong key', () => mutationReply(profile, { 'X-Idempotency-Key': '46000000-0000-4000-8000-000000000099' })],
  ['missing replay metadata', () => mutationReply(profile, { 'X-Idempotency-Replayed': null })],
  ['wrong bound field', () => mutationReply({ ...profile, display_name: 'Different' })],
  ['wrong version', () => mutationReply({ ...profile, version: 4 })],
  ['incomplete decoded receipt', () => mutationReply({ ...profile, avatar_url: undefined })],
] as const)('does not cache a profile receipt with %s', async (_label, reply) => {
  const h = harness(); h.allowRead(); h.fetcher.mockResolvedValueOnce(reply());
  await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'protocol' }); expect(h.fetcher).toHaveBeenCalledTimes(1);
  await h.invoke('profile'); expect(h.patches()).toHaveLength(2); h.scope.dispose();
});
it.each([
  ['wrong input', { ...preferences, analytics_consent: true }],
  ['malformed field', { ...preferences, auto_save_creations: 'true' }],
] as const)('does not cache a preferences receipt with %s', async (_label, data) => {
  const h = harness(); h.allowRead(); h.fetcher.mockResolvedValueOnce(mutationReply(data));
  await expect(h.invoke('preferences')).rejects.toMatchObject({ kind: 'protocol' }); expect(h.fetcher).toHaveBeenCalledTimes(1);
  await h.invoke('preferences'); expect(h.patches()).toHaveLength(2); h.scope.dispose();
});
it('still repeats the original PATCH when no validated receipt was received', async () => {
  const h = harness(); h.allowRead(); h.fetcher.mockRejectedValueOnce(new TypeError('Synthetic unknown write'));
  await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); await h.invoke('profile');
  expect(h.patches()).toHaveLength(2); expect(h.patches().map(([, init]) => init?.body)).toEqual([JSON.stringify({ expected_version: 1, display_name: profile.display_name, bio: profile.bio, avatar_url: null, idempotency_key: key }), JSON.stringify({ expected_version: 1, display_name: profile.display_name, bio: profile.bio, avatar_url: null, idempotency_key: key })]); h.scope.dispose();
});
it.each([403, 409])('retains the verified original receipt after a later authority GET returns %s', async status => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  h.fetcher.mockResolvedValueOnce(authorityReply({ code: 'SYNTHETIC_READ_REFUSAL', message: 'Synthetic read refusal' }, status));
  await expect(h.invoke('profile')).rejects.toMatchObject({ code: 'ACCOUNT_MUTATION_AUTHORITY_UNCONFIRMED', status: null, traceId: 'synthetic-authority-trace', cause: { status, code: 'SYNTHETIC_READ_REFUSAL' }, details: { readStatus: status, mutationRequestId: 'synthetic-write-receipt' } }); const result = await h.invoke('profile');
  expect(h.patches()).toHaveLength(1); expect(result.mutationRequestId).toBe('synthetic-write-receipt'); h.scope.dispose();
});
it('keeps an acknowledged receipt when GET metadata is invalid and recovers with only another GET', async () => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead();
  h.fetcher.mockResolvedValueOnce(new Response(JSON.stringify(center()), { headers: { 'Content-Type': 'application/json' } }));
  await expect(h.invoke('profile')).rejects.toMatchObject({ code: 'ACCOUNT_REQUEST_ID_MISSING' }); await h.invoke('profile');
  expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it.each(['profile', 'preferences'] as const)('rejects stale %s authority but preserves proof for a current GET', async operation => {
  const h = harness(); h.allowRead(); h.account(operation === 'profile' ? center({ version: 1 }) : center({}, { version: 1 }));
  await expect(h.invoke(operation)).rejects.toMatchObject({ kind: 'protocol' }); h.account(center()); await h.invoke(operation);
  expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it.each([2, 3])('preserves existing authority semantics for current profile version %s', async version => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead(); h.account(center({ version, display_name: 'Current authority value' }));
  const result = await h.invoke('profile'); expect(result.account.profile.displayName).toBe('Current authority value');
  expect(result.account.profile.version).toBe(version); expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
it('releases its single receipt after verified GET so a later explicit operation can proceed', async () => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.allowRead(); await h.invoke('profile');
  await h.invoke('preferences', { idempotencyKey: '46000000-0000-4000-8000-000000000002' }); expect(h.patches()).toHaveLength(2); h.scope.dispose();
});
it('serializes another mutation while the acknowledged authority read is still pending', async () => {
  const h = harness(); h.allowRead(); const held = deferred<Response>(), original = h.fetcher.getMockImplementation(); if (!original) throw Error('Missing synthetic transport');
  h.fetcher.mockImplementation((url, init) => init?.method === 'GET' ? held.promise : original(url, init));
  const first = h.invoke('profile'); await vi.waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(2));
  await expect(h.invoke('profile')).rejects.toMatchObject({ code: 'ACCOUNT_MUTATION_IN_PROGRESS' });
  await expect(h.invoke('preferences')).rejects.toMatchObject({ code: 'ACCOUNT_MUTATION_IN_PROGRESS' }); expect(h.patches()).toHaveLength(1);
  held.resolve(authorityReply(center())); await first; h.scope.dispose();
});
it('aborts disposal during GET and never accepts its late response or revives the disposed repository', async () => {
  const h = harness(); h.allowRead(); const held = deferred<Response>(), original = h.fetcher.getMockImplementation(); if (!original) throw Error('Missing synthetic transport');
  h.fetcher.mockImplementation((url, init) => init?.method === 'GET' ? held.promise : original(url, init));
  const result = h.invoke('profile').then(value => ({ value }), error => ({ error })); await vi.waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(2));
  const requestSignal = h.fetcher.mock.calls[1]?.[1]?.signal; h.scope.dispose(); expect(requestSignal?.aborted).toBe(true);
  held.resolve(authorityReply(center())); expect(await result).toMatchObject({ error: { kind: 'cancelled', code: 'REQUEST_CANCELLED' } });
  await expect(h.invoke('profile')).rejects.toMatchObject({ code: 'ACCOUNT_SESSION_CHANGED' }); expect(h.fetcher).toHaveBeenCalledTimes(2);
});
it('does not transfer a cached receipt into a new write scope after the old scope is disposed', async () => {
  const h = harness(); await expect(h.invoke('profile')).rejects.toMatchObject({ kind: 'network' }); h.scope.dispose();
  await expect(h.invoke('profile')).rejects.toMatchObject({ code: 'ACCOUNT_SESSION_CHANGED' });
  const fresh = harness(); fresh.allowRead(); await fresh.invoke('profile'); expect(fresh.patches()).toHaveLength(1); expect(h.patches()).toHaveLength(1); fresh.scope.dispose();
});

const initialAccount: MobileAccountCenter = {
  profile: { displayName: 'Before edit', bio: profile.bio, avatarUrl: null, version: 1, accountStatus: 'active', updatedAt: profile.updated_at },
  preferences: { ...preferencesInput, analyticsConsent: true, version: 1, updatedAt: preferences.updated_at },
  exportCount: 0, hasDeletionRequest: false, exports: [], deletion: null,
};
it.each(['profile', 'preferences'] as const)('keeps the real %s editor command retryable after every acknowledged read failure', async operation => {
  for (const failure of [403, 409, 'malformed', 'stale'] as const) {
    const h = harness(); h.allowRead(); const original = h.fetcher.getMockImplementation(); if (!original) throw Error('Missing synthetic transport'); let firstRead = true;
    h.fetcher.mockImplementation((url, init) => {
      if (init?.method === 'GET' && firstRead) {
        firstRead = false;
        return Promise.resolve(failure === 'malformed' ? authorityReply({}) : failure === 'stale' ? authorityReply(center({ version: 1 }, { version: 1 })) : authorityReply({ code: 'SYNTHETIC_READ_REFUSAL', message: 'Synthetic read refusal' }, failure));
      }
      return original(url, init);
    });
    const view = renderHook(() => useAccountWriteController({ account: initialAccount, sessionBinding: binding, disabled: false,
      updateProfile: h.scope.repository.updateProfile, updatePreferences: h.scope.repository.updatePreferences }));
    act(() => { if (operation === 'profile') view.result.current.changeProfile('displayName', profileInput.displayName); else view.result.current.togglePreference('analyticsConsent'); });
    await act(async () => { if (operation === 'profile') await view.result.current.submitProfile(); else await view.result.current.submitPreferences(); });
    expect(operation === 'profile' ? view.result.current.profileFeedback : view.result.current.preferencesFeedback).toMatchObject({ status: 'failure', retryPolicy: 'same-key' });
    expect(view.result.current.pendingKind).toBe(operation); expect(view.result.current.editingLocked).toBe(true);
    act(() => { if (operation === 'profile') view.result.current.changeProfile('displayName', 'Different pending input'); else view.result.current.togglePreference('analyticsConsent'); });
    expect(operation === 'profile' ? view.result.current.profile.displayName : view.result.current.preferences.analyticsConsent).toBe(operation === 'profile' ? profileInput.displayName : false);
    await act(async () => { if (operation === 'profile') await view.result.current.submitProfile(); else await view.result.current.submitPreferences(); });
    expect(operation === 'profile' ? view.result.current.profileFeedback : view.result.current.preferencesFeedback).toMatchObject({ status: 'success', mutationRequestId: 'synthetic-write-receipt' });
    expect(view.result.current.pendingKind).toBeNull(); expect(h.patches()).toHaveLength(1); view.unmount(); h.scope.dispose();
  }
});
it.each([403, 409])('leaves a first PATCH %s refusal and its original classification unchanged', async status => {
  const h = harness(); h.fetcher.mockResolvedValueOnce(authorityReply({ code: 'SYNTHETIC_WRITE_REFUSAL', message: 'Synthetic write refusal' }, status));
  const failure = await h.invoke('profile').then(() => { throw Error('Unexpected success'); }, error => error);
  expect(failure).toMatchObject({ kind: 'server', status, code: 'SYNTHETIC_WRITE_REFUSAL' });
  expect(classifyMobileAccountMutationFailure(failure).retryPolicy).toBe(status === 409 ? 'new-key' : 'none'); expect(h.fetcher).toHaveBeenCalledTimes(1); h.scope.dispose();
});
it('keeps authentication failure on the sign-in path after a valid receipt', async () => {
  const h = harness(); h.allowRead(); const original = h.fetcher.getMockImplementation(); if (!original) throw Error('Missing synthetic transport');
  h.fetcher.mockImplementation((url, init) => init?.method === 'GET' ? Promise.resolve(authorityReply({ code: 'AUTH_REQUIRED', message: 'Synthetic authentication required' }, 401)) : original(url, init));
  const failure = await h.invoke('profile').then(() => { throw Error('Unexpected success'); }, error => error);
  expect(classifyMobileAccountMutationFailure(failure).retryPolicy).toBe('sign-in'); expect(h.patches()).toHaveLength(1); h.scope.dispose();
});
