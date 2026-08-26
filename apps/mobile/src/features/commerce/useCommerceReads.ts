import { useCallback, useEffect, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
import {
  classifyCommerceReadFailure,
  commerceAuthenticationRequired,
  type CommerceReadState,
} from "../../shared/commerce/commerceReadState.ts";
import type { CommerceCartItem, CommerceOrder } from "../../shared/commerce/commerceTypes.ts";

type CommerceCollection = readonly CommerceOrder[] | readonly CommerceCartItem[];

function useCommerceCollection<T extends CommerceCollection>(
  read: () => Promise<T>,
): { readonly state: CommerceReadState<T>; readonly retry: () => void } {
  const session = useMobileSession();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CommerceReadState<T>>({ status: "loading" });

  useEffect(() => {
    if (session.status === "booting") {
      setState({ status: "loading" });
      return undefined;
    }
    if (session.status === "error") {
      setState({
        status: "error",
        code: "COMMERCE_SESSION_UNAVAILABLE",
        message: session.message || "安全会话当前不可用，请先检查账号中心。",
        retryable: false,
        traceId: null,
      });
      return undefined;
    }
    if (session.status !== "authenticated") {
      setState(commerceAuthenticationRequired(
        session.status === "unverified"
          ? "本机凭据尚未重新验证，请先完成验号。"
          : "请先完成安全登录，再读取真实交易数据。",
      ));
      return undefined;
    }
    if (!session.sessionBinding) {
      setState({
        status: "error",
        code: "COMMERCE_SESSION_BINDING_MISSING",
        message: "安全会话缺少账号绑定，已停止读取交易数据。",
        retryable: false,
        traceId: null,
      });
      return undefined;
    }

    let active = true;
    const expectedSessionBinding = session.sessionBinding;
    setState({ status: "loading" });
    void read()
      .then((data) => {
        if (!active || expectedSessionBinding !== session.sessionBinding) return;
        setState(data.length ? { status: "content", data } : { status: "empty" });
      })
      .catch((error: unknown) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setState(classifyCommerceReadFailure(error));
        }
      });
    return () => { active = false; };
  }, [attempt, read, session.message, session.sessionBinding, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  return { state, retry };
}

const readOrders = () => commerceRepository.listOrders();
const readCart = () => commerceRepository.listCart();

export function useCommerceOrders() {
  return useCommerceCollection(readOrders);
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
  const [state, setState] = useState<CommerceReadState<CommerceOrder>>({ status: "loading" });

  useEffect(() => {
    if (session.status === "booting") {
      setState({ status: "loading" });
      return undefined;
    }
    if (session.status === "error") {
      setState({
        status: "error",
        code: "COMMERCE_SESSION_UNAVAILABLE",
        message: session.message || "安全会话当前不可用，请先检查账号中心。",
        retryable: false,
        traceId: null,
      });
      return undefined;
    }
    if (session.status !== "authenticated") {
      setState(commerceAuthenticationRequired(
        session.status === "unverified"
          ? "本机凭据尚未重新验证，请先完成验号。"
          : "请先完成安全登录，再读取真实订单。",
      ));
      return undefined;
    }
    if (!session.sessionBinding) {
      setState({
        status: "error",
        code: "COMMERCE_SESSION_BINDING_MISSING",
        message: "安全会话缺少账号绑定，已停止读取订单。",
        retryable: false,
        traceId: null,
      });
      return undefined;
    }
    let active = true;
    const expectedSessionBinding = session.sessionBinding;
    setState({ status: "loading" });
    void commerceRepository.getOrder(orderId)
      .then((data) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setState({ status: "content", data });
        }
      })
      .catch((error: unknown) => {
        if (active && expectedSessionBinding === session.sessionBinding) {
          setState(isMobileApiError(error) && error.status === 404
            ? { status: "empty" }
            : classifyCommerceReadFailure(error));
        }
      });
    return () => { active = false; };
  }, [attempt, orderId, session.message, session.sessionBinding, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  return { state, retry };
}
