import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Linking, Platform, SafeAreaView, StatusBar, StyleSheet, View } from "react-native";

import { CreateScreen } from "./src/features/create/CreateScreen";
import { AccountCenterScreen } from "./src/features/account/AccountCenterScreen";
import { AfterSalesScreen } from "./src/features/afterSales/AfterSalesScreen";
import { CommerceFlowScreen } from "./src/features/commerce/CommerceFlowScreen";
import { initialCreatorDetailState } from "./src/features/content/CreatorDetailScreen";
import { ContentFlowScreen } from "./src/features/content/ContentFlowScreen";
import { PublicContentDetailScreen } from "./src/features/content/PublicContentDetailScreen.tsx";
import { ContentPublishingScreen } from "./src/features/publication/ContentPublishingScreen";
import { CreationFlowScreen } from "./src/features/creation/CreationFlowScreen";
import { DiscoverScreen } from "./src/features/discover/DiscoverScreen";
import { initialViewingHistoryState, ViewingHistoryScreen } from "./src/features/history/ViewingHistoryScreen";
import { MarketScreen } from "./src/features/market/MarketScreen";
import { ProtectedLinkRecoveryScreen } from "./src/features/navigation/ProtectedLinkRecoveryScreen.tsx";
import { PublicProductDetailScreen } from "./src/features/market/PublicProductDetailScreen";
import { StoreDetailScreen } from "./src/features/market/StoreDetailScreen";
import { OrderCenterScreen } from "./src/features/orders/OrderCenterScreen";
import { ProfileScreen } from "./src/features/profile/ProfileScreen";
import { StudioScreen } from "./src/features/studio/StudioScreen";
import { ConsumerLinkReplayGuard, evaluateConsumerDeepLink } from "./src/platform/navigation/deepLinkPolicy";
import { popConsumerRoute, pushConsumerRoute, replaceConsumerRouteStack, resolveConsumerSystemBack } from "./src/platform/navigation/consumerNavigationStack";
import type { ProductEntryKey } from "./src/platform/navigation/contract";
import { MobileSessionProvider, useMobileSession } from "./src/platform/auth/MobileSessionProvider";
import {
  clearProtectedLinkContinuation,
  consumeProtectedLinkContinuation,
  readProtectedLinkContinuation,
  storeProtectedLinkContinuation,
} from "./src/platform/auth/protectedLinkContinuationStore.ts";
import {
  consumerProtectedLinkLabel,
  createPendingConsumerProtectedLink,
  resolveConsumerProtectedLinkContinuation,
  type PendingConsumerProtectedLink,
} from "./src/platform/navigation/protectedLinkRecovery.ts";
import { initialCartProductIds, initialSavedProductIds, isDemoProductId, type DemoProductId } from "./src/shared/catalog/demoCatalog";
import { isDemoStoreId, type DemoStoreId } from "./src/shared/catalog/demoStores";
import { commerceRoutes, creationRoutes, type ConsumerRoute } from "./src/shared/navigation/routes";
import { zhCN } from "./src/shared/messages/zh-CN";
import { colors } from "./src/shared/theme/tokens";
import { BottomEntryBar } from "./src/shared/ui/BottomEntryBar";
import { NavigationStatusNotice, type NavigationStatusMessage } from "./src/shared/ui/NavigationStatusNotice";

export default function App() {
  return <MobileSessionProvider><ConsumerApp /></MobileSessionProvider>;
}

function ConsumerApp() {
  const session = useMobileSession();
  const [activeEntry, setActiveEntry] = useState<ProductEntryKey>("discover");
  const [routeStack, setRouteStack] = useState<ConsumerRoute[]>([]);
  const [cartItemIds, setCartItemIds] = useState<string[]>([...initialCartProductIds]);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({ lava: 1, polar: 1, bag: 1 });
  const [savedProductIds, setSavedProductIds] = useState<string[]>([...initialSavedProductIds]);
  const [selectedProductId, setSelectedProductId] = useState<DemoProductId>("lava");
  const [selectedPublicProductId, setSelectedPublicProductId] = useState<string | null>(null);
  const [selectedPublicContentId, setSelectedPublicContentId] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<DemoStoreId>("snowline");
  const [selectedOrderId, setSelectedOrderId] = useState("#2026-0342");
  const [profileInitialTab, setProfileInitialTab] = useState(0);
  const [viewingHistoryState, setViewingHistoryState] = useState(initialViewingHistoryState);
  const [creatorDetailState, setCreatorDetailState] = useState(initialCreatorDetailState);
  const [checkoutItemIds, setCheckoutItemIds] = useState<DemoProductId[]>(["lava"]);
  const [checkoutQuantities, setCheckoutQuantities] = useState<Record<string, number>>({ lava: 1 });
  const [navigationNotice, setNavigationNotice] = useState<NavigationStatusMessage | null>(null);
  const [pendingProtectedLink, setPendingProtectedLink] = useState<PendingConsumerProtectedLink | null>(null);
  const [resumedProtectedLink, setResumedProtectedLink] = useState<PendingConsumerProtectedLink | null>(null);
  const linkReplayGuard = useRef(new ConsumerLinkReplayGuard()).current;
  const sessionRef = useRef({ status: session.status, sessionBinding: session.sessionBinding });
  const continuationInFlight = useRef<string | null>(null);
  const protectedLinkStatePresent = useRef(false);
  const activeRoute = routeStack.at(-1);
  const immersive = (!activeRoute && activeEntry === "discover") || activeRoute === "product-detail" || activeRoute === "content-detail" || activeRoute === "store-detail";

  useEffect(() => {
    sessionRef.current = { status: session.status, sessionBinding: session.sessionBinding };
  }, [session.sessionBinding, session.status]);

  const reportContinuationStorageFailure = useCallback(() => {
    setNavigationNotice({
      title: zhCN.navigation.continuationStorageErrorTitle,
      body: zhCN.navigation.continuationStorageErrorBody,
    });
  }, []);

  const clearProtectedLinkState = useCallback(() => {
    const shouldClearStoredContinuation = protectedLinkStatePresent.current;
    protectedLinkStatePresent.current = false;
    continuationInFlight.current = null;
    setPendingProtectedLink(null);
    setResumedProtectedLink(null);
    if (shouldClearStoredContinuation) {
      void clearProtectedLinkContinuation().catch(reportContinuationStorageFailure);
    }
  }, [reportContinuationStorageFailure]);

  const navigateEntry = (entry: ProductEntryKey) => {
    clearProtectedLinkState();
    setRouteStack(replaceConsumerRouteStack());
    if (entry === "profile") setProfileInitialTab(0);
    setActiveEntry(entry);
  };
  const pushRoute = (route: ConsumerRoute) => setRouteStack((current) => pushConsumerRoute(current, route));
  const popRoute = () => {
    if (activeRoute === "account-center" || activeRoute === "protected-link-recovery") clearProtectedLinkState();
    setRouteStack((current) => popConsumerRoute(current));
  };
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
    if (isDemoProductId(id)) {
      setSelectedProductId(id);
      pushRoute("product-detail");
      return;
    }
    setSelectedPublicProductId(id);
    pushRoute("public-product-detail");
  };
  const openContent = (id: string) => {
    setSelectedPublicContentId(id);
    pushRoute("public-content-detail");
  };
  const openStore = (id: string) => {
    if (!isDemoStoreId(id)) return;
    setSelectedStoreId(id);
    pushRoute("store-detail");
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
    setSelectedOrderId("#DEMO-PENDING");
    setActiveEntry("profile");
    setProfileInitialTab(0);
    setRouteStack(replaceConsumerRouteStack("order-center", "order-detail"));
  };
  const openOrder = (number: string) => {
    setSelectedOrderId(number);
    pushRoute("order-detail");
  };
  const openAfterSales = () => {
    setSelectedOrderId("#2026-0342");
    pushRoute("after-sales");
  };

  const resumeProtectedLink = useCallback((pending: PendingConsumerProtectedLink) => {
    protectedLinkStatePresent.current = true;
    setPendingProtectedLink(null);
    setResumedProtectedLink(pending);
    setActiveEntry("profile");
    setRouteStack(replaceConsumerRouteStack("protected-link-recovery"));
    setNavigationNotice(null);
  }, []);

  const handleIncomingUrl = useCallback(async (rawUrl: string) => {
    const decision = evaluateConsumerDeepLink(rawUrl);
    if (!decision.allowed) {
      if (decision.reason === "reserved-auth-callback") return;
      if (decision.reason === "authentication-required") {
        if (!linkReplayGuard.accept(rawUrl)) return;
        const pending = createPendingConsumerProtectedLink(rawUrl, decision);
        if (!pending) return;
        if (sessionRef.current.status === "authenticated") {
          if (protectedLinkStatePresent.current) {
            void clearProtectedLinkContinuation().catch(reportContinuationStorageFailure);
          }
          resumeProtectedLink(pending);
          return;
        }
        try {
          await storeProtectedLinkContinuation(pending, sessionRef.current.sessionBinding);
        } catch {
          reportContinuationStorageFailure();
          return;
        }
        protectedLinkStatePresent.current = true;
        setPendingProtectedLink(pending);
        setResumedProtectedLink(null);
        setActiveEntry("profile");
        setRouteStack(replaceConsumerRouteStack("account-center"));
        setNavigationNotice(null);
        return;
      }
      setNavigationNotice({ title: zhCN.navigation.invalidLinkTitle, body: zhCN.navigation.invalidLinkBody });
      return;
    }
    if (!linkReplayGuard.accept(rawUrl)) return;
    clearProtectedLinkState();
    setNavigationNotice(null);

    if (decision.target.kind === "entry") {
      setActiveEntry(decision.target.entry);
      setRouteStack(replaceConsumerRouteStack());
      return;
    }
    if (decision.target.kind === "public-product") {
      setSelectedPublicProductId(decision.target.id);
      setRouteStack(replaceConsumerRouteStack("public-product-detail"));
      return;
    }
    setSelectedPublicContentId(decision.target.id);
    setRouteStack(replaceConsumerRouteStack("public-content-detail"));
  }, [clearProtectedLinkState, linkReplayGuard, reportContinuationStorageFailure, resumeProtectedLink]);

  useEffect(() => {
    const continuation = resolveConsumerProtectedLinkContinuation(pendingProtectedLink, session.status);
    if (continuation.status !== "ready" || continuationInFlight.current === continuation.pending.rawUrl) return;
    continuationInFlight.current = continuation.pending.rawUrl;
    let active = true;
    void consumeProtectedLinkContinuation(continuation.pending.rawUrl, session.sessionBinding)
      .then((result) => {
        if (!active) return;
        continuationInFlight.current = null;
        if (result.status === "ready") {
          resumeProtectedLink(result.pending);
          return;
        }
        if (result.status === "session-mismatch") {
          protectedLinkStatePresent.current = false;
          setPendingProtectedLink(null);
          setNavigationNotice({
            title: zhCN.navigation.continuationAccountMismatchTitle,
            body: zhCN.navigation.continuationAccountMismatchBody,
          });
          return;
        }
        protectedLinkStatePresent.current = false;
        setPendingProtectedLink(null);
        setNavigationNotice({
          title: zhCN.navigation.continuationExpiredTitle,
          body: zhCN.navigation.continuationExpiredBody,
        });
      })
      .catch(() => {
        if (!active) return;
        continuationInFlight.current = null;
        reportContinuationStorageFailure();
      });
    return () => { active = false; };
  }, [pendingProtectedLink, reportContinuationStorageFailure, resumeProtectedLink, session.sessionBinding, session.status]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const stored = await readProtectedLinkContinuation();
        if (active && stored.status === "ready") {
          protectedLinkStatePresent.current = true;
          setPendingProtectedLink(stored.pending);
          setResumedProtectedLink(null);
          setActiveEntry("profile");
          setRouteStack(replaceConsumerRouteStack("account-center"));
        }
      } catch {
        if (active) reportContinuationStorageFailure();
      }
      try {
        const url = await Linking.getInitialURL();
        if (active && url) await handleIncomingUrl(url);
      } catch {
        if (active) {
          setNavigationNotice({
            title: zhCN.navigation.initialLinkErrorTitle,
            body: zhCN.navigation.initialLinkErrorBody,
          });
        }
      }
    })();
    const linkSubscription = Linking.addEventListener("url", ({ url }) => { void handleIncomingUrl(url); });
    return () => {
      active = false;
      linkSubscription.remove();
    };
  }, [handleIncomingUrl, reportContinuationStorageFailure]);

  useEffect(() => {
    const backSubscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const decision = resolveConsumerSystemBack(routeStack);
      if (!decision.handled) return false;
      if (activeRoute === "account-center" || activeRoute === "protected-link-recovery") clearProtectedLinkState();
      setRouteStack(decision.stack);
      return decision.handled;
    });
    return () => backSubscription.remove();
  }, [activeRoute, clearProtectedLinkState, routeStack]);

  const mainScreen = activeEntry === "discover"
    ? <DiscoverScreen onCheckout={(id) => startCheckout([id])} onCustomize={() => navigateEntry("create")} onOpen={pushRoute} onOpenProduct={openProduct} />
    : activeEntry === "create"
      ? <CreateScreen onComplete={() => pushRoute("created-product")} />
      : activeEntry === "studio"
        ? <StudioScreen cartIds={cartItemIds} onAddToCart={addToCart} onCheckout={(id) => startCheckout([id])} onMarket={() => navigateEntry("market")} />
        : activeEntry === "market"
          ? <MarketScreen cartCount={cartCount} cartIds={cartItemIds} savedIds={savedProductIds} onAddToCart={addToCart} onNavigate={navigateEntry} onOpen={pushRoute} onOpenProduct={openProduct} onOpenStore={openStore} onToggleSave={toggleSavedProduct} />
          : <ProfileScreen initialTab={profileInitialTab} savedIds={savedProductIds} onNavigate={navigateEntry} onOpenAccount={() => pushRoute("account-center")} onOpenHistory={() => pushRoute("viewing-history")} onOpenOrders={() => pushRoute("order-center")} onOpenPublishing={() => pushRoute("content-publishing")} onToggleSave={toggleSavedProduct} />;

  const detailScreen = activeRoute
    ? activeRoute === "viewing-history"
      ? <ViewingHistoryScreen state={viewingHistoryState} onBack={popRoute} onChangeState={setViewingHistoryState} onOpenContent={() => pushRoute("content-detail")} onOpenProduct={openProduct} />
      : activeRoute === "order-center"
        ? <OrderCenterScreen onAfterSales={openAfterSales} onBack={popRoute} onOpenOrder={openOrder} />
      : activeRoute === "store-detail"
        ? <StoreDetailScreen storeId={selectedStoreId} onBack={popRoute} onOpenProduct={openProduct} />
      : activeRoute === "public-product-detail" && selectedPublicProductId
        ? <PublicProductDetailScreen productId={selectedPublicProductId} onBack={popRoute} />
      : activeRoute === "public-content-detail" && selectedPublicContentId
        ? <PublicContentDetailScreen contentId={selectedPublicContentId} onBack={popRoute} onOpenProduct={openProduct} />
      : commerceRoutes.includes(activeRoute)
      ? <CommerceFlowScreen cartItemIds={cartItemIds} checkoutItemIds={checkoutItemIds} checkoutQuantities={checkoutQuantities} quantities={cartQuantities} savedProductIds={savedProductIds} selectedOrderId={selectedOrderId} selectedProductId={selectedProductId} route={activeRoute} onAddToCart={addToCart} onAfterSales={() => pushRoute("after-sales")} onBack={popRoute} onCheckout={startCheckout} onCheckoutComplete={completeCheckout} onNavigate={navigateEntry} onOpenProduct={openProduct} onPush={pushRoute} onQuantityChange={updateCartQuantity} onRemoveFromCart={removeFromCart} onToggleSave={toggleSavedProduct} />
      : creationRoutes.includes(activeRoute)
        ? <CreationFlowScreen cartIds={cartItemIds} route={activeRoute} onAddToCart={addToCart} onBack={popRoute} onCheckout={() => startCheckout(["lava"])} onPush={pushRoute} onNavigate={navigateEntry} />
        : activeRoute === "account-center"
          ? <AccountCenterScreen
              pendingDestination={pendingProtectedLink ? consumerProtectedLinkLabel(pendingProtectedLink.target) : undefined}
              onBack={popRoute}
            />
          : activeRoute === "protected-link-recovery" && resumedProtectedLink
            ? <ProtectedLinkRecoveryScreen target={resumedProtectedLink.target} onBack={popRoute} />
          : activeRoute === "content-publishing"
            ? <ContentPublishingScreen onBack={popRoute} />
            : activeRoute === "after-sales"
              ? <AfterSalesScreen orderId={selectedOrderId} onBack={popRoute} />
              : <ContentFlowScreen creatorState={creatorDetailState} route={activeRoute} onBack={popRoute} onCreatorStateChange={setCreatorDetailState} onCheckout={() => startCheckout(["lava"])} onOpenContent={openContent} onOpenProduct={(id) => openProduct(id ?? "lava")} onOpenStore={() => openStore("snowline")} onPush={pushRoute} onNavigate={navigateEntry} />
    : null;

  return (
    <SafeAreaView style={[styles.safeArea, immersive && styles.immersiveSafeArea]}>
      <StatusBar
        barStyle={immersive ? "light-content" : "dark-content"}
        backgroundColor={immersive ? colors.ink : colors.canvas}
      />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.root, immersive && styles.immersiveRoot]}>
        <View pointerEvents={activeRoute ? "none" : "auto"} style={styles.screen}>
          {mainScreen}
        </View>
        {detailScreen ? <View style={styles.detailScreen}>{detailScreen}</View> : null}
        {!activeRoute ? <BottomEntryBar active={activeEntry} badges={{ market: cartCount, profile: 3 }} onSelect={navigateEntry} /> : null}
        {navigationNotice ? <View style={styles.navigationNotice}><NavigationStatusNotice message={navigationNotice} onDismiss={() => setNavigationNotice(null)} /></View> : null}
      </KeyboardAvoidingView>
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
  navigationNotice: { position: "absolute", top: 8, left: 12, right: 12, zIndex: 30 },
});
