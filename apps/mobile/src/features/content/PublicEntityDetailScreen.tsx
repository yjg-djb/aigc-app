import { useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import type { PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { ShareSheet } from "../../shared/ui/ShareSheet.tsx";
import { usePublicSearch } from "./usePublicSearch.ts";

type PublicEntitySummary = Pick<PublicSearchResult, "type" | "id" | "title" | "subtitle" | "imageUrl" | "badge">;
export function contentAuthorSummary(author: PublicContent["author"]): PublicEntitySummary {
  return { type: "creator", id: author.id, title: author.name, subtitle: "", imageUrl: author.avatarUrl, badge: "" };
}

/** An author/search summary is not an ownership directory or follower-count response. */
export function PublicEntityDetailScreen({ entity, onBack, onOpenContent, onOpenProduct, backLabel = "返回搜索", relatedSearch = true }: {
  readonly entity: PublicEntitySummary;
  readonly onBack: () => void;
  readonly onOpenContent?: (id: string) => void;
  readonly onOpenProduct?: (id: string) => void;
  readonly backLabel?: string;
  readonly relatedSearch?: boolean;
}) {
  const creator = entity.type === "creator";
  const [tab, setTab] = useState<"content" | "product" | "about">(creator ? "content" : "product");
  const [shareVisible, setShareVisible] = useState(false);
  const search = usePublicSearch(!relatedSearch || tab === "about" ? "" : entity.title, tab === "content" ? "content" : "product");
  const page = search.state.status === "content" ? search.state.data : null;
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { if (shareVisible) setShareVisible(false); else onBack(); return true; });
    return () => subscription.remove();
  }, [onBack, shareVisible]);
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, creator && styles.creatorHero]}>
        {!creator && entity.imageUrl ? <Image accessibilityLabel={`${entity.title}店铺图片`} source={{ uri: entity.imageUrl }} resizeMode="cover" style={styles.heroImage} /> : null}
        <View pointerEvents="none" style={styles.shade} />
        <Pressable accessibilityLabel={backLabel} accessibilityRole="button" onPress={onBack} style={[styles.heroAction, styles.back]}><AppIcon name="back" color={colors.inverse} size={20} /></Pressable>
        <Pressable accessibilityLabel="分享" accessibilityRole="button" onPress={() => setShareVisible(true)} style={[styles.heroAction, styles.share]}><AppIcon name="share" color={colors.inverse} size={20} /></Pressable>
        {!creator ? <View style={styles.heroCopy}>{entity.badge ? <Text style={styles.heroBadge}>{entity.badge}</Text> : null}<Text accessibilityRole="header" style={styles.heroTitle}>{entity.title}</Text>{entity.subtitle ? <Text style={styles.heroMeta}>{entity.subtitle}</Text> : null}</View> : null}
      </View>
      {creator ? <View style={styles.creatorSummary}>
        <View style={styles.creatorIdentity}>
          {entity.imageUrl ? <Image accessibilityLabel={`${entity.title}头像`} source={{ uri: entity.imageUrl }} style={styles.avatar} /> : <View style={styles.avatarPlaceholder}><Text style={styles.avatarLetter}>{entity.title.slice(0, 1)}</Text></View>}
          <View style={styles.identityCopy}><Text accessibilityRole="header" style={styles.title}>{entity.title}</Text>{entity.badge ? <Text style={styles.meta}>{entity.badge}</Text> : null}</View>
        </View>
        <Text style={styles.body}>{entity.subtitle || "创作者介绍暂不可用。"}</Text>
        <View style={styles.stats}>{["作品", "粉丝", "商品"].map((label) => <View key={label} style={styles.stat}><Text style={styles.statValue}>—</Text><Text style={styles.meta}>{label}</Text></View>)}</View>
        <Pressable accessibilityRole="button" onPress={() => setShareVisible(true)} style={styles.shareProfile}><Text style={styles.inverseLabel}>分享主页</Text></Pressable>
        <View style={styles.tabs}>{([{ key: "content", label: "作品" }, { key: "product", label: "商品" }, { key: "about", label: "介绍" }] as const).map((item) => <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: tab === item.key }} onPress={() => setTab(item.key)} style={[styles.tab, tab === item.key && styles.activeTab]}><Text style={tab === item.key ? styles.label : styles.meta}>{item.label}</Text></Pressable>)}</View>
      </View> : <View style={styles.about}><Text style={styles.heading}>店铺介绍</Text><Text style={styles.body}>{entity.subtitle || "店铺还未填写介绍。"}</Text></View>}
      {tab === "about" ? <View style={styles.about}><Text style={styles.heading}>关于创作者</Text><Text style={styles.body}>{entity.subtitle || "创作者介绍暂不可用。"}</Text></View> : !relatedSearch ? <View style={styles.about}><Text style={styles.heading}>{tab === "content" ? "作品" : "商品"}</Text><Text style={styles.empty}>{tab === "content" ? "作品信息暂不可用" : "商品信息暂不可用"}</Text></View> : <View style={styles.results}>
        <Text accessibilityRole="header" style={styles.heading}>{tab === "content" ? "相关作品搜索" : "相关商品搜索"}</Text>
        {search.state.status === "loading" ? <ActivityIndicator accessibilityLabel="正在搜索" color={colors.ink} /> : null}
        {search.state.status === "error" ? <View style={styles.state}><Text style={styles.body}>暂时无法加载</Text><Pressable accessibilityRole="button" onPress={search.retry} style={styles.retry}><Text style={styles.label}>重新加载</Text></Pressable></View> : null}
        {search.state.status === "empty" ? <Text style={styles.empty}>暂无相关{tab === "content" ? "作品" : "商品"}</Text> : null}
        {page?.items.filter((item) => item.type === tab).map((item) => <Pressable key={`${item.type}:${item.id}`} accessibilityRole="button" accessibilityLabel={`查看${item.type === "content" ? "作品" : "商品"}${item.title}`} disabled={item.type === "content" ? !onOpenContent : !onOpenProduct} onPress={() => item.type === "content" ? onOpenContent?.(item.contentId ?? item.target.resourceId) : onOpenProduct?.(item.target.resourceId)} style={({ pressed }) => [styles.result, pressed && styles.pressed]}>
          {item.imageUrl ? <Image accessibilityLabel={`${item.title}图片`} source={{ uri: item.imageUrl }} style={styles.resultImage} /> : <View style={styles.resultPlaceholder}><Text style={styles.meta}>IDO</Text></View>}
          <View style={styles.resultCopy}><Text style={styles.heading}>{item.title}</Text>{item.subtitle ? <Text style={styles.meta}>{item.subtitle}</Text> : null}{item.product ? <Text style={styles.heading}>{item.product.currency === "CNY" ? "¥" : `${item.product.currency} `}{item.product.basePrice.toLocaleString("zh-CN")}</Text> : null}</View>
          <AppIcon name="chevron-right" color={colors.muted} size={16} />
        </Pressable>)}
        {search.pageFailure ? <Text accessibilityRole="alert" style={styles.meta}>更多结果加载失败，请重试。</Text> : null}
        {page?.nextCursor && !page.capped ? <Pressable accessibilityRole="button" disabled={search.loadingMore} onPress={search.loadMore} style={styles.more}><Text style={styles.label}>{search.loadingMore ? "正在加载…" : "加载更多"}</Text></Pressable> : null}
      </View>}
    </ScrollView>
    <ShareSheet title={entity.title} visible={shareVisible} onClose={() => setShareVisible(false)} />
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg },
  hero: { minHeight: 216, justifyContent: "flex-end", backgroundColor: colors.ink }, creatorHero: { minHeight: 166 },
  heroImage: { ...StyleSheet.absoluteFill, width: undefined, height: undefined }, shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.story },
  heroAction: { position: "absolute", top: spacing.xs, width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.imageShadeStrong, alignItems: "center", justifyContent: "center" }, back: { left: spacing.xs }, share: { right: spacing.xs },
  heroCopy: { padding: spacing.md, paddingTop: 84, gap: spacing.xs }, heroBadge: { ...typography.label, color: colors.inverseMuted }, heroTitle: { ...typography.title, color: colors.inverse }, heroMeta: { ...typography.small, color: colors.inverseMuted },
  creatorSummary: { backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, marginTop: -spacing.lg, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  creatorIdentity: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: -spacing.xxl }, identityCopy: { flex: 1, minWidth: 0, paddingTop: spacing.xl },
  avatar: { width: 86, height: 86, borderRadius: radii.pill, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.softFill }, avatarPlaceholder: { width: 86, height: 86, borderRadius: radii.pill, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" }, avatarLetter: { ...typography.title, color: colors.ink },
  title: { ...typography.title, color: colors.ink }, heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.muted, marginTop: spacing.sm }, meta: { ...typography.small, color: colors.muted }, label: { ...typography.label, color: colors.ink }, inverseLabel: { ...typography.label, color: colors.inverse },
  stats: { flexDirection: "row", marginVertical: spacing.md }, stat: { flex: 1, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: spacing.xs }, statValue: { ...typography.heading, color: colors.ink },
  shareProfile: { minHeight: touchTargets.minimum, backgroundColor: colors.ink, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row", marginTop: spacing.md }, tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" }, activeTab: { borderBottomWidth: 2, borderBottomColor: colors.ink },
  about: { margin: spacing.md, marginBottom: 0, padding: spacing.md, minHeight: 116, borderRadius: radii.xl, backgroundColor: colors.surface }, results: { padding: spacing.md, gap: spacing.sm },
  state: { alignItems: "center", padding: spacing.lg }, empty: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.xl }, retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.md },
  result: { minHeight: 104, borderRadius: radii.md, padding: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm }, resultImage: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill }, resultPlaceholder: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" }, resultCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  more: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.xl, alignSelf: "center", borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center" }, pressed: { opacity: 0.65 },
});
