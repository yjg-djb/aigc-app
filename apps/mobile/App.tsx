import { AppSafeArea } from "./src/shared/ui/AppSafeArea";
import { useKeyboardVisible } from "./src/shared/layout/useKeyboardVisible";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Linking, Platform, StatusBar, StyleSheet, View } from "react-native";

import { CreateScreen } from "./src/features/create/CreateScreen";
import type { ConfirmedDesign } from "./src/shared/ai/agentClient/index.ts";
import type { CreateTemplate } from "./src/features/create/CreatePanels";
import { AccountCenterScreen } from "./src/features/account/AccountCenterScreen";
import { SignInPanel } from "./src/features/account/SignInPanel";
import { createLoginNavigation, routeRequiresLogin, type LoginDestination } from "./src/platform/navigation/loginNavigation.ts";
import { LoginRedirectContext } from "./src/platform/navigation/LoginRedirect.tsx";
import { AfterSalesScreen } from "./src/features/afterSales/AfterSalesScreen";
import { CommerceFlowScreen } from "./src/features/commerce/CommerceFlowScreen";
import { paymentRecoveryBinding } from "./src/features/commerce/paymentStatusPresentation.ts";
import { AlipayCandidateSessionProvider } from "./src/platform/payments/AlipayCandidateSessionProvider.tsx";
import { isAlipayCandidateReturn } from "./src/platform/payments/alipayCallbackPolicy.ts";
import { AddressCenterScreen } from "./src/features/commerce/AddressCenterScreen.tsx";
import { initialCreatorDetailState } from "./src/features/content/CreatorDetailScreen";
import { ContentFlowScreen } from "./src/features/content/ContentFlowScreen";
import { PublicContentDetailScreen } from "./src/features/content/PublicContentDetailScreen.tsx";
import { ContentPublishingScreen } from "./src/features/publication/ContentPublishingScreen";
import { CreationFlowScreen } from "./src/features/creation/CreationFlowScreen";
import { DiscoverScreen } from "./src/features/discover/DiscoverScreen";
import { initialViewingHistoryState, ViewingHistoryScreen } from "./src/features/history/ViewingHistoryScreen";
import { MarketScreen } from "./src/features/market/MarketScreen";
import { PublicProductDetailScreen } from "./src/features/market/PublicProductDetailScreen";
import { StoreDetailScreen } from "./src/features/market/StoreDetailScreen";
import { OrderCenterScreen } from "./src/features/orders/OrderCenterScreen";
import { ProfileScreen } from "./src/features/profile/ProfileScreen";
import { ProfileDestinations } from "./src/features/profile/ProfileDestinations";
import { StudioScreen } from "./src/features/studio/StudioScreen";
import { ConsumerLinkReplayGuard, evaluateConsumerDeepLink } from "./src/platform/navigation/deepLinkPolicy";
import { popConsumerRoute, pushConsumerRoute, replaceConsumerRouteStack, resolveConsumerSystemBack } from "./src/platform/navigation/consumerNavigationStack";
import { createProtectedLinkOperations } from "./src/platform/navigation/protectedLinkOperations.ts";
import { ScreenFocusContext } from "./src/platform/navigation/ScreenFocus.tsx";
import { RetainedEntry } from "./src/platform/navigation/RetainedEntry.tsx";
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
import { mobileApiConfiguration } from "./src/shared/config/mobileRuntime.ts";
import { commerceRoutes, creationRoutes, type ConsumerRoute } from "./src/shared/navigation/routes";
import { zhCN } from "./src/shared/messages/zh-CN";
import { colors } from "./src/shared/theme/tokens";
import { BottomEntryBar } from "./src/shared/ui/BottomEntryBar";
import { NavigationStatusNotice, type NavigationStatusMessage } from "./src/shared/ui/NavigationStatusNotice";
import { privateImageFetch } from "./src/platform/network/privateImageFetch.ts";
import { registerPrivateImageTransport } from "./src/shared/api/mobileApi.ts";

registerPrivateImageTransport(privateImageFetch);

export default function App() {
  return <MobileSessionProvider><ConsumerSessionNavigation /></MobileSessionProvider>;
}

function ConsumerSessionNavigation() {
  const session = useMobileSession();
  const owner = session.operation === "sign-out" ? "signing-out" : session.sessionBinding;
  // A key change clears routes, selections, local drafts and child request scopes in one commit.
  // The secure continuation store is deliberately outside this account-owned subtree.
  const [replayGuard] = useState(() => new ConsumerLinkReplayGuard());
  const [loginNavigation] = useState(() => createLoginNavigation());
  useLayoutEffect(() => {
    if (session.operation === "sign-out") loginNavigation.clear();
  }, [loginNavigation, session.operation]);
  const [linkStorage] = useState(() => createProtectedLinkOperations({ clearProtectedLinkContinuation, consumeProtectedLinkContinuation, readProtectedLinkContinuation, storeProtectedLinkContinuation }));
  const initialUrl = useRef<Promise<string | null> | null>(null);
  const initialUrlClaimed = useRef(false);
  const readInitialUrl = useCallback(() => {
    initialUrl.current ??= Linking.getInitialURL();
    return initialUrl.current;
  }, []);
  const claimInitialUrl = useCallback(() => {
    if (initialUrlClaimed.current) return false;
    initialUrlClaimed.current = true;
    return true;
  }, []);
  return <AlipayCandidateSessionProvider key={owner ?? "anonymous"} binding={paymentRecoveryBinding(session)}>
    <ConsumerApp loginNavigation={loginNavigation} linkReplayGuard={replayGuard} linkStorage={linkStorage} readInitialUrl={readInitialUrl} claimInitialUrl={claimInitialUrl} />
  </AlipayCandidateSessionProvider>;
}

function ConsumerApp({ loginNavigation, linkReplayGuard, linkStorage, readInitialUrl, claimInitialUrl }: {
  readonly loginNavigation: ReturnType<typeof createLoginNavigation>;
  readonly linkReplayGuard: ConsumerLinkReplayGuard;
  readonly linkStorage: ReturnType<typeof createProtectedLinkOperations>;
  readonly readInitialUrl: () => Promise<string | null>;
  readonly claimInitialUrl: () => boolean;
}) {
  const session = useMobileSession();
  const signingOut = session.operation === "sign-out";
  const keyboardVisible = useKeyboardVisible();
  const [keyboardVerticalOffset, setKeyboardVerticalOffset] = useState(0);
  const [activeEntry, setActiveEntry] = useState<ProductEntryKey>("discover");
  const [creationReference, setCreationReference] = useState<CreateTemplate>();
  const [confirmedStudioDesign, setConfirmedStudioDesign] = useState<ConfirmedDesign>();
  const [routeStack, setRouteStack] = useState<ConsumerRoute[]>([]);
  const [cartItemIds, setCartItemIds] = useState<string[]>(() => (
    mobileApiConfiguration.status === "configured" ? [] : [...initialCartProductIds]
  ));
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({ lava: 1, polar: 1, bag: 1 });
  const [savedProductIds, setSavedProductIds] = useState<string[]>([...initialSavedProductIds]);
  const [selectedProductId, setSelectedProductId] = useState<DemoProductId>("lava");
  const [selectedPublicProductId, setSelectedPublicProductId] = useState<string | null>(null);
  const [selectedPublicContentId, setSelectedPublicContentId] = useState<string | null>(null);
  const [contentFeedRevision, setContentFeedRevision] = useState(0);
  const [selectedStoreId, setSelectedStoreId] = useState<DemoStoreId>("snowline");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [profileInitialTab, setProfileInitialTab] = useState<0 | 2>(0);
  const [viewingHistoryState, setViewingHistoryState] = useState(initialViewingHistoryState);
  const [creatorDetailState, setCreatorDetailState] = useState(initialCreatorDetailState);
  const [navigationNotice, setNavigationNotice] = useState<NavigationStatusMessage | null>(null);
  const [pendingProtectedLink, setPendingProtectedLink] = useState<PendingConsumerProtectedLink | null>(null);
  const sessionRef = useRef({ status: session.status, sessionBinding: session.sessionBinding });
  const mounted = useRef(false);
  const continuationInFlight = useRef<string | null>(null);
  const protectedLinkStatePresent = useRef(false);
  const activeRoute = routeStack.at(-1);
  const immersive = (!activeRoute && activeEntry === "discover") || activeRoute === "product-detail" || activeRoute === "content-detail" || activeRoute === "store-detail";

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    sessionRef.current = { status: session.operation === "sign-out" ? "signed-out" : session.status, sessionBinding: session.sessionBinding };
  }, [session.operation, session.sessionBinding, session.status]);

  const reportContinuationStorageFailure = useCallback(() => {
    if (!mounted.current) return;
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
    if (shouldClearStoredContinuation) {
      void linkStorage.clear().catch(reportContinuationStorageFailure);
    }
  }, [linkStorage, reportContinuationStorageFailure]);

  const requestSignIn = useCallback((destination: LoginDestination = { entry: activeEntry, routes: routeStack, publicProductId: selectedPublicProductId, publicContentId: selectedPublicContentId }) => {
    if (!mounted.current || signingOut) return;
    clearProtectedLinkState();
    loginNavigation.remember(destination, session.sessionBinding);
    setRouteStack(current => current.at(-1) === "login" ? current : pushConsumerRoute(current, "login"));
  }, [activeEntry, clearProtectedLinkState, loginNavigation, routeStack, selectedPublicContentId, selectedPublicProductId, session.sessionBinding, signingOut]);
  useLayoutEffect(() => {
    if (signingOut || session.status === "authenticated" || session.status === "booting" || activeRoute === "login" || protectedLinkStatePresent.current) return;
    if ((activeRoute && routeRequiresLogin(activeRoute)) || (!activeRoute && activeEntry === "profile")) requestSignIn();
  }, [activeEntry, activeRoute, requestSignIn, session.status, signingOut]);
  useLayoutEffect(() => {
    if (signingOut) return;
    const destination = loginNavigation.consume(session.status, session.sessionBinding);
    if (!destination) return;
    setActiveEntry(destination.entry);
    setSelectedPublicProductId(destination.publicProductId);
    setSelectedPublicContentId(destination.publicContentId);
    setRouteStack([...destination.routes]);
  }, [loginNavigation, session.status, session.sessionBinding, signingOut]);

  const navigateEntry = (entry: ProductEntryKey) => {
    if (!mounted.current || signingOut) return;
    if (entry === "profile" && session.status !== "authenticated") {
      requestSignIn({ entry, routes: [], publicProductId: null, publicContentId: null });
      return;
    }
    loginNavigation.clear();
    clearProtectedLinkState();
    setRouteStack(replaceConsumerRouteStack());
    if (entry === "profile") setProfileInitialTab(0);
    setActiveEntry(entry);
  };
  const pushRoute = (route: ConsumerRoute) => {
    if (!mounted.current || signingOut) return;
    if (routeRequiresLogin(route) && session.status !== "authenticated") {
      requestSignIn({ entry: activeEntry, routes: [...routeStack, route], publicProductId: selectedPublicProductId, publicContentId: selectedPublicContentId });
      return;
    }
    setRouteStack((current) => pushConsumerRoute(current, route));
  };
  const openAccount = () => session.status === "authenticated" ? pushRoute("account-center") : requestSignIn();
  const popRoute = () => {
    if (activeRoute === "login") loginNavigation.clear();
    if (activeRoute === "account-center") clearProtectedLinkState();
    setRouteStack((current) => popConsumerRoute(current));
  };
  const addToCart = (id: string) => {
    if (!isDemoProductId(id)) return;
    setCartItemIds((current) => current.includes(id) ? current : [...current, id]);
    setCartQuantities((current) => ({ ...current, [id]: current[id] ?? 1 }));
  };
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
    void ids;
    void requestedQuantities;
    setNavigationNotice({
      title: "请从真实购物车发起结算",
      body: "当前购买入口属于本地设计预览，没有对应的服务端购物车版本。请从真实市场商品详情加入购物车后，再运行结算预检。",
    });
    navigateEntry("market");
  };
  const openOrder = (orderId: string) => {
    setSelectedOrderId(orderId);
    pushRoute("order-detail");
  };
  const openAfterSales = () => {
    setSelectedOrderId("");
    pushRoute("after-sales");
  };

  const resumeProtectedLink = useCallback((pending: PendingConsumerProtectedLink) => {
    protectedLinkStatePresent.current = true;
    setPendingProtectedLink(null);
    setActiveEntry("profile");
    if (pending.target.kind === "order") {
      setSelectedOrderId(pending.target.id);
      setRouteStack(replaceConsumerRouteStack("order-center", "order-detail"));
    } else {
      setRouteStack(replaceConsumerRouteStack("order-center"));
    }
    setNavigationNotice(null);
  }, []);

  const handleIncomingUrl = useCallback(async (rawUrl: string) => {
    if (!mounted.current) return;
    if (isAlipayCandidateReturn(rawUrl)) return;
    const decision = evaluateConsumerDeepLink(rawUrl);
    if (!decision.allowed) {
      if (decision.reason === "reserved-auth-callback") return;
      if (decision.reason === "authentication-required") {
        if (!linkReplayGuard.accept(rawUrl)) return;
        const pending = createPendingConsumerProtectedLink(rawUrl, decision);
        if (!pending) return;
        if (sessionRef.current.status === "authenticated") {
          if (protectedLinkStatePresent.current) {
            void linkStorage.clear().catch(reportContinuationStorageFailure);
          }
          resumeProtectedLink(pending);
          return;
        }
        try {
          await linkStorage.store(pending, sessionRef.current.sessionBinding);
        } catch {
          reportContinuationStorageFailure();
          return;
        }
        if (!mounted.current) return;
        protectedLinkStatePresent.current = true;
        setPendingProtectedLink(pending);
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
  }, [clearProtectedLinkState, linkReplayGuard, linkStorage, reportContinuationStorageFailure, resumeProtectedLink]);

  useEffect(() => {
    if (signingOut) return;
    const continuation = resolveConsumerProtectedLinkContinuation(pendingProtectedLink, session.status);
    if (continuation.status !== "ready" || continuationInFlight.current === continuation.pending.rawUrl) return;
    continuationInFlight.current = continuation.pending.rawUrl;
    let active = true;
    void linkStorage.consume(() => active && mounted.current, continuation.pending.rawUrl, session.sessionBinding)
      .then((result) => {
        if (!active || !mounted.current) return;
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
    return () => {
      active = false;
      if (continuationInFlight.current === continuation.pending.rawUrl) continuationInFlight.current = null;
    };
  }, [linkStorage, pendingProtectedLink, reportContinuationStorageFailure, resumeProtectedLink, signingOut, session.sessionBinding, session.status]);

  useEffect(() => {
    if (signingOut) return;
    let active = true;
    void (async () => {
      try {
        const stored = await linkStorage.read();
        if (active && stored.status === "ready") {
          protectedLinkStatePresent.current = true;
          setPendingProtectedLink(stored.pending);
          setActiveEntry("profile");
          setRouteStack(replaceConsumerRouteStack("account-center"));
        }
      } catch {
        if (active) reportContinuationStorageFailure();
      }
      try {
        const url = await readInitialUrl();
        if (active && url && claimInitialUrl()) await handleIncomingUrl(url);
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
  }, [claimInitialUrl, handleIncomingUrl, linkStorage, readInitialUrl, reportContinuationStorageFailure, signingOut]);

  useEffect(() => {
    const backSubscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const decision = resolveConsumerSystemBack(routeStack);
      if (!decision.handled) return false;
      if (activeRoute === "login") loginNavigation.clear();
      if (activeRoute === "account-center") clearProtectedLinkState();
      setRouteStack(decision.stack);
      return decision.handled;
    });
    return () => backSubscription.remove();
  }, [activeRoute, clearProtectedLinkState, loginNavigation, routeStack]);

  const mainScreen = activeEntry === "discover"
    ? <DiscoverScreen contentFeedRevision={contentFeedRevision} onCheckout={(id) => startCheckout([id])} onCustomize={() => navigateEntry("create")} onOpen={route => route === "account-center" ? openAccount() : pushRoute(route)} onOpenContent={openContent} onOpenProduct={openProduct} />
    : activeEntry === "create" || activeEntry === "studio" ? null
        : activeEntry === "market"
          ? <MarketScreen cartCount={cartCount} cartIds={cartItemIds} savedIds={savedProductIds} onAddToCart={addToCart} onNavigate={navigateEntry} onOpen={pushRoute} onOpenProduct={openProduct} onOpenStore={openStore} onToggleSave={toggleSavedProduct} />
          : <ProfileScreen activeTab={profileInitialTab} onTabChange={setProfileInitialTab} onOpenProduct={openProduct}
              onOpenDestination={destination => pushRoute(destination === "wallet" ? "profile-wallet" : destination === "features" ? "profile-features" : "profile-messages")}
              savedIds={savedProductIds} onNavigate={navigateEntry} onOpenAccount={openAccount} onOpenAddresses={() => pushRoute("address-center")} onOpenHistory={() => pushRoute("viewing-history")} onOpenOrders={() => pushRoute("order-center")} onOpenPublishing={() => pushRoute("content-publishing")} onToggleSave={toggleSavedProduct} />;

  const detailScreen = activeRoute
    ? activeRoute === "login"
      ? <SignInPanel onBack={popRoute} />
    : activeRoute === "viewing-history"
      ? <ViewingHistoryScreen state={viewingHistoryState} onBack={popRoute} onChangeState={setViewingHistoryState} onOpenContent={() => pushRoute("content-detail")} onOpenProduct={openProduct} />
      : activeRoute === "profile-wallet" || activeRoute === "profile-features" || activeRoute === "profile-messages"
        ? <ProfileDestinations destination={activeRoute === "profile-wallet" ? "wallet" : activeRoute === "profile-features" ? "features" : "messages"} onBack={popRoute}
            onFeature={feature => {
              if (feature === "wallet") pushRoute("profile-wallet");
              else if (feature === "messages") pushRoute("profile-messages");
              else if (feature === "history") pushRoute("viewing-history");
              else if (feature === "orders") pushRoute("order-center");
              else if (feature === "account") openAccount();
              else { navigateEntry("profile"); setProfileInitialTab(2); }
            }} />
      : activeRoute === "order-center"
        ? <OrderCenterScreen onAfterSales={openAfterSales} onBack={popRoute} onOpenOrder={openOrder} />
      : activeRoute === "store-detail"
        ? <StoreDetailScreen storeId={selectedStoreId} onBack={popRoute} onOpenProduct={openProduct} />
      : activeRoute === "public-product-detail" && selectedPublicProductId
        ? <PublicProductDetailScreen onOpenProduct={openProduct} productId={selectedPublicProductId} onBack={popRoute} onOpenAccount={openAccount} onOpenCart={() => pushRoute("cart")}
            onCustomize={product => { setCreationReference({id:product.id,productId:product.id,category:"shop",title:product.name,productType:product.category,source:product.store?.name ?? "",sourceType:"商品",image:product.coverUrl ? {uri:product.coverUrl} : undefined}); navigateEntry("create"); }} />
      : activeRoute === "public-content-detail" && selectedPublicContentId
        ? <PublicContentDetailScreen onOpenContent={openContent} contentId={selectedPublicContentId} onBack={popRoute} onContentChange={() => setContentFeedRevision((current) => current + 1)} onOpenProduct={openProduct} />
      : activeRoute === "address-center"
      ? <AddressCenterScreen onBack={popRoute} />
      : commerceRoutes.includes(activeRoute)
      ? <CommerceFlowScreen cartItemIds={cartItemIds} savedProductIds={savedProductIds} selectedOrderId={selectedOrderId} selectedProductId={selectedProductId} route={activeRoute} onAddToCart={addToCart} onAfterSales={() => pushRoute("after-sales")} onBack={popRoute} onCheckout={startCheckout} onNavigate={navigateEntry} onOpenOrder={openOrder} onPush={pushRoute} onToggleSave={toggleSavedProduct} />
      : creationRoutes.includes(activeRoute)
        ? <CreationFlowScreen cartIds={cartItemIds} route={activeRoute} onAddToCart={addToCart} onBack={popRoute} onCheckout={() => startCheckout(["lava"])} onPush={pushRoute} onNavigate={navigateEntry} />
        : activeRoute === "account-center"
          ? <AccountCenterScreen
              pendingDestination={pendingProtectedLink ? consumerProtectedLinkLabel(pendingProtectedLink.target) : undefined}
              onBack={popRoute}
            />
          : activeRoute === "content-publishing"
            ? <ContentPublishingScreen onBack={popRoute} />
            : activeRoute === "after-sales"
              ? <AfterSalesScreen orderId={selectedOrderId} onBack={popRoute} />
              : <ContentFlowScreen creatorState={creatorDetailState} route={activeRoute} onBack={popRoute} onCreatorStateChange={setCreatorDetailState} onCheckout={() => startCheckout(["lava"])} onOpenContent={openContent} onOpenProduct={(id) => openProduct(id ?? "lava")} onOpenStore={() => openStore("snowline")} onPush={pushRoute} onNavigate={navigateEntry} />
    : null;

  return (
    <LoginRedirectContext.Provider value={() => requestSignIn()}><AppSafeArea style={[styles.safeArea, immersive && styles.immersiveSafeArea]}
      onContentWindowTopChange={Platform.OS === "ios" ? setKeyboardVerticalOffset : undefined}
      bottomBackgroundColor={!activeRoute && !keyboardVisible ? colors.surface : immersive ? colors.ink : colors.canvas}>
      <StatusBar
        barStyle={immersive ? "light-content" : "dark-content"}
        backgroundColor={immersive ? colors.ink : colors.canvas}
      />
      <KeyboardAvoidingView keyboardVerticalOffset={keyboardVerticalOffset} behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.root, immersive && styles.immersiveRoot]}>
        <View pointerEvents={activeRoute ? "none" : "auto"} accessibilityElementsHidden={Boolean(activeRoute)} importantForAccessibility={activeRoute ? "no-hide-descendants" : "auto"} style={styles.screen}>
          <ScreenFocusContext.Provider value={!activeRoute}>{mainScreen}</ScreenFocusContext.Provider>
          <RetainedEntry selected={activeEntry === "create"} focused={activeEntry === "create" && !activeRoute}>
            <CreateScreen initialTemplate={creationReference} onComplete={() => pushRoute("created-product")} onOpenAccount={openAccount}
              onDisplay={design => { setConfirmedStudioDesign(design); navigateEntry("studio"); }} />
          </RetainedEntry>
          <RetainedEntry selected={activeEntry === "studio"} focused={activeEntry === "studio" && !activeRoute}>
            <StudioScreen confirmedDesign={confirmedStudioDesign} onOpenCart={() => pushRoute("cart")} cartIds={cartItemIds} onAddToCart={addToCart} onCheckout={(id) => startCheckout([id])} onMarket={() => navigateEntry("market")}
              onOpenAccount={openAccount} onCreate={() => navigateEntry("create")} onOpenProduct={openProduct} />
          </RetainedEntry>
        </View>
        {detailScreen ? <View style={styles.detailScreen}>{detailScreen}</View> : null}
        {!activeRoute && !keyboardVisible ? <BottomEntryBar active={activeEntry} badges={mobileApiConfiguration.status === "configured" ? {} : { market: cartCount, profile: 3 }} onSelect={navigateEntry} /> : null}
        {navigationNotice ? <View style={styles.navigationNotice}><NavigationStatusNotice message={navigationNotice} onDismiss={() => setNavigationNotice(null)} /></View> : null}
      </KeyboardAvoidingView>
    </AppSafeArea></LoginRedirectContext.Provider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  immersiveSafeArea: { backgroundColor: colors.ink },
  root: { flex: 1, backgroundColor: colors.canvas },
  immersiveRoot: { backgroundColor: colors.ink },
  screen: { flex: 1, overflow: "hidden" },
  detailScreen: { ...StyleSheet.absoluteFill, zIndex: 10, overflow: "hidden", backgroundColor: colors.canvas },
  navigationNotice: { position: "absolute", top: 8, left: 12, right: 12, zIndex: 30 },
});
