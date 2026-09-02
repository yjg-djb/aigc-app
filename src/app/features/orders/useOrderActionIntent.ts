import { useCallback, useRef } from "react";

type ActionIntent = { readonly fingerprint: string; readonly key: string };

export function useOrderActionIntent() {
  const current = useRef<ActionIntent | null>(null);

  const keyFor = useCallback((fingerprint: string) => {
    if (current.current?.fingerprint === fingerprint) return current.current.key;
    const intent = { fingerprint,key:crypto.randomUUID() };
    current.current = intent;
    return intent.key;
  }, []);

  const confirm = useCallback((key: string) => {
    if (current.current?.key === key) current.current = null;
  }, []);

  const clear = useCallback(() => { current.current = null; }, []);

  return { keyFor,confirm,clear };
}
