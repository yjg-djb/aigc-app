import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createProductFavorites } from "../../shared/commerce/productFavorites.ts";
import { useInvalidateMarket } from "../../shared/catalog/MarketInvalidationProvider.tsx";
import { createProductFavoriteController } from "./productFavoriteController.ts";

export function useProductFavorite(productId: string | undefined, onOpenAccount: () => void) {
  const session = useMobileSession(), binding = resolveCommerceReadSession(session).binding;
  const ownerBinding = session.sessionBinding;
  const invalidate = useInvalidateMarket();
  const { active, revision, client, isActive } = useScreenRequestGate(!!binding && !!productId);
  const controller = useMemo(() => createProductFavoriteController(ownerBinding ?? "", productId ?? "", () => invalidate("favorites")), [ownerBinding, productId, invalidate]);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  useLayoutEffect(() => {
    if (!binding || !active || !productId) return;
    let live = true;
    const fence = () => { if (!live || !isActive()) throw Error("FAVORITE_SCREEN_INACTIVE"); };
    controller.activate(createProductFavorites(client, binding, fence));
    return () => { live = false; controller.suspend(); };
  }, [binding, active, revision, client, isActive, controller, productId]);
  return { ...state, saved: binding ? state.saved === true : false,
    toggle: () => { if (!binding) { onOpenAccount(); return; } if (active) void state.toggle(); } };
}
