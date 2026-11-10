import { act, cleanup, renderHook } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const h = vi.hoisted(() => ({
  owner: "synthetic-account-A-market", active: true, saved: false, isActive: vi.fn(),
  client: { request: vi.fn(), requestWithMetadata: vi.fn() },
  favorite: { get: vi.fn(), set: vi.fn(), list: vi.fn() }, follow: vi.fn(),
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: h.owner,
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
vi.mock("../src/platform/navigation/LoginRedirect.tsx", () => ({ useLoginRedirect: () => null }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({
  client: h.client, active: h.active, revision: 0, isActive: h.isActive,
}) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://api.example" } }));
vi.mock("../src/shared/commerce/productFavorites.ts", () => ({ createProductFavorites: () => h.favorite }));
vi.mock("../src/shared/content/publicContentRepository.ts", () => ({ createPublicContentRepository: () => ({ setFollow: h.follow }) }));

import { MarketInvalidationProvider, useInvalidateMarket, useMarketInvalidationRevision } from "../src/shared/catalog/MarketInvalidationProvider.tsx";
import { useProductFavorite } from "../src/features/market/useProductFavorite.ts";
import { useCreatorFollow } from "../src/features/content/useCreatorFollow.ts";
import { useContentMutationController } from "../src/features/content/useContentMutationController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const product = "40000000-0000-4000-8000-000000000001";
const creator = "40000000-0000-4000-8000-000000000002";
function Wrapper({ children }: { children: ReactNode }) { return <MarketInvalidationProvider key={h.owner}>{children}</MarketInvalidationProvider>; }
function useRevisions() { return { favorites: useMarketInvalidationRevision("favorites"), following: useMarketInvalidationRevision("following"), crowdfunding: useMarketInvalidationRevision("crowdfunding") }; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const flush = async () => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
const receipt = { productId: product, active: true, createdAt: "2026-11-10T00:00:00Z" };
const unavailable = () => new MobileApiError({ kind: "timeout", status: null, code: "TIMEOUT", message: "unknown receipt" });
const refused = () => new MobileApiError({ kind: "server", status: 403, code: "FORBIDDEN", message: "refused" });
beforeEach(() => {
  vi.resetAllMocks(); h.owner = "synthetic-account-A-market"; h.active = true; h.saved = false;
  h.isActive.mockImplementation(() => h.active);
  h.favorite.get.mockImplementation(async () => ({ ...receipt, active: h.saved }));
  h.favorite.set.mockImplementation(async () => { h.saved = true; return receipt; });
  h.follow.mockResolvedValue({ value: true });
});
afterEach(cleanup);

it("increments only the requested scope with a stable callback and fences an old provider", () => {
  const hook = renderHook(() => ({ revisions: useRevisions(), invalidate: useInvalidateMarket() }), { wrapper: Wrapper });
  const old = hook.result.current.invalidate;
  act(() => old("favorites"));
  expect(hook.result.current.revisions).toEqual({ favorites: 1, following: 0, crowdfunding: 0 });
  expect(hook.result.current.invalidate).toBe(old);
  h.owner = "synthetic-account-B-market"; hook.rerender();
  act(() => old("favorites"));
  expect(hook.result.current.revisions).toEqual({ favorites: 0, following: 0, crowdfunding: 0 });
});

it("invalidates favorites both before writing and after authority has settled without an extra write", async () => {
  const wait = deferred<typeof receipt>(); h.favorite.set.mockReturnValueOnce(wait.promise);
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  act(() => { hook.result.current.favorite.toggle(); });
  expect(hook.result.current.revisions.favorites).toBe(1);
  await act(async () => { wait.resolve(receipt); await Promise.resolve(); });
  expect(hook.result.current.revisions).toEqual({ favorites: 2, following: 0, crowdfunding: 0 });
  expect(h.favorite.set).toHaveBeenCalledOnce();
});

it("invalidates an unknown favorite outcome and preserves its key for explicit retry", async () => {
  h.favorite.set.mockRejectedValueOnce(unavailable());
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  await act(async () => { await hook.result.current.favorite.toggle(); });
  expect(hook.result.current.revisions.favorites).toBe(2); expect(hook.result.current.favorite.pending).toBe(true);
  await act(async () => { await hook.result.current.favorite.toggle(); });
  expect(h.favorite.set.mock.calls[0]![2]).toBe(h.favorite.set.mock.calls[1]![2]);
  expect(hook.result.current.revisions.favorites).toBe(4);
});

it("marks an interrupted favorite dirty immediately and again on its late completion", async () => {
  const wait = deferred<typeof receipt>(); h.favorite.set.mockReturnValueOnce(wait.promise);
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  act(() => { hook.result.current.favorite.toggle(); });
  h.active = false; hook.rerender();
  expect(hook.result.current.revisions.favorites).toBe(2);
  await act(async () => { wait.resolve(receipt); await Promise.resolve(); });
  expect(hook.result.current.revisions.favorites).toBe(3); expect(h.favorite.set).toHaveBeenCalledOnce();
});

it("does not send a departed account's late favorite notification into the next account", async () => {
  const wait = deferred<typeof receipt>(); h.favorite.set.mockReturnValueOnce(wait.promise);
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  act(() => { hook.result.current.favorite.toggle(); });
  h.owner = "synthetic-account-B-market"; hook.rerender(); await flush();
  await act(async () => { wait.resolve(receipt); await Promise.resolve(); });
  expect(hook.result.current.revisions.favorites).toBe(0);
});

it("does not add a completion refresh for a first definitive favorite rejection", async () => {
  h.favorite.set.mockRejectedValueOnce(refused());
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  await act(async () => { await hook.result.current.favorite.toggle(); });
  expect(hook.result.current.revisions.favorites).toBe(1); expect(hook.result.current.favorite.pending).toBe(false);
});

it("store follow invalidates before the write and after confirmation, then rereads the current profile", async () => {
  const wait = deferred<{ value: boolean }>(); h.follow.mockReturnValueOnce(wait.promise); const settled = vi.fn();
  const hook = renderHook(() => ({ follow: useCreatorFollow(creator, false, null, settled), revisions: useRevisions() }), { wrapper: Wrapper });
  let run!: Promise<void>; act(() => { run = hook.result.current.follow.toggle(); });
  expect(hook.result.current.revisions.following).toBe(1);
  await act(async () => { wait.resolve({ value: true }); await run; });
  expect(hook.result.current.revisions).toEqual({ favorites: 0, following: 2, crowdfunding: 0 }); expect(settled).toHaveBeenCalledOnce();
});

it("unknown store-follow completion invalidates and still retries the original key", async () => {
  h.follow.mockRejectedValueOnce(unavailable()); const settled = vi.fn();
  const hook = renderHook(() => ({ follow: useCreatorFollow(creator, false, null, settled), revisions: useRevisions() }), { wrapper: Wrapper });
  await act(async () => { await hook.result.current.follow.toggle(); });
  expect(hook.result.current.revisions.following).toBe(2); expect(settled).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.follow.toggle(); });
  expect(h.follow.mock.calls[0]![2]).toBe(h.follow.mock.calls[1]![2]); expect(hook.result.current.revisions.following).toBe(4);
});

it("store-follow navigation departure invalidates before a stalled write ends", async () => {
  const wait = deferred<{ value: boolean }>(); h.follow.mockReturnValueOnce(wait.promise); const settled = vi.fn();
  const hook = renderHook(() => ({ follow: useCreatorFollow(creator, false, null, settled), revisions: useRevisions() }), { wrapper: Wrapper });
  let run!: Promise<void>; act(() => { run = hook.result.current.follow.toggle(); });
  h.active = false; hook.rerender(); expect(hook.result.current.revisions.following).toBe(2);
  await act(async () => { wait.resolve({ value: true }); await run; }); expect(hook.result.current.revisions.following).toBe(3);
});

it("late store-follow completion cannot invalidate another account", async () => {
  const wait = deferred<{ value: boolean }>(); h.follow.mockReturnValueOnce(wait.promise); const settled = vi.fn();
  const hook = renderHook(() => ({ follow: useCreatorFollow(creator, false, null, settled), revisions: useRevisions() }), { wrapper: Wrapper });
  let run!: Promise<void>; act(() => { run = hook.result.current.follow.toggle(); });
  h.owner = "synthetic-account-B-market"; hook.rerender();
  await act(async () => { wait.resolve({ value: true }); await run; }); expect(hook.result.current.revisions.following).toBe(0);
});

it.each(["content-follow", "content-like"] as const)("only content-follow mutations invalidate market following (%s)", async operation => {
  const wait = deferred<{ requestId: string; traceId: null; replayed: boolean }>();
  const hook = renderHook(() => ({ mutation: useContentMutationController(h.owner, "work"), revisions: useRevisions() }), { wrapper: Wrapper });
  const command = { operation, fingerprint: "fixed", targetId: creator, successMessage: "done",
    mutate: vi.fn(() => wait.promise), readAuthority: async () => true, authorityEvidence: () => [], acceptAuthority: () => undefined, verifyAuthority: () => undefined };
  let run!: ReturnType<typeof hook.result.current.mutation.execute>;
  act(() => { run = hook.result.current.mutation.execute(command); });
  expect(hook.result.current.revisions.following).toBe(operation === "content-follow" ? 1 : 0);
  await act(async () => { wait.resolve({ requestId: "r", traceId: null, replayed: false }); await run; });
  expect(hook.result.current.revisions.following).toBe(operation === "content-follow" ? 2 : 0); expect(command.mutate).toHaveBeenCalledOnce();
});

it("leaving after a favorite receipt but before its authority read still invalidates immediately", async () => {
  const wait = deferred<typeof receipt>();
  h.favorite.get.mockResolvedValueOnce({ ...receipt, active: false }).mockReturnValueOnce(wait.promise);
  const hook = renderHook(() => ({ favorite: useProductFavorite(product, vi.fn()), revisions: useRevisions() }), { wrapper: Wrapper }); await flush();
  act(() => { hook.result.current.favorite.toggle(); }); await flush();
  expect(h.favorite.set).toHaveBeenCalledOnce(); expect(hook.result.current.revisions.favorites).toBe(1);
  h.active = false; hook.rerender(); expect(hook.result.current.revisions.favorites).toBe(2);
  await act(async () => { wait.resolve(receipt); await Promise.resolve(); });
  expect(hook.result.current.revisions.favorites).toBe(3);
});

it("a first definitive store-follow rejection does not cause a second refresh", async () => {
  h.follow.mockRejectedValueOnce(refused()); const settled = vi.fn();
  const hook = renderHook(() => ({ follow: useCreatorFollow(creator, false, null, settled), revisions: useRevisions() }), { wrapper: Wrapper });
  await act(async () => { await hook.result.current.follow.toggle(); });
  expect(hook.result.current.revisions.following).toBe(1); expect(settled).not.toHaveBeenCalled();
});

it("unknown content-follow invalidates on completion while preserving the original mutation key", async () => {
  const hook = renderHook(() => ({ mutation: useContentMutationController(h.owner, "work"), revisions: useRevisions() }), { wrapper: Wrapper });
  const command = { operation: "content-follow" as const, fingerprint: "fixed", targetId: creator, successMessage: "done",
    mutate: vi.fn().mockRejectedValueOnce(unavailable()).mockResolvedValueOnce({ requestId: "r", traceId: null, replayed: true }),
    readAuthority: async () => true, authorityEvidence: () => [], acceptAuthority: () => undefined, verifyAuthority: () => undefined };
  await act(async () => { await hook.result.current.mutation.execute(command); });
  expect(hook.result.current.revisions.following).toBe(2);
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(command.mutate.mock.calls[0]![0]).toBe(command.mutate.mock.calls[1]![0]);
  expect(hook.result.current.revisions.following).toBe(4);
});

it("content-follow departure invalidates immediately and its old completion never reaches the new account", async () => {
  const wait = deferred<{ requestId: string; traceId: null; replayed: boolean }>();
  const hook = renderHook(() => ({ mutation: useContentMutationController(h.owner, "work"), revisions: useRevisions() }), { wrapper: Wrapper });
  const command = { operation: "content-follow" as const, fingerprint: "fixed", targetId: creator, successMessage: "done",
    mutate: vi.fn(() => wait.promise), readAuthority: async () => true, authorityEvidence: () => [], acceptAuthority: () => undefined, verifyAuthority: () => undefined };
  let run!: ReturnType<typeof hook.result.current.mutation.execute>;
  act(() => { run = hook.result.current.mutation.execute(command); });
  h.active = false; hook.rerender(); expect(hook.result.current.revisions.following).toBe(2);
  h.owner = "synthetic-account-B-market"; h.active = true; hook.rerender();
  await act(async () => { wait.resolve({ requestId: "r", traceId: null, replayed: false }); await run; });
  expect(hook.result.current.revisions.following).toBe(0); expect(command.mutate).toHaveBeenCalledOnce();
});
