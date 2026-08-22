import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { ProductEntryKey } from "../../platform/navigation/contract";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { SearchGlyph, SectionHeading } from "../../shared/ui/Primitives";

const cover = require("../../../assets/ski-campaign.webp");
const product = require("../../../assets/ski-lava-ridge.webp");
const creator = require("../../../assets/model-male-east-asian.webp");

const creatorWorks = [
  { title: "雪线跃迁：极昼×熔岩", tag: "MOTION STUDY 01", image: cover },
  { title: "熔岩雪脊佩戴细节", tag: "雪场实拍", image: product },
  { title: "极昼冰川计划", tag: "动态展示", image: require("../../../assets/ski-polar-glacier.webp") },
] as const;

type Props = {
  route: ConsumerRoute;
  onBack: () => void;
  onCheckout: () => void;
  onOpenProduct: () => void;
  onPush: (route: ConsumerRoute) => void;
  onNavigate: (entry: ProductEntryKey) => void;
};

export function ContentFlowScreen({ route, onBack, onCheckout, onOpenProduct, onPush, onNavigate }: Props) {
  if (route === "search") return <SearchScreen onBack={onBack} onProduct={onOpenProduct} onContent={() => onPush("content-detail")} onCreator={() => onPush("creator-detail")} onStore={() => onNavigate("market")} />;
  if (route === "creator-detail") return <CreatorDetail onBack={onBack} onContent={() => onPush("content-detail")} onProduct={onOpenProduct} onCustomize={() => onNavigate("create")} />;
  return <ContentDetail onBack={onBack} onCreator={() => onPush("creator-detail")} onProduct={onOpenProduct} onCustomize={() => onNavigate("create")} onBuy={onCheckout} />;
}

function SearchScreen({ onBack, onProduct, onContent, onCreator, onStore }: { onBack: () => void; onProduct: () => void; onContent: () => void; onCreator: () => void; onStore: () => void }) {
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
          <TextInput autoFocus maxLength={80} value={query} onChangeText={setQuery} placeholder="搜索作品、商品、店铺或创作者" placeholderTextColor={colors.quiet} style={styles.searchTextInput} />
          <Text style={styles.searchCounter}>{query.length}/80</Text>
          {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => setQuery("")} style={styles.clearButton}><Text style={styles.clearText}>×</Text></Pressable> : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>{["全部", "作品", "商品", "店铺", "创作者"].map((item, index) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: type === index }} onPress={() => setType(index)} style={[styles.filterChip, type === index && styles.filterChipActive]}><Text style={[styles.filterText, type === index && styles.filterTextActive]}>{item}</Text></Pressable>)}</ScrollView>
        {!normalized ? <View style={styles.suggestionSection}><SectionHeading title="搜索建议" /><View style={styles.suggestions}>{["滑雪服", "极昼机能", "Z.D.Y LAB", "可定制外套"].map((item) => <Pressable key={item} onPress={() => setQuery(item)} style={styles.suggestion}><Text style={styles.suggestionText}>{item}</Text><Text style={styles.suggestionArrow}>›</Text></Pressable>)}</View></View> : null}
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
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.resultCard}><Image source={image} style={styles.resultImage} /><View style={styles.resultCopy}><Text style={styles.resultType}>{type}</Text><Text style={styles.resultTitle}>{title}</Text><Text style={styles.resultMeta}>{meta}</Text></View><Text style={styles.resultArrow}>›</Text></Pressable>;
}

function ContentDetail({ onBack, onCreator, onProduct, onCustomize, onBuy }: { onBack: () => void; onCreator: () => void; onProduct: () => void; onCustomize: () => void; onBuy: () => void }) {
  const [followed, setFollowed] = useState(false);
  const [shared, setShared] = useState(false);
  return <View style={styles.screen}><ScrollView contentContainerStyle={styles.detailContent} showsVerticalScrollIndicator={false}><View style={styles.contentHero}><Image source={cover} style={styles.heroImage} /><View style={styles.heroShade} /><View style={styles.heroHeader}><CircleButton label="返回" onPress={onBack}>‹</CircleButton><CircleButton label="分享" onPress={() => { setShared(true); setTimeout(() => setShared(false), 1400); }}>↗</CircleButton></View>{shared ? <View style={styles.shareToast}><Text style={styles.shareToastText}>链接已复制</Text></View> : null}<View style={styles.heroCopy}><View style={styles.heroTags}><Tag label="视频内容" /><Tag label="MOTION STUDY 01" dark /></View><Text style={styles.heroTitle}>雪线跃迁：极昼×熔岩</Text><Text style={styles.heroBody}>真实运动员完成雪场与高速切割，记录极昼与熔岩两套雪服在运动中的比例和层次。</Text></View></View><Pressable accessibilityRole="button" onPress={onCreator} style={styles.creatorCard}><Image source={creator} style={styles.creatorAvatar} /><View style={styles.creatorCopy}><Text style={styles.creatorName}>Z.D.Y LAB 店铺</Text><Text style={styles.creatorMeta}>上海 · 1.6k 喜欢 · 168 评论</Text></View><Pressable accessibilityRole="button" onPress={(event) => { event.stopPropagation(); setFollowed((value) => !value); }} style={[styles.followButton, followed && styles.followButtonActive]}><Text style={[styles.followText, followed && styles.followTextActive]}>{followed ? "已关注" : "关注"}</Text></Pressable></Pressable><View style={styles.relatedCard}><SectionHeading title="关联产品" action="滑雪服" /><Pressable accessibilityRole="button" onPress={onProduct} style={styles.relatedProduct}><Image source={product} style={styles.relatedImage} /><View style={styles.relatedCopy}><Text style={styles.relatedTitle}>熔岩雪脊滑雪服</Text><Text numberOfLines={2} style={styles.relatedBody}>三层防水机能尼龙，支持配色、图案与个人标识定制。</Text><View style={styles.relatedBottom}><Text style={styles.relatedPrice}>¥1,280</Text><Text style={styles.relatedLink}>查看详情</Text></View></View></Pressable></View><View style={styles.highlightCard}><Text style={styles.highlightTitle}>动态展示亮点</Text><View style={styles.highlightGrid}>{[["真实效果", "动作中看比例"], ["可承接", "关联同款产品"], ["可定制", "支持改材质尺寸"]].map(([title, body]) => <View key={title} style={styles.highlightItem}><Text style={styles.highlightItemTitle}>{title}</Text><Text style={styles.highlightItemBody}>{body}</Text></View>)}</View></View></ScrollView><View style={styles.contentFooter}><Pressable onPress={onBuy} style={styles.contentSecondary}><Text style={styles.contentSecondaryText}>▱ 购买</Text></Pressable><Pressable onPress={onCustomize} style={styles.contentPrimary}><Text style={styles.contentPrimaryText}>✦ 定制同款</Text></Pressable></View></View>;
}

function CreatorDetail({ onBack, onContent, onProduct, onCustomize }: { onBack: () => void; onContent: () => void; onProduct: () => void; onCustomize: () => void }) {
  const [followed, setFollowed] = useState(false);
  const [shared, setShared] = useState(false);
  return <ScrollView contentContainerStyle={styles.creatorDetailContent} showsVerticalScrollIndicator={false}><View style={styles.creatorHero}><Image source={cover} style={styles.heroImage} /><View style={styles.heroShade} /><View style={styles.heroHeader}><CircleButton label="返回" onPress={onBack}>‹</CircleButton><CircleButton label="分享作者" onPress={() => { setShared(true); setTimeout(() => setShared(false), 1400); }}>↗</CircleButton></View>{shared ? <View style={styles.shareToast}><Text style={styles.shareToastText}>分享信息已准备</Text></View> : null}<View style={styles.creatorHeroIdentity}><Image source={creator} style={styles.creatorHeroAvatar} /><View style={styles.creatorHeroCopy}><Text style={styles.creatorHeroName}>Z.D.Y LAB 店铺</Text><Text style={styles.creatorHeroMeta}>生活方式定制创作者 · Lv.4</Text></View><Pressable onPress={() => setFollowed((value) => !value)} style={[styles.creatorHeroFollow, followed && styles.creatorHeroFollowActive]}><Text style={[styles.creatorHeroFollowText, followed && styles.creatorHeroFollowTextActive]}>{followed ? "已关注" : "关注"}</Text></Pressable></View></View><View style={styles.creatorDetailBody}><View style={styles.creatorBio}><Text style={styles.creatorBioText}>专注把真实运动、雪场场景和可定制产品结合起来，作品强调动态辨识度与可生产结构。</Text><View style={styles.creatorStats}>{[["作品", "42"], ["粉丝", "1.8万"], ["风格", "机能"]].map(([label, value]) => <View key={label} style={styles.creatorStat}><Text style={styles.creatorStatValue}>{value}</Text><Text style={styles.creatorStatLabel}>{label}</Text></View>)}</View></View><View style={styles.creatorSection}><SectionHeading title="场景内容" action="3 条" /><View style={styles.creatorWorkGrid}>{creatorWorks.map((work) => <Pressable key={work.title} onPress={onContent} style={styles.creatorWork}><View style={styles.creatorWorkImageWrap}><Image source={work.image} style={styles.creatorWorkImage} /><View style={styles.creatorWorkTag}><Text style={styles.creatorWorkTagText}>{work.tag}</Text></View></View><Text numberOfLines={1} style={styles.creatorWorkTitle}>{work.title}</Text></Pressable>)}</View></View><View style={styles.creatorSection}><SectionHeading title="产品作品" action="3 件" />{creatorWorks.slice(1).map((work) => <View key={`product-${work.title}`} style={styles.creatorProduct}><Pressable onPress={onProduct}><Image source={work.image} style={styles.creatorProductImage} /></Pressable><View style={styles.creatorProductCopy}><Pressable onPress={onProduct}><Text numberOfLines={1} style={styles.creatorProductTitle}>{work.title}</Text><Text style={styles.creatorProductMeta}>防水机能面料 · 滑雪服</Text></Pressable><View style={styles.creatorProductBottom}><Text style={styles.creatorProductPrice}>¥1,280</Text><View style={styles.creatorProductActions}><Pressable onPress={onProduct} style={styles.creatorProductSecondary}><Text style={styles.creatorProductSecondaryText}>看同款</Text></Pressable><Pressable onPress={onCustomize} style={styles.creatorProductPrimary}><Text style={styles.creatorProductPrimaryText}>定制同款</Text></Pressable></View></View></View></View>)}</View></View></ScrollView>;
}

function StateCard({ symbol, title, body, action, onPress }: { symbol: string; title: string; body: string; action: string; onPress: () => void }) { return <View style={styles.stateCard}><Text style={styles.stateSymbol}>{symbol}</Text><Text style={styles.stateTitle}>{title}</Text><Text style={styles.stateBody}>{body}</Text><Pressable onPress={onPress} style={styles.stateAction}><Text style={styles.stateActionText}>{action}</Text></Pressable></View>; }
function CircleButton({ label, onPress, children }: { label: string; onPress: () => void; children: string }) { return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.circleButton}><Text style={styles.circleButtonText}>{children}</Text></Pressable>; }
function Tag({ label, dark = false }: { label: string; dark?: boolean }) { return <View style={[styles.tag, dark && styles.tagDark]}><Text style={[styles.tagText, dark && styles.tagTextDark]}>{label}</Text></View>; }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  searchContent: { padding: spacing.lg, paddingBottom: 28 },
  searchInput: { minHeight: 48, borderRadius: 16, backgroundColor: colors.surface, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 8, ...shadows.card },
  searchTextInput: { flex: 1, ...typography.body, color: colors.ink },
  searchCounter: { ...typography.utility, color: colors.quiet },
  clearButton: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  clearText: { color: colors.muted, fontSize: 18, lineHeight: 20 },
  filterRow: { gap: 7, paddingVertical: 13 },
  filterChip: { minHeight: 32, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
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
  stateAction: { minHeight: 38, borderRadius: 13, backgroundColor: colors.ink, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", marginTop: 14 },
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
  heroImage: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
  heroShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.imageShadeStrong },
  heroHeader: { position: "absolute", top: 12, left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
  circleButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center", ...shadows.card },
  circleButtonText: { color: colors.ink, fontSize: 20, lineHeight: 23, fontWeight: "800" },
  shareToast: { position: "absolute", top: 58, right: 16, borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 11, paddingVertical: 6 },
  shareToastText: { ...typography.label, color: colors.success },
  heroCopy: { position: "absolute", left: 20, right: 20, bottom: 18 },
  heroTags: { flexDirection: "row", gap: 7, marginBottom: 9 },
  tag: { alignSelf: "flex-start", borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 10, paddingVertical: 5 },
  tagDark: { backgroundColor: colors.darkGlass },
  tagText: { ...typography.label, color: colors.ink },
  tagTextDark: { color: colors.inverse },
  heroTitle: { fontSize: 24, lineHeight: 29, fontWeight: "900", color: colors.inverse },
  heroBody: { ...typography.body, color: colors.inverseMuted, marginTop: 7 },
  creatorCard: { minHeight: 76, borderRadius: 18, backgroundColor: colors.surface, padding: 12, margin: spacing.lg, marginBottom: 0, flexDirection: "row", alignItems: "center", ...shadows.card },
  creatorAvatar: { width: 46, height: 46, borderRadius: 13 },
  creatorCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  creatorName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  creatorMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  followButton: { minHeight: 36, borderRadius: 12, backgroundColor: colors.ink, paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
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
  creatorDetailContent: { paddingBottom: 28, backgroundColor: colors.canvas },
  creatorHero: { height: 250, backgroundColor: colors.ink },
  creatorHeroIdentity: { position: "absolute", left: 20, right: 20, bottom: 18, flexDirection: "row", alignItems: "flex-end" },
  creatorHeroAvatar: { width: 64, height: 64, borderRadius: 20, borderWidth: 2, borderColor: colors.surface },
  creatorHeroCopy: { flex: 1, minWidth: 0, marginLeft: 11, marginBottom: 2 },
  creatorHeroName: { fontSize: 22, lineHeight: 27, fontWeight: "900", color: colors.inverse },
  creatorHeroMeta: { ...typography.small, color: colors.inverseMuted, marginTop: 2 },
  creatorHeroFollow: { minHeight: 36, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", marginBottom: 3 },
  creatorHeroFollowActive: { backgroundColor: colors.glass },
  creatorHeroFollowText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  creatorHeroFollowTextActive: { color: colors.muted },
  creatorDetailBody: { paddingHorizontal: spacing.lg, paddingTop: 14 },
  creatorBio: { borderRadius: 19, backgroundColor: colors.surface, padding: 15, ...shadows.card },
  creatorBioText: { ...typography.body, color: colors.muted },
  creatorStats: { flexDirection: "row", gap: 7, marginTop: 13 },
  creatorStat: { flex: 1, borderRadius: 13, backgroundColor: colors.softFill, padding: 9, alignItems: "center" },
  creatorStatValue: { ...typography.heading, color: colors.ink },
  creatorStatLabel: { ...typography.utility, color: colors.muted, marginTop: 2 },
  creatorSection: { marginTop: 18 },
  creatorWorkGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10, marginTop: 9 },
  creatorWork: { width: "48.5%", borderRadius: 16, overflow: "hidden", backgroundColor: colors.surface, ...shadows.card },
  creatorWorkImageWrap: { height: 148 },
  creatorWorkImage: { width: "100%", height: "100%" },
  creatorWorkTag: { position: "absolute", top: 8, left: 8, borderRadius: radii.pill, backgroundColor: colors.glass, paddingHorizontal: 8, paddingVertical: 4 },
  creatorWorkTagText: { ...typography.utility, color: colors.ink },
  creatorWorkTitle: { ...typography.small, color: colors.ink, fontWeight: "900", padding: 10 },
  creatorProduct: { minHeight: 108, borderRadius: 17, backgroundColor: colors.surface, padding: 11, marginTop: 9, flexDirection: "row", ...shadows.card },
  creatorProductImage: { width: 86, height: 86, borderRadius: 14 },
  creatorProductCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  creatorProductTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  creatorProductMeta: { ...typography.utility, color: colors.muted, marginTop: 4 },
  creatorProductBottom: { flex: 1, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  creatorProductPrice: { ...typography.heading, color: colors.teal },
  creatorProductActions: { flexDirection: "row", gap: 5 },
  creatorProductSecondary: { minHeight: 29, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: 9, alignItems: "center", justifyContent: "center" },
  creatorProductSecondaryText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  creatorProductPrimary: { minHeight: 29, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 9, alignItems: "center", justifyContent: "center" },
  creatorProductPrimaryText: { ...typography.utility, color: colors.inverse, fontWeight: "800" },
});
