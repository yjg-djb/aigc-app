import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

type AccountSnapshot<T> = {
  accountKey: string;
  value: T;
};

/**
 * Keeps account-owned state from leaking across an auth switch. A new account
 * sees the supplied empty value immediately, before its remote load finishes.
 */
export function useAccountState<T>(
  accountKey: string,
  initialize: () => T,
  emptyValue: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [snapshot, setSnapshot] = useState<AccountSnapshot<T>>(() => ({
    accountKey,
    value: initialize(),
  }));
  const value = snapshot.accountKey === accountKey ? snapshot.value : emptyValue;

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(nextValue => {
    setSnapshot(current => {
      const currentValue = current.accountKey === accountKey ? current.value : emptyValue;
      return {
        accountKey,
        value: typeof nextValue === "function"
          ? (nextValue as (previous: T) => T)(currentValue)
          : nextValue,
      };
    });
  }, [accountKey, emptyValue]);

  return [value, setValue];
}
