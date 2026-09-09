import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { zhCN } from "../../shared/messages/zh-CN";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon, type AppIconName } from "../../shared/ui/AppIcon";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { CreatorDetailScreen, type CreatorDetailState } from "./CreatorDetailScreen";
import { PublicSearchScreen } from "./PublicSearchScreen.tsx";

const cover = require("../../../assets/ski-campaign.webp");
const product = require("../../../assets/ski-lava-ridge.webp");
const creator = require("../../../assets/model-male-east-asian.webp");

type Props = {
  creatorState: CreatorDetailState;
  route: ConsumerRoute;
  onBack: () => void;
  onCreatorStateChange: (next: CreatorDetailState) => void;
  onCheckout: () => void;
  onOpenContent: (id: string) => void;
  onOpenProduct: (id?: string) => void;
  onOpenStore: () => void;
  onPush: (route: ConsumerRoute) => void;
  onNavigate: (entry: ProductEntryKey) => void;
};

export function ContentFlowScreen({ creatorState, route, onBack, onCreatorStateChange, onCheckout, onOpenContent, onOpenProduct, onOpenStore, onPush, onNavigate }: Props) {
  if (route === "search") return mobileApiConfiguration.status === "configured"
    ? <PublicSearchScreen onBack={onBack} onOpenContent={onOpenContent} onOpenProduct={(id) => onOpenProduct(id)} />
    : <PreviewSearchScreen onBack={onBack} onProduct={onOpenProduct} onContent={() => onPush("content-detail")} onCreator={() => onPush("creator-detail")} onStore={onOpenStore} />;
  if (route === "creator-detail") return <CreatorDetailScreen state={creatorState} onBack={onBack} onChangeState={onCreatorStateChange} onOpenContent={() => onPush("content-detail")} onOpenProduct={onOpenProduct} />;
  return <ContentDetail onBack={onBack} onCreator={() => onPush("creator-detail")} onProduct={onOpenProduct} onCustomize={() => onNavigate("create")} onBuy={onCheckout} />;
}

function PreviewSearchScreen({ onBack, onProduct, onContent, onCreator, onStore }: { onBack: () => void; onProduct: () => void; onContent: () => void; onCreator: () => void; onStore: () => void }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const normalized = query.trim();
  const empty = normalized === "没有结果";
  const error = normalized === "搜索错误";
  const hasResults = normalized.length > 0 && !empty && !error && !loading;
  useEffect(() => {
    setExpanded(false);
    if (!normalized || empty || error) { setLoading(false); return; }
    setLoading(true);
    const timer = setTimeout(() => setLoading(false), 280);
    return () => clearTimeout(timer);
  }, [empty, error, normalized, type]);
  const resultCount = type === 0 ? 8 : type === 1 ? 3 : type === 2 ? 3 : type === 3 ? 2 : 2;
  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="首页" title="搜索" subtitle="查找作品、商品、店铺和创作者" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.searchContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.searchInput}>
          <SearchGlyph />
          <TextInput accessibilityLabel="搜索作品、商品、店铺或创作者" autoFocus maxLength={80} value={query} onChangeText={setQuery} placeholder="搜索作品、商品、店铺或创作者" placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.searchTextInput} />
          <Text style={styles.searchCounter}>{query.length}/80</Text>
          {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setQuery("")} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>{["全部", "作品", "商品", "店铺", "创作者"].map((item, index) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: type === index }} onPress={() => setType(index)} style={[styles.filterChip, type === index && styles.filterChipActive]}><Text style={[styles.filterText, type === index && styles.filterTextActive]}>{item}</Text></Pressable>)}</ScrollView>
        {!normalized ? <View style={styles.suggestionSection}><SectionHeading title="搜索建议" /><View style={styles.suggestions}>{["滑雪服", "极昼机能", "Z.D.Y LAB", "可定制外套"].map((item) => <Pressable key={item} accessibilityHint={`搜索${item}`} accessibilityRole="button" onPress={() => setQuery(item)} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}><Text style={styles.suggestionText}>{item}</Text><AppIcon color={colors.muted} name="chevron-right" size={16} /></Pressable>)}</View></View> : null}
        {loading ? <View style={styles.loadingState}><Text style={styles.loadingGlyph}>↻</Text><Text style={styles.loadingText}>正在搜索作品、商品、店铺和创作者</Text></View> : null}
        {error ? <StateCard symbol="!" title="搜索暂时不可用" body="请检查网络后重试。当前界面未使用静默回退。" action="重试" onPress={() => setQuery("滑雪服")} /> : null}
        {empty ? <StateCard symbol="⌕" title="没有找到相关结果" body="换一个关键词，或减少筛选条件后再试。" action="清空搜索" onPress={() => setQuery("")} /> : null}
        {hasResults ? <View style={styles.results}>
          <Text style={styles.resultCount}>找到 {resultCount} 条结果</Text>
          {type === 0 || type === 1 ? <SearchResult image={cover} type="作品 · MOTION STUDY 01" title="雪线跃迁：极昼×熔岩" meta="1.6k 喜欢 · 168 评论" onPress={onContent} /> : null}
          {type === 0 || type === 2 ? <SearchResult image={product} type="商品 · 可定制" title="熔岩雪脊滑雪服" meta="¥1,280 · 234 次创作" onPress={onProduct} /> : null}
          {type === 0 || type === 3 ? <SearchResult image={product} type="店铺 · 官方 IP 授权" title="SNOWLINE® 授权店" meta="9 件商品 · 雪山系列" onPress={onStore} /> : null}
          {type === 0 || type === 4 ? <SearchResult image={creator} type="创作者 · 已认证" title="Z.D.Y LAB" meta="42 件作品 · 1.8万 粉丝" onPress={onCreator} /> : null}
          {expanded && (type === 0 || type === 1) ? <SearchResult image={require("../../../assets/ski-polar-glacier.webp")} type="作品 · 场景" title="极昼冰川计划" meta="860 喜欢 · 雪场实拍" onPress={onContent} /> : null}
          {expanded && (type === 0 || type === 2) ? <SearchResult image={require("../../../assets/architectural-coat-ivory.webp")} type="商品 · 城市机能" title="蓝线建筑廓形长外套" meta="¥1,680 · 支持定制" onPress={onProduct} /> : null}
          {expanded && (type === 0 || type === 3 || type === 4) ? <SearchResult image={creator} type={type === 3 ? "店铺 · 合作品牌" : "创作者 · 机能服装"} title={type === 3 ? "NIGHT GRID 城市机能" : "林野造物"} meta={type === 3 ? "14 件商品 · 城市系列" : "18 件作品 · 3.2千 粉丝"} onPress={type === 3 ? onStore : onCreator} /> : null}
          {!expanded ? <Pressable accessibilityRole="button" onPress={() => setExpanded(true)} style={styles.loadMore}><Text style={styles.loadMoreText}>加载更多结果</Text></Pressable> : <Text style={styles.resultEnd}>已展示当前演示数据的全部结果</Text>}
        </View> : null}
      </ScrollView>
    </View>
  );
}

function SearchResult({ image, type, title, meta, onPress }: { image: number; type: string; title: string; meta: string; onPress: () => void }) {
  return <Pressable accessibilityHint="打开详情" accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.resultCard, pressed && styles.pressed]}><Image source={image} style={styles.resultImage} /><View style={styles.resultCopy}><Text style={styles.resultType}>{type}</Text><Text style={styles.resultTitle}>{title}</Text><Text style={styles.resultMeta}>{meta}</Text></View><AppIcon color={colors.muted} name="chevron-right" size={18} /></Pressable>;
}

function ContentDetail({ onBack, onCreator, onProduct, onCustomize, onBuy }: { onBack: () => void; onCreator: () => void; onProduct: () => void; onCustomize: () => void; onBuy: () => void }) {
  const [followed, setFollowed] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const title = "雪线跃迁：极昼×熔岩";
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.detailContent} showsVerticalScrollIndicator={false}>
        <View style={styles.contentHero}>
          <Image source={cover} style={styles.heroImage} />
          <View style={styles.heroShade} />
          <View style={styles.heroHeader}>
            <CircleButton icon="back" label="返回" onPress={onBack} />
            <CircleButton icon="share" label="分享内容" onPress={() => setShareVisible(true)} />
          </View>
          <View style={styles.heroCopy}>
            <View style={styles.heroTags}><Tag label="视频内容" /><Tag label="MOTION STUDY 01" dark /></View>
            <Text style={styles.heroTitle}>{title}</Text>
            <Text style={styles.heroBody}>真实运动员完成雪场与高速切割，记录极昼与熔岩两套雪服在运动中的比例和层次。</Text>
          </View>
        </View>
        <LocalPreviewNotice message={zhCN.boundaries.localInteraction} style={styles.detailPreviewNotice} />
        <View style={styles.creatorCard}>
          <Pressable accessibilityHint="打开创作者详情" accessibilityLabel="Z.D.Y LAB 店铺，上海" accessibilityRole="button" onPress={onCreator} style={({ pressed }) => [styles.creatorIdentity, pressed && styles.pressed]}>
            <Image accessible={false} source={creator} style={styles.creatorAvatar} />
            <View style={styles.creatorCopy}><Text style={styles.creatorName}>Z.D.Y LAB 店铺</Text><Text style={styles.creatorMeta}>上海 · 1.6k 喜欢 · 168 评论</Text></View>
          </Pressable>
          <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={followed ? "取消本地预览关注" : "在本地预览中关注创作者"} accessibilityRole="button" accessibilityState={{ selected: followed }} onPress={() => setFollowed((value) => !value)} style={({ pressed }) => [styles.followButton, followed && styles.followButtonActive, pressed && styles.pressed]}><Text style={[styles.followText, followed && styles.followTextActive]}>{followed ? "已关注" : "关注"}</Text></Pressable>
        </View>
        <View style={styles.relatedCard}>
          <SectionHeading title="关联产品" action="滑雪服" />
          <Pressable accessibilityRole="button" onPress={onProduct} style={styles.relatedProduct}><Image source={product} style={styles.relatedImage} /><View style={styles.relatedCopy}><Text style={styles.relatedTitle}>熔岩雪脊滑雪服</Text><Text numberOfLines={2} style={styles.relatedBody}>三层防水机能尼龙，支持配色、图案与个人标识定制。</Text><View style={styles.relatedBottom}><Text style={styles.relatedPrice}>¥1,280</Text><Text style={styles.relatedLink}>查看详情</Text></View></View></Pressable>
        </View>
        <View style={styles.highlightCard}><Text style={styles.highlightTitle}>动态展示亮点</Text><View style={styles.highlightGrid}>{[["真实效果", "动作中看比例"], ["可承接", "关联同款产品"], ["可定制", "支持改材质尺寸"]].map(([highlightTitle, body]) => <View key={highlightTitle} style={styles.highlightItem}><Text style={styles.highlightItemTitle}>{highlightTitle}</Text><Text style={styles.highlightItemBody}>{body}</Text></View>)}</View></View>
      </ScrollView>
      <View style={styles.contentFooter}><Pressable accessibilityRole="button" onPress={onBuy} style={({ pressed }) => [styles.contentSecondary, pressed && styles.pressed]}><Text style={styles.contentSecondaryText}>购买</Text></Pressable><Pressable accessibilityRole="button" onPress={onCustomize} style={({ pressed }) => [styles.contentPrimary, pressed && styles.pressed]}><Text style={styles.contentPrimaryText}>定制同款</Text></Pressable></View>
      <ShareSheet onClose={() => setShareVisible(false)} title={title} visible={shareVisible} />
    </View>
  );
}

function StateCard({ symbol, title, body, action, onPress }: { symbol: string; title: string; body: string; action: string; onPress: () => void }) { return <View style={styles.stateCard}><Text style={styles.stateSymbol}>{symbol}</Text><Text style={styles.stateTitle}>{title}</Text><Text style={styles.stateBody}>{body}</Text><Pressable accessibilityRole="button" onPress={onPress} style={styles.stateAction}><Text style={styles.stateActionText}>{action}</Text></Pressable></View>; }
function CircleButton({ label, icon, onPress }: { label: string; icon: AppIconName; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={touchTargets.compactIconHitSlop} onPress={onPress} style={({ pressed }) => [styles.circleButton, pressed && styles.pressed]}><AppIcon color={colors.inverse} name={icon} size={19} /></Pressable>; }
function Tag({ label, dark = false }: { label: string; dark?: boolean }) { return <View style={[styles.tag, dark && styles.tagDark]}><Text style={[styles.tagText, dark && styles.tagTextDark]}>{label}</Text></View>; }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  searchContent: { padding: spacing.lg, paddingBottom: 28 },
  searchInput: { minHeight: 48, borderRadius: 16, backgroundColor: colors.surface, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 8, ...shadows.card },
  searchTextInput: { flex: 1, ...typography.body, color: colors.ink },
  searchCounter: { ...typography.utility, color: colors.muted },
  clearButton: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  clearText: { color: colors.muted, fontSize: 18, lineHeight: 20 },
  filterRow: { gap: 7, paddingVertical: 13 },
  filterChip: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  filterChipActive: { backgroundColor: colors.ink },
  filterText: { ...typography.small, color: colors.muted, fontWeight: "700" },
  filterTextActive: { color: colors.inverse },
  suggestionSection: { marginTop: 6 },
  suggestions: { borderRadius: 18, backgroundColor: colors.surface, paddingHorizontal: 14, marginTop: 9, ...shadows.card },
  suggestion: { minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  suggestionText: { ...typography.body, color: colors.secondaryInk },
  suggestionArrow: { color: colors.muted, fontSize: 20, lineHeight: 23 },
  loadingState: { minHeight: 70, borderRadius: 18, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, ...shadows.card },
  loadingGlyph: { fontSize: 17, color: colors.teal },
  loadingText: { ...typography.small, color: colors.muted, fontWeight: "800" },
  stateCard: { borderRadius: 20, backgroundColor: colors.surface, padding: 24, alignItems: "center", marginTop: 28, ...shadows.card },
  stateSymbol: { color: colors.ink, fontSize: 30, lineHeight: 34, fontWeight: "900" },
  stateTitle: { ...typography.heading, color: colors.ink, marginTop: 10 },
  stateBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 5 },
  stateAction: { minHeight: touchTargets.minimum, borderRadius: 13, backgroundColor: colors.ink, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", marginTop: 14 },
  stateActionText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  results: { gap: 10 },
  resultCount: { ...typography.small, color: colors.muted, marginBottom: 2 },
  resultCard: { minHeight: 92, borderRadius: 17, backgroundColor: colors.surface, padding: 10, flexDirection: "row", alignItems: "center", ...shadows.card },
  resultImage: { width: 70, height: 72, borderRadius: 13, backgroundColor: colors.softFill },
  resultCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  resultType: { ...typography.utility, color: colors.muted },
  resultTitle: { ...typography.small, color: colors.ink, fontWeight: "900", marginTop: 3 },
  resultMeta: { ...typography.utility, color: colors.muted, marginTop: 4 },
  resultArrow: { color: colors.muted, fontSize: 21, lineHeight: 24 },
  loadMore: { minHeight: 46, borderRadius: 15, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", marginTop: 2 },
  loadMoreText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  resultEnd: { ...typography.utility, color: colors.muted, textAlign: "center", paddingVertical: 9 },
  detailContent: { paddingBottom: 20 },
  contentHero: { height: 330, backgroundColor: colors.ink },
  heroImage: { ...StyleSheet.absoluteFill, width: undefined, height: undefined },
  heroShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong },
  heroHeader: { position: "absolute", top: 12, left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
  circleButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center", ...shadows.card },
  circleButtonText: { color: colors.ink, fontSize: 20, lineHeight: 23, fontWeight: "800" },
  heroCopy: { position: "absolute", left: 20, right: 20, bottom: 18 },
  heroTags: { flexDirection: "row", gap: 7, marginBottom: 9 },
  tag: { alignSelf: "flex-start", borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 10, paddingVertical: 5 },
  tagDark: { backgroundColor: colors.darkGlass },
  tagText: { ...typography.label, color: colors.ink },
  tagTextDark: { color: colors.inverse },
  heroTitle: { fontSize: 24, lineHeight: 29, fontWeight: "900", color: colors.inverse },
  heroBody: { ...typography.body, color: colors.inverseMuted, marginTop: 7 },
  detailPreviewNotice: { marginHorizontal: spacing.lg, marginTop: spacing.md },
  creatorCard: { minHeight: 76, borderRadius: 18, backgroundColor: colors.surface, padding: 12, marginHorizontal: spacing.lg, marginTop: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm, ...shadows.card },
  creatorIdentity: { flex: 1, minWidth: 0, minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", borderRadius: radii.sm },
  creatorAvatar: { width: 46, height: 46, borderRadius: 13 },
  creatorCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  creatorName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  creatorMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  followButton: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.ink, paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
  followButtonActive: { backgroundColor: colors.softFill },
  followText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  followTextActive: { color: colors.muted },
  relatedCard: { borderRadius: 18, backgroundColor: colors.surface, padding: 14, marginHorizontal: spacing.lg, marginTop: 13, ...shadows.card },
  relatedProduct: { flexDirection: "row", gap: 11, marginTop: 10 },
  relatedImage: { width: 92, height: 92, borderRadius: 16 },
  relatedCopy: { flex: 1, minWidth: 0 },
  relatedTitle: { ...typography.heading, color: colors.ink },
  relatedBody: { ...typography.small, color: colors.muted, marginTop: 4 },
  relatedBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  relatedPrice: { ...typography.heading, color: colors.teal },
  relatedLink: { ...typography.label, color: colors.muted, backgroundColor: colors.softFill, borderRadius: radii.pill, paddingHorizontal: 9, paddingVertical: 5 },
  highlightCard: { borderRadius: 18, backgroundColor: colors.surface, padding: 14, marginHorizontal: spacing.lg, marginTop: 13, ...shadows.card },
  highlightTitle: { ...typography.heading, color: colors.ink },
  highlightGrid: { flexDirection: "row", gap: 7, marginTop: 10 },
  highlightItem: { flex: 1, borderRadius: 13, backgroundColor: colors.softFill, padding: 10 },
  highlightItemTitle: { ...typography.label, color: colors.ink },
  highlightItemBody: { ...typography.utility, color: colors.muted, marginTop: 4 },
  contentFooter: { minHeight: 72, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: 10, flexDirection: "row", gap: 8 },
  contentSecondary: { flex: 1, borderRadius: 15, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  contentSecondaryText: { ...typography.body, color: colors.secondaryInk, fontWeight: "900" },
  contentPrimary: { flex: 1, borderRadius: 15, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  contentPrimaryText: { ...typography.body, color: colors.inverse, fontWeight: "900" },
  pressed: { opacity: 0.62 },
});
