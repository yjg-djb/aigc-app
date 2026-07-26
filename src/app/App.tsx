import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  addCartItem,
  addFavorite,
  createAddress,
  createOrder as createOrderRecord,
  getMerchantStore,
  listAddresses,
  listCart,
  listCreations,
  listFavorites,
  listOrders,
  listProducts,
  onApiAuthRequired,
  removeCartItem,
  removeFavorite,
  saveCreation,
  updateCartItem,
  type ApiAddress,
  type MerchantStore,
} from "./services/api";
import { DiscoverPage } from "./pages/DiscoverPage";
import { CreatePage } from "./pages/CreatePage";
import { DisplayPage } from "./pages/DisplayPage";
import {
  ContentDetailView,
  CreatedProductView,
  CreatorDetailView,
} from "./pages/ContentDetailPages";
import {
  apiProductToItem,
  AsyncPageFallback,
  getMarketMeta,
  ResourceMarketplacePage,
} from "./pages/MarketplacePage";
import { MESSAGES, ProfilePage } from "./pages/ProfilePage";
import type { ProfileIdentity } from "./domain/profile";
import { AuthGate } from "./components/AuthGate";
import { MfaGate } from "./components/MfaGate";
import { PasswordRecoveryGate } from "./components/PasswordRecoveryGate";
import { mergeCloudProductIds } from "./utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "./utils/commerce";
import { useNavigationStack } from "./navigation/useNavigationStack";
import { type AppRoute, type MainTab } from "./navigation/routes";
import { useAsyncLoad } from "./hooks/useAsyncLoad";
import { ACTION_GRADIENT as AG } from "./styles/tokens";
import {
  PRODUCTS,
  productById,
  withSelectedVariant,
  type ProductItem,
} from "./domain/catalog";
import { cartLineKey, type CartLineState } from "./domain/cart";
import {
  isValidCreationPayload,
  requireValidCreationPayload,
  type CreatedProductPayload,
} from "./domain/creation";
import {
  CREATOR_IMGS,
} from "./domain/content";
import {
  readInitialCartLines,
  readInitialCatalog,
  readInitialOrders,
  readValidCreations,
} from "./persistence/appLocalState";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "./persistence/localStorage";
import {
  getCurrentSession,
  isSupabaseConfigured,
  onAuthStateChange,
  signOut as signOutSupabase,
  type AuthSession,
} from "./services/supabase";
import {
  Home, Wand2, Box, ShoppingBag, User,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { isPresentationDemoMode } from "./utils/runtimeMode";
import {
  resolveAccountRole,
  type StoreIdentityStatus,
} from "./domain/authSecurity";

const CheckoutPage = lazy(() => import("./components/CheckoutPage").then(module => ({ default:module.CheckoutPage })));
const OrderDetailPage = lazy(() => import("./components/OrderDetailPage").then(module => ({ default:module.OrderDetailPage })));
const ProductDetailPage = lazy(() => import("./components/ProductDetailPage").then(module => ({ default:module.ProductDetailPage })));

const ORDERS: DisplayOrder[] = [
  { id:"#2026-0342", title:"猫爪银戒 · 12号", status:"制作中", step:3, date:"2026-07-05", delivery:"预计 2026-07-19 到达", price:"¥680", material:"925银", size:"12号", tracking:"SF1234567890", itemIds:[1], img:"https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0287", title:"星月项链 · 45cm", status:"已发货", step:5, date:"2026-06-28", delivery:"预计 2026-07-13 到达", price:"¥1,280", material:"18K金", size:"45cm", tracking:"SF0987654321", itemIds:[2], img:"https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=200&h=200&fit=crop&auto=format" },
  { id:"#2026-0201", title:"极简耳饰套装", status:"已完成", step:6, date:"2026-06-16", delivery:"2026-06-29 已签收", price:"¥560", material:"925银", size:"1.2cm", tracking:"SF1122334455", itemIds:[4], img:"https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=200&h=200&fit=crop&auto=format" },
];

// ── Order Detail ──────────────────────────────────────────────────────────────
function BottomNav({ active, onNavigate, cartCount }: { active: MainTab; onNavigate: (t: MainTab) => void; cartCount: number }) {
  const unreadCount = MESSAGES.filter(message => message.unread).length;
  const tabs: { id: MainTab; label: string; Icon: typeof Home }[] = [
    { id:"discover", label:"首页", Icon:Home },
    { id:"create",   label:"创作", Icon:Wand2 },
    { id:"studio",   label:"展示", Icon:Box },
    { id:"market",   label:"市场", Icon:ShoppingBag },
    { id:"profile",  label:"我的", Icon:User },
  ];
  return (
    <div className="soft-bottom-nav flex-shrink-0 bg-card/95 backdrop-blur-2xl border-t border-border">
      <div className="flex py-2 px-1 pb-3">
        {tabs.map(({ id, label, Icon }) => {
          const isA = active===id;
          return (
            <button key={id} onClick={() => onNavigate(id)} aria-label={label} aria-current={isA ? "page" : undefined}
              className="flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 py-1 transition-all active:scale-95">
              <div className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${isA?"scale-105":""}`}
                style={isA?{background:AG}:{}}>
                <Icon size={16} strokeWidth={isA?2.2:1.7} className={isA?"text-white":"text-muted-foreground"} />
                {id === "market" && cartCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-500 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {cartCount > 99 ? "99+" : cartCount}
                  </span>
                )}
                {id === "profile" && unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-950 px-1 text-[8px] font-extrabold text-white ring-2 ring-[#EEF4F8]">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </div>
              <span className={`text-[10px] font-bold ${isA?"text-blue-600":"text-muted-foreground"}`}>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const presentationDemo = isPresentationDemoMode();
  const cloudModeEnabled = isSupabaseConfigured;
  const initialDataScope: StorageScope | null = presentationDemo
    ? "demo"
    : cloudModeEnabled ? null : "local";
  const catalogStorageScope: StorageScope = presentationDemo
    ? "demo"
    : cloudModeEnabled ? "cloud" : "local";
  const initialStateOptions = initialDataScope ? {
    scope: initialDataScope,
    includeDemoSeed: true,
    allowLegacyFallback: true,
  } : null;
  const [tab, setTab] = useState<MainTab>("discover");
  const {
    route,
    push: pushRoute,
    replace: replaceRoute,
    pop: popRoute,
    clear: clearRoute,
  } = useNavigationStack<AppRoute>();
  const [createTemplate, setCreateTemplate] = useState<ProductItem | null>(productById(53));
  const [createTemplateIsExplicit, setCreateTemplateIsExplicit] = useState(false);
  const [profileInitialSection, setProfileInitialSection] = useState(0);
  const [activeDataScope, setActiveDataScope] = useState<StorageScope | null>(initialDataScope);
  const [savedIds, setSavedIds] = useState<Set<number>>(() => new Set(
    initialStateOptions
      ? readScopedStored<number[]>(
          STORAGE_KEYS.savedProductIds,
          initialStateOptions.scope,
          [1, 4, 6],
          { allowLegacyFallback: true },
        )
      : [],
  ));
  const [cartLines, setCartLines] = useState<CartLineState[]>(() => (
    initialStateOptions ? readInitialCartLines(initialStateOptions) : []
  ));
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>(() => (
    initialStateOptions ? readValidCreations(initialStateOptions) : []
  ));
  const [orders, setOrders] = useState<DisplayOrder[]>(() => (
    initialStateOptions ? readInitialOrders(ORDERS, initialStateOptions) : []
  ));
  const [addresses, setAddresses] = useState<ApiAddress[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authInterruptionMessage, setAuthInterruptionMessage] = useState<string | null>(null);
  const authSessionUserId = authSession?.user.id ?? null;
  const [authReady, setAuthReady] = useState(presentationDemo || !cloudModeEnabled);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [authSecurityReadyForUserId, setAuthSecurityReadyForUserId] = useState<string | null>(null);
  const [merchantStore, setMerchantStore] = useState<MerchantStore | null>(null);
  const [storeIdentityStatus, setStoreIdentityStatus] = useState<StoreIdentityStatus>("loading");
  const [catalogProducts, setCatalogProducts] = useState<ProductItem[]>(() => (
    readInitialCatalog(
      presentationDemo || !cloudModeEnabled ? PRODUCTS : [],
      {
        scope: catalogStorageScope,
        includeDemoSeed: presentationDemo || !cloudModeEnabled,
        allowLegacyFallback: presentationDemo || !cloudModeEnabled,
      },
    )
  ));
  const [catalogLoading, setCatalogLoading] = useState(true);
  const selectedCreateTemplate = createTemplate
    ? catalogProducts.find(product => product.id === createTemplate.id) ?? createTemplate
    : null;
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeIdentityId = useRef<string | null>(null);
  const hasCloudIdentity = Boolean(
    authSession && authSecurityReadyForUserId === authSession.user.id,
  ) || presentationDemo;
  const cartIds = [...new Set(cartLines.map(line => line.productId))];

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  }, []);

  useEffect(() => {
    if (!activeDataScope) return;
    writeScopedStored(STORAGE_KEYS.savedProductIds, activeDataScope, [...savedIds]);
  }, [activeDataScope, savedIds]);
  useEffect(() => {
    if (!activeDataScope) return;
    writeScopedStored(STORAGE_KEYS.cartLines, activeDataScope, cartLines);
  }, [activeDataScope, cartLines]);
  useEffect(() => {
    if (!activeDataScope) return;
    writeScopedStored(STORAGE_KEYS.creations, activeDataScope, createdProducts);
  }, [activeDataScope, createdProducts]);
  useEffect(() => {
    if (!activeDataScope) return;
    writeScopedStored(STORAGE_KEYS.orders, activeDataScope, orders);
  }, [activeDataScope, orders]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const activateAuthSession = useCallback((session: AuthSession | null) => {
    const nextIdentityId = session?.user.id ?? null;
    setAuthSession(session);
    setAuthReady(true);
    if (nextIdentityId) setAuthInterruptionMessage(null);
    if (activeIdentityId.current === nextIdentityId) return;

    activeIdentityId.current = nextIdentityId;
    setAuthSecurityReadyForUserId(null);
    if (!nextIdentityId) setPasswordRecovery(false);
    setAddresses([]);
    setMerchantStore(null);
    setStoreIdentityStatus("loading");
    clearRoute();
    setTab("discover");
    setProfileInitialSection(0);

    if (!nextIdentityId) {
      setActiveDataScope(null);
      setSavedIds(new Set());
      setCartLines([]);
      setCreatedProducts([]);
      setOrders([]);
      return;
    }

    const nextScope: StorageScope = `user:${nextIdentityId}`;
    const nextStateOptions = { scope: nextScope };
    setActiveDataScope(nextScope);
    setSavedIds(new Set(readScopedStored<number[]>(
      STORAGE_KEYS.savedProductIds,
      nextScope,
      [],
    )));
    setCartLines(readInitialCartLines(nextStateOptions));
    setCreatedProducts(readValidCreations(nextStateOptions));
    setOrders(readInitialOrders([], nextStateOptions));
  }, [clearRoute]);
  const completeAuthSecurity = useCallback(() => {
    if (authSessionUserId) setAuthSecurityReadyForUserId(authSessionUserId);
  }, [authSessionUserId]);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;

    let active = true;
    getCurrentSession()
      .then(session => {
        if (active) activateAuthSession(session);
      })
      .catch(() => {
        if (active) activateAuthSession(null);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    const unsubscribe = onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecovery(true);
        setAuthSecurityReadyForUserId(null);
      }
      activateAuthSession(session);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activateAuthSession, cloudModeEnabled, presentationDemo]);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;
    let recoveryInProgress = false;
    return onApiAuthRequired(() => {
      if (recoveryInProgress) return;
      recoveryInProgress = true;
      setAuthInterruptionMessage("登录状态已失效。为保护账号，请重新登录后继续。");
      void signOutSupabase()
        .catch(() => undefined)
        .finally(() => {
          activateAuthSession(null);
          recoveryInProgress = false;
        });
    });
  }, [activateAuthSession, cloudModeEnabled, presentationDemo]);

  useEffect(() => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    let active = true;
    listCreations<CreatedProductPayload>()
      .then(remoteItems => {
        if (!active) return;
        const validRemoteItems = remoteItems.filter(isValidCreationPayload);
        if (presentationDemo) {
          if (!validRemoteItems.length) return;
          setCreatedProducts(localItems => [
            ...validRemoteItems,
            ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id)),
          ]);
          return;
        }
        setCreatedProducts(validRemoteItems);
      })
      .catch(() => {
        if (active && !presentationDemo) {
          showNotice("云端作品暂时无法同步，已保留本账号最近数据");
        }
      });
    return () => { active = false; };
  }, [
    authReady,
    authSession?.user.id,
    cloudModeEnabled,
    hasCloudIdentity,
    presentationDemo,
    showNotice,
  ]);

  const refreshMerchantStore = useCallback(async () => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) {
      setMerchantStore(null);
      setStoreIdentityStatus("loading");
      return;
    }
    setStoreIdentityStatus("loading");
    try {
      setMerchantStore(await getMerchantStore());
      setStoreIdentityStatus("ready");
    } catch {
      setMerchantStore(null);
      setStoreIdentityStatus("unavailable");
    }
  }, [authReady, cloudModeEnabled, hasCloudIdentity]);

  useAsyncLoad(refreshMerchantStore, true, authSession?.user.id);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const remoteProducts = (await listProducts()).map(apiProductToItem);
      setCatalogProducts(remoteProducts);
      writeScopedStored(STORAGE_KEYS.marketCatalog, catalogStorageScope, remoteProducts);
    } catch {
      const fallbackProducts = presentationDemo || !cloudModeEnabled
        ? readInitialCatalog(PRODUCTS, {
            scope: catalogStorageScope,
            includeDemoSeed: true,
            allowLegacyFallback: true,
          })
        : readInitialCatalog([], { scope: catalogStorageScope });
      setCatalogProducts(current => current.length ? current : fallbackProducts);
      if (cloudModeEnabled && !presentationDemo) {
        showNotice("商品目录加载失败，未使用演示商品替代");
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [catalogStorageScope, cloudModeEnabled, presentationDemo, showNotice]);

  useAsyncLoad(
    loadCatalog,
    authReady && (!cloudModeEnabled || hasCloudIdentity),
    authSession?.user.id,
  );

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listFavorites(), listCart()])
      .then(([favorites, cart]) => {
        if (!active) return;
        const cloudFavoriteIds = mergeCloudProductIds(
          [],
          favorites.map(item => item.product_id),
          catalogProducts,
        );
        setSavedIds(current => new Set(presentationDemo
          ? [...new Set([...cloudFavoriteIds, ...current])]
          : cloudFavoriteIds));
        const cloudLines = cart.flatMap<CartLineState>(cartItem => {
          const product = catalogProducts.find(item => item.remoteId === cartItem.product_id);
          if (!product) return [];
          const variantId = cartItem.variant_id || undefined;
          return [{
            key: cartLineKey(product.id, variantId),
            productId: product.id,
            variantId,
            quantity: Math.max(1, Math.min(Number(cartItem.quantity) || 1, 99)),
            remoteCartId: cartItem.id,
          }];
        });
        setCartLines(current => {
          if (!presentationDemo) return cloudLines;
          const cloudKeys = new Set(cloudLines.map(line => line.key));
          return [...cloudLines, ...current.filter(line => !cloudKeys.has(line.key))];
        });
      })
      .catch(() => {
        if (active) showNotice("云端收藏与购物车暂时无法同步，已保留本机数据");
      });

    return () => { active = false; };
  }, [
    authReady,
    authSession?.user.id,
    catalogLoading,
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    presentationDemo,
    showNotice,
  ]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listAddresses(), listOrders()])
      .then(([remoteAddresses, remoteOrders]) => {
        if (!active) return;
        const cloudOrders = remoteOrders.map(order => apiOrderToDisplayOrder(order, catalogProducts));
        setAddresses(remoteAddresses);
        setOrders(presentationDemo
          ? [
              ...cloudOrders,
              ...ORDERS.filter(demoOrder => !cloudOrders.some(order => order.id === demoOrder.id)),
            ]
          : cloudOrders);
      })
      .catch(() => {
        if (active) showNotice("云端地址与订单暂时无法同步，已保留本机订单");
      });

    return () => { active = false; };
  }, [
    authReady,
    authSession?.user.id,
    catalogLoading,
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    presentationDemo,
    showNotice,
  ]);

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
    try {
      await signOutSupabase();
      activateAuthSession(null);
      showNotice("已退出登录");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "退出失败，请重试");
    }
  };

  const goTab = (t: MainTab) => {
    if (t === "profile") setProfileInitialSection(0);
    setTab(t);
    clearRoute();
    setCreateTemplateIsExplicit(false);
    if (t !== "create") setCreateTemplate(null);
  };
  const goProfileOrders = () => {
    setProfileInitialSection(1);
    setTab("profile");
    clearRoute();
  };
  const goCustomize = (item: ProductItem) => {
    setCreateTemplate(item);
    setCreateTemplateIsExplicit(true);
    setTab("create");
    clearRoute();
  };
  const goCheckout = (items: ProductItem[], source?: string) => {
    pushRoute({ view: "checkout", data: { items, source } });
  };
  const findProduct = (id: number) => catalogProducts.find(product => product.id === id);
  const toggleSave = async (id: number) => {
    const removing = savedIds.has(id);
    const product = findProduct(id);
    setSavedIds(s => {
      const n = new Set(s);
      if (removing) n.delete(id);
      else n.add(id);
      return n;
    });
    if (!product?.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice(removing ? "已取消收藏（仅保存在本机）" : "已加入收藏（仅保存在本机）");
      return;
    }
    try {
      await (removing ? removeFavorite(product.remoteId) : addFavorite(product.remoteId));
      showNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch {
      setSavedIds(current => {
        const next = new Set(current);
        if (removing) next.add(id);
        else next.delete(id);
        return next;
      });
      showNotice("收藏同步失败，操作已撤销，请稍后重试");
    }
  };
  const addToCart = async (item: ProductItem) => {
    const variant = item.selectedVariant;
    if (item.variants?.length && !variant) {
      showNotice("请先选择颜色、尺码等商品规格");
      pushRoute({ view: "productDetail", data: item });
      return;
    }
    if (variant && variant.stock <= 0) {
      showNotice("当前规格暂时缺货");
      return;
    }
    const key = cartLineKey(item.id, variant?.id);
    if (cartLines.some(line => line.key === key)) {
      showNotice("该规格已在购物车中，可在购物车调整数量");
      return;
    }
    const line: CartLineState = { key, productId:item.id, variantId:variant?.id, quantity:1 };
    setCartLines(lines => [line, ...lines]);
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已加入购物车（仅保存在本机）");
      return;
    }
    try {
      const created = await addCartItem({ productId: item.remoteId, variantId: variant?.id, quantity: 1, customization: variant?.attributes });
      setCartLines(lines => lines.map(current => current.key === key ? { ...current, remoteCartId:created.id } : current));
      showNotice("已加入购物车并同步");
    } catch {
      setCartLines(lines => lines.filter(current => current.key !== key));
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const removeFromCart = async (item: ProductItem) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    setCartLines(lines => lines.filter(line => line.key !== key));
    if (!previous.remoteCartId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已移出购物车（仅保存在本机）");
      return;
    }
    try {
      await removeCartItem(previous.remoteCartId);
      showNotice("已移出购物车并同步");
    } catch {
      setCartLines(lines => lines.some(line => line.key === key) ? lines : [previous, ...lines]);
      showNotice("购物车同步失败，操作已撤销，请稍后重试");
    }
  };
  const updateCartQuantity = async (item: ProductItem, requestedQuantity: number) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    const maxQuantity = Math.min(item.selectedVariant?.stock ?? 99, 99);
    const quantity = Math.max(1, Math.min(requestedQuantity, maxQuantity));
    if (quantity === previous.quantity) return;
    setCartLines(lines => lines.map(line => line.key === key ? { ...line, quantity } : line));
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) return;
    try {
      const updated = previous.remoteCartId
        ? await updateCartItem(previous.remoteCartId, { quantity, customization:item.selectedVariant?.attributes })
        : await addCartItem({ productId:item.remoteId, variantId:item.selectedVariant?.id, quantity, customization:item.selectedVariant?.attributes });
      setCartLines(lines => lines.map(line => line.key === key ? { ...line, remoteCartId:updated.id } : line));
    } catch (caught) {
      setCartLines(lines => lines.map(line => line.key === key ? previous : line));
      showNotice(caught instanceof Error ? caught.message : "数量更新失败，已恢复原数量");
    }
  };
  const completeCreation = async (payload: CreatedProductPayload) => {
    const savedPayload = await saveCreation(payload);
    const completedPayload = requireValidCreationPayload(savedPayload);
    setCreatedProducts(items => [completedPayload, ...items.filter(item => item.item.id !== completedPayload.item.id)]);
    showNotice("作品已保存到我的创作");
    pushRoute({ view: "createdProduct", data: completedPayload });
  };
  const createCheckoutAddress = async (input: Omit<ApiAddress, "id">) => {
    const created = await createAddress(input);
    setAddresses(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default:false } : address),
    ]);
    showNotice("收货地址已保存到账号");
    return created;
  };
  const completeCheckout = async (
    order: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    paymentMethod: "wechat" | "alipay",
  ) => {
    if (items.some(item => item.cartIssue)) {
      showNotice("购物车中有失效规格或库存不足，请先处理");
      return false;
    }
    if (items.some(item => item.variants?.length && !item.selectedVariant)) {
      showNotice("订单中有商品尚未选择规格，请返回商品详情选择");
      return false;
    }
    const remoteItems = items.filter(item => item.remoteId);
    if (cloudModeEnabled) {
      if (!hasCloudIdentity) {
        showNotice("登录状态已失效，请重新登录后提交订单");
        return false;
      }
      if (remoteItems.length !== items.length || remoteItems.length === 0) {
        showNotice("订单中包含尚未上架的演示商品，暂时无法提交");
        return false;
      }
      try {
        const created = await createOrderRecord({
          items: remoteItems.map(item => ({
            product_id: item.remoteId!,
            variant_id: item.selectedVariant?.id,
            quantity: item.quantity ?? 1,
            customization: { material:item.material, size:item.size, variant_name:item.selectedVariant?.name, ...(item.selectedVariant?.attributes || {}) },
          })),
          addressId,
          note: `支付偏好：${paymentMethod === "wechat" ? "微信支付" : "支付宝"}`,
        });
        const syncedOrder = apiOrderToDisplayOrder(created, catalogProducts);
        setOrders(existing => [syncedOrder, ...existing.filter(item => item.id !== syncedOrder.id)]);
        const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
        setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
        showNotice("订单已提交并同步，当前状态为待支付");
        replaceRoute({ view: "orderDetail", data: syncedOrder });
        return true;
      } catch (caught) {
        showNotice(caught instanceof Error ? caught.message : "订单提交失败，请稍后重试");
        return false;
      }
    }

    setOrders(existing => [order, ...existing.filter(item => item.id !== order.id)]);
    const purchasedKeys = new Set(items.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
    setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
    showNotice("已创建本机演示订单");
    replaceRoute({ view: "orderDetail", data: order });
    return true;
  };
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

  if (cloudModeEnabled && !presentationDemo && !authReady) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background shadow-2xl">
          <div className="flex items-center gap-2 text-[13px] font-bold text-slate-500">
            <RefreshCw size={16} className="animate-spin" />
            正在恢复账号
          </div>
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && !authSession) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <AuthGate
            onSession={activateAuthSession}
            interruptionMessage={authInterruptionMessage}
          />
        </div>
      </div>
    );
  }

  if (cloudModeEnabled && !presentationDemo && authSession && passwordRecovery) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <PasswordRecoveryGate onCompleted={() => setPasswordRecovery(false)} />
        </div>
      </div>
    );
  }

  if (
    cloudModeEnabled &&
    !presentationDemo &&
    authSession &&
    authSecurityReadyForUserId !== authSession.user.id
  ) {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
        <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
          <MfaGate
            session={authSession}
            onReady={completeAuthSecurity}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="app-soft-ui min-h-screen flex justify-center items-start">
      <div className="app-soft-ui-shell w-full max-w-[414px] h-screen bg-background flex flex-col overflow-hidden relative"
        style={{fontFamily:"'Inter','Plus Jakarta Sans',system-ui,sans-serif"}}>

        {notice && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-slate-950/88 px-4 py-2.5 text-[12px] font-extrabold text-white shadow-[0_14px_32px_rgba(15,23,42,0.24)] backdrop-blur-xl">
            <CheckCircle2 size={15} className="text-teal-300" />
            {notice}
          </div>
        )}

        {/* sub-views render over main content, full screen */}
        {route?.view === "productDetail" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入商品详情" />}>
            <ProductDetailPage
              key={route.data.id}
              item={route.data}
              customizable={getMarketMeta(route.data).resource === "支持定制"}
              creationCount={Math.max(getMarketMeta(route.data).customCount, route.data.remixes)}
              source={getMarketMeta(route.data).source}
              creatorImage={CREATOR_IMGS[route.data.creator] ?? CREATOR_IMGS["Zhang Wei"]}
              onBack={popRoute}
              onCustomize={item => goCustomize(item as ProductItem)}
              onAddToCart={item => addToCart(item as ProductItem)}
              onCheckout={items => goCheckout(items as ProductItem[], "product")}
              savedIds={savedIds}
              onToggleSave={toggleSave}
            />
          </Suspense>
        )}
        {route?.view === "createdProduct" && (
          <CreatedProductView
            payload={route.data}
            onBack={() => goTab("create")}
            onBuy={item => goCheckout([item], "created")}
            onStudio={() => goTab("studio")}
            onAddToCart={addToCart}
            inCart={cartIds.includes(route.data.item.id)}
          />
        )}
        {route?.view === "contentDetail" && (
          <ContentDetailView
            item={route.data}
            onBack={popRoute}
            onProduct={item => pushRoute({ view: "productDetail", data: item })}
            onCustomize={goCustomize}
            onBuy={item => goCheckout([item], "content")}
          />
        )}
        {route?.view === "creatorDetail" && (
          <CreatorDetailView
            item={route.data}
            onBack={popRoute}
            onProduct={item => pushRoute({ view: "productDetail", data: item })}
            onContent={item => pushRoute({ view: "contentDetail", data: item })}
            onCustomize={goCustomize}
          />
        )}
        {route?.view === "orderDetail" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入订单详情" />}>
            <OrderDetailPage
              order={route.data}
              onBack={goProfileOrders}
              onSupport={() => showNotice("在线客服已接入，请描述你的问题")}
              onShare={() => showNotice("订单分享链接已准备")}
              onBuyAgain={() => {
                const currentOrder = route.data;
                const lineItems = (currentOrder.lines ?? []).flatMap(line => {
                  const product = line.productId ? catalogProducts.find(item => item.id === line.productId) : undefined;
                  if (!product) return [];
                  const variant = line.variantId ? product.variants?.find(item => item.id === line.variantId) : undefined;
                  if (line.variantId && !variant) return [];
                  const selected = variant ? withSelectedVariant(product, variant) : product;
                  return [{ ...selected, quantity:line.quantity }];
                });
                const repeatItems = lineItems.length ? lineItems : (currentOrder.itemIds ?? [])
                  .map(id => catalogProducts.find(product => product.id === id))
                  .filter((item): item is ProductItem => Boolean(item));
                if (repeatItems.length) goCheckout(repeatItems, "reorder");
                else goTab("market");
              }}
            />
          </Suspense>
        )}
        {route?.view === "checkout" && (
          <Suspense fallback={<AsyncPageFallback label="正在载入结算页面" />}>
            <CheckoutPage
              payload={route.data}
              fallbackItem={PRODUCTS[0]}
              addresses={addresses}
              onBack={popRoute}
              onDone={(order, addressId, paymentMethod) => completeCheckout(order, route.data.items, addressId, paymentMethod)}
              onCustomize={item => goCustomize(item as ProductItem)}
              onCreateAddress={createCheckoutAddress}
            />
          </Suspense>
        )}

        {/* Keep the current tab mounted behind detail views so return restores its exact state. */}
        <div className={`${route === null ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
            <div className="flex-1 overflow-hidden relative">
              {tab === "discover" && (
                <DiscoverPage
                  products={catalogProducts}
                  onNavigate={goTab}
                  onDetail={item => pushRoute({ view: "productDetail", data: item })}
                  onCustomize={goCustomize}
                  onCreatorDetail={item => pushRoute({ view: "creatorDetail", data: item })}
                />
              )}
              {tab === "create" && activeDataScope && (
                <CreatePage
                  key={activeDataScope}
                  onComplete={completeCreation}
                  template={selectedCreateTemplate}
                  products={catalogProducts}
                  storageScope={activeDataScope}
                  restoreDraft={!createTemplateIsExplicit}
                />
              )}
              {tab === "studio"  && (
                <DisplayPage
                  createdProducts={createdProducts}
                  cartItems={cartItems}
                  cartIds={cartIds}
                  onNavigate={goTab}
                  onAddToCart={addToCart}
                  onBuy={items => goCheckout(items, "studio")}
                />
              )}
              {tab === "market"  && (
                <ResourceMarketplacePage
                  products={catalogProducts}
                  catalogLoading={catalogLoading}
                  merchantStore={merchantStore}
                  canReviewStores={authSession?.user.app_metadata?.role === "admin"}
                  onStoreChanged={refreshMerchantStore}
                  onRefreshCatalog={loadCatalog}
                  onDetail={item => pushRoute({ view: "productDetail", data: item })}
                  onNavigate={goTab}
                  onCustomize={goCustomize}
                  onCheckout={items => goCheckout(items, "market")}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  cartIds={cartIds}
                  cartItems={cartItems}
                  onAddToCart={addToCart}
                  onRemoveFromCart={removeFromCart}
                  onQuantityChange={updateCartQuantity}
                />
              )}
              {tab === "profile" && (
                <ProfilePage
                  orders={orders}
                  createdProducts={createdProducts}
                  products={catalogProducts}
                  initialSection={profileInitialSection}
                  onOrder={order => pushRoute({ view: "orderDetail", data: order })}
                  onCustomize={goCustomize}
                  onNavigate={goTab}
                  savedIds={savedIds}
                  onToggleSave={toggleSave}
                  identity={profileIdentity}
                  onSignOut={() => void handleSignOut()}
                />
              )}
            </div>
            <BottomNav active={tab} onNavigate={goTab} cartCount={cartItems.reduce((sum, item) => sum + (item.quantity ?? 1), 0)} />
        </div>
      </div>
    </div>
  );
}
