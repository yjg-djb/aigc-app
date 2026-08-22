import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  ImageBackground,
  type ImageSourcePropType,
  type LayoutChangeEvent,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import type { ConsumerRoute } from "../../shared/navigation/routes";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { SearchGlyph } from "../../shared/ui/Primitives";

const copy = zhCN.entries.discover;
const avatar = require("../../../assets/ido-auth-original.png");

type Product = {
  id: string;
  title: string;
  meta: string;
  image: ImageSourcePropType;
};

type Story = {
  id: string;
  poster: ImageSourcePropType;
  title: string;
  body: string;
  topic: string;
  creatorMeta: string;
  products: readonly Product[];
};

const products = {
  lava: {
    id: "lava",
    title: "极昼机能套装",
    meta: "高反差雪场配色 · 可继续创作",
    image: require("../../../assets/ski-lava-ridge.webp"),
  },
  glacier: {
    id: "polar",
    title: "冰川轻量外套",
    meta: "低饱和层次 · 通勤机能",
    image: require("../../../assets/ski-polar-glacier.webp"),
  },
  black: {
    id: "shell",
    title: "城市锋面硬壳",
    meta: "克制黑色 · 夜间结构线",
    image: require("../../../assets/technical-shell-black.webp"),
  },
  lilac: {
    id: "lilac",
    title: "雾紫轻量内搭",
    meta: "柔和层次 · 日常叠穿",
    image: require("../../../assets/longsleeve-lilac.webp"),
  },
} satisfies Record<string, Product>;

const stories: readonly Story[] = [
  {
    id: "snowline",
    poster: require("../../../assets/ski-campaign.webp"),
    ...copy.stories[0],
    products: [products.lava, products.glacier, products.black],
  },
  {
    id: "glacier",
    poster: require("../../../assets/model-male-east-asian.webp"),
    ...copy.stories[1],
    products: [products.glacier, products.lilac, products.lava],
  },
  {
    id: "city",
    poster: require("../../../assets/technical-shell-black.webp"),
    ...copy.stories[2],
    products: [products.black, products.lilac, products.glacier],
  },
];

function RailAction({ symbol, value, active = false, onPress }: { symbol: string; value?: string; active?: boolean; onPress?: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={value ?? symbol} onPress={onPress} style={styles.railAction}>
      <Text style={[styles.railSymbol, active && styles.railSymbolActive]}>{symbol}</Text>
      {value ? <Text style={styles.railValue}>{value}</Text> : null}
    </Pressable>
  );
}

type SheetState = "collapsed" | "half" | "full";

function RelatedProductSheet({ items, onCheckout, onCustomize, onOpenProduct }: { items: readonly Product[]; onCheckout: (id: string) => void; onCustomize: () => void; onOpenProduct: (id: string) => void }) {
  const [state, setState] = useState<SheetState>("collapsed");
  const [quickBuy, setQuickBuy] = useState<Product>();
  const expanded = state !== "collapsed";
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
    <View style={[styles.productSheet, state === "half" && styles.productSheetHalf, state === "full" && styles.productSheetFull]}>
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
              <Text style={styles.sheetChevron}>{state === "full" ? "⌄" : "⌃"}</Text>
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
              <Pressable accessibilityRole="button" onPress={() => onOpenProduct(item.id)} style={styles.productCard}>
                <Image source={item.image} resizeMode="cover" style={styles.productImage} />
                <View style={styles.productCardShade} />
                <Text style={styles.productIndex}>0{index + 1}</Text>
                <View style={styles.productCopy}>
                  <Text numberOfLines={1} style={styles.productTitle}>{item.title}</Text>
                  <Text numberOfLines={1} style={styles.productMeta}>{item.meta}</Text>
                </View>
                <View style={styles.productActions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`购买${item.title}`} onPress={() => setQuickBuy(item)} style={styles.productBuy}><Text style={styles.productBuyText}>购买</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`定制${item.title}`} onPress={onCustomize} style={styles.productCustomize}><Text style={styles.productCustomizeText}>定制同款</Text></Pressable>
                </View>
              </Pressable>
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
          <Text style={styles.collapsedArrow}>⌃</Text>
        </Pressable>
      )}
      <Modal animationType="slide" onRequestClose={() => setQuickBuy(undefined)} transparent visible={Boolean(quickBuy)}>
        <View style={styles.modalRoot}><Pressable accessibilityLabel="关闭购买面板" onPress={() => setQuickBuy(undefined)} style={styles.scrim} /><View style={styles.quickBuySheet}><View style={styles.actionHandle} /><View style={styles.quickBuyHeader}>{quickBuy ? <Image source={quickBuy.image} style={styles.quickBuyImage} /> : null}<View style={styles.quickBuyCopy}><Text numberOfLines={1} style={styles.quickBuyTitle}>{quickBuy?.title}</Text><Text style={styles.quickBuyMeta}>{quickBuy?.meta} · 现货同款</Text></View><Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={() => setQuickBuy(undefined)} style={styles.actionClose}><Text style={styles.actionCloseText}>×</Text></Pressable></View><View style={styles.quickBuyCost}><View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>购买方式</Text><Text style={styles.quickBuyValue}>购买模板成品</Text></View><View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>定制服务</Text><Text style={styles.quickBuyValue}>¥0</Text></View><View style={styles.quickBuyRow}><Text style={styles.quickBuyLabel}>顺丰配送</Text><Text style={styles.quickBuyValue}>已包含</Text></View></View><View style={styles.quickBuyActions}><Pressable onPress={() => { if (!quickBuy) return; const id = quickBuy.id; setQuickBuy(undefined); onOpenProduct(id); }} style={styles.quickBuySecondary}><Text style={styles.quickBuySecondaryText}>查看详情</Text></Pressable><Pressable onPress={() => { if (!quickBuy) return; const id = quickBuy.id; setQuickBuy(undefined); onCheckout(id); }} style={styles.quickBuyPrimary}><Text style={styles.quickBuyPrimaryText}>✓ 确认购买</Text></Pressable></View></View></View>
      </Modal>
    </View>
  );
}

function StoryPage({ item, height, activeTab, followed, storyIndex, onSelectStory, onTabChange, onToggleFollow, onCheckout, onCustomize, onOpen, onOpenProduct }: { item: Story; height: number; activeTab: number; followed: boolean; storyIndex: number; onSelectStory: (index: number) => void; onTabChange: (index: number) => void; onToggleFollow: () => void; onCheckout: (id: string) => void; onCustomize: () => void; onOpen: (route: ConsumerRoute) => void; onOpenProduct: (id: string) => void }) {
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(true);
  const [paused, setPaused] = useState(false);
  const [musicOn, setMusicOn] = useState(true);
  const [panel, setPanel] = useState<"comments" | "share" | null>(null);
  const [comment, setComment] = useState("");
  const [copied, setCopied] = useState(false);
  const [submittedComments, setSubmittedComments] = useState<string[]>([]);
  const [shareStatus, setShareStatus] = useState("");
  const compactHeight = height < 690;

  return (
    <ImageBackground source={item.poster} resizeMode="cover" style={[styles.storyPage, { height }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={paused ? "继续播放" : "暂停播放"} onPress={() => setPaused((value) => !value)} style={StyleSheet.absoluteFill} />
      {paused ? <View pointerEvents="none" style={styles.pauseIndicator}><Text style={styles.pauseIndicatorText}>▶</Text></View> : null}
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
          <SearchGlyph color={colors.inverse} />
        </Pressable>
      </View>

      <View style={[styles.rail, compactHeight && styles.railCompact]}>
        <Pressable accessibilityRole="button" accessibilityLabel={followed ? "取消关注" : "关注创作者"} onPress={onToggleFollow} style={styles.avatarWrap}>
          <Image source={avatar} style={styles.avatar} />
          <View style={[styles.follow, followed && styles.followActive]}><Text style={[styles.followText, followed && styles.followTextActive]}>{followed ? "✓" : "＋"}</Text></View>
        </Pressable>
        <RailAction active={liked} onPress={() => setLiked((value) => !value)} symbol="♥" value={copy.stats.likes} />
        <RailAction onPress={() => setPanel("comments")} symbol="▰" value={copy.stats.comments} />
        <RailAction active={saved} onPress={() => setSaved((value) => !value)} symbol="★" value={saved ? copy.stats.saves : "收藏"} />
        <RailAction onPress={() => setPanel("share")} symbol="⌘" value="分享" />
        <Pressable accessibilityRole="button" accessibilityLabel={musicOn ? "关闭背景音乐" : "开启背景音乐"} accessibilityState={{ checked: musicOn }} onPress={() => setMusicOn((value) => !value)} style={[styles.music, musicOn && styles.musicActive]}><Text style={styles.musicText}>{musicOn ? "♪" : "×"}</Text></Pressable>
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
          <Text style={styles.creatorArrow}>›</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => onOpen("content-detail")}>
          <Text style={styles.topic}>{item.topic}</Text>
          <Text style={styles.title}>{item.title}</Text>
          <Text numberOfLines={2} style={styles.body}>{item.body}</Text>
        </Pressable>
      </View>

      <RelatedProductSheet items={item.products} onCheckout={onCheckout} onCustomize={onCustomize} onOpenProduct={onOpenProduct} />

      <Modal animationType="slide" onRequestClose={() => setPanel(null)} transparent visible={panel !== null}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭面板" onPress={() => setPanel(null)} style={styles.scrim} />
          <View style={styles.actionSheet}>
            <View style={styles.actionHandle} />
            <View style={styles.actionHeader}>
              <Text style={styles.actionTitle}>{panel === "comments" ? `评论 ${copy.stats.comments}` : "分享"}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={() => setPanel(null)} style={styles.actionClose}><Text style={styles.actionCloseText}>×</Text></Pressable>
            </View>
            {panel === "comments" ? (
              <>
                <View style={styles.commentList}>
                  <View style={styles.commentRow}><Image source={avatar} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>山野同行者</Text><Text style={styles.commentText}>两套颜色在雪面上都很清楚，动态镜头很有力量。</Text><Text style={styles.commentMeta}>2 小时前 · 赞 36</Text></View></View>
                  <View style={styles.commentRow}><Image source={require("../../../assets/model-female-bob.webp")} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>Mia</Text><Text style={styles.commentText}>想看冰川白版本的侧面细节。</Text><Text style={styles.commentMeta}>5 小时前 · 赞 18</Text></View></View>
                  {submittedComments.map((text, index) => <View key={`${text}-${index}`} style={styles.commentRow}><Image source={avatar} style={styles.commentAvatar} /><View style={styles.commentCopy}><Text style={styles.commentName}>演示用户</Text><Text style={styles.commentText}>{text}</Text><Text style={styles.commentMeta}>刚刚</Text></View></View>)}
                </View>
                <View style={styles.commentComposer}><TextInput value={comment} onChangeText={setComment} placeholder="说点什么……" placeholderTextColor={colors.quiet} style={styles.commentInput} /><Pressable accessibilityRole="button" accessibilityState={{ disabled: !comment.trim() }} disabled={!comment.trim()} onPress={() => { const text = comment.trim(); if (!text) return; setSubmittedComments((current) => [...current, text]); setComment(""); }} style={[styles.commentSend, !comment.trim() && styles.commentSendDisabled]}><Text style={styles.commentSendText}>发送</Text></Pressable></View>
              </>
            ) : (
              <>
                <View style={styles.shareGrid}>{([["↗", "微信好友"], ["◌", "朋友圈"], ["▱", "生成海报"], ["⌘", "复制链接"]] as const).map(([icon, label]) => <Pressable key={label} accessibilityRole="button" onPress={() => { if (label === "复制链接") setCopied(true); else setShareStatus(label === "生成海报" ? "海报已生成" : `${label}分享已准备`); }} style={styles.shareAction}><View style={styles.shareIcon}><Text style={styles.shareIconText}>{icon}</Text></View><Text style={styles.shareLabel}>{label}</Text></Pressable>)}</View>
                {copied ? <View style={styles.copySuccess}><Text style={styles.copySuccessText}>✓ 链接已复制</Text></View> : null}
                {shareStatus ? <Pressable onPress={() => setShareStatus("")} style={styles.copySuccess}><Text style={styles.copySuccessText}>✓ {shareStatus}</Text></Pressable> : null}
              </>
            )}
          </View>
        </View>
      </Modal>
    </ImageBackground>
  );
}

export function DiscoverScreen({ onCheckout, onCustomize, onOpen, onOpenProduct }: { onCheckout: (id: string) => void; onCustomize: () => void; onOpen: (route: ConsumerRoute) => void; onOpenProduct: (id: string) => void }) {
  const listRef = useRef<FlatList<Story>>(null);
  const [feedHeight, setFeedHeight] = useState(0);
  const [activeTab, setActiveTab] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [storyIndex, setStoryIndex] = useState(0);

  const onLayout = (event: LayoutChangeEvent) => setFeedHeight(event.nativeEvent.layout.height);

  return (
    <View onLayout={onLayout} style={styles.screen}>
      {feedHeight ? (
        activeTab === 1 && !followed ? <View style={[styles.followingEmpty, { height: feedHeight }]}><View style={styles.emptyTopBar}><View accessibilityRole="tablist" style={styles.tabs}>{copy.tabs.map((tab, index) => <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: index === activeTab }} onPress={() => setActiveTab(index)} style={styles.tab}><Text style={[styles.tabText, index === activeTab && styles.tabTextActive]}>{tab}</Text>{index === activeTab ? <View style={styles.tabIndicator} /> : null}</Pressable>)}</View><Pressable accessibilityRole="button" accessibilityLabel="搜索" onPress={() => onOpen("search")} style={styles.searchButton}><SearchGlyph color={colors.inverse} /></Pressable></View><View style={styles.followingEmptyIcon}><Text style={styles.followingEmptyIconText}>◎</Text></View><Text style={styles.followingEmptyTitle}>还没有关注内容</Text><Text style={styles.followingEmptyBody}>先在推荐页关注喜欢的创作者，{`\n`}他们的新作品会出现在这里。</Text><Pressable onPress={() => setActiveTab(0)} style={styles.followingEmptyButton}><Text style={styles.followingEmptyButtonText}>返回推荐</Text></Pressable></View> : <FlatList
          ref={listRef}
          data={stories}
          keyExtractor={(item) => item.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => ({ length: feedHeight, offset: feedHeight * index, index })}
          onMomentumScrollEnd={(event) => setStoryIndex(Math.max(0, Math.min(stories.length - 1, Math.round(event.nativeEvent.contentOffset.y / feedHeight))))}
          renderItem={({ item }) => <StoryPage item={item} height={feedHeight} activeTab={activeTab} followed={followed} storyIndex={storyIndex} onSelectStory={(index) => { setStoryIndex(index); listRef.current?.scrollToIndex({ index, animated: true }); }} onTabChange={setActiveTab} onToggleFollow={() => setFollowed((value) => !value)} onCheckout={onCheckout} onCustomize={onCustomize} onOpen={onOpen} onOpenProduct={onOpenProduct} />}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  storyPage: { backgroundColor: colors.ink, overflow: "hidden" },
  pauseIndicator: { position: "absolute", left: "50%", top: "45%", width: 58, height: 58, marginLeft: -29, marginTop: -29, borderRadius: 29, backgroundColor: colors.darkGlass, alignItems: "center", justifyContent: "center" },
  pauseIndicatorText: { color: colors.inverse, fontSize: 22, marginLeft: 3 },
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
  tab: { minHeight: 42, justifyContent: "center", alignItems: "center" },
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
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(15,15,15,0.30)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  rail: { position: "absolute", right: 8, bottom: 142, alignItems: "center", gap: 7 },
  railCompact: { bottom: 132, gap: 5 },
  railAction: { minWidth: 44, minHeight: 42, alignItems: "center", justifyContent: "center" },
  railSymbol: { color: colors.inverse, fontSize: 28, lineHeight: 31, fontWeight: "600", textShadowColor: "rgba(0,0,0,0.45)", textShadowRadius: 5 },
  railSymbolActive: { color: "#FF4D67" },
  railValue: { ...typography.label, color: colors.inverse, marginTop: 1, textShadowColor: "rgba(0,0,0,0.65)", textShadowRadius: 5 },
  avatarWrap: { marginBottom: spacing.xs },
  avatar: { width: 42, height: 42, borderRadius: 21, borderWidth: 2, borderColor: colors.inverse },
  follow: { position: "absolute", bottom: -7, left: 14, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.inverse, alignItems: "center", justifyContent: "center" },
  followActive: { backgroundColor: colors.teal },
  followText: { color: colors.ink, fontSize: 12, lineHeight: 14, fontWeight: "900" },
  followTextActive: { color: colors.inverse, fontSize: 9 },
  music: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(17,17,17,0.64)", borderWidth: 4, borderColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
  musicActive: { borderColor: "rgba(255,255,255,0.44)", backgroundColor: "rgba(17,17,17,0.78)" },
  musicText: { color: colors.inverse, fontSize: 17, lineHeight: 19 },
  storyProgress: { position: "absolute", left: 8, top: "43%", alignItems: "center" },
  storyProgressTarget: { width: 24, minHeight: 18, alignItems: "center", justifyContent: "center" },
  storyProgressBar: { width: 2, height: 9, borderRadius: 1, backgroundColor: "rgba(255,255,255,0.34)" },
  storyProgressBarActive: { height: 22, backgroundColor: colors.inverse },
  storyProgressText: { ...typography.utility, color: colors.inverseMuted, marginTop: 3, textShadowColor: colors.deepScrim, textShadowRadius: 4 },
  storyCopy: { position: "absolute", left: spacing.sm, right: 66, bottom: 88 },
  storyCopyCompact: { bottom: 84 },
  creatorRow: { alignSelf: "flex-start", minHeight: 34, maxWidth: 230, flexDirection: "row", alignItems: "center", marginBottom: 5, paddingRight: 10, borderRadius: 18, backgroundColor: colors.darkGlass },
  creatorAvatar: { width: 30, height: 30, borderRadius: 15, margin: 2, borderWidth: 1, borderColor: colors.inverseMuted },
  creatorCopy: { flex: 1, marginLeft: 8 },
  creator: { ...typography.small, color: colors.inverse, fontWeight: "800", textShadowColor: "rgba(0,0,0,0.72)", textShadowRadius: 5 },
  creatorMeta: { ...typography.utility, color: colors.inverseMuted, textShadowColor: colors.deepScrim, textShadowRadius: 5 },
  creatorArrow: { color: colors.inverseMuted, fontSize: 18, lineHeight: 20, marginLeft: 4 },
  title: { fontSize: 23, lineHeight: 29, fontWeight: "900", letterSpacing: -0.45, color: colors.inverse, textShadowColor: colors.deepScrim, textShadowRadius: 6 },
  body: { ...typography.small, color: "rgba(255,255,255,0.92)", marginTop: 3, maxWidth: 300, textShadowColor: "rgba(0,0,0,0.72)", textShadowRadius: 5 },
  topic: { ...typography.utility, color: colors.inverseMuted, fontWeight: "700", marginBottom: 1, textShadowColor: colors.deepScrim, textShadowRadius: 5 },
  productSheet: { position: "absolute", left: 0, right: 0, bottom: 0, height: 78, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: "rgba(252,252,252,0.98)", overflow: "hidden" },
  productSheetHalf: { height: 330 },
  productSheetFull: { height: "76%" },
  sheetHeader: { paddingHorizontal: 14, paddingTop: 5, paddingBottom: 7 },
  sheetHandle: { alignSelf: "center", width: 34, height: 3, borderRadius: 2, backgroundColor: "rgba(17,17,17,0.22)" },
  sheetHeadingRow: { minHeight: 35, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetEyebrow: { ...typography.label, color: colors.ink },
  sheetHint: { ...typography.utility, color: colors.muted, marginTop: -1 },
  sheetChevron: { color: colors.ink, fontSize: 18, lineHeight: 20, fontWeight: "800" },
  productCollapsedRow: { flex: 1, paddingHorizontal: 9, paddingVertical: 8, flexDirection: "row", alignItems: "center" },
  collapsedCopy: { flex: 1, minWidth: 0, marginLeft: spacing.sm },
  collapsedTitle: { ...typography.small, color: colors.ink, fontWeight: "800", fontSize: 13, lineHeight: 18 },
  collapsedMeta: { ...typography.utility, color: colors.muted, marginTop: 2 },
  collapsedCount: { ...typography.utility, color: colors.muted, fontWeight: "700", marginRight: 3 },
  collapsedArrow: { color: colors.muted, fontSize: 13, lineHeight: 16, fontWeight: "800", paddingHorizontal: 5 },
  productList: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  productCard: { width: 214, height: 268, borderRadius: radii.lg, overflow: "hidden", backgroundColor: colors.softFill, justifyContent: "flex-end" },
  productImage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, width: undefined, height: undefined },
  productCardShade: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.18)" },
  productIndex: { position: "absolute", left: 12, top: 10, ...typography.utility, color: colors.inverse },
  productCopy: { padding: 13, paddingBottom: 52 },
  productTitle: { ...typography.heading, color: colors.inverse },
  productMeta: { ...typography.utility, color: "rgba(255,255,255,0.76)", marginTop: 2 },
  productActions: { position: "absolute", left: 12, right: 12, bottom: 11, flexDirection: "row", gap: 6 },
  productBuy: { flex: 1, minHeight: 32, borderRadius: radii.pill, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
  productBuyText: { ...typography.label, color: colors.ink, fontWeight: "900" },
  productCustomize: { flex: 1, minHeight: 32, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  productCustomizeText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  actionSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 28 },
  quickBuySheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 28 },
  quickBuyHeader: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 10 },
  quickBuyImage: { width: 56, height: 56, borderRadius: 13 },
  quickBuyCopy: { flex: 1, minWidth: 0 },
  quickBuyTitle: { ...typography.heading, color: colors.ink },
  quickBuyMeta: { ...typography.utility, color: colors.muted, marginTop: 3 },
  quickBuyCost: { borderRadius: 16, backgroundColor: colors.softFill, paddingHorizontal: 13 },
  quickBuyRow: { minHeight: 39, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  quickBuyLabel: { ...typography.small, color: colors.muted },
  quickBuyValue: { ...typography.small, color: colors.ink, fontWeight: "800" },
  quickBuyActions: { flexDirection: "row", gap: 8, marginTop: 15 },
  quickBuySecondary: { flex: 1, minHeight: 46, borderRadius: 15, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  quickBuySecondaryText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  quickBuyPrimary: { flex: 1, minHeight: 46, borderRadius: 15, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  quickBuyPrimaryText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  actionHandle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill },
  actionHeader: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  actionTitle: { ...typography.heading, color: colors.ink },
  actionClose: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  actionCloseText: { color: colors.ink, fontSize: 22, lineHeight: 24 },
  commentList: { gap: 14, paddingBottom: 12 },
  commentRow: { flexDirection: "row", alignItems: "flex-start" },
  commentAvatar: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.softFill },
  commentCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  commentName: { ...typography.small, color: colors.ink, fontWeight: "900" },
  commentText: { ...typography.small, color: colors.secondaryInk, marginTop: 3 },
  commentMeta: { ...typography.utility, color: colors.quiet, marginTop: 4 },
  commentComposer: { minHeight: 50, borderRadius: 15, backgroundColor: colors.softFill, paddingHorizontal: 10, flexDirection: "row", alignItems: "center" },
  commentInput: { flex: 1, ...typography.small, color: colors.ink },
  commentSend: { minHeight: 34, borderRadius: 12, backgroundColor: colors.ink, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  commentSendDisabled: { opacity: 0.3 },
  commentSendText: { ...typography.label, color: colors.inverse },
  shareGrid: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8 },
  shareAction: { width: "24%", alignItems: "center" },
  shareIcon: { width: 50, height: 50, borderRadius: 17, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  shareIconText: { color: colors.ink, fontSize: 20, lineHeight: 23 },
  shareLabel: { ...typography.label, color: colors.secondaryInk, marginTop: 7 },
  copySuccess: { minHeight: 40, borderRadius: 13, backgroundColor: "#ECFDF5", alignItems: "center", justifyContent: "center", marginTop: 12 },
  copySuccessText: { ...typography.small, color: colors.success, fontWeight: "900" },
  followingEmpty: { backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  emptyTopBar: { position: "absolute", left: 0, right: 0, top: 0, minHeight: 58, paddingHorizontal: spacing.md, paddingTop: spacing.xs, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  followingEmptyIcon: { width: 66, height: 66, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  followingEmptyIconText: { color: colors.inverseMuted, fontSize: 27 },
  followingEmptyTitle: { ...typography.heading, color: colors.inverse, marginTop: 16 },
  followingEmptyBody: { ...typography.small, color: colors.inverseMuted, textAlign: "center", marginTop: 5 },
  followingEmptyButton: { minHeight: 40, borderRadius: radii.pill, backgroundColor: colors.surface, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 16 },
  followingEmptyButtonText: { ...typography.small, color: colors.ink, fontWeight: "900" },
});
