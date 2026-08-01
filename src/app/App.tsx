import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ProfileIdentity } from "./domain/profile";
import { AppAccessBoundary } from "./components/AppAccessBoundary";
import { DetailRouteLayer } from "./components/DetailRouteLayer";
import { MainTabLayer } from "./components/MainTabLayer";
import { MerchantWorkbenchRoute } from "./components/MerchantWorkbenchRoute";
import { PlatformAdminRoute } from "./components/PlatformAdminRoute";
import { ResourceRouteBoundary } from "./components/ResourceRouteBoundary";
import { createDemoOrders } from "./data/demoOrders";
import { useAppNavigation } from "./navigation/useAppNavigation";
import type { MainTab, MerchantWorkbenchSection, PlatformAdminSection } from "./navigation/routes";
import { useAccountCompletionActions } from "./hooks/useAccountCompletionActions";
import { useAccountDataSync } from "./hooks/useAccountDataSync";
import { useAccountScopedState } from "./hooks/useAccountScopedState";
import { useAppAuthSession } from "./hooks/useAppAuthSession";
import { useCatalogReadModel } from "./hooks/useCatalogReadModel";
import { useCheckoutSubmission } from "./hooks/useCheckoutSubmission";
import { useFavoriteCartActions } from "./hooks/useFavoriteCartActions";
import { useMerchantStoreReadModel } from "./hooks/useMerchantStoreReadModel";
import {
  productById,
  withSelectedVariant,
  type ProductItem,
} from "./domain/catalog";
import type { CreatedProductPayload } from "./domain/creation";
import {
  type StorageScope,
} from "./persistence/localStorage";
import {
  isSupabaseConfigured,
} from "./services/supabase";
import { signOutCurrentAccount } from "./orchestration/accountSignOut";
import { CheckCircle2 } from "lucide-react";
import { isPresentationDemoMode } from "./utils/runtimeMode";
import type { DisplayOrder } from "./utils/commerce";
import {
  resolveAccountRole,
} from "./domain/authSecurity";
import { getAccountPreferences } from "./services/api/account";
import {
  conversionFunnelConsentSnapshot,
  recordConversionEvent,
  setConversionFunnelConsent,
  subscribeConversionFunnelConsent,
  type ConversionSourceGroup,
} from "./services/conversionFunnel";
import { clientRouteGroup } from "./services/telemetry";

const ORDERS = createDemoOrders();

function currentConversionSource():ConversionSourceGroup {
  const routeGroup=clientRouteGroup();
  if (routeGroup==="market") return "catalog";
  if (routeGroup==="product_detail") return "product_detail";
  if (routeGroup==="create") return "creation";
  if (routeGroup==="checkout") return "checkout";
  if (routeGroup==="display" || routeGroup==="home") return "discovery";
  if (routeGroup==="profile") return "cart";
  return "unknown";
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const presentationDemo = isPresentationDemoMode();
  const platformPresentationDemo = presentationDemo
    && typeof window !== "undefined"
    && new URLSearchParams(window.location.search).get("platform") === "1";
  const cloudModeEnabled = isSupabaseConfigured;
  const initialDataScope: StorageScope | null = presentationDemo
    ? "demo"
    : cloudModeEnabled ? null : "local";
  const catalogStorageScope: StorageScope = presentationDemo
    ? "demo"
    : cloudModeEnabled ? "cloud" : "local";
  const {
    activeDataScope,
    addresses,
    cartLines,
    changeIdentity: changeAccountIdentity,
    createdProducts,
    orders,
    savedIds,
    setCartLines,
    setAddresses,
    setCreatedProducts,
    setOrders,
    setSavedIds,
  } = useAccountScopedState({
    demoOrders: ORDERS,
    initialScope: initialDataScope,
  });
  const {
    tab,
    route,
    navigateTab,
    pushRoute,
    replaceRoute,
    popRoute,
  } = useAppNavigation(activeDataScope);
  const [createTemplate, setCreateTemplate] = useState<ProductItem | null>(productById(53));
  const [createTemplateIsExplicit, setCreateTemplateIsExplicit] = useState(false);
  const [profileInitialSection, setProfileInitialSection] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const handleIdentityChange = useCallback((nextIdentityId: string | null) => {
    setProfileInitialSection(0);

    changeAccountIdentity(nextIdentityId);
  }, [
    changeAccountIdentity,
    setProfileInitialSection,
  ]);
  const {
    activateAuthSession,
    authInterruptionMessage,
    authReady,
    authSecurityReadyForUserId,
    authSession,
    completeAuthSecurity,
    completePasswordRecovery,
    passwordRecovery,
  } = useAppAuthSession({
    cloudModeEnabled,
    presentationDemo,
    onIdentityChange: handleIdentityChange,
  });
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const marketExposureKeyRef = useRef("");
  const hasCloudIdentity = Boolean(
    authSession && authSecurityReadyForUserId === authSession.user.id,
  ) || presentationDemo;
  const analyticsConsent = useSyncExternalStore(
    subscribeConversionFunnelConsent,
    conversionFunnelConsentSnapshot,
    () => false,
  );
  const cartIds = [...new Set(cartLines.map(line => line.productId))];

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  const {
    products: catalogProducts,
    loading: catalogLoading,
    unavailable: catalogUnavailable,
    refresh: loadCatalog,
  } = useCatalogReadModel({
    cloudModeEnabled,
    enabled: authReady && (!cloudModeEnabled || hasCloudIdentity),
    presentationDemo,
    showNotice,
    storageScope: catalogStorageScope,
  });
  const {
    store: merchantStore,
    status: storeIdentityStatus,
    refresh: refreshMerchantStore,
  } = useMerchantStoreReadModel({
    enabled: authReady && (!cloudModeEnabled || hasCloudIdentity),
    identityScope: activeDataScope,
  });
  const selectedCreateTemplate = createTemplate
    ? catalogProducts.find(product => product.id === createTemplate.id) ?? createTemplate
    : null;

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  useEffect(() => {
    let cancelled=false;
    setConversionFunnelConsent(false);
    if (!authReady || !cloudModeEnabled || !hasCloudIdentity || !authSession || presentationDemo) {
      return () => { cancelled=true; };
    }
    void getAccountPreferences()
      .then(preferences => {
        if (!cancelled) setConversionFunnelConsent(preferences.analytics_consent);
      })
      .catch(() => {
        if (!cancelled) setConversionFunnelConsent(false);
      });
    return () => {
      cancelled=true;
      setConversionFunnelConsent(false);
    };
  }, [authReady, authSession, cloudModeEnabled, hasCloudIdentity, presentationDemo]);

  useEffect(() => {
    if (!analyticsConsent || catalogLoading || tab !== "market" || route !== null) {
      if (tab !== "market" || route !== null) marketExposureKeyRef.current="";
      return;
    }
    const quantity=Math.min(50,catalogProducts.filter(product=>product.canProduce).length);
    if (!quantity) return;
    const exposureKey=`${activeDataScope || "pending"}:${quantity}`;
    if (marketExposureKeyRef.current===exposureKey) return;
    marketExposureKeyRef.current=exposureKey;
    recordConversionEvent({
      name:"template_impression",
      route_group:"market",
      source_group:"catalog",
      quantity,
    });
  }, [activeDataScope, analyticsConsent, catalogLoading, catalogProducts, route, tab]);

  useAccountDataSync({
    authReady,
    catalogLoading,
    catalogProducts,
    cloudModeEnabled,
    demoOrders: ORDERS,
    hasCloudIdentity,
    identityKey: authSession?.user.id ?? null,
    presentationDemo,
    setAddresses,
    setCartLines,
    setCreatedProducts,
    setOrders,
    setSavedIds,
    showNotice,
  });

  const currentUser = authSession?.user;
  const isDemoIdentity = presentationDemo || !cloudModeEnabled;
  const profileIdentity: ProfileIdentity = {
    displayName: String(
      currentUser?.user_metadata?.display_name
      ?? currentUser?.user_metadata?.full_name
      ?? currentUser?.email?.split("@")[0]
      ?? (presentationDemo || !cloudModeEnabled ? "演示用户" : "用户"),
    ),
    email: currentUser?.email,
    avatarUrl: String(
      currentUser?.user_metadata?.avatar_url
      ?? "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&h=120&fit=crop&auto=format",
    ),
    isDemo: isDemoIdentity,
    role: resolveAccountRole({
      demo: isDemoIdentity,
      appMetadata: currentUser?.app_metadata,
      hasActiveStore: merchantStore?.status === "active",
      storeStatus: storeIdentityStatus,
    }),
  };

  const handleSignOut = async () => {
    await signOutCurrentAccount();
    activateAuthSession(null);
    showNotice("已退出登录");
  };

  const goTab = (t: MainTab) => {
    if (t === "profile") setProfileInitialSection(0);
    navigateTab(t);
    setCreateTemplateIsExplicit(false);
    if (t !== "create") setCreateTemplate(null);
  };
  const goProfileOrders = () => {
    setProfileInitialSection(1);
    navigateTab("profile");
  };
  const goProfileWorks = () => {
    setProfileInitialSection(0);
    navigateTab("profile");
  };
  const goCustomize = (item: ProductItem) => {
    recordConversionEvent({
      name:"creation_started",
      route_group:clientRouteGroup(),
      source_group:currentConversionSource(),
    });
    setCreateTemplate(item);
    setCreateTemplateIsExplicit(true);
    navigateTab("create");
  };
  const goCheckout = (items: ProductItem[], source?: string) => {
    recordConversionEvent({
      name:"checkout_started",
      route_group:clientRouteGroup(),
      source_group:"checkout",
    });
    pushRoute({ view: "checkout", data: { items, source } });
  };
  const changeMerchantWorkbenchSection = (section: MerchantWorkbenchSection) => {
    replaceRoute({ view:"merchantWorkbench", data:{ section } });
  };
  const changePlatformAdminSection = (section: PlatformAdminSection) => {
    replaceRoute({ view:"platformAdmin", data:{ section } });
  };
  const openProductDetail = useCallback((item: ProductItem) => {
    pushRoute({ view: "productDetail", data: item });
  }, [pushRoute]);
  const {
    addToCart: addToCartAction,
    removeFromCart,
    toggleSave,
    updateCartQuantity,
  } = useFavoriteCartActions({
    cartLines,
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    onProductDetail: openProductDetail,
    savedIds,
    setCartLines,
    setSavedIds,
    showNotice,
  });
  const addToCart = useCallback(async (item:ProductItem) => {
    const added=await addToCartAction(item);
    if (added) {
      recordConversionEvent({
        name:"cart_item_added",
        route_group:clientRouteGroup(),
        source_group:currentConversionSource(),
      });
    }
  },[addToCartAction]);
  const openCompletedCreation = useCallback((payload: CreatedProductPayload) => {
    pushRoute({ view: "createdProduct", data: payload });
  }, [pushRoute]);
  const {
    completeCreation,
    createCheckoutAddress,
    deleteCheckoutAddress,
    updateCheckoutAddress,
  } = useAccountCompletionActions({
    onCreationCompleted: openCompletedCreation,
    presentationDemo,
    setAddresses,
    setCreatedProducts,
    showNotice,
  });
  const openCompletedOrder = useCallback((order: DisplayOrder) => {
    replaceRoute({ view: "orderDetail", data: order });
  }, [replaceRoute]);
  const { completeCheckout } = useCheckoutSubmission({
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    onOrderCompleted: openCompletedOrder,
    setCartLines,
    setOrders,
    showNotice,
  });
  const cartItems = cartLines
    .map(line => {
      const product = catalogProducts.find(item => item.id === line.productId);
      const variant = product?.variants?.find(item => item.id === line.variantId);
      const selected = product && variant ? withSelectedVariant(product, variant) : product;
      const cartIssue: ProductItem["cartIssue"] = line.variantId && !variant
        ? "variant_unavailable"
        : variant && line.quantity > variant.stock ? "stock_shortage" : undefined;
      return selected ? { ...selected, cartLineId:line.key, remoteCartId:line.remoteCartId, quantity:line.quantity, cartIssue } : undefined;
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <AppAccessBoundary
      authReady={authReady}
      authSecurityReadyForUserId={authSecurityReadyForUserId}
      authSession={authSession}
      cloudModeEnabled={cloudModeEnabled}
      passwordRecovery={passwordRecovery}
      presentationDemo={presentationDemo}
      authInterruptionMessage={authInterruptionMessage}
      onSession={activateAuthSession}
      onPasswordRecoveryCompleted={completePasswordRecovery}
      onSecurityReady={completeAuthSecurity}
    >
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className={`app-soft-ui-shell h-screen w-full bg-background flex flex-col overflow-hidden relative ${route?.view === "merchantWorkbench" || route?.view === "platformAdmin" ? "max-w-[1180px]" : "max-w-[414px]"}`}
          style={{fontFamily:"'Inter','Plus Jakarta Sans',system-ui,sans-serif"}}>

        {notice && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-slate-950/88 px-4 py-2.5 text-[12px] font-extrabold text-white shadow-[0_14px_32px_rgba(15,23,42,0.24)] backdrop-blur-xl">
            <CheckCircle2 size={15} className="text-teal-300" />
            {notice}
          </div>
        )}

        {/* sub-views render over main content, full screen */}
        <ResourceRouteBoundary
          route={route}
          replaceRoute={replaceRoute}
          catalogProducts={catalogProducts}
          catalogLoading={catalogLoading}
          catalogUnavailable={catalogUnavailable}
          onRefreshCatalog={loadCatalog}
          privateReadsEnabled={authReady && (!cloudModeEnabled || hasCloudIdentity)}
          identityScope={activeDataScope}
          onBackProduct={popRoute}
          onBackOrder={goProfileOrders}
          onBackCreation={goProfileWorks}
        />
        <DetailRouteLayer
          route={route}
          catalogProducts={catalogProducts}
          addresses={addresses}
          savedIds={savedIds}
          cartIds={cartIds}
          onBack={popRoute}
          onProfileOrders={goProfileOrders}
          onPushRoute={pushRoute}
          onNavigateTab={goTab}
          onCustomize={goCustomize}
          onCheckout={goCheckout}
          onAddToCart={addToCart}
          onToggleSave={toggleSave}
          onShowNotice={showNotice}
          onCompleteCheckout={completeCheckout}
          onCreateAddress={createCheckoutAddress}
          onDeleteAddress={deleteCheckoutAddress}
          onUpdateAddress={updateCheckoutAddress}
        />
        <MerchantWorkbenchRoute
          route={route}
          store={merchantStore}
          storeStatus={storeIdentityStatus}
          presentationDemo={presentationDemo}
          onBack={popRoute}
          onRefreshCatalog={loadCatalog}
          onRetryStore={refreshMerchantStore}
          onSectionChange={changeMerchantWorkbenchSection}
          onStoreChanged={refreshMerchantStore}
        />
        <PlatformAdminRoute
          route={route}
          canAccess={platformPresentationDemo || authSession?.user.app_metadata?.role === "admin"}
          presentationDemo={presentationDemo}
          onBack={popRoute}
          onRefreshCatalog={loadCatalog}
          onSectionChange={changePlatformAdminSection}
        />

        <MainTabLayer
          visible={route === null}
          tab={tab}
          activeDataScope={activeDataScope}
          catalogProducts={catalogProducts}
          catalogLoading={catalogLoading}
          createTemplate={selectedCreateTemplate}
          restoreCreateDraft={!createTemplateIsExplicit}
          createdProducts={createdProducts}
          orders={orders}
          savedIds={savedIds}
          cartIds={cartIds}
          cartItems={cartItems}
          merchantStore={merchantStore}
          canReviewStores={platformPresentationDemo || authSession?.user.app_metadata?.role === "admin"}
          profileIdentity={profileIdentity}
          profileInitialSection={profileInitialSection}
          presentationDemo={presentationDemo}
          onNavigate={goTab}
          onPushRoute={pushRoute}
          onCustomize={goCustomize}
          onCheckout={goCheckout}
          onCompleteCreation={completeCreation}
          onAddToCart={addToCart}
          onRemoveFromCart={removeFromCart}
          onQuantityChange={updateCartQuantity}
          onToggleSave={toggleSave}
          onRefreshCatalog={loadCatalog}
          onSignOut={handleSignOut}
        />
        </div>
      </div>
    </AppAccessBoundary>
  );
}
