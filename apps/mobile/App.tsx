import { useState } from "react";
import { Platform, SafeAreaView, StatusBar, StyleSheet, View } from "react-native";

import { CreateScreen } from "./src/features/create/CreateScreen";
import { AccountCenterScreen } from "./src/features/account/AccountCenterScreen";
import { AfterSalesScreen } from "./src/features/afterSales/AfterSalesScreen";
import { CommerceFlowScreen } from "./src/features/commerce/CommerceFlowScreen";
import { ContentFlowScreen } from "./src/features/content/ContentFlowScreen";
import { ContentPublishingScreen } from "./src/features/publication/ContentPublishingScreen";
import { CreationFlowScreen } from "./src/features/creation/CreationFlowScreen";
import { DiscoverScreen } from "./src/features/discover/DiscoverScreen";
import { MarketScreen } from "./src/features/market/MarketScreen";
import { ProfileScreen } from "./src/features/profile/ProfileScreen";
import { StudioScreen } from "./src/features/studio/StudioScreen";
import type { ProductEntryKey } from "./src/platform/navigation/contract";
import { initialCartProductIds, initialSavedProductIds, isDemoProductId, type DemoProductId } from "./src/shared/catalog/demoCatalog";
import { commerceRoutes, creationRoutes, type ConsumerRoute } from "./src/shared/navigation/routes";
import { colors } from "./src/shared/theme/tokens";
import { BottomEntryBar } from "./src/shared/ui/BottomEntryBar";

export default function App() {
  const [activeEntry, setActiveEntry] = useState<ProductEntryKey>("discover");
  const [routeStack, setRouteStack] = useState<ConsumerRoute[]>([]);
  const [cartItemIds, setCartItemIds] = useState<string[]>([...initialCartProductIds]);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({ lava: 1, polar: 1, bag: 1 });
  const [savedProductIds, setSavedProductIds] = useState<string[]>([...initialSavedProductIds]);
  const [selectedProductId, setSelectedProductId] = useState<DemoProductId>("lava");
  const [selectedOrderId, setSelectedOrderId] = useState("#2026-0342");
  const [orderBackToProfile, setOrderBackToProfile] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState(0);
  const [checkoutItemIds, setCheckoutItemIds] = useState<DemoProductId[]>(["lava"]);
  const [checkoutQuantities, setCheckoutQuantities] = useState<Record<string, number>>({ lava: 1 });
  const activeRoute = routeStack.at(-1);
  const immersive = (!activeRoute && activeEntry === "discover") || activeRoute === "product-detail" || activeRoute === "content-detail" || activeRoute === "creator-detail";

  const navigateEntry = (entry: ProductEntryKey) => {
    setRouteStack([]);
    if (entry === "profile") setProfileInitialTab(0);
    setActiveEntry(entry);
  };
  const pushRoute = (route: ConsumerRoute) => setRouteStack((current) => [...current, route]);
  const replaceRoute = (route: ConsumerRoute) => setRouteStack((current) => current.length ? [...current.slice(0, -1), route] : [route]);
  const popRoute = () => setRouteStack((current) => current.slice(0, -1));
  const addToCart = (id: string) => {
    if (!isDemoProductId(id)) return;
    setCartItemIds((current) => current.includes(id) ? current : [...current, id]);
    setCartQuantities((current) => ({ ...current, [id]: current[id] ?? 1 }));
  };
  const removeFromCart = (id: string) => setCartItemIds((current) => current.filter((item) => item !== id));
  const updateCartQuantity = (id: string, next: number) => setCartQuantities((current) => ({ ...current, [id]: Math.max(1, Math.min(9, next)) }));
  const toggleSavedProduct = (id: string) => setSavedProductIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const cartCount = cartItemIds.reduce((sum, id) => sum + (cartQuantities[id] ?? 1), 0);
  const openProduct = (id: string) => {
    if (!isDemoProductId(id)) return;
    setSelectedProductId(id);
    pushRoute("product-detail");
  };
  const startCheckout = (ids: readonly string[], requestedQuantities: Record<string, number> = {}) => {
    const validIds = [...new Set(ids.filter(isDemoProductId))];
    const nextIds = validIds.length ? validIds : [selectedProductId];
    setCheckoutItemIds(nextIds);
    setCheckoutQuantities(Object.fromEntries(nextIds.map((id) => [id, Math.max(1, requestedQuantities[id] ?? 1)])));
    pushRoute("checkout");
  };
  const completeCheckout = () => {
    setCartItemIds((current) => current.filter((id) => !checkoutItemIds.includes(id as DemoProductId)));
    setSelectedOrderId("#2026-NEW");
    setOrderBackToProfile(true);
    replaceRoute("order-detail");
  };
  const openOrder = (number: string) => {
    setSelectedOrderId(number);
    setOrderBackToProfile(false);
    pushRoute("order-detail");
  };
  const showProfileOrders = () => {
    setRouteStack([]);
    setProfileInitialTab(1);
    setActiveEntry("profile");
  };

  const mainScreen = activeEntry === "discover"
    ? <DiscoverScreen onCheckout={(id) => startCheckout([id])} onCustomize={() => navigateEntry("create")} onOpen={pushRoute} onOpenProduct={openProduct} />
    : activeEntry === "create"
      ? <CreateScreen onComplete={() => pushRoute("created-product")} />
      : activeEntry === "studio"
        ? <StudioScreen cartIds={cartItemIds} onAddToCart={addToCart} onCheckout={(id) => startCheckout([id])} onMarket={() => navigateEntry("market")} />
        : activeEntry === "market"
          ? <MarketScreen cartCount={cartCount} cartIds={cartItemIds} savedIds={savedProductIds} onAddToCart={addToCart} onNavigate={navigateEntry} onOpen={pushRoute} onOpenProduct={openProduct} onToggleSave={toggleSavedProduct} />
          : <ProfileScreen initialTab={profileInitialTab} savedIds={savedProductIds} onNavigate={navigateEntry} onOpenAccount={() => pushRoute("account-center")} onOpenOrder={openOrder} onOpenPublishing={() => pushRoute("content-publishing")} onToggleSave={toggleSavedProduct} />;

  const detailScreen = activeRoute
    ? commerceRoutes.includes(activeRoute)
      ? <CommerceFlowScreen cartItemIds={cartItemIds} checkoutItemIds={checkoutItemIds} checkoutQuantities={checkoutQuantities} quantities={cartQuantities} savedProductIds={savedProductIds} selectedOrderId={selectedOrderId} selectedProductId={selectedProductId} route={activeRoute} onAddToCart={addToCart} onAfterSales={() => pushRoute("after-sales")} onBack={activeRoute === "order-detail" && orderBackToProfile ? showProfileOrders : popRoute} onCheckout={startCheckout} onCheckoutComplete={completeCheckout} onNavigate={navigateEntry} onOpenProduct={openProduct} onPush={pushRoute} onQuantityChange={updateCartQuantity} onRemoveFromCart={removeFromCart} onToggleSave={toggleSavedProduct} />
      : creationRoutes.includes(activeRoute)
        ? <CreationFlowScreen cartIds={cartItemIds} route={activeRoute} onAddToCart={addToCart} onBack={popRoute} onCheckout={() => startCheckout(["lava"])} onPush={pushRoute} onNavigate={navigateEntry} />
        : activeRoute === "account-center"
          ? <AccountCenterScreen onBack={popRoute} />
          : activeRoute === "content-publishing"
            ? <ContentPublishingScreen onBack={popRoute} />
            : activeRoute === "after-sales"
              ? <AfterSalesScreen orderId={selectedOrderId} onBack={popRoute} />
              : <ContentFlowScreen route={activeRoute} onBack={popRoute} onCheckout={() => startCheckout(["lava"])} onOpenProduct={() => openProduct("lava")} onPush={pushRoute} onNavigate={navigateEntry} />
    : null;

  return (
    <SafeAreaView style={[styles.safeArea, immersive && styles.immersiveSafeArea]}>
      <StatusBar
        barStyle={immersive ? "light-content" : "dark-content"}
        backgroundColor={immersive ? colors.ink : colors.canvas}
      />
      <View style={[styles.root, immersive && styles.immersiveRoot]}>
        <View pointerEvents={activeRoute ? "none" : "auto"} style={styles.screen}>
          {mainScreen}
        </View>
        {detailScreen ? <View style={styles.detailScreen}>{detailScreen}</View> : null}
        {!activeRoute ? <BottomEntryBar active={activeEntry} badges={{ market: cartCount, profile: 3 }} onSelect={navigateEntry} /> : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0,
  },
  immersiveSafeArea: { backgroundColor: colors.ink },
  root: { flex: 1, backgroundColor: colors.canvas },
  immersiveRoot: { backgroundColor: colors.ink },
  screen: { flex: 1, overflow: "hidden" },
  detailScreen: { ...StyleSheet.absoluteFill, zIndex: 10, overflow: "hidden", backgroundColor: colors.canvas },
});
