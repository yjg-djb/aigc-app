import { AppModal as Modal } from "../../shared/ui/AppModal";
import { SheetSurface, SheetKeyboardSurface } from "../../shared/ui/AppModal";
import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  ImageBackground,
  type LayoutChangeEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { formatMoney } from "../../shared/commerce/money.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon, type AppIconName } from "../../shared/ui/AppIcon";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { SearchGlyph } from "../../shared/ui/Primitives";
import { ShareSheet } from "../../shared/ui/ShareSheet";
import { discoverStories as stories, type DiscoverProduct as Product, type DiscoverStory as Story } from "./discoverPreviewData";
import { PublicDiscoverScreen } from "./PublicDiscoverScreen.tsx";

const copy = zhCN.entries.discover;
const avatar = require("../../../assets/ido-auth-original.png");

function RailAction({ icon, value, active = false, accessibilityLabel, accessibilityHint, onPress }: { icon: AppIconName; value?: string; active?: boolean; accessibilityLabel: string; accessibilityHint?: string; onPress?: () => void }) {
  const activeColor = icon === "bookmark" ? colors.gold : colors.railLike;
  return (
    <Pressable accessibilityHint={accessibilityHint} accessibilityLabel={accessibilityLabel} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.railAction, pressed && styles.pressed]}>
      <View style={styles.railIcon}><AppIcon color={active ? activeColor : colors.inverse} filled name={icon} size={26} /></View>
      {value ? <Text style={styles.railValue}>{value}</Text> : null}
    </Pressable>
  );
}

type SheetState = "collapsed" | "half" | "full";

function RelatedProductSheet({ items, onCheckout, onCustomize, onOpenProduct }: { items: readonly Product[]; onCheckout: (id: string) => void; onCustomize: () => void; onOpenProduct: (id: string) => void }) {
  const reducedMotion = useReducedMotion();
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const [state, setState] = useState<SheetState>("collapsed");
  const [quickBuy, setQuickBuy] = useState<Product>();
  const expanded = state !== "collapsed";
  const productSheetHeight = state === "collapsed"
    ? layoutPolicy.isLargeText ? 112 : 78
    : state === "half"
      ? Math.min(Math.round(viewport.height * (layoutPolicy.isLargeText ? 0.6 : 0.5)), layoutPolicy.isLargeText ? 430 : 330)
      : layoutPolicy.isLargeText ? "82%" : "76%";
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 7 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy < -24) setState((current) => current === "collapsed" ? "half" : "full");
          if (gesture.dy > 24) setState((current) => current === "full" ? "half" : "collapsed");
        },
      }),
    [],
  );

  return (
    <View style={[styles.productSheet, { height: productSheetHeight }]}>
      {expanded ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="收起关联产品"
            accessibilityState={{ expanded: true }}
            onPress={() => setState((current) => current === "full" ? "half" : "collapsed")}
            style={styles.sheetHeader}
            {...responder.panHandlers}
          >
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeadingRow}>
              <View>
                <Text style={styles.sheetEyebrow}>{copy.sheetTitle}</Text>
                <Text style={styles.sheetHint}>{copy.sheetExpandedHint}</Text>
              </View>
              <AppIcon color={colors.ink} name={state === "full" ? "chevron-down" : "chevron-up"} size={18} />
            </View>
          </Pressable>
          <FlatList
            data={items}
            horizontal
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            snapToInterval={222}
            decelerationRate="fast"
            contentContainerStyle={styles.productList}
            renderItem={({ item, index }) => (
              <View style={styles.productCard}>
                <Image accessible={false} source={item.image} resizeMode="cover" style={styles.productImage} />
                <View style={styles.productCardShade} />
                <Pressable accessibilityHint="打开商品详情" accessibilityLabel={`${item.title}，${item.meta}`} accessibilityRole="button" onPress={() => onOpenProduct(item.id)} style={({ pressed }) => [styles.productDetails, pressed && styles.pressed]}>
                  <Text style={styles.productIndex}>0{index + 1}</Text>
                  <View style={styles.productCopy}>
                    <Text numberOfLines={1} style={styles.productTitle}>{item.title}</Text>
                    <Text numberOfLines={1} style={styles.productMeta}>{item.meta}</Text>
                  </View>
                </Pressable>
                <View style={styles.productActions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`购买${item.title}`} onPress={() => setQuickBuy(item)} style={({ pressed }) => [styles.productBuy, pressed && styles.pressed]}><Text style={styles.productBuyText}>购买</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`定制${item.title}`} onPress={onCustomize} style={({ pressed }) => [styles.productCustomize, pressed && styles.pressed]}><Text style={styles.productCustomizeText}>定制同款</Text></Pressable>
                </View>
              </View>
            )}
          />
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="展开关联产品"
          accessibilityState={{ expanded: false }}
          onPress={() => setState("half")}
          style={styles.productCollapsedRow}
          {...responder.panHandlers}
        >
          <View style={styles.collapsedCopy}>
            <Text numberOfLines={1} style={styles.collapsedTitle}>{copy.sheetTitle}</Text>
            <Text numberOfLines={1} style={styles.collapsedMeta}>{copy.sheetCollapsedHint}</Text>
          </View>
          <Text style={styles.collapsedCount}>{items.length} 件</Text>
          <View style={styles.collapsedArrow}><AppIcon color={colors.muted} name="chevron-up" size={14} /></View>
        </Pressable>
      )}
      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setQuickBuy(undefined)} transparent visible={Boolean(quickBuy)}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭购买面板" accessibilityRole="button" onPress={() => setQuickBuy(undefined)} style={styles.scrim} />
          <SheetSurface accessibilityViewIsModal style={[styles.quickBuySheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <ScrollView contentContainerStyle={styles.quickBuyContent} showsVerticalScrollIndicator={false}>
              <View style={styles.actionHandle} />
              <View style={styles.quickBuyHeader}>
                {quickBuy ? <Image accessible={false} source={quickBuy.image} style={styles.quickBuyImage} /> : null}
                <View style={styles.quickBuyCopy}><Text numberOfLines={1} style={styles.quickBuyTitle}>{quickBuy?.title}</Text><Text style={styles.quickBuyMeta}>{quickBuy?.meta} · 本地商品预览</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="关闭" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setQuickBuy(undefined)} style={({ pressed }) => [styles.actionClose, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={20} /></Pressable>
              </View>
              <LocalPreviewNotice message={zhCN.boundaries.localCommerce} style={styles.quickBuyBoundary} />
              <View style={styles.quickBuyCost}><View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>购买方式</Text><Text style={styles.quickBuyValue}>购买模板成品</Text></View>{quickBuy?.customizationFee && quickBuy.customizationFee > 0 ? <View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>定制服务</Text><Text style={styles.quickBuyValue}>{formatMoney(quickBuy.customizationFee)}</Text></View> : null}<View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>顺丰配送</Text><Text style={styles.quickBuyValue}>已包含</Text></View></View>
              <View style={styles.quickBuyActions}><Pressable accessibilityRole="button" onPress={() => { if (!quickBuy) return; const id = quickBuy.id; setQuickBuy(undefined); onOpenProduct(id); }} style={styles.quickBuySecondary}><Text style={styles.quickBuySecondaryText}>查看详情</Text></Pressable><Pressable accessibilityHint="打开本地结算演示，不会创建真实订单" accessibilityRole="button" onPress={() => { if (!quickBuy) return; const id = quickBuy.id; setQuickBuy(undefined); onCheckout(id); }} style={styles.quickBuyPrimary}><Text style={styles.quickBuyPrimaryText}>进入结算预览</Text></Pressable></View>
            </ScrollView>
          </SheetSurface>
        </View>
      </Modal>
    </View>
  );
}

function StoryPage({ item, height, activeTab, followed, storyIndex, onSelectStory, onTabChange, onToggleFollow, onCheckout, onCustomize, onOpen, onOpenProduct }: { item: Story; height: number; activeTab: number; followed: boolean; storyIndex: number; onSelectStory: (index: number) => void; onTabChange: (index: number) => void; onToggleFollow: () => void; onCheckout: (id: string) => void; onCustomize: () => void; onOpen: (route: ConsumerRoute) => void; onOpenProduct: (id: string) => void }) {
  const reducedMotion = useReducedMotion();
  const layoutPolicy = resolveMobileLayoutPolicy(useWindowDimensions());
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(true);
  const [paused, setPaused] = useState(false);
  const [musicOn, setMusicOn] = useState(true);
  const [panel, setPanel] = useState<"comments" | null>(null);
  const [shareVisible, setShareVisible] = useState(false);
  const [comment, setComment] = useState("");
  const [submittedComments, setSubmittedComments] = useState<string[]>([]);
  const compactHeight = height < 690;

  return (
    <ImageBackground source={item.poster} resizeMode="cover" style={[styles.storyPage, { height }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={paused ? "继续播放" : "暂停播放"} onPress={() => setPaused((value) => !value)} style={StyleSheet.absoluteFill} />
      {paused ? <View pointerEvents="none" style={styles.pauseIndicator}><AppIcon color={colors.inverse} name="play" size={22} /></View> : null}
      <View style={styles.topBar}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {copy.tabs.map((tab, tabIndex) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: tabIndex === activeTab }}
              onPress={() => onTabChange(tabIndex)}
              style={styles.tab}
            >
              <Text style={[styles.tabText, tabIndex === activeTab && styles.tabTextActive]}>{tab}</Text>
              {tabIndex === activeTab ? <View style={styles.tabIndicator} /> : null}
            </Pressable>
          ))}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="搜索" onPress={() => onOpen("search")} style={styles.searchButton}>
          <SearchGlyph color={colors.inverse} size={22} />
        </Pressable>
      </View>

      <LocalPreviewNotice message={zhCN.boundaries.localInteraction} style={styles.previewNotice} tone="dark" />

      <View style={[styles.rail, compactHeight && styles.railCompact]}>
        <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityRole="button" accessibilityLabel={followed ? "取消本地预览关注" : "在本地预览中关注创作者"} onPress={onToggleFollow} style={({ pressed }) => [styles.avatarWrap, pressed && styles.pressed]}>
          <Image source={avatar} style={styles.avatar} />
          <View style={[styles.follow, followed && styles.followActive]}><AppIcon color={followed ? colors.inverse : colors.ink} name={followed ? "check" : "plus"} size={11} /></View>
        </Pressable>
        <RailAction accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`${liked ? "取消本地预览点赞" : "在本地预览中点赞"}，${copy.stats.likes}`} active={liked} icon="favorite" onPress={() => setLiked((value) => !value)} value={copy.stats.likes} />
        <RailAction accessibilityLabel={`查看评论，${copy.stats.comments} 条`} icon="comment" onPress={() => setPanel("comments")} value={copy.stats.comments} />
        <RailAction accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={saved ? "取消本地预览收藏" : "在本地预览中收藏"} active={saved} icon="bookmark" onPress={() => setSaved((value) => !value)} value={saved ? copy.stats.saves : "收藏"} />
        <RailAction accessibilityLabel="打开分享选项" icon="share" onPress={() => setShareVisible(true)} value="分享" />
        <Pressable accessibilityRole="button" accessibilityLabel={musicOn ? "关闭背景音乐" : "开启背景音乐"} accessibilityState={{ checked: musicOn }} hitSlop={touchTargets.compactIconHitSlop} onPress={() => setMusicOn((value) => !value)} style={({ pressed }) => [styles.music, musicOn && styles.musicActive, pressed && styles.pressed]}><AppIcon color={colors.inverse} name={musicOn ? "music" : "close"} size={17} /></Pressable>
      </View>

      <View accessibilityLabel={`第 ${storyIndex + 1} 条内容，共 ${stories.length} 条`} style={styles.storyProgress}>
        {stories.map((story, index) => (
          <Pressable key={story.id} accessibilityRole="button" accessibilityLabel={`查看第 ${index + 1} 条内容`} onPress={() => onSelectStory(index)} style={styles.storyProgressTarget}>
            <View style={[styles.storyProgressBar, index === storyIndex && styles.storyProgressBarActive]} />
          </Pressable>
        ))}
        <Text style={styles.storyProgressText}>{String(storyIndex + 1).padStart(2, "0")}</Text>
      </View>

      <View style={[styles.storyCopy, compactHeight && styles.storyCopyCompact]}>
        <Pressable accessibilityRole="button" onPress={() => onOpen("creator-detail")} style={styles.creatorRow}>
          <Image source={avatar} style={styles.creatorAvatar} />
          <View style={styles.creatorCopy}>
            <Text style={styles.creator}>{copy.creator}</Text>
            <Text style={styles.creatorMeta}>{item.creatorMeta}</Text>
          </View>
          <AppIcon color={colors.inverse} name="chevron-right" size={18} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => onOpen("content-detail")}>
          <Text style={styles.topic}>{item.topic}</Text>
          <Text style={styles.title}>{item.title}</Text>
          <Text numberOfLines={2} style={styles.body}>{item.body}</Text>
        </Pressable>
      </View>

      <RelatedProductSheet items={item.products} onCheckout={onCheckout} onCustomize={onCustomize} onOpenProduct={onOpenProduct} />

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setPanel(null)} transparent visible={panel !== null}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭面板" accessibilityRole="button" onPress={() => setPanel(null)} style={styles.scrim} />
          <SheetKeyboardSurface behavior={Platform.OS === "ios" ? "padding" : "height"} accessibilityViewIsModal style={[styles.actionSheet, { maxHeight: layoutPolicy.sheetMaxHeight }]}>
            <View style={styles.actionHandle} />
            <View style={styles.actionHeader}>
              <Text style={styles.actionTitle}>评论 {copy.stats.comments}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭" hitSlop={touchTargets.compactIconHitSlop} onPress={() => setPanel(null)} style={({ pressed }) => [styles.actionClose, pressed && styles.pressed]}><AppIcon color={colors.ink} name="close" size={20} /></Pressable>
            </View>
            <LocalPreviewNotice message={zhCN.boundaries.localComments} style={styles.commentBoundary} />
            <ScrollView contentContainerStyle={styles.commentList} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.commentScroll}>
              <View style={styles.commentRow}><Image source={avatar} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>山野同行者</Text><Text style={styles.commentText}>两套颜色在雪面上都很清楚，动态镜头很有力量。</Text><Text style={styles.commentMeta}>2 小时前 · 赞 36</Text></View></View>
              <View style={styles.commentRow}><Image source={require("../../../assets/model-female-bob.webp")} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>Mia</Text><Text style={styles.commentText}>想看冰川白版本的侧面细节。</Text><Text style={styles.commentMeta}>5 小时前 · 赞 18</Text></View></View>
              {submittedComments.map((text, index) => <View key={`${text}-${index}`} style={styles.commentRow}><Image source={avatar} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>本地预览</Text><Text style={styles.commentText}>{text}</Text><Text style={styles.commentMeta}>仅当前预览可见</Text></View></View>)}
            </ScrollView>
            <View style={styles.commentComposer}><TextInput accessibilityHint={zhCN.boundaries.localComments} accessibilityLabel="评论内容" value={comment} onChangeText={setComment} placeholder="添加到本地评论预览……" placeholderTextColor={colors.quiet} style={styles.commentInput} /><Pressable accessibilityHint={zhCN.boundaries.localComments} accessibilityLabel="添加到本地评论预览" accessibilityRole="button" accessibilityState={{ disabled: !comment.trim() }} disabled={!comment.trim()} onPress={() => { const text = comment.trim(); if (!text) return; setSubmittedComments((current) => [...current, text]); setComment(""); }} style={[styles.commentSend, !comment.trim() && styles.commentSendDisabled]}><Text style={styles.commentSendText}>添加</Text></Pressable></View>
          </SheetKeyboardSurface>
        </View>
      </Modal>
      <ShareSheet onClose={() => setShareVisible(false)} title={item.title} visible={shareVisible} />
    </ImageBackground>
  );
}

type DiscoverScreenProps = {
  readonly contentFeedRevision: number;
  readonly resetRevision?: number;
  readonly onCheckout: (id: string) => void;
  readonly onCustomize: () => void;
  readonly onOpen: (route: ConsumerRoute) => void;
  readonly onOpenContent: (contentId: string) => void;
  readonly onOpenProduct: (id: string) => void;
};

export function DiscoverScreen(props: DiscoverScreenProps) {
  return mobileApiConfiguration.status === "configured"
    ? <PublicDiscoverScreen contentFeedRevision={props.contentFeedRevision} resetRevision={props.resetRevision} onOpenContent={props.onOpenContent} onOpenProduct={props.onOpenProduct} onOpenAccount={() => props.onOpen("account-center")} onSearch={() => props.onOpen("search")} onOpenMessages={() => props.onOpen("profile-messages")} onOpenPublishing={() => props.onOpen("content-publishing")} />
    : <PreviewDiscoverScreen {...props} />;
}

function PreviewDiscoverScreen({ onCheckout, onCustomize, onOpen, onOpenProduct }: DiscoverScreenProps) {
  const reducedMotion = useReducedMotion();
  const listRef = useRef<FlatList<Story>>(null);
  const [feedHeight, setFeedHeight] = useState(0);
  const [activeTab, setActiveTab] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);

  const onLayout = (event: LayoutChangeEvent) => setFeedHeight(event.nativeEvent.layout.height);

  return (
    <View onLayout={onLayout} style={styles.screen}>
      {feedHeight ? (
        activeTab === 1 && !followed ? <View style={[styles.followingEmpty, { height: feedHeight }]}><View style={styles.emptyTopBar}><View accessibilityRole="tablist" style={styles.tabs}>{copy.tabs.map((tab, index) => <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: index === activeTab }} onPress={() => setActiveTab(index)} style={styles.tab}><Text style={[styles.tabText, index === activeTab && styles.tabTextActive]}>{tab}</Text>{index === activeTab ? <View style={styles.tabIndicator} /> : null}</Pressable>)}</View><Pressable accessibilityRole="button" accessibilityLabel="搜索" onPress={() => onOpen("search")} style={styles.searchButton}><SearchGlyph color={colors.inverse} size={22} /></Pressable></View><LocalPreviewNotice message={zhCN.boundaries.localInteraction} style={styles.previewNotice} tone="dark" /><View style={styles.followingEmptyIcon}><AppIcon color={colors.inverse} name="favorite" size={28} /></View><Text style={styles.followingEmptyTitle}>还没有本地预览关注</Text><Text style={styles.followingEmptyBody}>推荐页的关注只用于体验界面状态，{`\n`}不会同步到账号或服务器。</Text><Pressable accessibilityRole="button" onPress={() => setActiveTab(0)} style={({ pressed }) => [styles.followingEmptyButton, pressed && styles.pressed]}><Text style={styles.followingEmptyButtonText}>返回推荐</Text></Pressable></View> : <FlatList
          ref={listRef}
          data={stories}
          keyExtractor={(item) => item.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => ({ length: feedHeight, offset: feedHeight * index, index })}
          onMomentumScrollEnd={(event) => setStoryIndex(Math.max(0, Math.min(stories.length - 1, Math.round(event.nativeEvent.contentOffset.y / feedHeight))))}
          renderItem={({ item }) => <StoryPage item={item} height={feedHeight} activeTab={activeTab} followed={followed} storyIndex={storyIndex} onSelectStory={(index) => { setStoryIndex(index); listRef.current?.scrollToIndex({ index, animated: !reducedMotion }); }} onTabChange={setActiveTab} onToggleFollow={() => setFollowed((value) => !value)} onCheckout={onCheckout} onCustomize={onCustomize} onOpen={onOpen} onOpenProduct={onOpenProduct} />}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  storyPage: { backgroundColor: colors.ink, overflow: "hidden" },
  pauseIndicator: { position: "absolute", left: "50%", top: "45%", width: 58, height: 58, marginLeft: -29, marginTop: -29, borderRadius: 29, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center" },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    minHeight: 58,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  tabs: { flexDirection: "row", alignItems: "center", gap: 22 },
  tab: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center" },
  tabText: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "800",
    color: "rgba(255,255,255,0.62)",
    textShadowColor: "rgba(0,0,0,0.48)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  tabTextActive: { color: colors.inverse },
  tabIndicator: { position: "absolute", bottom: 2, width: 18, height: 2, borderRadius: 1, backgroundColor: colors.inverse },
  searchButton: {
    width: touchTargets.minimum,
    height: touchTargets.minimum,
    borderRadius: touchTargets.minimum / 2,
    backgroundColor: "rgba(15,15,15,0.30)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  previewNotice: { position: "absolute", top: 60, left: spacing.md, right: 70 },
  rail: { position: "absolute", right: 8, bottom: 142, alignItems: "center", gap: 7 },
  railCompact: { bottom: 132, gap: 5 },
  railAction: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  railIcon: { width: 31, height: 31, alignItems: "center", justifyContent: "center" },
  railValue: { ...typography.label, color: colors.inverse, marginTop: 1, textShadowColor: "rgba(0,0,0,0.65)", textShadowRadius: 5 },
  avatarWrap: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, marginBottom: spacing.xs, alignItems: "center", justifyContent: "center" },
  avatar: { width: 42, height: 42, borderRadius: 21, borderWidth: 2, borderColor: colors.inverse },
  follow: { position: "absolute", bottom: -7, left: 14, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  followActive: { backgroundColor: colors.teal },
  followText: { color: colors.ink, fontSize: 12, lineHeight: 14, fontWeight: "900" },
  followTextActive: { color: colors.inverse, fontSize: 9 },
  music: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(17,17,17,0.64)", borderWidth: 4, borderColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
  musicActive: { borderColor: "rgba(255,255,255,0.44)", backgroundColor: "rgba(17,17,17,0.78)" },
  musicText: { color: colors.inverse, fontSize: 17, lineHeight: 19 },
  storyProgress: { position: "absolute", left: 8, top: "43%", alignItems: "center" },
  storyProgressTarget: { width: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  storyProgressBar: { width: 2, height: 9, borderRadius: 1, backgroundColor: "rgba(255,255,255,0.34)" },
  storyProgressBarActive: { height: 22, backgroundColor: colors.inverse },
  storyProgressText: { ...typography.utility, color: colors.inverseMuted, marginTop: 3, textShadowColor: colors.deepScrim, textShadowRadius: 4 },
  storyCopy: { position: "absolute", left: spacing.sm, right: 66, bottom: 88 },
  storyCopyCompact: { bottom: 84 },
  creatorRow: { alignSelf: "flex-start", minHeight: touchTargets.minimum, maxWidth: 230, flexDirection: "row", alignItems: "center", marginBottom: 5, paddingRight: 10, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.darkGlass },
  creatorAvatar: { width: 30, height: 30, borderRadius: 15, margin: 2, borderWidth: 1, borderColor: colors.inverseMuted },
  creatorCopy: { flex: 1, marginLeft: 8 },
  creator: { ...typography.small, color: colors.inverse, fontWeight: "800", textShadowColor: "rgba(0,0,0,0.72)", textShadowRadius: 5 },
  creatorMeta: { ...typography.utility, color: colors.inverseMuted, textShadowColor: colors.deepScrim, textShadowRadius: 5 },
  creatorArrow: { color: colors.inverseMuted, fontSize: 18, lineHeight: 20, marginLeft: 4 },
  title: { fontSize: 23, lineHeight: 29, fontWeight: "900", letterSpacing: -0.45, color: colors.inverse, textShadowColor: colors.deepScrim, textShadowRadius: 6 },
  body: { ...typography.small, color: "rgba(255,255,255,0.92)", marginTop: 3, maxWidth: 300, textShadowColor: "rgba(0,0,0,0.72)", textShadowRadius: 5 },
  topic: { ...typography.utility, color: colors.inverseMuted, fontWeight: "700", marginBottom: 1, textShadowColor: colors.deepScrim, textShadowRadius: 5 },
  productSheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: "rgba(252,252,252,0.98)", overflow: "hidden" },
  sheetHeader: { paddingHorizontal: 14, paddingTop: 5, paddingBottom: 7 },
  sheetHandle: { alignSelf: "center", width: 34, height: 3, borderRadius: 2, backgroundColor: "rgba(17,17,17,0.22)" },
  sheetHeadingRow: { minHeight: 35, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetEyebrow: { ...typography.label, color: colors.ink },
  sheetHint: { ...typography.utility, color: colors.muted, marginTop: -1 },
  productCollapsedRow: { flex: 1, paddingHorizontal: 9, paddingVertical: 8, flexDirection: "row", alignItems: "center" },
  collapsedCopy: { flex: 1, minWidth: 0, marginLeft: spacing.sm },
  collapsedTitle: { ...typography.small, color: colors.ink, fontWeight: "800", fontSize: 13, lineHeight: 18 },
  collapsedMeta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  collapsedCount: { ...typography.utility, color: colors.muted, fontWeight: "700", marginRight: 3 },
  collapsedArrow: { paddingHorizontal: 5 },
  productList: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  productCard: { width: 214, height: 268, borderRadius: radii.lg, overflow: "hidden", backgroundColor: colors.softFill, justifyContent: "flex-end" },
  productImage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, width: undefined, height: undefined },
  productCardShade: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.18)" },
  productDetails: { position: "absolute", left: 0, right: 0, top: 0, bottom: 65, justifyContent: "flex-end", padding: 13 },
  productIndex: { position: "absolute", left: 12, top: 10, ...typography.utility, color: colors.inverse },
  productCopy: { minWidth: 0 },
  productTitle: { ...typography.heading, color: colors.inverse },
  productMeta: { ...typography.utility, color: "rgba(255,255,255,0.76)", marginTop: 2 },
  productActions: { position: "absolute", left: 12, right: 12, bottom: 11, flexDirection: "row", gap: spacing.sm },
  productBuy: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  productBuyText: { ...typography.label, color: colors.ink, fontWeight: "900" },
  productCustomize: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productCustomizeText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  actionSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 28 },
  quickBuySheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 28 },
  quickBuyContent: { paddingBottom: spacing.xxs },
  quickBuyHeader: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 10 },
  quickBuyImage: { width: 56, height: 56, borderRadius: 13 },
  quickBuyCopy: { flex: 1, minWidth: 0 },
  quickBuyTitle: { ...typography.heading, color: colors.ink },
  quickBuyMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  quickBuyBoundary: { marginBottom: spacing.sm },
  quickBuyCost: { borderRadius: 16, backgroundColor: colors.softFill, paddingHorizontal: 13 },
  quickBuyRow: { minHeight: 39, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  quickBuyLabel: { ...typography.small, color: colors.muted },
  quickBuyValue: { ...typography.small, color: colors.ink, fontWeight: "800" },
  quickBuyActions: { flexDirection: "row", gap: 8, marginTop: 15 },
  quickBuySecondary: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 15, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  quickBuySecondaryText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  quickBuyPrimary: { flex: 1, minHeight: touchTargets.minimum, borderRadius: 15, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  quickBuyPrimaryText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  actionHandle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  actionHeader: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  actionTitle: { ...typography.heading, color: colors.ink },
  actionClose: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  actionCloseText: { color: colors.ink, fontSize: 22, lineHeight: 24 },
  commentBoundary: { marginBottom: spacing.sm },
  commentScroll: { flexShrink: 1 },
  commentList: { gap: 14, paddingBottom: 12 },
  commentRow: { flexDirection: "row", alignItems: "flex-start" },
  commentAvatar: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.softFill },
  commentCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  commentName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  commentText: { ...typography.small, color: colors.secondaryInk, marginTop: 3 },
  commentMeta: { ...typography.utility, color: colors.muted, marginTop: 4 },
  commentComposer: { minHeight: 50, borderRadius: 15, backgroundColor: colors.softFill, paddingHorizontal: 10, flexDirection: "row", alignItems: "center" },
  commentInput: { flex: 1, ...typography.small, color: colors.ink },
  commentSend: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.ink, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  commentSendDisabled: { opacity: 0.3 },
  commentSendText: { ...typography.label, color: colors.inverse },
  followingEmpty: { backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  emptyTopBar: { position: "absolute", left: 0, right: 0, top: 0, minHeight: 58, paddingHorizontal: spacing.md, paddingTop: spacing.xs, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  followingEmptyIcon: { width: 66, height: 66, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  followingEmptyIconText: { color: colors.inverseMuted, fontSize: 27 },
  followingEmptyTitle: { ...typography.heading, color: colors.inverse, marginTop: 16 },
  followingEmptyBody: { ...typography.small, color: colors.inverseMuted, textAlign: "center", marginTop: 5 },
  followingEmptyButton: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.surface, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 16 },
  followingEmptyButtonText: { ...typography.small, color: colors.ink, fontWeight: "900" },
  pressed: { opacity: 0.62 },
});
