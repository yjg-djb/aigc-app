import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";

export type BackOverrideHandler = () => boolean;

type BackOverrideRegistry = {
  register: (handler: BackOverrideHandler) => () => void;
  invoke: () => boolean;
};

const BackOverrideContext = createContext<BackOverrideRegistry | null>(null);

export function BackOverrideProvider({ children }: { children: ReactNode }) {
  const handlersRef = useRef<{ id: number; handler: BackOverrideHandler }[]>([]);
  const nextIdRef = useRef(1);

  const register = useCallback((handler: BackOverrideHandler) => {
    const id = nextIdRef.current++;
    handlersRef.current = [...handlersRef.current, { id, handler }];
    return () => {
      handlersRef.current = handlersRef.current.filter(entry => entry.id !== id);
    };
  }, []);

  const invoke = useCallback(() => {
    for (let i = handlersRef.current.length - 1; i >= 0; i -= 1) {
      if (handlersRef.current[i]?.handler()) return true;
    }
    return false;
  }, []);

  const value = useMemo<BackOverrideRegistry>(() => ({ register, invoke }), [invoke, register]);
  return <BackOverrideContext.Provider value={value}>{children}</BackOverrideContext.Provider>;
}

export function useBackOverride(handler: BackOverrideHandler | null) {
  const registry = useContext(BackOverrideContext);
  const handlerRef = useRef<BackOverrideHandler | null>(handler);

  useLayoutEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  const active = handler !== null;
  useEffect(() => {
    if (!registry || !active) return;
    return registry.register(() => handlerRef.current?.() ?? false);
  }, [active, registry]);
}

export function useBackOverrideInvoker() {
  const registry = useContext(BackOverrideContext);
  return useCallback(() => registry?.invoke() ?? false, [registry]);
}
