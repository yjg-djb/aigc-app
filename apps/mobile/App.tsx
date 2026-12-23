import { AppSafeArea } from "./src/shared/ui/AppSafeArea";
import { ToastProvider } from "./src/shared/ui/ToastProvider.tsx";
import { useKeyboardVisible } from "./src/shared/layout/useKeyboardVisible";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, BackHandler, KeyboardAvoidingView, Linking, Platform, StatusBar, StyleSheet, View } from "react-native";

import { CreateScreen } from "./src/features/create/CreateScreen";
import { ConfirmedProductScreen } from "./src/features/commerce/ConfirmedProductScreen.tsx";
import { ConnectedCartScreen } from "./src/features/commerce/ConnectedCartScreen.tsx";
import type { DesignerCartItem } from "./src/shared/commerce/designerCartClient.ts";
import type { ConfirmedDesign } from "./src/shared/ai/agentClient/index.ts";
import type { CreateTemplate } from "./src/features/create/CreatePanels";
import { AccountCenterScreen } from "./src/features/account/AccountCenterScreen";
import { accountPasswordMessages } from "./src/shared/messages/accountPassword.ts";
import { SignInPanel } from "./src/features/account/SignInPanel";
import { createLoginNavigation, routeRequiresLogin, type LoginDestination } from "./src/platform/navigation/loginNavigation.ts";
import { LoginRedirectContext } from "./src/platform/navigation/LoginRedirect.tsx";
import { AfterSalesScreen } from "./src/features/afterSales/AfterSalesScreen";
import { DirectCheckoutScreen } from "./src/features/commerce/DirectCheckoutScreen";
import { CommerceFlowScreen } from "./src/features/commerce/CommerceFlowScreen";
import { paymentRecoveryBinding } from "./src/features/commerce/paymentStatusPresentation.ts";
import { AlipayCandidateSessionProvider } from "./src/platform/payments/AlipayCandidateSessionProvider.tsx";
import { isAlipayCandidateReturn } from "./src/platform/payments/alipayCallbackPolicy.ts";
import { AddressCenterScreen } from "./src/features/commerce/AddressCenterScreen.tsx";
import { initialCreatorDetailState } from "./src/features/content/CreatorDetailScreen";
import { ContentFlowScreen } from "./src/features/content/ContentFlowScreen";
import { PublicContentDetailScreen } from "./src/features/content/PublicContentDetailScreen.tsx";
import { ContentPublishingScreen } from "./src/features/publication/ContentPublishingScreen";
import { DiscoverScreen } from "./src/features/discover/DiscoverScreen";
import { initialViewingHistoryState, ViewingHistoryScreen } from "./src/features/history/ViewingHistoryScreen";
import { MarketScreen } from "./src/features/market/MarketScreen";
import type { PublicProduct } from "./src/shared/catalog/publicCatalogTypes";
import { PublicProductDetailScreen } from "./src/features/market/PublicProductDetailScreen";
import { StoreDetailScreen } from "./src/features/market/StoreDetailScreen";
import { OrderCenterScreen } from "./src/features/orders/OrderCenterScreen";
import { ProfileScreen } from "./src/features/profile/ProfileScreen";
import { MessageCenterProvider } from "./src/features/messages/MessageCenterProvider.tsx";
import { MessageCenterScreen } from "./src/features/messages/MessageCenterScreen.tsx";
import { TradeNotificationsScreen } from "./src/features/messages/TradeNotificationsScreen.tsx";
import { ConversationScreen } from "./src/features/messages/ConversationScreen.tsx";
import { MessageNoticeScreen } from "./src/features/messages/MessageNoticeScreen.tsx";
import { MessageContextScreen } from "./src/features/messages/MessageContextScreen.tsx";
import { MessageGenerationScreen } from "./src/features/messages/MessageGenerationScreen.tsx";
import type { MessageContext, MessageTarget } from "./src/shared/messages/messageCenterTypes.ts";
import { ProfileDestinations } from "./src/features/profile/ProfileDestinations";
import { StudioScreen } from "./src/features/studio/StudioScreen";
import { ConsumerLinkReplayGuard, evaluateConsumerDeepLink } from "./src/platform/navigation/deepLinkPolicy";
import { createConsumerRouteEntry, popConsumerRoute, pushConsumerRoute, replaceConsumerRouteStack, resolveConsumerSystemBack, type ConsumerRouteEntry } from "./src/platform/navigation/consumerNavigationStack";
import { useForegroundResumeReset } from "./src/platform/navigation/foregroundResumePolicy.ts";
import { createProtectedLinkOperations } from "./src/platform/navigation/protectedLinkOperations.ts";
import { RetainedEntry } from "./src/platform/navigation/RetainedEntry.tsx";
import { ScreenFocusContext } from "./src/platform/navigation/ScreenFocus.tsx";
import { BackOverrideProvider } from "./src/platform/navigation/BackOverrideContext.tsx";
import { SwipeBackContainer } from "./src/platform/navigation/SwipeBackContainer.tsx";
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
import { initialCartProductIds, initialSavedProductIds, isDemoProductId } from "./src/shared/catalog/demoCatalog";
import { isDemoStoreId } from "./src/shared/catalog/demoStores";
import { mobileApiConfiguration } from "./src/shared/config/mobileRuntime.ts";
import { commerceRoutes, type ConsumerRoute } from "./src/shared/navigation/routes";
import { zhCN } from "./src/shared/messages/zh-CN";
import { colors } from "./src/shared/theme/tokens";
import { BottomEntryBar } from "./src/shared/ui/BottomEntryBar";
import { NavigationStatusNotice, type NavigationStatusMessage } from "./src/shared/ui/NavigationStatusNotice";
import { privateImageFetch } from "./src/platform/network/privateImageFetch.ts";
import { registerMainKeyboardSync } from "./src/platform/runtime/registerMainKeyboardSync.ts";
import { registerPrivateImageTransport } from "./src/shared/api/mobileApi.ts";

import { MarketBrowseCacheProvider } from "./src/shared/catalog/MarketBrowseCacheProvider.tsx";
import { MarketInvalidationProvider } from "./src/shared/catalog/MarketInvalidationProvider.tsx";
import { MainVideoProvider } from "./src/platform/media/video/MainVideoProvider.tsx";
import { StartupPrivacyGate } from "./src/features/legal/StartupPrivacyGate.tsx";

registerPrivateImageTransport(privateImageFetch);
registerMainKeyboardSync();

export default function App() {
  return <StartupPrivacyGate><MainVideoProvider><MobileSessionProvider><ConsumerSessionNavigation /></MobileSessionProvider></MainVideoProvider></StartupPrivacyGate>;
}

function ConsumerSessionNavigation() {
  const session = useMobileSession();
  const owner = session.operation === "sign-out" ? "signing-out" : session.sessionBinding;
  // A key change clears routes, selections, local drafts and child request scopes in one commit.
  // The secure continuation store is deliberately outside this account-owned subtree.
  const [replayGuard] = useState(() => new ConsumerLinkReplayGuard());
  const [loginNavigation] = useState(() => createLoginNavigation());
  const announcedPasswordBinding = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (session.operation === "sign-out") loginNavigation.clear();
  }, [loginNavigation, session.operation]);
  useEffect(() => {
    if (
      session.status === "authenticated"
      && session.sessionBinding
      && session.message === accountPasswordMessages.success
      && announcedPasswordBinding.current !== session.sessionBinding
    ) {
      announcedPasswordBinding.current = session.sessionBinding;
      Alert.alert("密码修改成功", "新密码已生效，已为您自动保持登录状态。", [{ text: "知道了" }]);
    }
  }, [session.message, session.sessionBinding, session.status]);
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
    <MarketInvalidationProvider>
      <MarketBrowseCacheProvider>
        <MessageCenterProvider><ConsumerApp loginNavigation={loginNavigation} linkReplayGuard={replayGuard} linkStorage={linkStorage} readInitialUrl={readInitialUrl} claimInitialUrl={claimInitialUrl} /></MessageCenterProvider>
      </MarketBrowseCacheProvider>
    </MarketInvalidationProvider>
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
  const [openCreateDraftsToken, setOpenCreateDraftsToken] = useState(0);
  const [confirmedStudioDesign, setConfirmedStudioDesign] = useState<ConfirmedDesign>();
  const [routeStack, setRouteStack] = useState<ConsumerRouteEntry[]>([]);
  const [cartItemIds, setCartItemIds] = useState<string[]>(() => (
    mobileApiConfiguration.status === "configured" ? [] : [...initialCartProductIds]
  ));
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({ lava: 1, polar: 1, bag: 1 });
  const [savedProductIds, setSavedProductIds] = useState<string[]>([...initialSavedProductIds]);
  const [contentFeedRevision, setContentFeedRevision] = useState(0);
  const [discoverResetRevision, setDiscoverResetRevision] = useState(0);
  const [profileInitialTab, setProfileInitialTab] = useState<0 | 2>(0);
  const [viewingHistoryState, setViewingHistoryState] = useState(initialViewingHistoryState);
  const [creatorDetailState, setCreatorDetailState] = useState(initialCreatorDetailState);
  const [navigationNotice, setNavigationNotice] = useState<NavigationStatusMessage | null>(null);
  const [pendingProtectedLink, setPendingProtectedLink] = useState<PendingConsumerProtectedLink | null>(null);
  const [bottomBarHeight, setBottomBarHeight] = useState(60);
  const [afterSaleChatActive, setAfterSaleChatActive] = useState(false);
  const sessionRef = useRef({ status: session.status, sessionBinding: session.sessionBinding });
  const activeEntryRef = useRef(activeEntry);
  const mounted = useRef(false);
  const continuationInFlight = useRef<string | null>(null);
  const protectedLinkStatePresent = useRef(false);
  const createBusyRef = useRef(false);
  const studioBusyRef = useRef(false);
  const addressDraftDirtyRef = useRef(false);
  const handleCreateActivityChange = useCallback((busy: boolean) => { createBusyRef.current = busy; }, []);
  const handleStudioActivityChange = useCallback((busy: boolean) => { studioBusyRef.current = busy; }, []);
  const handleAddressDraftChange = useCallback((dirty: boolean) => { addressDraftDirtyRef.current = dirty; }, []);
  const activeRouteEntry = routeStack.at(-1);
  const activeRoute = activeRouteEntry?.route;
  const selectedProductId = activeRouteEntry?.route === "product-detail" ? activeRouteEntry.productId : "lava";
  const selectedPublicProductId = activeRouteEntry?.route === "public-product-detail" ? activeRouteEntry.publicProductId : null;
  const selectedPublicContentId = activeRouteEntry?.route === "public-content-detail" ? activeRouteEntry.publicContentId : null;
  const selectedStoreId = activeRouteEntry?.route === "store-detail" ? activeRouteEntry.storeId : "snowline";
  const selectedOrderId = activeRouteEntry?.route === "order-detail" || activeRouteEntry?.route === "after-sales" ? activeRouteEntry.orderId : "";
  const immersive = (!activeRoute && activeEntry === "discover") || activeRoute === "product-detail" || activeRoute === "content-detail" || activeRoute === "public-content-detail" || activeRoute === "store-detail";
  const pureSurface = activeRoute === "login";
  // On iOS screens with bottom-docked composers (Create tab, DM/CS chat, after-sale chat),
  // drive the composer on the native GPU thread via useKeyboardLift instead of root
  // KeyboardAvoidingView paddingBottom + LayoutAnimation (which lags behind the keyboard on RN 0.86 Fabric).
  const createNativeKeyboard = Platform.OS === "ios" && !activeRoute && activeEntry === "create";
  const nativeKeyboardManaged = createNativeKeyboard
    || (Platform.OS === "ios" && (activeRoute === "message-conversation" || (activeRoute === "after-sales" && afterSaleChatActive)));

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    sessionRef.current = { status: session.operation === "sign-out" ? "signed-out" : session.status, sessionBinding: session.sessionBinding };
  }, [session.operation, session.sessionBinding, session.status]);
  useLayoutEffect(() => { activeEntryRef.current = activeEntry; }, [activeEntry]);

  const reportContinuationStorageFailure = useCallback(() => {
    if (!mounted.current) return;
    setNavigationNotice({
      title: zhCN.navigation.continuationStorageErrorTitle,
      body: zhCN.navigation.continuationStorageErrorBody,
    });
  }, []);

  const clearProtectedLinkState = useCallback(() => {
    protectedLinkStatePresent.current = false;
    continuationInFlight.current = null;
    setPendingProtectedLink(null);
    const clearing = linkStorage.clear();
    const storageRevision = linkStorage.revision();
    void clearing.catch(() => {
      if (storageRevision === linkStorage.revision()) reportContinuationStorageFailure();
    });
  }, [linkStorage, reportContinuationStorageFailure]);

  const requestSignIn = useCallback((destination: LoginDestination = { entry: activeEntry, routes: routeStack }) => {
    if (!mounted.current || signingOut) return;
    clearProtectedLinkState();
    loginNavigation.remember(destination, session.sessionBinding);
    setRouteStack(current => current.at(-1)?.route === "login" ? current : pushConsumerRoute(current, { route: "login" }));
  }, [activeEntry, clearProtectedLinkState, loginNavigation, routeStack, session.sessionBinding, signingOut]);
  useLayoutEffect(() => {
    if (signingOut || session.status === "authenticated" || session.status === "booting" || activeRoute === "login" || protectedLinkStatePresent.current) return;
    if ((activeRoute && routeRequiresLogin(activeRoute)) || (!activeRoute && activeEntry === "profile")) requestSignIn();
  }, [activeEntry, activeRoute, requestSignIn, session.status, signingOut]);
  useLayoutEffect(() => {
    if (signingOut) return;
    const destination = loginNavigation.consume(session.status, session.sessionBinding);
    if (!destination) return;
    setActiveEntry(destination.entry);
    setRouteStack([...destination.routes]);
  }, [loginNavigation, session.status, session.sessionBinding, signingOut]);

  const navigateEntry = (entry: ProductEntryKey) => {
    if (!mounted.current || signingOut) return;
    if (entry === "profile" && session.status !== "authenticated") {
      requestSignIn({ entry, routes: [] });
      return;
    }
    loginNavigation.clear();
    clearProtectedLinkState();
    setRouteStack(replaceConsumerRouteStack());
    if (entry === "profile") setProfileInitialTab(0);
    setActiveEntry(entry);
  };
  const pushRouteEntry = (entry: ConsumerRouteEntry) => {
    if (!mounted.current || signingOut) return;
    if (routeRequiresLogin(entry.route) && session.status !== "authenticated") {
      requestSignIn({ entry: activeEntry, routes: [...routeStack, entry] });
      return;
    }
    setRouteStack((current) => pushConsumerRoute(current, entry));
  };
  const pushRoute = (route: ConsumerRoute) => {
    const sourceStore = route === "store-detail" ? [...routeStack].reverse().find(entry => entry.route === "store-detail") : undefined;
    pushRouteEntry(route === "after-sales" ? { route, orderId: selectedOrderId } : sourceStore ? { ...sourceStore } : createConsumerRouteEntry(route));
  };
  const openAccount = () => session.status === "authenticated" ? pushRoute("account-center") : requestSignIn();
  const openRealNameAccount = (backLabel?: string) => (
    session.status === "authenticated"
      ? pushRouteEntry({ route: "account-center", initialView: "real-name", ...(backLabel ? { backLabel } : {}) })
      : requestSignIn({ entry: activeEntry, routes: [...routeStack, { route: "account-center", initialView: "real-name", ...(backLabel ? { backLabel } : {}) }] })
  );
  const exitLoginIfBlocked = useCallback((nextStack: readonly ConsumerRouteEntry[]) => {
    const nextTop = nextStack.at(-1)?.route;
    return session.status !== "authenticated"
      && (Boolean(nextTop && routeRequiresLogin(nextTop)) || (nextStack.length === 0 && activeEntry === "profile"));
  }, [activeEntry, session.status]);
  const popRoute = () => {
    if (!mounted.current || signingOut) return;
    if (activeRoute === "login") {
      loginNavigation.clear();
      const nextStack = popConsumerRoute(routeStack);
      if (exitLoginIfBlocked(nextStack)) {
        setRouteStack(replaceConsumerRouteStack());
        setActiveEntry("discover");
        return;
      }
    }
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
      pushRouteEntry({ route: "product-detail", productId: id });
      return;
    }
    pushRouteEntry({ route: "public-product-detail", publicProductId: id });
  };
  const openContent = (id: string) => {
    pushRouteEntry({ route: "public-content-detail", publicContentId: id });
  };
  const openStore = (id: string) => {
    if (!isDemoStoreId(id)) return;
    pushRouteEntry({ route: "store-detail", storeId: id });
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
    pushRouteEntry({ route: "order-detail", orderId });
  };
  const openOrderReplacingCheckout = (orderId: string) => {
    setRouteStack(current => (current.length > 0 && current[current.length - 1]?.route === "checkout"
      ? [...current.slice(0, -1), { route: "order-detail", orderId }]
      : pushConsumerRoute(current, { route: "order-detail", orderId })));
  };
  const openConversationReplacingContext = (id: string) => {
    if (!mounted.current || signingOut) return;
    setRouteStack(current => (current.length > 0 && current[current.length - 1]?.route === "message-context"
      ? [...current.slice(0, -1), { route: "message-conversation", id }]
      : pushConsumerRoute(current, { route: "message-conversation", id })));
  };
  const openAfterSales = (orderId = "", requestId?: string, initialChat = false) => {
    pushRouteEntry({
      route: "after-sales",
      orderId,
      ...(requestId ? { requestId } : {}),
      ...(initialChat ? { initialChat } : {}),
    });
  };

  const resumeProtectedLink = useCallback((pending: PendingConsumerProtectedLink) => {
    protectedLinkStatePresent.current = false;
    setPendingProtectedLink(null);
    setActiveEntry("profile");
    if (pending.target.kind === "order") {
      setRouteStack(replaceConsumerRouteStack<ConsumerRouteEntry>({ route: "order-center" }, { route: "order-detail", orderId: pending.target.id }));
    } else {
      setRouteStack(replaceConsumerRouteStack({ route: "order-center" }));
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
        loginNavigation.clear();
        clearProtectedLinkState();
        if (sessionRef.current.status === "authenticated") {
          resumeProtectedLink(pending);
          return;
        }
        protectedLinkStatePresent.current = true;
        const storing = linkStorage.store(pending, sessionRef.current.sessionBinding);
        const storageRevision = linkStorage.revision();
        try {
          await storing;
        } catch {
          if (!mounted.current || storageRevision !== linkStorage.revision()) return;
          protectedLinkStatePresent.current = false;
          reportContinuationStorageFailure();
          return;
        }
        if (!mounted.current || storageRevision !== linkStorage.revision()) return;
        protectedLinkStatePresent.current = true;
        setPendingProtectedLink(pending);
        setActiveEntry("profile");
        setRouteStack(replaceConsumerRouteStack({ route: "account-center" }));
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
      loginNavigation.supersede({ entry: decision.target.entry, routes: [] });
      setActiveEntry(decision.target.entry);
      setRouteStack(replaceConsumerRouteStack());
      return;
    }
    if (decision.target.kind === "public-product") {
      const routes = replaceConsumerRouteStack({ route: "public-product-detail", publicProductId: decision.target.id });
      loginNavigation.supersede({ entry: activeEntryRef.current, routes });
      setRouteStack(routes);
      return;
    }
    const routes = replaceConsumerRouteStack({ route: "public-content-detail", publicContentId: decision.target.id });
    loginNavigation.supersede({ entry: activeEntryRef.current, routes });
    setRouteStack(routes);
  }, [clearProtectedLinkState, linkReplayGuard, linkStorage, loginNavigation, reportContinuationStorageFailure, resumeProtectedLink]);

  useEffect(() => {
    if (signingOut) return;
    const continuation = resolveConsumerProtectedLinkContinuation(pendingProtectedLink, session.status);
    if (continuation.status !== "ready" || continuationInFlight.current === continuation.pending.rawUrl) return;
    continuationInFlight.current = continuation.pending.rawUrl;
    let active = true;
    const storageRevision = linkStorage.revision();
    void linkStorage.consume(() => active && mounted.current, continuation.pending.rawUrl, session.sessionBinding)
      .then((result) => {
        if (!active || !mounted.current || storageRevision !== linkStorage.revision()) return;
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
        if (!active || storageRevision !== linkStorage.revision()) return;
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
      const storageRevision = linkStorage.revision();
      try {
        const stored = await linkStorage.read();
        if (active && storageRevision === linkStorage.revision() && stored.status === "ready") {
          protectedLinkStatePresent.current = true;
          setPendingProtectedLink(stored.pending);
          setActiveEntry("profile");
          setRouteStack(replaceConsumerRouteStack({ route: "account-center" }));
        }
      } catch {
        if (active && storageRevision === linkStorage.revision()) reportContinuationStorageFailure();
      }
      try {
        const url = await readInitialUrl();
        if (active && url && claimInitialUrl() && storageRevision === linkStorage.revision()) await handleIncomingUrl(url);
      } catch {
        if (active && storageRevision === linkStorage.revision()) {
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
      if (signingOut) return false;
      const decision = resolveConsumerSystemBack(routeStack);
      if (!decision.handled) return false;
      if (activeRoute === "login") {
        loginNavigation.clear();
        if (exitLoginIfBlocked(decision.stack)) {
          setRouteStack(replaceConsumerRouteStack());
          setActiveEntry("discover");
          return true;
        }
      }
      if (activeRoute === "account-center") clearProtectedLinkState();
      setRouteStack(decision.stack);
      return decision.handled;
    });
    return () => backSubscription.remove();
  }, [activeRoute, clearProtectedLinkState, exitLoginIfBlocked, loginNavigation, routeStack, signingOut]);

  useForegroundResumeReset({
    activeEntry,
    activeRoute,
    routeStack: routeStack.map((entry) => entry.route),
    getHasUnsavedFormDraft: () => addressDraftDirtyRef.current,
    getHasPendingProtectedLink: () => Boolean(pendingProtectedLink || protectedLinkStatePresent.current),
    getHasActiveAiWork: () => createBusyRef.current || studioBusyRef.current,
    signingOut,
    onResetToDiscover: () => {
      if (!mounted.current || signingOut) return;
      loginNavigation.clear();
      setRouteStack(replaceConsumerRouteStack());
      setActiveEntry("discover");
      setContentFeedRevision((value) => value + 1);
      setDiscoverResetRevision((value) => value + 1);
    },
    onRefreshDiscoverFeed: () => {
      if (!mounted.current || signingOut) return;
      setContentFeedRevision((value) => value + 1);
      setDiscoverResetRevision((value) => value + 1);
    },
  });

  const customizeProduct = (product: PublicProduct) => {
    setCreationReference({ id: product.id, productId: product.id, category: "shop", title: product.name, productType: product.category,
      source: product.store?.name ?? "", sourceType: "商品", image: product.coverUrl ? { uri: product.coverUrl } : undefined });
    navigateEntry("create");
  };
  const openConfirmedProduct = (generationId: string, cartItem?: DesignerCartItem) => {
    if (session.status !== "authenticated" || !session.sessionBinding) { openAccount(); return; }
    setRouteStack(current => pushConsumerRoute(current, { route: "confirmed-product", generationId, ...(cartItem ? { cartItem } : {}) }));
  };
  // Every tab stays mounted once visited and is only shown or hidden (user, 2026-11-09: switching tabs rebuilt home,
  // market and profile, which reloaded them with a black loading screen and refetched everything).
  const discoverScreen = <DiscoverScreen contentFeedRevision={contentFeedRevision} resetRevision={discoverResetRevision} onCheckout={(id) => startCheckout([id])} onCustomize={() => navigateEntry("create")} onOpen={route => route === "account-center" ? openAccount() : pushRoute(route)} onOpenContent={openContent} onOpenProduct={openProduct} />;
  const marketScreen = <MarketScreen cartCount={cartCount} cartIds={cartItemIds} savedIds={savedProductIds} onAddToCart={addToCart} onNavigate={navigateEntry} onOpen={pushRoute} onOpenProduct={openProduct} onOpenStore={openStore} onToggleSave={toggleSavedProduct} />;
  const profileScreen = <ProfileScreen activeTab={profileInitialTab} onTabChange={setProfileInitialTab} onOpenProduct={openProduct} onOpenConfirmedProduct={openConfirmedProduct} onOpenSharedWork={openContent}
              onOpenDestination={destination => pushRoute(destination === "wallet" ? "profile-wallet" : destination === "features" ? "profile-features" : "profile-messages")}
              savedIds={savedProductIds} onNavigate={navigateEntry} onOpenAccount={openAccount} onOpenRealName={() => openRealNameAccount("我的")} onOpenAddresses={() => pushRoute("address-center")} onOpenHistory={() => pushRoute("viewing-history")} onOpenOrders={() => pushRoute("order-center")} onOpenPublishing={() => pushRoute("content-publishing")} onToggleSave={toggleSavedProduct} />;
  const hasContentPublishingInStack = routeStack.some(entry => entry.route === "content-publishing");
  const contentPublishingFocused = activeRoute === "content-publishing";

  const openMessageContext = (context: MessageContext) => {
    const target = context.target;
    if (target.kind === "content") openContent(target.id);
    else if (target.kind === "product") openProduct(target.id);
    else if (target.kind === "order") openOrder(target.id);
    else if (target.kind === "after-sale" && context.orderId) pushRouteEntry({ route: "after-sales", orderId: context.orderId, requestId: target.id });
    else if (target.kind === "generation") pushRouteEntry({ route: "message-generation", id: target.id });
  };
  const openNoticeTarget = (target: MessageTarget, noticeId: string) => {
    if (target.kind === "order") { openOrder(target.id); return; }
    if (target.kind === "product") { openProduct(target.id); return; }
    if (target.kind === "generation") { pushRouteEntry({ route: "message-generation", id: target.id }); return; }
    pushRouteEntry({ route: "message-context", target, noticeId });
  };
  const openCreationDrafts = () => {
    loginNavigation.clear();
    clearProtectedLinkState();
    setRouteStack(replaceConsumerRouteStack());
    setActiveEntry("create");
    setOpenCreateDraftsToken(value => value + 1);
  };
  const detailScreen = activeRoute
    ? activeRoute === "login"
      ? <SignInPanel onBack={popRoute} />
    : activeRoute === "viewing-history"
      ? <ViewingHistoryScreen state={viewingHistoryState} onBack={popRoute} onChangeState={setViewingHistoryState} onOpenContent={openContent} onOpenProduct={openProduct} />
      : activeRoute === "profile-messages"
        ? <MessageCenterScreen onBack={popRoute} onOpenTradeChannel={() => pushRoute("message-trade")} onOpenTarget={openNoticeTarget} onOpen={item => pushRouteEntry({ route: item.kind === "conversation" ? "message-conversation" : "message-notice", id: item.id })} />
      : activeRoute === "message-trade"
        ? <TradeNotificationsScreen onBack={popRoute} onOpenOrder={openOrder} onOpenAfterSales={openAfterSales} onOpenNotice={id => pushRouteEntry({ route: "message-notice", id })} />
      : activeRouteEntry?.route === "message-conversation" && activeRouteEntry.id
        ? <ConversationScreen key={activeRouteEntry.id} id={activeRouteEntry.id} onBack={popRoute} onOpenTarget={target => {
            if (target.kind === "order") openOrder(target.id);
            else if (target.kind === "product") openProduct(target.id);
            else if (target.kind === "content") openContent(target.id);
            else if (target.kind === "generation") pushRouteEntry({ route: "message-generation", id: target.id });
            else pushRouteEntry({ route: "message-context", target });
          }} />
      : activeRouteEntry?.route === "message-notice" && activeRouteEntry.id
        ? <MessageNoticeScreen key={activeRouteEntry.id} id={activeRouteEntry.id} onBack={popRoute} onOpenTarget={openNoticeTarget} />
      : activeRouteEntry?.route === "message-context" && activeRouteEntry.target
        ? <MessageContextScreen key={JSON.stringify(activeRouteEntry)} target={activeRouteEntry.target} noticeId={activeRouteEntry.noticeId} autoStartChat={activeRouteEntry.autoStartChat} onBack={popRoute} onOpen={openMessageContext} onConversation={id => (activeRouteEntry.autoStartChat ? openConversationReplacingContext(id) : pushRouteEntry({ route: "message-conversation", id }))} />
      : activeRouteEntry?.route === "message-generation" && activeRouteEntry.id && session.sessionBinding
        ? <MessageGenerationScreen key={activeRouteEntry.id} id={activeRouteEntry.id} binding={session.sessionBinding} onBack={popRoute} onOpenCreationDrafts={openCreationDrafts} />
      : activeRoute === "profile-wallet" || activeRoute === "profile-features"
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
        ? <PublicProductDetailScreen onContact={id => pushRouteEntry({ route: "message-context", target: { kind: "product", id }, autoStartChat: true })} onOpenProduct={openProduct} onOpenContent={openContent} productId={selectedPublicProductId} onBack={popRoute} onOpenAccount={openAccount} onBuyNow={purchase => pushRouteEntry({ route: "checkout", purchase })}
            onCustomize={customizeProduct} />
      : activeRoute === "public-content-detail" && selectedPublicContentId
        ? <PublicContentDetailScreen onOpenContent={openContent} contentId={selectedPublicContentId} onBack={popRoute} onContentChange={() => setContentFeedRevision((current) => current + 1)} onOpenProduct={openProduct} />
      : activeRoute === "address-center"
      ? (() => {
          const previousRoute = routeStack.length >= 2 ? routeStack[routeStack.length - 2]?.route : null;
          const fromCommerce = previousRoute === "checkout" || previousRoute === "cart" || previousRoute === "confirmed-product";
          return <AddressCenterScreen backLabel={fromCommerce ? "返回" : "我的"} returnOnCreate={fromCommerce} onBack={popRoute} onDraftStateChange={handleAddressDraftChange} />;
        })()
      : activeRouteEntry?.route === "confirmed-product" && activeRouteEntry.generationId && session.sessionBinding
        ? <ConfirmedProductScreen key={`${session.sessionBinding}:${activeRouteEntry.generationId}`} binding={session.sessionBinding} generationId={activeRouteEntry.generationId} onCustomize={customizeProduct} onOpenAccount={openAccount} onContact={id => pushRouteEntry({ route: "message-context", target: { kind: "product", id }, autoStartChat: true })} onOpenProduct={openProduct} onOpenContent={openContent} cartItem={activeRouteEntry.cartItem} onBack={popRoute} onOrder={openOrder} onAddresses={() => pushRoute("address-center")}
            onCart={() => setRouteStack(current => pushConsumerRoute(current, { route: "cart", section: "designs" }))} />
      : activeRouteEntry?.route === "cart"
        ? <ConnectedCartScreen onBack={popRoute} onCheckout={selectedItemIds => pushRouteEntry({ route: "checkout", selectedItemIds })} onMarket={() => navigateEntry("market")} onOpenProduct={openProduct} onOpenAddresses={() => pushRoute("address-center")} initialDesigner={activeRouteEntry.section === "designs"} onOpenDesign={item => openConfirmedProduct(item.generationId, item)} />
      : activeRouteEntry?.route === "checkout" && activeRouteEntry.purchase
        ? <DirectCheckoutScreen purchase={activeRouteEntry.purchase} onBack={popRoute} onOpenAddresses={() => pushRoute("address-center")} onOpenOrder={openOrderReplacingCheckout} />
      : commerceRoutes.includes(activeRoute)
      ? <CommerceFlowScreen cartItemIds={cartItemIds} savedProductIds={savedProductIds} selectedCartItemIds={activeRouteEntry?.route === "checkout" ? activeRouteEntry.selectedItemIds : undefined} selectedOrderId={selectedOrderId} selectedProductId={selectedProductId} route={activeRoute} onAddToCart={addToCart} onAfterSales={() => pushRoute("after-sales")} onContactOrder={id => pushRouteEntry({ route: "message-context", target: { kind: "order", id }, autoStartChat: true })} onBack={popRoute} onCheckout={startCheckout} onNavigate={navigateEntry} onOpenOrder={activeRoute === "checkout" ? openOrderReplacingCheckout : openOrder} onOpenProduct={openProduct} onPush={pushRoute} onToggleSave={toggleSavedProduct} />
        : activeRoute === "account-center"
          ? <AccountCenterScreen
              initialView={activeRouteEntry?.route === "account-center" ? activeRouteEntry.initialView : undefined}
              backLabel={activeRouteEntry?.route === "account-center" ? activeRouteEntry.backLabel : undefined}
              pendingDestination={pendingProtectedLink ? consumerProtectedLinkLabel(pendingProtectedLink.target) : undefined}
              onBack={popRoute}
            />
          : activeRoute === "content-publishing"
            ? null
            : activeRoute === "after-sales"
              ? <AfterSalesScreen orderId={selectedOrderId} requestId={activeRouteEntry?.route === "after-sales" ? activeRouteEntry.requestId : undefined} initialChat={activeRouteEntry?.route === "after-sales" ? activeRouteEntry.initialChat : undefined} onChatActiveChange={setAfterSaleChatActive} onBack={popRoute} />
              : <ContentFlowScreen creatorState={creatorDetailState} route={activeRoute} onBack={popRoute} onCreatorStateChange={setCreatorDetailState} onCheckout={() => startCheckout([])} onOpenContent={openContent} onOpenProduct={(id) => { if (id) openProduct(id); }} onOpenStore={() => undefined} onPush={pushRoute} onNavigate={navigateEntry} />
    : null;

  return (
    <LoginRedirectContext.Provider value={() => requestSignIn()}><BackOverrideProvider><ToastProvider><AppSafeArea style={[styles.safeArea, immersive && styles.immersiveSafeArea, pureSurface && styles.surfaceSafeArea]}
      onContentWindowTopChange={Platform.OS === "ios" ? setKeyboardVerticalOffset : undefined}
      bottomBackgroundColor={pureSurface || (!activeRoute && !keyboardVisible) ? colors.surface : immersive ? colors.ink : colors.canvas}>
      <StatusBar
        barStyle={immersive ? "light-content" : "dark-content"}
        backgroundColor={immersive ? colors.ink : pureSurface ? colors.surface : colors.canvas}
      />
      <KeyboardAvoidingView enabled={!nativeKeyboardManaged} keyboardVerticalOffset={keyboardVerticalOffset} behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.root, immersive && styles.immersiveRoot]}>
        <View pointerEvents={activeRoute ? "none" : "auto"} accessibilityElementsHidden={Boolean(activeRoute)} importantForAccessibility={activeRoute ? "no-hide-descendants" : "auto"} style={styles.screen}>
          <RetainedEntry selected={activeEntry === "discover"} focused={activeEntry === "discover" && !activeRoute}>{discoverScreen}</RetainedEntry>
          <RetainedEntry selected={activeEntry === "market"} focused={activeEntry === "market" && !activeRoute}>{marketScreen}</RetainedEntry>
          <RetainedEntry selected={activeEntry === "profile"} focused={activeEntry === "profile" && !activeRoute}>{profileScreen}</RetainedEntry>
          <RetainedEntry selected={activeEntry === "create"} focused={activeEntry === "create" && !activeRoute}>
            <CreateScreen initialTemplate={creationReference} openDraftsToken={openCreateDraftsToken} onComplete={() => undefined} onOpenAccount={openAccount}
              onOpenRealName={() => openRealNameAccount("创作")}
              onActivityChange={handleCreateActivityChange}
              onConfirmedProduct={design => openConfirmedProduct(design.source.id)}
              onDisplay={design => { setConfirmedStudioDesign(design); navigateEntry("studio"); }} />
          </RetainedEntry>
          <RetainedEntry selected={activeEntry === "studio"} focused={activeEntry === "studio" && !activeRoute}>
            <StudioScreen onOpenConfirmedProduct={openConfirmedProduct} confirmedDesign={confirmedStudioDesign} onOpenCart={() => pushRoute("cart")} cartIds={cartItemIds} onAddToCart={addToCart} onCheckout={(id) => startCheckout([id])} onMarket={() => navigateEntry("market")}
              onActivityChange={handleStudioActivityChange}
              onOpenAccount={openAccount} onOpenRealName={() => openRealNameAccount("展示")} onCreate={() => navigateEntry("create")} onOpenProduct={openProduct} />
          </RetainedEntry>
        </View>
        {hasContentPublishingInStack ? (
          <View
            collapsable={false}
            style={contentPublishingFocused ? styles.detailScreen : styles.retainedHidden}
            pointerEvents={contentPublishingFocused ? "auto" : "none"}
            accessibilityElementsHidden={!contentPublishingFocused}
            importantForAccessibility={contentPublishingFocused ? "auto" : "no-hide-descendants"}
          >
            <SwipeBackContainer
              onBack={popRoute}
              disabled={signingOut || !contentPublishingFocused}
              surfaceColor={colors.canvas}
              style={styles.detailFill}
            >
              <ScreenFocusContext.Provider value={contentPublishingFocused}>
                <ContentPublishingScreen
                  onBack={popRoute}
                  onOpenAccount={() => openRealNameAccount("发布作品")}
                  onPublished={() => setContentFeedRevision(value => value + 1)}
                />
              </ScreenFocusContext.Provider>
            </SwipeBackContainer>
          </View>
        ) : null}
        {detailScreen ? (
          <SwipeBackContainer
            onBack={popRoute}
            disabled={signingOut}
            surfaceColor={immersive ? colors.ink : colors.canvas}
            style={styles.detailScreen}
          >
            {detailScreen}
          </SwipeBackContainer>
        ) : null}
        {!activeRoute && !keyboardVisible ? (
          <View
            onLayout={event => {
              const nextHeight = Math.round(event.nativeEvent.layout.height);
              if (nextHeight > 0 && nextHeight !== bottomBarHeight) setBottomBarHeight(nextHeight);
            }}
          >
            <BottomEntryBar active={activeEntry} badges={mobileApiConfiguration.status === "configured" ? {} : { market: cartCount, profile: 3 }} onSelect={navigateEntry} />
          </View>
        ) : (activeRoute && !keyboardVisible) || (createNativeKeyboard && keyboardVisible) ? (
          <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={{ height: bottomBarHeight }} />
        ) : null}
        {navigationNotice ? <View style={styles.navigationNotice}><NavigationStatusNotice message={navigationNotice} onDismiss={() => setNavigationNotice(null)} /></View> : null}
      </KeyboardAvoidingView>
    </AppSafeArea></ToastProvider></BackOverrideProvider></LoginRedirectContext.Provider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  immersiveSafeArea: { backgroundColor: colors.ink },
  surfaceSafeArea: { backgroundColor: colors.surface },
  root: { flex: 1, backgroundColor: colors.canvas },
  immersiveRoot: { backgroundColor: colors.ink },
  screen: { flex: 1, overflow: "hidden" },
  detailScreen: { ...StyleSheet.absoluteFill, zIndex: 10, overflow: "hidden" },
  detailFill: { flex: 1 },
  retainedHidden: { display: "none" },
  navigationNotice: { position: "absolute", top: 8, left: 12, right: 12, zIndex: 30 },
});
