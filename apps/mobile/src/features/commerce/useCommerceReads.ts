import { useCallback, useEffect, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
import {
  classifyCommerceReadFailure,
  commerceAuthenticationRequired,
  type CommerceReadState,
} from "../../shared/commerce/commerceReadState.ts";
import type { CommerceAddress, CommerceCartSnapshot, CommerceOrder, CommerceOrderPage } from "../../shared/commerce/commerceTypes.ts";

type CommerceCollection = readonly CommerceAddress[] | CommerceCartSnapshot | CommerceOrderPage;
type BoundReadState<T> = { readonly requestKey: string; readonly value: CommerceReadState<T> };

function collectionIsEmpty(value: CommerceCollection): boolean {
  return Array.isArray(value) ? value.length === 0 : (value as CommerceCartSnapshot).items.length === 0;
}

function useCommerceCollection<T extends CommerceCollection>(
  read: () => Promise<T>,
): { readonly state: CommerceReadState<T>; readonly retry: () => void; readonly acceptAuthoritative: (data: T) => void } {
  const session = useMobileSession();
  const [attempt, setAttempt] = useState(0);
  const [boundState, setBoundState] = useState<BoundReadState<T>>({ requestKey: "", value: { status: "loading" } });
  const requestKey = `${session.sessionBinding ?? "no-session"}:${attempt}`;
  let boundaryState: CommerceReadState<T> | null = null;
  if (session.status === "booting") boundaryState = { status: "loading" };
  else if (session.status === "error") boundaryState = {
    status: "error",
    code: "COMMERCE_SESSION_UNAVAILABLE",
    message: session.message || "安全会话当前不可用，请先检查账号中心。",
    retryable: false,
    traceId: null,
  };
  else if (session.status !== "authenticated") boundaryState = commerceAuthenticationRequired(
    session.status === "unverified"
      ? "本机凭据尚未重新验证，请先完成验号。"
      : "请先完成安全登录，再读取真实交易数据。",
  );
  else if (!session.sessionBinding) boundaryState = {
    status: "error",
    code: "COMMERCE_SESSION_BINDING_MISSING",
    message: "安全会话缺少账号绑定，已停止读取交易数据。",
    retryable: false,
    traceId: null,
  };

  useEffect(() => {
    if (session.status !== "authenticated" || !session.sessionBinding) return undefined;

    let active = true;
    const expectedSessionBinding = session.sessionBinding;
    void read()
      .then((data) => {
        if (!active || expectedSessionBinding !== session.sessionBinding) return;
        setBoundState({ requestKey, value: collectionIsEmpty(data) ? { status: "empty" } : { status: "content", data } });
      })
      .catch((error: unknown) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setBoundState({ requestKey, value: classifyCommerceReadFailure(error) });
        }
      });
    return () => { active = false; };
  }, [read, requestKey, session.sessionBinding, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const acceptAuthoritative = useCallback((data: T) => {
    setBoundState({ requestKey, value: collectionIsEmpty(data) ? { status: "empty" } : { status: "content", data } });
  }, [requestKey]);
  const state = boundaryState ?? (boundState.requestKey === requestKey ? boundState.value : { status: "loading" });
  return { state, retry, acceptAuthoritative };
}

const readAddresses = () => commerceRepository.listAddresses();
const readOrderPage = () => commerceRepository.listOrderPage({ limit: 20 });
const readCart = () => commerceRepository.listCartSnapshot();

export function useCommerceAddresses() {
  return useCommerceCollection(readAddresses);
}

export function useCommerceOrders() {
  const firstPage = useCommerceCollection(readOrderPage);
  const paginationInFlight = useRef<string | null>(null);
  const [pageActivity, setPageActivity] = useState<{
    readonly cursor: string | null;
    readonly loading: boolean;
    readonly failure: ReturnType<typeof classifyCommerceReadFailure> | null;
  }>({ cursor: null, loading: false, failure: null });
  const currentCursor = firstPage.state.status === "content" ? firstPage.state.data.nextCursor : null;
  const loadingMore = Boolean(currentCursor && pageActivity.cursor === currentCursor && pageActivity.loading);
  const loadMoreFailure = currentCursor && pageActivity.cursor === currentCursor ? pageActivity.failure : null;
  const loadMore = useCallback(() => {
    if (firstPage.state.status !== "content" || !firstPage.state.data.nextCursor || paginationInFlight.current) return;
    const currentPage = firstPage.state.data;
    const cursor = currentPage.nextCursor;
    paginationInFlight.current = cursor;
    setPageActivity({ cursor, loading: true, failure: null });
    void commerceRepository.listOrderPage({ cursor, limit: 20 }).then((page) => {
      if (paginationInFlight.current !== cursor) return;
      const known = new Set(currentPage.items.map((item) => item.id));
      firstPage.acceptAuthoritative({
        items: [...currentPage.items, ...page.items.filter((item) => !known.has(item.id))],
        nextCursor: page.nextCursor,
      });
    }).catch((error: unknown) => {
      if (paginationInFlight.current === cursor) {
        setPageActivity({ cursor, loading: false, failure: classifyCommerceReadFailure(error) });
      }
    }).finally(() => {
      if (paginationInFlight.current === cursor) paginationInFlight.current = null;
      setPageActivity((current) => current.cursor === cursor ? { ...current, loading: false } : current);
    });
  }, [firstPage]);
  const retry = useCallback(() => {
    paginationInFlight.current = null;
    setPageActivity({ cursor: null, loading: false, failure: null });
    firstPage.retry();
  }, [firstPage]);
  return { state: firstPage.state, retry, loadMore, loadingMore, loadMoreFailure };
}

export function useCommerceCart() {
  return useCommerceCollection(readCart);
}

export function useCommerceOrder(orderId: string): {
  readonly state: CommerceReadState<CommerceOrder>;
  readonly retry: () => void;
} {
  const session = useMobileSession();
  const [attempt, setAttempt] = useState(0);
  const [boundState, setBoundState] = useState<BoundReadState<CommerceOrder>>({ requestKey: "", value: { status: "loading" } });
  const requestKey = `${session.sessionBinding ?? "no-session"}:${orderId}:${attempt}`;
  let boundaryState: CommerceReadState<CommerceOrder> | null = null;
  if (session.status === "booting") boundaryState = { status: "loading" };
  else if (session.status === "error") boundaryState = {
    status: "error",
    code: "COMMERCE_SESSION_UNAVAILABLE",
    message: session.message || "安全会话当前不可用，请先检查账号中心。",
    retryable: false,
    traceId: null,
  };
  else if (session.status !== "authenticated") boundaryState = commerceAuthenticationRequired(
    session.status === "unverified"
      ? "本机凭据尚未重新验证，请先完成验号。"
      : "请先完成安全登录，再读取真实订单。",
  );
  else if (!session.sessionBinding) boundaryState = {
    status: "error",
    code: "COMMERCE_SESSION_BINDING_MISSING",
    message: "安全会话缺少账号绑定，已停止读取订单。",
    retryable: false,
    traceId: null,
  };

  useEffect(() => {
    if (session.status !== "authenticated" || !session.sessionBinding) return undefined;
    let active = true;
    const expectedSessionBinding = session.sessionBinding;
    void commerceRepository.getOrder(orderId)
      .then((data) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setBoundState({ requestKey, value: { status: "content", data } });
        }
      })
      .catch((error: unknown) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setBoundState({
            requestKey,
            value: isMobileApiError(error) && error.status === 404
              ? { status: "empty" }
              : classifyCommerceReadFailure(error),
          });
        }
      });
    return () => { active = false; };
  }, [orderId, requestKey, session.sessionBinding, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const state = boundaryState ?? (boundState.requestKey === requestKey ? boundState.value : { status: "loading" });
  return { state, retry };
}
