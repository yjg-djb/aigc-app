import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { classifyCommerceReadFailure, type CommerceReadState } from "../../shared/commerce/commerceReadState.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createSessionBoundCommerceReadRepository, type CommerceReadRepository } from "../../shared/commerce/commerceSessionRepository.ts";
import type { CommerceAddress, CommerceCartSnapshot, CommerceOrderBucket, CommerceOrderPage } from "../../shared/commerce/commerceTypes.ts";
import type { CommerceAuthorityReceiver, CommerceMutationAuthorities, CommerceMutationResource } from "../../shared/commerce/commerceMutationReceiver.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

type ReadScope<T> = { readonly repository: CommerceReadRepository; readonly active: () => boolean; readonly ready: () => boolean; readonly accept: (value: T) => boolean };
type BoundRead<T> = { readonly key: string; readonly identity: string; readonly scope: ReadScope<T> | null; readonly value: CommerceReadState<T> };
const publicAssetOrigin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
type ReadActivity = Pick<ReturnType<typeof useScreenRequestGate>, "active" | "revision" | "client" | "isActive">;
// Checkout owns its mutation/recovery lifetime; order observation opts into focus separately.
const continuousRead: ReadActivity = { active: true, revision: 0, client: mobileApi, isActive: () => true };

/** One lifetime per account, resource and visible foreground visit. Old callbacks retain a closed scope. */
function useCommerceRead<T>(read: (repository: CommerceReadRepository) => Promise<T>, resource: string, isEmpty: (value: T) => boolean, notFoundIsEmpty = false, activity: ReadActivity = continuousRead) {
  const session = useMobileSession();
  const verify = session.verify;
  const { active: screenActive, revision: visit, client, isActive } = activity;
  const boundary = resolveCommerceReadSession(session);
  const binding = boundary.binding;
  const [attempt, setAttempt] = useState(0);
  const identity = `${binding ?? "closed"}:${resource}:${attempt}`;
  const key = `${identity}:${visit}`;
  const liveKey = useRef<string | null>(null);
  const [bound, setBound] = useState<BoundRead<T>>({ key: "", identity: "", scope: null, value: { status: "loading" } });
  // Keep the same order's mounted payment controller through foreground rereads.
  // The snapshot is replaced by the server result (including failures); account/resource changes clear it.
  if (bound.key !== key) setBound({ key, identity, scope: null, value: bound.identity === identity ? bound.value : { status: "loading" } });

  useLayoutEffect(() => {
    liveKey.current = key;
    return () => { liveKey.current = null; };
  }, [key]);

  useLayoutEffect(() => {
    if (!binding || !screenActive) return undefined;
    let active = true, revision = 0, loaded = false;
    const current = () => active && isActive() && liveKey.current === key;
    const repository = createSessionBoundCommerceReadRepository(client, binding, () => current() ? binding : null, { publicAssetOrigin });
    const content = (data: T): CommerceReadState<T> => isEmpty(data) ? { status: "empty" } : { status: "content", data };
    const scope: ReadScope<T> = { repository, active: current, ready: () => current() && loaded, accept(data) {
      if (!current()) return false;
      revision++; loaded = true;
      // Admission is synchronous and scoped; never acknowledge a conditional
      // state updater that might silently discard this authority later.
      setBound({ key, identity, scope, value: content(data) });
      return true;
    } };
    setBound(previous => ({ key, identity, scope, value: previous.identity === identity ? previous.value : { status: "loading" } }));
    void read(repository).then(data => {
      if (current() && revision === 0) { loaded = true; setBound({ key, identity, scope, value: content(data) }); }
    }).catch((error: unknown) => {
      if (current() && revision === 0) setBound({ key, identity, scope, value: notFoundIsEmpty && isMobileApiError(error) && error.status === 404
        ? { status: "empty" } : classifyCommerceReadFailure(error) });
    });
    return () => { active = false; };
  }, [binding, key, identity, read, isEmpty, notFoundIsEmpty, screenActive, client, isActive]);

  const retry = useCallback(() => {
    if (liveKey.current !== key || !isActive()) return;
    if (boundary.verifyOnRetry) { void verify(); return; }
    setAttempt(value => value + 1);
  }, [key, isActive, boundary.verifyOnRetry, verify]);
  const scope = bound.key === key && binding && screenActive ? bound.scope : null;
  const acceptAuthoritative = useCallback((data: T) => scope?.accept(data) ?? false, [scope]);
  const state: CommerceReadState<T> = boundary.state ?? (bound.key === key ? bound.value : { status: "loading" });
  return { state, retry, acceptAuthoritative, scope, binding };
}

const readAddresses = (repository: CommerceReadRepository) => repository.listAddresses();
const readCart = (repository: CommerceReadRepository) => repository.listCartSnapshot();
const addressesEmpty = (value: readonly CommerceAddress[]) => value.length === 0;
const cartEmpty = (value: CommerceCartSnapshot) => value.items.length === 0;
const ordersEmpty = (value: CommerceOrderPage) => value.items.length === 0 && !value.counts;
const neverEmpty = () => false;

function useMutationReceiver<Resource extends CommerceMutationResource>(resource: Resource, binding: string | null,
  scope: ReadScope<CommerceMutationAuthorities[Resource]> | null,
  accept: (value: CommerceMutationAuthorities[Resource]) => boolean): CommerceAuthorityReceiver<Resource> {
  return useMemo(() => ({ resource, sessionBinding: binding, scope, isCurrent: () => scope?.active() ?? false, accept }), [resource, binding, scope, accept]);
}
export function useCommerceAddresses() {
  const { state, retry, acceptAuthoritative, scope, binding } = useCommerceRead(readAddresses, "addresses", addressesEmpty);
  const authorityReceiver = useMutationReceiver("addresses", binding, scope, acceptAuthoritative);
  return { state, retry, acceptAuthoritative, authorityReceiver };
}
export function useCommerceCart() {
  const { state, retry, acceptAuthoritative, scope, binding } = useCommerceRead(readCart, "cart", cartEmpty);
  const authorityReceiver = useMutationReceiver("cart", binding, scope, acceptAuthoritative);
  return { state, retry, acceptAuthoritative, authorityReceiver };
}
export function useMarketCartBadgeCount(): number {
  const activity = useScreenRequestGate();
  const { state } = useCommerceRead(readCart, "market-cart-badge", cartEmpty, false, activity);
  if (state.status !== "content") return 0;
  return state.data.items.reduce((sum, item) => (item.product && item.product.available !== false ? sum + item.quantity : sum), 0);
}
export function useCommerceOrder(orderId: string) {
  const validId = Boolean(orderId && orderId !== "00000000-0000-4000-8000-000000000000");
  const activity = useScreenRequestGate(validId);
  const read = useCallback((repository: CommerceReadRepository) => repository.getOrder(orderId), [orderId]);
  const { state, retry } = useCommerceRead(read, `order:${orderId}`, neverEmpty, true, activity);
  return { state: validId ? state : ({ status: "empty" } as const), retry };
}

type PageTicket = { readonly scope: ReadScope<CommerceOrderPage>; readonly cursor: string };
/** One bucket and keyword at a time; the server filters and counts (an older server ignores both and the screen filters what it loaded). */
export function useCommerceOrders(status: CommerceOrderBucket = "all", query = "") {
  const activityGate = useScreenRequestGate();
  const readOrders = useCallback((repository: CommerceReadRepository) => repository.listOrderPage({ limit: 20, status, query }), [status, query]);
  const firstPage = useCommerceRead(readOrders, `orders:${status}:${query}`, ordersEmpty, false, activityGate);
  const inFlight = useRef<PageTicket | null>(null);
  const seenCursors = useRef(new Set<string>());
  const [activity, setActivity] = useState<{ readonly ticket: PageTicket | null; readonly loading: boolean; readonly failure: ReturnType<typeof classifyCommerceReadFailure> | null }>({ ticket: null, loading: false, failure: null });
  const scope = firstPage.scope;
  useLayoutEffect(() => {
    inFlight.current = null; seenCursors.current = new Set();
    return () => { if (inFlight.current?.scope === scope) inFlight.current = null; };
  }, [scope]);

  const loadMore = useCallback(() => {
    if (!scope?.ready() || firstPage.state.status !== "content" || !firstPage.state.data.nextCursor || inFlight.current) return;
    const currentPage = firstPage.state.data;
    const cursor = currentPage.nextCursor!;
    const ticket = { scope, cursor };
    inFlight.current = ticket; setActivity({ ticket, loading: true, failure: null });
    void scope.repository.listOrderPage({ cursor, limit: 20, status, query }).then(page => {
      if (!scope.active() || inFlight.current !== ticket) return;
      if (page.nextCursor && (page.nextCursor === cursor || seenCursors.current.has(page.nextCursor))) {
        throw new MobileApiError({ kind: "protocol", code: "COMMERCE_ORDER_CURSOR_CYCLE", message: zhCN.commerceReads.invalidPage });
      }
      seenCursors.current.add(cursor);
      const known = new Set(currentPage.items.map(item => item.id));
      scope.accept({ ...currentPage, items: [...currentPage.items, ...page.items.filter(item => !known.has(item.id))], nextCursor: page.nextCursor });
    }).catch((error: unknown) => {
      if (scope.active() && inFlight.current === ticket) setActivity({ ticket, loading: false, failure: classifyCommerceReadFailure(error) });
    }).finally(() => {
      if (inFlight.current !== ticket) return;
      inFlight.current = null;
      setActivity(current => current.ticket === ticket ? { ...current, loading: false } : current);
    });
  }, [scope, firstPage.state, status, query]);
  const activityMatches = activity.ticket?.scope === scope;
  return { state: firstPage.state, retry: firstPage.retry, loadMore, loadingMore: activityMatches && activity.loading,
    loadMoreFailure: activityMatches ? activity.failure : null };
}
