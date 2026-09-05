import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { classifyCommerceReadFailure, type CommerceReadState } from "../../shared/commerce/commerceReadState.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createSessionBoundCommerceReadRepository, type CommerceReadRepository } from "../../shared/commerce/commerceSessionRepository.ts";
import type { CommerceAddress, CommerceCartSnapshot, CommerceOrderPage } from "../../shared/commerce/commerceTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

type ReadScope<T> = { readonly repository: CommerceReadRepository; readonly active: () => boolean; readonly accept: (value: T) => void };
type BoundRead<T> = { readonly key: string; readonly scope: ReadScope<T> | null; readonly value: CommerceReadState<T> };
const publicAssetOrigin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;

/** One screen-local lifetime per verified account, resource and retry. Old callbacks retain a closed scope. */
function useCommerceRead<T>(read: (repository: CommerceReadRepository) => Promise<T>, resource: string, isEmpty: (value: T) => boolean, notFoundIsEmpty = false) {
  const session = useMobileSession();
  const boundary = resolveCommerceReadSession(session);
  const binding = boundary.binding;
  const [attempt, setAttempt] = useState(0);
  const key = `${binding ?? "closed"}:${resource}:${attempt}`;
  const [bound, setBound] = useState<BoundRead<T>>({ key: "", scope: null, value: { status: "loading" } });
  if (bound.key !== key) setBound({ key, scope: null, value: { status: "loading" } });

  useLayoutEffect(() => {
    if (!binding) return undefined;
    let active = true, revision = 0;
    const repository = createSessionBoundCommerceReadRepository(mobileApi, binding, () => active ? binding : null, { publicAssetOrigin });
    const content = (data: T): CommerceReadState<T> => isEmpty(data) ? { status: "empty" } : { status: "content", data };
    const scope: ReadScope<T> = { repository, active: () => active, accept(data) {
      if (!active) return;
      revision++;
      setBound(current => current.scope === scope ? { ...current, value: content(data) } : current);
    } };
    setBound({ key, scope, value: { status: "loading" } });
    void read(repository).then(data => {
      if (active && revision === 0) setBound({ key, scope, value: content(data) });
    }).catch((error: unknown) => {
      if (active && revision === 0) setBound({ key, scope, value: notFoundIsEmpty && isMobileApiError(error) && error.status === 404
        ? { status: "empty" } : classifyCommerceReadFailure(error) });
    });
    return () => { active = false; };
  }, [binding, key, read, isEmpty, notFoundIsEmpty]);

  const retry = useCallback(() => {
    if (boundary.verifyOnRetry) { void session.verify(); return; }
    setAttempt(value => value + 1);
  }, [boundary.verifyOnRetry, session.verify]);
  const scope = bound.key === key && binding ? bound.scope : null;
  const acceptAuthoritative = useCallback((data: T) => { scope?.accept(data); }, [scope]);
  const state: CommerceReadState<T> = boundary.state ?? (bound.key === key ? bound.value : { status: "loading" });
  return { state, retry, acceptAuthoritative, scope };
}

const readAddresses = (repository: CommerceReadRepository) => repository.listAddresses();
const readCart = (repository: CommerceReadRepository) => repository.listCartSnapshot();
const readOrders = (repository: CommerceReadRepository) => repository.listOrderPage({ limit: 20 });
const addressesEmpty = (value: readonly CommerceAddress[]) => value.length === 0;
const cartEmpty = (value: CommerceCartSnapshot) => value.items.length === 0;
const ordersEmpty = (value: CommerceOrderPage) => value.items.length === 0;
const neverEmpty = () => false;

export function useCommerceAddresses() {
  const { state, retry, acceptAuthoritative } = useCommerceRead(readAddresses, "addresses", addressesEmpty);
  return { state, retry, acceptAuthoritative };
}
export function useCommerceCart() {
  const { state, retry, acceptAuthoritative } = useCommerceRead(readCart, "cart", cartEmpty);
  return { state, retry, acceptAuthoritative };
}
export function useCommerceOrder(orderId: string) {
  const read = useCallback((repository: CommerceReadRepository) => repository.getOrder(orderId), [orderId]);
  const { state, retry } = useCommerceRead(read, `order:${orderId}`, neverEmpty, true);
  return { state, retry };
}

type PageTicket = { readonly scope: ReadScope<CommerceOrderPage>; readonly cursor: string };
export function useCommerceOrders() {
  const firstPage = useCommerceRead(readOrders, "orders", ordersEmpty);
  const inFlight = useRef<PageTicket | null>(null);
  const seenCursors = useRef(new Set<string>());
  const [activity, setActivity] = useState<{ readonly ticket: PageTicket | null; readonly loading: boolean; readonly failure: ReturnType<typeof classifyCommerceReadFailure> | null }>({ ticket: null, loading: false, failure: null });
  const scope = firstPage.scope;
  useLayoutEffect(() => {
    inFlight.current = null; seenCursors.current = new Set();
    return () => { if (inFlight.current?.scope === scope) inFlight.current = null; };
  }, [scope]);

  const loadMore = useCallback(() => {
    if (!scope?.active() || firstPage.state.status !== "content" || !firstPage.state.data.nextCursor || inFlight.current) return;
    const currentPage = firstPage.state.data;
    const cursor = currentPage.nextCursor!;
    const ticket = { scope, cursor };
    inFlight.current = ticket; setActivity({ ticket, loading: true, failure: null });
    void scope.repository.listOrderPage({ cursor, limit: 20 }).then(page => {
      if (!scope.active() || inFlight.current !== ticket) return;
      if (page.nextCursor && (page.nextCursor === cursor || seenCursors.current.has(page.nextCursor))) {
        throw new MobileApiError({ kind: "protocol", code: "COMMERCE_ORDER_CURSOR_CYCLE", message: zhCN.commerceReads.invalidPage });
      }
      seenCursors.current.add(cursor);
      const known = new Set(currentPage.items.map(item => item.id));
      scope.accept({ items: [...currentPage.items, ...page.items.filter(item => !known.has(item.id))], nextCursor: page.nextCursor });
    }).catch((error: unknown) => {
      if (scope.active() && inFlight.current === ticket) setActivity({ ticket, loading: false, failure: classifyCommerceReadFailure(error) });
    }).finally(() => {
      if (inFlight.current !== ticket) return;
      inFlight.current = null;
      setActivity(current => current.ticket === ticket ? { ...current, loading: false } : current);
    });
  }, [scope, firstPage.state]);
  const activityMatches = activity.ticket?.scope === scope;
  return { state: firstPage.state, retry: firstPage.retry, loadMore, loadingMore: activityMatches && activity.loading,
    loadMoreFailure: activityMatches ? activity.failure : null };
}
