import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { CartLineState } from "../domain/cart";
import type { CreatedProductPayload } from "../domain/creation";
import {
  readInitialCartLines,
  readInitialOrders,
  readValidCreations,
} from "../persistence/appLocalState";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";
import type { DisplayOrder } from "../utils/commerce";
import type { ApiAddress } from "../services/api";

type AccountScopedSnapshot = {
  addresses: ApiAddress[];
  cartLines: CartLineState[];
  createdProducts: CreatedProductPayload[];
  orders: DisplayOrder[];
  savedIds: Set<number>;
};

type UseAccountScopedStateOptions = {
  demoOrders: readonly DisplayOrder[];
  initialScope: StorageScope | null;
};

type AccountScopedState = AccountScopedSnapshot & {
  activeDataScope: StorageScope | null;
  changeIdentity: (identityId: string | null) => void;
  setAddresses: Dispatch<SetStateAction<ApiAddress[]>>;
  setCartLines: Dispatch<SetStateAction<CartLineState[]>>;
  setCreatedProducts: Dispatch<SetStateAction<CreatedProductPayload[]>>;
  setOrders: Dispatch<SetStateAction<DisplayOrder[]>>;
  setSavedIds: Dispatch<SetStateAction<Set<number>>>;
};

type AccountScopedStore = {
  activeDataScope: StorageScope | null;
  snapshot: AccountScopedSnapshot;
};

function createEmptyAccountSnapshot(): AccountScopedSnapshot {
  return {
    addresses: [],
    cartLines: [],
    createdProducts: [],
    orders: [],
    savedIds: new Set(),
  };
}

function resolveStateAction<T>(action: SetStateAction<T>, current: T): T {
  return typeof action === "function"
    ? (action as (value: T) => T)(current)
    : action;
}

export function readAccountScopedSnapshot(
  scope: StorageScope,
  demoOrders: readonly DisplayOrder[],
  options: { includeDemoSeed?: boolean; allowLegacyFallback?: boolean } = {},
): AccountScopedSnapshot {
  const initialStateOptions = {
    scope,
    includeDemoSeed: options.includeDemoSeed,
    allowLegacyFallback: options.allowLegacyFallback,
  };

  return {
    addresses: readScopedStored<ApiAddress[]>(
      STORAGE_KEYS.addresses,
      scope,
      [],
    ),
    savedIds: new Set(readScopedStored<number[]>(
      STORAGE_KEYS.savedProductIds,
      scope,
      options.includeDemoSeed ? [1, 4, 6] : [],
      { allowLegacyFallback: options.allowLegacyFallback },
    )),
    cartLines: readInitialCartLines(initialStateOptions),
    createdProducts: readValidCreations(initialStateOptions),
    orders: readInitialOrders([...demoOrders], initialStateOptions),
  };
}

export function useAccountScopedState({
  demoOrders,
  initialScope,
}: UseAccountScopedStateOptions): AccountScopedState {
  const [store, setStore] = useState<AccountScopedStore>(() => ({
    activeDataScope: initialScope,
    snapshot: initialScope
      ? readAccountScopedSnapshot(initialScope, demoOrders, {
          includeDemoSeed: true,
          allowLegacyFallback: true,
        })
      : createEmptyAccountSnapshot(),
  }));

  const setCartLines: Dispatch<SetStateAction<CartLineState[]>> = useCallback(action => {
    setStore(current => ({
      ...current,
      snapshot: {
        ...current.snapshot,
        cartLines: resolveStateAction(action, current.snapshot.cartLines),
      },
    }));
  }, []);
  const setAddresses: Dispatch<SetStateAction<ApiAddress[]>> = useCallback(action => {
    setStore(current => ({
      ...current,
      snapshot: {
        ...current.snapshot,
        addresses: resolveStateAction(action, current.snapshot.addresses),
      },
    }));
  }, []);
  const setCreatedProducts: Dispatch<SetStateAction<CreatedProductPayload[]>> = useCallback(action => {
    setStore(current => ({
      ...current,
      snapshot: {
        ...current.snapshot,
        createdProducts: resolveStateAction(action, current.snapshot.createdProducts),
      },
    }));
  }, []);
  const setOrders: Dispatch<SetStateAction<DisplayOrder[]>> = useCallback(action => {
    setStore(current => ({
      ...current,
      snapshot: {
        ...current.snapshot,
        orders: resolveStateAction(action, current.snapshot.orders),
      },
    }));
  }, []);
  const setSavedIds: Dispatch<SetStateAction<Set<number>>> = useCallback(action => {
    setStore(current => ({
      ...current,
      snapshot: {
        ...current.snapshot,
        savedIds: resolveStateAction(action, current.snapshot.savedIds),
      },
    }));
  }, []);

  const changeIdentity = useCallback((identityId: string | null) => {
    if (!identityId) {
      setStore({
        activeDataScope: null,
        snapshot: createEmptyAccountSnapshot(),
      });
      return;
    }

    const nextScope: StorageScope = `user:${identityId}`;
    setStore({
      activeDataScope: nextScope,
      snapshot: readAccountScopedSnapshot(nextScope, demoOrders),
    });
  }, [demoOrders]);

  useEffect(() => {
    if (!store.activeDataScope) return;
    writeScopedStored(STORAGE_KEYS.savedProductIds, store.activeDataScope, [...store.snapshot.savedIds]);
    writeScopedStored(STORAGE_KEYS.addresses, store.activeDataScope, store.snapshot.addresses);
    writeScopedStored(STORAGE_KEYS.cartLines, store.activeDataScope, store.snapshot.cartLines);
    writeScopedStored(STORAGE_KEYS.creations, store.activeDataScope, store.snapshot.createdProducts);
    writeScopedStored(STORAGE_KEYS.orders, store.activeDataScope, store.snapshot.orders);
  }, [store]);

  return {
    ...store.snapshot,
    activeDataScope: store.activeDataScope,
    changeIdentity,
    setAddresses,
    setCartLines,
    setCreatedProducts,
    setOrders,
    setSavedIds,
  };
}
