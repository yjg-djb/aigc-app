import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { demoCatalog, type DemoCatalogProduct, type DemoProductId } from "../../shared/catalog/demoCatalog";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { AppIcon } from "../../shared/ui/AppIcon";
import { SectionHeading } from "../../shared/ui/Primitives";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { commerceProductStyles } from "./CommerceProductStyles";
import { ConnectedCartScreen } from "./ConnectedCartScreen.tsx";
import { OrderDetailScreen } from "./OrderDetailScreen";

type Props = {
  cartItemIds: readonly string[];
  checkoutItemIds: readonly DemoProductId[];
  checkoutQuantities: Record<string, number>;
  savedProductIds: readonly string[];
  selectedOrderId: string;
  selectedProductId: DemoProductId;
  route: ConsumerRoute;
  onAddToCart: (id: string) => void;
  onAfterSales: () => void;
  onBack: () => void;
  onCheckout: (ids: readonly string[], quantities?: Record<string, number>) => void;
  onPush: (route: ConsumerRoute) => void;
  onToggleSave: (id: string) => void;
  onNavigate: (entry: ProductEntryKey) => void;
};

export function CommerceFlowScreen({ cartItemIds, checkoutItemIds, checkoutQuantities, savedProductIds, selectedOrderId, selectedProductId, route, onAddToCart, onAfterSales, onBack, onCheckout, onPush, onToggleSave, onNavigate }: Props) {
  const [specVisible, setSpecVisible] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [addressVisible, setAddressVisible] = useState(false);
  const [address, setAddress] = useState({ name: "演示用户", phone: "138 0000 0000", detail: "上海市静安区南京西路 100 号" });
  const [draftAddress, setDraftAddress] = useState(address);
  const [addressError, setAddressError] = useState("");

  const checkoutProducts = useMemo(() => checkoutItemIds.map((id) => demoCatalog[id]), [checkoutItemIds]);
  const checkoutTotal = useMemo(() => checkoutProducts.reduce((sum, item) => sum + item.price * (checkoutQuantities[item.id] ?? 1), 0), [checkoutProducts, checkoutQuantities]);
  const selectedProduct = demoCatalog[selectedProductId];

  useEffect(() => {
    if (route !== "checkout") return;
    setTermsAccepted(false);
  }, [checkoutItemIds, route]);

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
        onToggleSave={() => onToggleSave(selectedProduct.id)}
        saved={savedProductIds.includes(selectedProduct.id)}
        specVisible={specVisible}
        setSpecVisible={setSpecVisible}
        onCheckout={() => { setSpecVisible(false); onCheckout([selectedProduct.id]); }}
      />
    );
  }

  if (route === "cart") {
    return <ConnectedCartScreen onBack={onBack} onMarket={() => onNavigate("market")} />;
  }

  if (route === "checkout") {
    const saveAddress = () => {
      if (!draftAddress.name.trim() || !/^1\d{10}$/.test(draftAddress.phone.replace(/\s/g, "")) || draftAddress.detail.trim().length < 6) {
        setAddressError("请完整填写姓名、11 位手机号和详细地址");
        return;
      }
      setAddress(draftAddress);
      setAddressError("");
      setAddressVisible(false);
    };
    return (
      <CheckoutScreen
        address={address}
        addressError={addressError}
        addressVisible={addressVisible}
        draftAddress={draftAddress}
        onBack={onBack}
        onChangeDraft={setDraftAddress}
        onCloseAddress={() => setAddressVisible(false)}
        onOpenAddress={() => setAddressVisible(true)}
        onSelectAddress={(value) => { setAddress(value); setDraftAddress(value); setAddressVisible(false); }}
        onSaveAddress={saveAddress}
        onSubmit={() => undefined}
        setTermsAccepted={setTermsAccepted}
        termsAccepted={termsAccepted}
        total={checkoutTotal}
        items={checkoutProducts.length ? checkoutProducts : [selectedProduct]}
        quantities={checkoutQuantities}
      />
    );
  }

  return <OrderDetailScreen orderId={selectedOrderId} onAfterSales={onAfterSales} onBack={onBack} />;
}

function ProductDetail({ product, saved, inCart, specVisible, setSpecVisible, onBack, onToggleSave, onCustomize, onAddCart, onOpenCart, onBuy, onCheckout }: {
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
  onBuy: () => void;
  onCheckout: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [scene, setScene] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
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
          <View style={styles.heroActions}>
            <CircleButton label="返回" onPress={onBack}><AppIcon color={colors.ink} name="back" /></CircleButton>
            <View style={styles.heroActionGroup}>
              <CircleButton label={saved ? "取消收藏" : "收藏"} onPress={onToggleSave}><AppIcon color={colors.ink} filled={saved} name="bookmark" /></CircleButton>
              <CircleButton label="分享商品" onPress={() => setShareVisible(true)}><AppIcon color={colors.ink} name="share" /></CircleButton>
            </View>
          </View>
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
            <View><Text style={styles.productPrice}>¥{selectedVariant.price.toLocaleString("zh-CN")}</Text><Text style={styles.priceMeta}>当前规格</Text></View>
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
                return <Pressable key={variant.id} accessibilityRole="button" accessibilityState={{ disabled: variant.stock <= 0, selected: active }} disabled={variant.stock <= 0} onPress={() => setSelectedVariantId(variant.id)} style={[styles.variantCard, active && styles.variantCardActive, variant.stock <= 0 && styles.variantCardDisabled]}><View style={styles.variantTop}><Text style={styles.variantName}>{variant.name}</Text><Text style={styles.variantPrice}>¥{variant.price.toLocaleString("zh-CN")}</Text></View><Text numberOfLines={1} style={styles.variantDetails}>{variant.details}</Text><Text style={styles.variantStock}>{variant.stock > 0 ? `剩余 ${variant.stock} 件` : "暂时缺货"}</Text></Pressable>;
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

      <View style={styles.bottomBar}>
        <Pressable accessibilityRole="button" onPress={onCustomize} style={styles.bottomPrimary}><Text style={styles.bottomPrimaryText}>开始创作</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={inCart ? "查看购物车" : "加入购物车"} onPress={inCart ? onOpenCart : onAddCart} style={styles.bottomIcon}><AppIcon color={colors.ink} name={inCart ? "check" : "cart"} /></Pressable>
        <Pressable accessibilityRole="button" onPress={onBuy} style={styles.bottomSecondary}><Text style={styles.bottomSecondaryText}>购买成品</Text></Pressable>
      </View>

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setSpecVisible(false)} transparent visible={specVisible}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭规格" accessibilityRole="button" onPress={() => setSpecVisible(false)} style={styles.scrim} />
          <View accessibilityViewIsModal style={[styles.specSheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.specHeader}><Image source={product.image} style={styles.specImage} /><View style={styles.specCopy}><Text style={styles.specTitle}>{product.title}</Text><Text style={styles.specMeta}>{selectedVariant.name} · 预计 10–18 个工作日</Text></View><CircleButton label="关闭" onPress={() => setSpecVisible(false)}><AppIcon color={colors.ink} name="close" /></CircleButton></View>
            <View style={styles.costCard}>{([["商品金额", `¥${selectedVariant.price.toLocaleString("zh-CN")}`], ["购买方式", "购买模板成品"], ["顺丰配送", "已包含"]] as const).map(([label, value]) => <Meta key={label} label={label} value={value} />)}</View>
            <Pressable accessibilityRole="button" onPress={onCheckout} style={styles.sheetPrimary}><Text style={styles.sheetPrimaryText}>确认规格，进入结算</Text></Pressable>
          </View>
        </View>
      </Modal>
      <ShareSheet onClose={() => setShareVisible(false)} title={product.title} visible={shareVisible} />
    </View>
  );
}

function CheckoutScreen({ address, addressVisible, addressError, draftAddress, items, quantities, termsAccepted, total, onBack, onOpenAddress, onCloseAddress, onChangeDraft, onSaveAddress, onSelectAddress, setTermsAccepted, onSubmit }: {
  address: { name: string; phone: string; detail: string };
  addressVisible: boolean;
  addressError: string;
  draftAddress: { name: string; phone: string; detail: string };
  items: readonly DemoCatalogProduct[];
  quantities: Record<string, number>;
  termsAccepted: boolean;
  total: number;
  onBack: () => void;
  onOpenAddress: () => void;
  onCloseAddress: () => void;
  onChangeDraft: (value: { name: string; phone: string; detail: string }) => void;
  onSaveAddress: () => void;
  onSelectAddress: (value: { name: string; phone: string; detail: string }) => void;
  setTermsAccepted: (value: boolean) => void;
  onSubmit: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [addingAddress, setAddingAddress] = useState(false);
  const officeAddress = { name: "演示用户", phone: "138 0000 0000", detail: "上海市浦东新区世纪大道 88 号" };
  return (
    <View style={styles.flexScreen}>
      <DetailHeader backLabel="返回购物车" title="确认订单" subtitle="核对收货、商品与支付信息" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.checkoutContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.demoNotice}>本地结算演示 · 不会创建真实订单或发起支付</Text>
        <Pressable accessibilityRole="button" onPress={() => { setAddingAddress(false); onOpenAddress(); }} style={styles.addressCard}>
          <View style={styles.addressPin}><Text style={styles.addressPinText}>⌖</Text></View>
          <View style={styles.addressCopy}><Text style={styles.addressName}>{address.name}  {address.phone}</Text><Text style={styles.addressDetail}>{address.detail}</Text></View>
          <AppIcon color={colors.muted} name="chevron-right" size={18} />
        </Pressable>
        <View style={styles.checkoutSection}>
          <SectionHeading title="商品信息" action={`${items.length} 件`} />
          {items.map((item) => <View key={item.id} style={styles.checkoutProduct}><Image source={item.image} style={styles.checkoutProductImage} /><View style={styles.checkoutProductCopy}><Text numberOfLines={1} style={styles.checkoutProductTitle}>{item.title}</Text><Text style={styles.checkoutProductMeta}>{item.variant} · ×{quantities[item.id] ?? 1}</Text></View><Text style={styles.checkoutProductPrice}>¥{(item.price * (quantities[item.id] ?? 1)).toLocaleString("zh-CN")}</Text></View>)}
        </View>
        <View style={styles.checkoutSection}>
          <SectionHeading title="金额明细" />
          <Meta label="商品金额" value={`¥${total.toLocaleString("zh-CN")}`} /><Meta label="定制服务" value="已包含" /><Meta label="运费" value="包邮" />
          <View accessibilityRole="summary" style={styles.paymentBoundary}><Text style={styles.paymentBoundaryTitle}>支付能力未开放</Text><Text style={styles.paymentBoundaryBody}>本页不会选择或调用支付渠道；订单创建、支付与状态推进均不在当前步骤。</Text></View>
        </View>
      </ScrollView>
      <View style={styles.checkoutFooter}>
        <View style={styles.footerTotal}><Text style={styles.totalLabel}>合计</Text><Text style={styles.totalPrice}>¥{total.toLocaleString("zh-CN")}</Text></View>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: termsAccepted }} onPress={() => setTermsAccepted(!termsAccepted)} style={styles.termsRow}><View style={[styles.termsBox, termsAccepted && styles.termsBoxActive]}>{termsAccepted ? <AppIcon color={colors.inverse} name="check" size={13} /> : null}</View><Text style={styles.termsText}>我已确认定制规格、制作周期与售后说明</Text></Pressable>
        <Pressable accessibilityHint="真实地址、价格预检和幂等订单创建完成后开放" accessibilityRole="button" accessibilityState={{ disabled: true }} disabled onPress={onSubmit} style={[styles.submitButton, styles.submitButtonDisabled]}><Text style={styles.submitButtonText}>真实结算尚未开放</Text></Pressable>
      </View>
      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onCloseAddress} transparent visible={addressVisible}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭地址" accessibilityRole="button" onPress={onCloseAddress} style={styles.scrim} />
          <View accessibilityViewIsModal style={[styles.addressSheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.addressSheetHeader}>
              <Text style={styles.addressSheetTitle}>{addingAddress ? "新增收货地址" : "选择收货地址"}</Text>
              {addingAddress ? <Pressable accessibilityRole="button" onPress={() => setAddingAddress(false)}><Text style={styles.addressBackText}>返回地址列表</Text></Pressable> : null}
            </View>
            <ScrollView contentContainerStyle={styles.addressSheetContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {addingAddress ? (
                <>
                  <TextInput accessibilityLabel="收货人" value={draftAddress.name} onChangeText={(name) => onChangeDraft({ ...draftAddress, name })} placeholder="收货人" placeholderTextColor={colors.quiet} style={styles.addressInput} />
                  <TextInput accessibilityLabel="手机号" keyboardType="phone-pad" value={draftAddress.phone} onChangeText={(phone) => onChangeDraft({ ...draftAddress, phone })} placeholder="手机号" placeholderTextColor={colors.quiet} style={styles.addressInput} />
                  <TextInput accessibilityLabel="省市区及详细地址" multiline value={draftAddress.detail} onChangeText={(detail) => onChangeDraft({ ...draftAddress, detail })} placeholder="省市区及详细地址" placeholderTextColor={colors.quiet} style={[styles.addressInput, styles.addressInputMultiline]} />
                  {addressError ? <Text accessibilityLiveRegion="polite" style={styles.formError}>{addressError}</Text> : null}
                  <Pressable accessibilityRole="button" onPress={onSaveAddress} style={styles.sheetPrimary}><Text style={styles.sheetPrimaryText}>保存并使用</Text></Pressable>
                </>
              ) : (
                <>
                  <Pressable accessibilityRole="button" accessibilityState={{ selected: address.detail !== officeAddress.detail }} onPress={() => onSelectAddress({ name: "演示用户", phone: "138 0000 0000", detail: "上海市静安区南京西路 100 号" })} style={[styles.addressOption, address.detail !== officeAddress.detail && styles.addressOptionActive]}><View style={styles.addressOptionTop}><Text style={styles.addressOptionName}>演示用户  138 0000 0000</Text><Text style={styles.defaultPill}>默认</Text></View><Text style={styles.addressOptionDetail}>上海市静安区南京西路 100 号</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityState={{ selected: address.detail === officeAddress.detail }} onPress={() => onSelectAddress(officeAddress)} style={[styles.addressOption, address.detail === officeAddress.detail && styles.addressOptionActive]}><Text style={styles.addressOptionName}>{officeAddress.name}  {officeAddress.phone}</Text><Text style={styles.addressOptionDetail}>{officeAddress.detail}</Text></Pressable>
                  <Pressable accessibilityRole="button" onPress={() => setAddingAddress(true)} style={styles.addAddressButton}><Text style={styles.addAddressButtonText}>新增收货地址</Text></Pressable>
                </>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  pageContent: { padding: spacing.lg, paddingBottom: 24, gap: 11 },
  cartSummary: { minHeight: 76, borderRadius: 18, backgroundColor: colors.surface, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", ...shadows.card },
  cartSummaryBody: { ...typography.small, color: colors.muted, marginTop: 2 },
  cartSummaryIcon: { fontSize: 19, color: colors.teal },
  selectRow: { minHeight: touchTargets.minimum, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  selectText: { ...typography.small, color: colors.ink, fontWeight: "800" },
  selectMeta: { ...typography.small, color: colors.muted },
  cartCard: { minHeight: 180, borderRadius: 22, backgroundColor: colors.surface, padding: 11, flexDirection: "row", alignItems: "flex-start", ...shadows.card },
  checkDot: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginRight: 8 },
  checkDotText: { color: colors.inverse, fontSize: 10, lineHeight: 12, fontWeight: "900" },
  cartImage: { width: 94, height: 104, borderRadius: 18, backgroundColor: colors.softFill },
  cartType: { position: "absolute", top: 7, left: 7, borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 7, paddingVertical: 3 },
  cartTypeText: { ...typography.utility, color: colors.ink, fontWeight: "900" },
  cartCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  cartTitleRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  cartTitlePress: { flex: 1, minWidth: 0 },
  removeButton: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  removeText: { color: colors.muted, fontSize: 18, lineHeight: 20 },
  cartTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  cartVariant: { ...typography.utility, color: colors.muted, marginTop: 4 },
  cartPriceRow: { marginTop: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cartPrice: { ...typography.heading, color: colors.ink, textAlign: "right" },
  unitPrice: { ...typography.utility, color: colors.muted, textAlign: "right", marginTop: 1 },
  quantity: { borderRadius: 10, backgroundColor: colors.softFill, flexDirection: "row", alignItems: "center" },
  quantityButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  quantityValue: { ...typography.label, color: colors.ink, minWidth: 22, textAlign: "center" },
  cartItemActions: { position: "absolute", left: -104, right: 0, top: 118, minHeight: touchTargets.minimum, flexDirection: "row", gap: 6 },
  cartSmallButton: { flex: 1, borderRadius: 12, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  cartSmallText: { ...typography.label, color: colors.secondaryInk },
  cartSceneButton: { flex: 1, borderRadius: 12, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  cartSceneText: { ...typography.label, color: colors.inverse },
  cartEmpty: { minHeight: 360, alignItems: "center", justifyContent: "center" },
  cartEmptyIcon: { width: 64, height: 64, borderRadius: 22, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  cartEmptyGlyph: { fontSize: 25, color: colors.muted },
  cartEmptyTitle: { ...typography.heading, color: colors.ink, marginTop: 12 },
  cartEmptyBody: { ...typography.small, color: colors.muted, marginTop: 3 },
  cartEmptyButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 14 },
  cartEmptyButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  serviceCard: { borderRadius: 18, backgroundColor: colors.surface, padding: 15, marginTop: 4 },
  serviceTitle: { ...typography.heading, color: colors.ink },
  serviceBody: { ...typography.small, color: colors.muted, marginTop: 6 },
  cartFooter: { minHeight: 104, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  cartFooterMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 9 },
  cartFooterPrice: { ...typography.heading, color: colors.ink },
  cartFooterActions: { flexDirection: "row", gap: 8 },
  sceneFooterButton: { flex: 1, minHeight: 48, borderRadius: 17, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  sceneFooterText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  totalLabel: { ...typography.small, color: colors.muted },
  totalPrice: { fontSize: 22, lineHeight: 27, fontWeight: "900", color: colors.ink },
  checkoutButton: { minWidth: 150, minHeight: 50, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  checkoutButtonText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  checkoutContent: { padding: spacing.lg, paddingBottom: 20, gap: 13 },
  addressCard: { minHeight: 88, borderRadius: 18, backgroundColor: colors.surface, padding: 13, flexDirection: "row", alignItems: "center", ...shadows.card },
  addressPin: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  addressPinText: { color: colors.ink, fontSize: 18, lineHeight: 21 },
  addressCopy: { flex: 1, minWidth: 0, marginLeft: 11 },
  addressName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  addressDetail: { ...typography.small, color: colors.muted, marginTop: 4 },
  addressArrow: { color: colors.muted, fontSize: 22, lineHeight: 25 },
  checkoutSection: { borderRadius: 18, backgroundColor: colors.surface, padding: 14, ...shadows.card },
  checkoutProduct: { minHeight: 70, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  checkoutProductImage: { width: 52, height: 56, borderRadius: 11 },
  checkoutProductCopy: { flex: 1, minWidth: 0, marginLeft: 9 },
  checkoutProductTitle: { ...typography.small, color: colors.ink, fontWeight: "800" },
  checkoutProductMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  checkoutProductPrice: { ...typography.small, color: colors.ink, fontWeight: "900" },
  paymentBoundary: { borderRadius: radii.md, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.warning, padding: spacing.sm, marginTop: spacing.md },
  paymentBoundaryTitle: { ...typography.label, color: colors.warning, fontWeight: "900" },
  paymentBoundaryBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  checkoutFooter: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: 12 },
  footerTotal: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  termsRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 8 },
  termsBox: { width: 20, height: 20, borderRadius: 7, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  termsBoxActive: { backgroundColor: colors.teal, borderColor: colors.teal },
  termsCheck: { color: colors.inverse, fontSize: 11, lineHeight: 13, fontWeight: "900" },
  termsText: { ...typography.label, color: colors.muted },
  submitButton: { minHeight: 48, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  submitButtonDisabled: { opacity: 0.38 },
  submitButtonText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  demoNotice: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: 6 },
  addressSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 30 },
  addressSheetContent: { paddingBottom: spacing.xs },
  addressSheetHeader: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  addressSheetTitle: { ...typography.title, color: colors.ink },
  addressBackText: { ...typography.small, color: colors.info, fontWeight: "800" },
  addressOption: { minHeight: 76, borderRadius: 16, backgroundColor: colors.raisedSurface, borderWidth: 1, borderColor: colors.line, padding: 13, marginBottom: 9 },
  addressOptionActive: { borderColor: colors.teal, backgroundColor: "#F0FDFA" },
  addressOptionTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  addressOptionName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  addressOptionDetail: { ...typography.small, color: colors.muted, marginTop: 5 },
  defaultPill: { ...typography.utility, color: colors.success, backgroundColor: "#ECFDF5", borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 2 },
  addAddressButton: { minHeight: 46, borderRadius: 15, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", marginTop: 3 },
  addAddressButtonText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  addressInput: { minHeight: 46, borderRadius: 14, backgroundColor: colors.softFill, paddingHorizontal: 13, marginBottom: 9, ...typography.body, color: colors.ink },
  addressInputMultiline: { minHeight: 76, paddingTop: 12, textAlignVertical: "top" },
  formError: { ...typography.small, color: colors.rose, marginBottom: 10 },
  successScreen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 28, alignItems: "center", justifyContent: "center" },
  successIcon: { width: 78, height: 78, borderRadius: 39, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  successIconText: { color: colors.inverse, fontSize: 34, lineHeight: 38, fontWeight: "900" },
  successTitle: { ...typography.title, color: colors.ink, marginTop: 22 },
  successBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: 8 },
  successCard: { width: "100%", borderRadius: 18, backgroundColor: colors.surface, paddingHorizontal: 14, marginTop: 24, ...shadows.card },
  successPrimary: { width: "100%", minHeight: 50, borderRadius: 17, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 22 },
  successPrimaryText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  successSecondary: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginTop: 7 },
  successSecondaryText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  pressed: { opacity: 0.62 },
  }),
};
