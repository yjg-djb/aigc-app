import { AppModal as Modal } from "../../shared/ui/AppModal";
import { SheetSurface } from "../../shared/ui/AppModal";
import { useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { demoCatalog, type DemoCatalogProduct, type DemoProductId } from "../../shared/catalog/demoCatalog";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { SectionHeading } from "../../shared/ui/Primitives";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { ProductDetailActions, ProductDetailHeaderActions } from "./ProductDetailActions";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { commerceProductStyles } from "./CommerceProductStyles";
import { ConnectedCartScreen } from "./ConnectedCartScreen.tsx";
import { ConnectedCheckoutScreen } from "./ConnectedCheckoutScreen.tsx";
import { OrderDetailScreen } from "./OrderDetailScreen";
import { formatMoney } from "../../shared/commerce/money.ts";

type Props = {
  cartItemIds: readonly string[];
  savedProductIds: readonly string[];
  selectedCartItemIds?: readonly string[];
  selectedOrderId: string;
  selectedProductId: DemoProductId;
  route: ConsumerRoute;
  onAddToCart: (id: string) => void;
  onAfterSales: () => void;
  onContactOrder?: (orderId: string) => void;
  onBack: () => void;
  onCheckout: (ids: readonly string[], quantities?: Record<string, number>) => void;
  onPush: (route: ConsumerRoute) => void;
  onToggleSave: (id: string) => void;
  onNavigate: (entry: ProductEntryKey) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenProduct?: (productId: string) => void;
};

export function CommerceFlowScreen({ cartItemIds, savedProductIds, selectedCartItemIds, selectedOrderId, selectedProductId, route, onAddToCart, onAfterSales, onContactOrder, onBack, onCheckout, onPush, onToggleSave, onNavigate, onOpenOrder, onOpenProduct }: Props) {
  const [specVisible, setSpecVisible] = useState(false);
  const selectedProduct = demoCatalog[selectedProductId];

  if (route === "product-detail") {
    return (
      <ProductDetail
        product={selectedProduct}
        inCart={cartItemIds.includes(selectedProduct.id)}
        onAddCart={() => onAddToCart(selectedProduct.id)}
        onBack={onBack}
        onBuy={() => setSpecVisible(true)}
        onCustomize={() => onNavigate("create")}
        onOpenCart={() => onPush("cart")}
        onOpenStore={() => onPush("store-detail")}
        onToggleSave={() => onToggleSave(selectedProduct.id)}
        saved={savedProductIds.includes(selectedProduct.id)}
        specVisible={specVisible}
        setSpecVisible={setSpecVisible}
        onCheckout={() => { setSpecVisible(false); onCheckout([selectedProduct.id]); }}
      />
    );
  }

  if (route === "cart") {
    return <ConnectedCartScreen onBack={onBack} onCheckout={() => onPush("checkout")} onMarket={() => onNavigate("market")} onOpenProduct={onOpenProduct} />;
  }

  if (route === "checkout") {
    return <ConnectedCheckoutScreen selectedItemIds={selectedCartItemIds} onBack={onBack} onMarket={() => onNavigate("market")} onOpenAddresses={() => onPush("address-center")} onOpenOrder={onOpenOrder} />;
  }

  return <OrderDetailScreen orderId={selectedOrderId} onAfterSales={onAfterSales} onContact={onContactOrder ? () => onContactOrder(selectedOrderId) : undefined} onBack={onBack} />;
}

function ProductDetail({ product, saved, inCart, specVisible, setSpecVisible, onBack, onToggleSave, onCustomize, onAddCart, onOpenStore, onBuy, onCheckout }: {
  product: DemoCatalogProduct;
  saved: boolean;
  inCart: boolean;
  specVisible: boolean;
  setSpecVisible: (value: boolean) => void;
  onBack: () => void;
  onToggleSave: () => void;
  onCustomize: () => void;
  onAddCart: () => void;
  onOpenCart: () => void;
  onOpenStore: () => void;
  onBuy: () => void;
  onCheckout: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [scene, setScene] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [notice, setNotice] = useState("");
  const productVariants = useMemo(() => [
    { id: "base", name: product.variant, details: "标准材质 / 标准版型", price: product.price, stock: 18, sku: `IDO-${product.id.toUpperCase()}-BASE` },
    { id: "alternate", name: `限定配色 · ${product.variant.split(" · ").at(-1) ?? "标准"}`, details: "限定配色 / 修身版型", price: product.price + 100, stock: 7, sku: `IDO-${product.id.toUpperCase()}-ALT` },
    { id: "unavailable", name: `宽松版 · ${product.variant.split(" · ").at(-1) ?? "标准"}`, details: "标准材质 / 宽松版型", price: product.price, stock: 0, sku: `IDO-${product.id.toUpperCase()}-LOOSE` },
  ], [product]);
  const [selectedVariantId, setSelectedVariantId] = useState("base");
  const selectedVariant = productVariants.find((item) => item.id === selectedVariantId) ?? productVariants[0]!;
  const productSceneImages = [product.image, demoCatalog.polar.image, demoCatalog.shell.image] as const;
  const scenes = ["主视觉", "侧面", "细节"] as const;
  return (
    <View style={styles.flexScreen}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.productContent}>
        <View style={styles.productHero}>
          <Image source={productSceneImages[scene]} resizeMode="cover" style={styles.absoluteImage} />
          <View style={styles.heroShade} />
          <View style={styles.templatePill}><Text style={styles.templatePillText}>AI 创作模板</Text></View>
          <View style={styles.sceneTabs}>
            {scenes.map((item, index) => (
              <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: scene === index }} onPress={() => setScene(index)} style={[styles.sceneTab, scene === index && styles.sceneTabActive]}>
                <Text style={[styles.sceneTabText, scene === index && styles.sceneTabTextActive]}>{item}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.productSummary}>
          <View style={styles.productSummaryRow}>
            <View style={styles.productIdentity}>
              <Text style={styles.productEyebrow}>可定制商品 · {product.variant}</Text>
              <Text style={styles.productTitle}>{product.title}</Text>
              <Text style={styles.rating}>★★★★★ 4.9  ·  128 评价  ·  234 次创作</Text>
            </View>
            <View><Text style={styles.productPrice}>{formatMoney(selectedVariant.price)}</Text><Text style={styles.priceMeta}>当前规格</Text></View>
          </View>
          <View style={styles.tagRow}><Tag label="AI 可定制" /><Tag label="雪山系列" /><Tag dark label="可生产实体" /></View>
        </View>

        <View style={styles.productSections}>
          <View style={styles.introCard}>
            <Text style={styles.introEyebrow}>从同款模板开始</Text>
            <Text style={styles.introTitle}>保留版型，重新写入你的故事</Text>
            <Text style={styles.introBody}>调整配色、图案与个人标识，AI 会在现有雪服结构上生成专属方案。</Text>
            <Pressable accessibilityRole="button" onPress={onCustomize} style={styles.primaryInline}><Text style={styles.primaryInlineText}>开始创作</Text></Pressable>
          </View>

          <View style={styles.infoCard}>
            <View style={styles.variantHeader}><View><Text style={styles.infoTitle}>选择商品规格</Text><Text style={styles.variantHint}>价格与库存会随规格更新</Text></View><View style={styles.stockPill}><Text style={styles.stockPillText}>库存 {selectedVariant.stock}</Text></View></View>
            <View style={styles.variantGrid}>
              {productVariants.map((variant) => {
                const active = variant.id === selectedVariantId;
                return <Pressable key={variant.id} accessibilityRole="button" accessibilityState={{ disabled: variant.stock <= 0, selected: active }} disabled={variant.stock <= 0} onPress={() => setSelectedVariantId(variant.id)} style={[styles.variantCard, active && styles.variantCardActive, variant.stock <= 0 && styles.variantCardDisabled]}><View style={styles.variantTop}><Text style={styles.variantName}>{variant.name}</Text><Text style={styles.variantPrice}>{formatMoney(variant.price)}</Text></View><Text numberOfLines={1} style={styles.variantDetails}>{variant.details}</Text><Text style={styles.variantStock}>{variant.stock > 0 ? `剩余 ${variant.stock} 件` : "暂时缺货"}</Text></Pressable>;
              })}
            </View>
            <Text style={styles.skuText}>SKU：{selectedVariant.sku}</Text>
          </View>

          <View style={styles.creatorCard}>
            <Image source={require("../../../assets/model-male-east-asian.webp")} style={styles.creatorAvatar} />
            <View style={styles.creatorCopy}><Text style={styles.creatorName}>Z.D.Y LAB 店铺</Text><Text style={styles.creatorMeta}>认证店铺 · 234 次创作</Text></View>
            <Pressable accessibilityRole="button" onPress={() => setFollowed((value) => !value)} style={[styles.followButton, followed && styles.followButtonActive]}><Text style={[styles.followText, followed && styles.followTextActive]}>{followed ? "已关注" : "关注"}</Text></Pressable>
          </View>

          <InfoCard title="设计故事" body="真实运动员完成雪场与高速切割。白黑雪场造型和熔岩红造型关联同一套可继续创作的滑雪装备。" />
          <View style={styles.infoCard}>
            <SectionHeading title="制作与服务" action="安心定制" />
            {([['制作周期', '10–18 个工作日'], ['配送', '顺丰包邮'], ['品质保障', '出厂前 AI 与人工双检'], ['材质', '三层防水机能尼龙']] as const).map(([label, value]) => <Meta key={label} label={label} value={value} />)}
          </View>
          <View style={styles.infoCard}>
            <SectionHeading title="用户评价" action="4.9" />
            <Text style={styles.reviewName}>山野同行者  ★★★★★</Text>
            <Text style={styles.reviewBody}>版型和图片一致，红黑配色在雪场很醒目，定制标识的细节也很克制。</Text>
            <Text style={styles.reviewDate}>2026-06-18</Text>
          </View>
        </View>
      </ScrollView>

      <ProductDetailHeaderActions onBack={onBack} onShare={() => setShareVisible(true)} onFavorite={onToggleSave} saved={saved} />
      <ProductDetailActions onStore={onOpenStore} onSupport={() => setNotice(copy.supportUnavailable)} onCart={() => setSpecVisible(true)} onCustomize={onCustomize} onBuy={onBuy} />

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setSpecVisible(false)} transparent visible={specVisible}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭规格" accessibilityRole="button" onPress={() => setSpecVisible(false)} style={styles.scrim} />
          <SheetSurface accessibilityViewIsModal style={[styles.specSheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.specHeader}><Image source={product.image} style={styles.specImage} /><View style={styles.specCopy}><Text style={styles.specTitle}>{product.title}</Text><Text style={styles.specMeta}>{selectedVariant.name} · 预计 10–18 个工作日</Text></View><CircleButton label="关闭" onPress={() => setSpecVisible(false)}><AppIcon color={colors.ink} name="close" /></CircleButton></View>
            <View style={styles.costCard}>{([["商品金额", formatMoney(selectedVariant.price)], ["购买方式", "购买模板成品"], ["顺丰配送", "已包含"]] as const).map(([label, value]) => <Meta key={label} label={label} value={value} />)}</View>
            <Pressable accessibilityHint="此商品为演示内容，前往市场选择可购买的商品" accessibilityRole="button" onPress={onCheckout} style={styles.sheetPrimary}><Text style={styles.sheetPrimaryText}>去市场</Text></Pressable>
          </SheetSurface>
        </View>
      </Modal>
      <ShareSheet onClose={() => setShareVisible(false)} title={product.title} visible={shareVisible} />
      <ConsumerSheet title={copy.unavailableTitle} visible={Boolean(notice)} onClose={() => setNotice("")}><Text style={styles.infoBody}>{notice}</Text></ConsumerSheet>
    </View>
  );
}

function CircleButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) { return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={touchTargets.compactIconHitSlop} onPress={onPress} style={({ pressed }) => [styles.circleButton, pressed && styles.pressed]}>{typeof children === "string" ? <Text style={styles.circleButtonText}>{children}</Text> : children}</Pressable>; }
function Tag({ label, dark = false }: { label: string; dark?: boolean }) { return <View style={[styles.tag, dark && styles.tagDark]}><Text style={[styles.tagText, dark && styles.tagTextDark]}>{label}</Text></View>; }
function Meta({ label, value }: { label: string; value: string }) { return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>; }
function InfoCard({ title, body }: { title: string; body: string }) { return <View style={styles.infoCard}><Text style={styles.infoTitle}>{title}</Text><Text style={styles.infoBody}>{body}</Text></View>; }

const styles = {
  ...commerceProductStyles,
  ...StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  specSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 28 },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center" },
  specHeader: { minHeight: 82, flexDirection: "row", alignItems: "center", gap: 10 },
  specImage: { width: 56, height: 56, borderRadius: 13 },
  specCopy: { flex: 1, minWidth: 0 },
  specTitle: { ...typography.heading, color: colors.ink },
  specMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  costCard: { borderRadius: 16, backgroundColor: colors.softFill, paddingHorizontal: 13, marginBottom: 16 },
  sheetPrimary: { minHeight: 48, borderRadius: 16, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  sheetPrimaryText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  pressed: { opacity: 0.62 },
  }),
};
