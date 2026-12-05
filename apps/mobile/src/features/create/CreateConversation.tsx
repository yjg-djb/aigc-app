import type { ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { ThinkingText } from "./ThinkingText";
import { canvasExperienceCopy as experience } from "../../shared/messages/canvasExperience";
import { createStudioOverlays as overlayCopy } from "../../shared/messages/createStudioOverlays.zh-CN";
import { designerSessionCopy } from "../../shared/messages/designerSession.zh-CN";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { creationDraftCopy } from "../../shared/messages/creationDrafts.ts";
import { CreatePromptComposer } from "./CreatePromptComposer";
import type { HoldToTalk } from "./useHoldToTalk.ts";
import { useLayoutEffect, useRef, useState } from "react";
import { shopTemplateCopy } from "../../shared/messages/shopTemplates.ts";

export type CreateConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: readonly string[];
  palette: string;
};

export type CreateConversationItem =
  | { id: string; role: "user"; content: string; quote?: string; delivery?: "sending" | "unknown" | "failed" }
  | { id: string; role: "assistant"; content: string; kind: "text" }
  | { id: string; role: "assistant"; content: string; kind: "understanding" }
  | { id: string; role: "assistant"; content: string; kind: "concepts"; concepts: readonly CreateConcept[] }
  | { id: string; role: "assistant"; content: string; kind: "candidate"; image: number };

type Props = {
  toolsExpanded?: boolean; onToolsExpanded?: (value: boolean) => void;
  composing?: boolean;
  inputLocked?: boolean;
  onComposerLayout?: (height: number) => void;
  onPromptFocus?: () => void;
  localPreview?: boolean;
  serviceMessage?: string;
  designerName: string;
  designerAvatar: ImageSourcePropType;
  designerRole: string;
  prompt: string;
  items: readonly CreateConversationItem[];
  quickStarts: readonly string[];
  selectedConceptId: string;
  appliedItemId: string;
  quotedItem?: CreateConversationItem;
  referenceName: string;
  attachments?: ReactNode;
  generating: boolean;
  stageLabel: string;
  generationCredits?: number;
  remainingCredits?: number | null;
  onEditDesigner: () => void;
  onEditDesignerAvatar?: () => void;
  onDesignerAvatarError?: () => void;
  onOpenDrafts?: () => void;
  onPromptChange: (value: string) => void;
  onRequestLogin?: () => void;
  onSubmit: (value?: string) => void;
  onSelectConcept: (concept: CreateConcept) => void;
  onQuote?: (item: CreateConversationItem) => void;
  onClearQuote: () => void;
  onApply: (item: Extract<CreateConversationItem, { kind: "candidate" }>) => void;
  onReference: () => void;
  onClearReference: () => void;
  voiceHold?: Pick<HoldToTalk, "begin" | "move" | "release">;
  onIP: () => void;
};

export const createConcepts: readonly CreateConcept[] = [
  {
    id: "snowline",
    title: "雪线坐标",
    summary: "以雪场路径和经纬度为结构语言，保留克制底色与少量熔岩红识别。",
    keywords: ["雪线", "坐标", "动态辨识"],
    palette: "曜石黑 · 冰川白 · 熔岩红",
  },
  {
    id: "memory",
    title: "私人纪念",
    summary: "把日期、缩写和一次重要经历藏进袖口与结构拼接，日常看起来仍然干净。",
    keywords: ["日期", "缩写", "隐藏细节"],
    palette: "深海蓝 · 雾灰 · 银色",
  },
  {
    id: "horizon",
    title: "极昼地平线",
    summary: "用大面积明暗分界表现极昼光线，适合远距离拍摄和真实运动场景。",
    keywords: ["极昼", "地平线", "高反差"],
    palette: "冰川白 · 墨黑 · 冷青",
  },
] as const;

export function CreateConversation({
  toolsExpanded, onToolsExpanded,
  composing = false,
  inputLocked = false,
  onComposerLayout,
  onPromptFocus,
  localPreview = false,
  serviceMessage,
  designerName,
  designerAvatar,
  designerRole,
  prompt,
  items,
  quickStarts,
  selectedConceptId,
  appliedItemId,
  quotedItem,
  referenceName,
  attachments,
  generating,

  generationCredits,
  remainingCredits,
  onEditDesigner,
  onEditDesignerAvatar,
  onDesignerAvatarError,

  onPromptChange,
  onRequestLogin,
  onSubmit,
  onSelectConcept,
  onClearQuote,
  onApply,
  onReference,
  onClearReference,
  voiceHold,
  onIP,
}: Props) {
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const visibleQuickStarts = quickStarts.length <= 2
    ? quickStarts
    : [0, 1].map(step => quickStarts[(suggestionOffset + step) % quickStarts.length]!);
  const conversation = useRef<ScrollView>(null);
  const followTail = useRef(true);
  const hasMessages = items.length > 0;
  const lastItemId = items.at(-1)?.id;
  const lastAssistantId = items.findLast(item => item.role === "assistant")?.id;
  const lastUserId = items.findLast(item => item.role === "user")?.id;
  const previousUserId = useRef(lastUserId);
  // User, 2026-11-10: a new reply opens at its first line, not at the end of the reply.
  const lastUserIndex = items.findLastIndex(item => item.role === "user");
  const replyId = items.slice(lastUserIndex + 1).find(item => item.role === "assistant")?.id;
  const previousReplyId = useRef(replyId);
  const replyAnchor = useRef<string | null>(null);
  const listY = useRef(0);
  const rowY = useRef(new Map<string, number>());
  const revealReply = (id: string) => {
    const y = rowY.current.get(id);
    if (y === undefined || replyAnchor.current !== id || composing) return;
    replyAnchor.current = null;
    conversation.current?.scrollTo({ y: Math.max(0, listY.current + y - 8), animated: true });
  };
  const scrollToLatest = () => {
    if (hasMessages && followTail.current && !composing) conversation.current?.scrollToEnd({ animated: false });
  };
  useLayoutEffect(() => {
    // Sending a new message resumes following. Reading older replies must not
    // be interrupted by a background answer or a loading animation.
    if (previousUserId.current !== lastUserId) { followTail.current = true; replyAnchor.current = null; }
    previousUserId.current = lastUserId;
    if (replyId && previousReplyId.current !== replyId && followTail.current) {
      // Stop following the tail so the rest of the reply (directions, images) grows below without moving the view.
      followTail.current = false; replyAnchor.current = replyId; revealReply(replyId);
    }
    previousReplyId.current = replyId;
    if (hasMessages && followTail.current && !composing) conversation.current?.scrollToEnd({ animated: false });
  }, [composing, hasMessages, lastUserId, lastItemId, replyId]);
  const renderDesignerAvatar = () => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={overlayCopy.designer.avatarLabel}
      accessibilityHint={overlayCopy.designer.avatarHint}
      accessibilityActions={onEditDesignerAvatar ? [{ name: "activate", label: overlayCopy.designer.avatarLabel }] : undefined}
      onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesignerAvatar?.(); }}
      delayLongPress={350}
      hitSlop={6}
      onLongPress={onEditDesignerAvatar}
      style={({ pressed }) => [styles.avatarButton, pressed && styles.pressed]}
    >
      <Image source={designerAvatar} onError={onDesignerAvatarError} style={styles.messageAvatar} />
    </Pressable>
  );
  return (
    <View style={[styles.shell, composing && styles.composingShell]}>
      <ScrollView ref={conversation} onContentSizeChange={scrollToLatest} onLayout={scrollToLatest}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          followTail.current = contentSize.height - layoutMeasurement.height - contentOffset.y <= 48;
        }} scrollEventThrottle={32}
        style={[styles.conversationScroll, composing && styles.conversationHidden]} contentContainerStyle={styles.conversationContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {!localPreview && items.length === 0 ? (
          <View style={styles.assistantRow}>
            {renderDesignerAvatar()}
            <View style={styles.assistantBody}>
              <View style={styles.assistantLabelRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="自定义 AI 设计师"
                  accessibilityHint={overlayCopy.designer.nameHint}
                  accessibilityActions={[{ name: "activate", label: "自定义 AI 设计师" }]}
                  onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesigner(); }}
                  delayLongPress={350}
                  hitSlop={8}
                  onLongPress={onEditDesigner}
                  style={({ pressed }) => [styles.inlineIdentity, pressed && styles.pressed]}
                >
                  <Text numberOfLines={1} style={styles.inlineIdentityName}>{designerName}</Text>
                </Pressable>
                {generationCredits !== undefined ? <Text style={styles.inlineCost}>{experience.consumption(generationCredits).replace(" · ", "")}</Text> : null}
              </View>
              <Text style={styles.welcomeTitle}>{experience.welcome}</Text>
              <Text style={styles.guideStatus}>{experience.welcomeHint}</Text>
              {serviceMessage && serviceMessage !== shopTemplateCopy.ready ? <Text accessibilityLiveRegion="polite" style={styles.guideStatus}>{serviceMessage}</Text> : null}
              {visibleQuickStarts.length > 0 ? (
                <View style={styles.quickStartSection}>
                  <View style={styles.quickStartHeader}>
                    <Text style={styles.quickStartTitle}>{experience.suggestion}</Text>
                    {quickStarts.length > 2 ? (
                      <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setSuggestionOffset(offset => (offset + 1) % quickStarts.length)}
                        style={({ pressed }) => [styles.shuffleButton, pressed && styles.pressed]}>
                        <Text style={styles.shuffleText}>{shopTemplateCopy.shuffle}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.quickStartBlock}>
                    {visibleQuickStarts.map(line => (
                      <Pressable key={line} accessibilityRole="button" onPress={() => onRequestLogin ? onRequestLogin() : onPromptChange(line)}
                        style={({ pressed }) => [styles.quickStart, pressed && styles.pressed]}>
                        <Text style={styles.quickStartText}>{line}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.assistantRow}>
            {renderDesignerAvatar()}
            <View style={styles.assistantBody}>
              <View style={styles.assistantHeading}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="自定义 AI 设计师"
                  accessibilityHint={overlayCopy.designer.nameHint}
                  accessibilityActions={[{ name: "activate", label: "自定义 AI 设计师" }]}
                  onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesigner(); }}
                  delayLongPress={350}
                  hitSlop={8}
                  onLongPress={onEditDesigner}
                  style={({ pressed }) => [styles.inlineIdentity, pressed && styles.pressed]}
                >
                  <Text style={styles.assistantName}>{designerName}<Text style={styles.assistantRole}> · {designerRole}{!localPreview ? creationDraftCopy.points(generationCredits, remainingCredits) : ""}</Text></Text>
                </Pressable>
                <Text style={styles.guideStatus}>创作演示 · 不会生成作品</Text>
              </View>
              <Text style={styles.guideQuestion}>告诉我作品背后的故事，或你希望表达的感觉。</Text>
              {!prompt.trim() && visibleQuickStarts.length > 0 ? (
                <View style={styles.quickStartSection}>
                  <View style={styles.quickStartHeader}>
                    <Text style={styles.quickStartTitle}>{shopTemplateCopy.suggestions}</Text>
                    {quickStarts.length > 2 ? (
                      <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setSuggestionOffset(offset => (offset + 1) % quickStarts.length)}
                        style={({ pressed }) => [styles.shuffleButton, pressed && styles.pressed]}>
                        <Text style={styles.shuffleText}>{shopTemplateCopy.shuffle}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.quickStartBlock}>
                    {visibleQuickStarts.map((line) => (
                      <Pressable key={line} accessibilityRole="button" accessibilityState={{ disabled: generating }} disabled={generating} onPress={() => onSubmit(line)} style={({ pressed }) => [styles.quickStart, pressed && styles.pressed]}>
                        <Text style={styles.quickStartText}>{line}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.messageList} onLayout={event => { listY.current = event.nativeEvent.layout.y; }}>
            {items.map((item) => item.role === "user" ? (
              <View key={item.id} style={styles.userBubble}>
                {item.quote ? <Text style={styles.quoteText}>引用：{item.quote}</Text> : null}
                <Text style={styles.userText}>{item.content}</Text>
                {item.delivery ? <Text accessibilityLiveRegion="polite" style={styles.deliveryText}>{item.delivery === "sending" ? designerSessionCopy.sending : item.delivery === "unknown" ? designerSessionCopy.sendUnknown : designerSessionCopy.sendFailed}</Text> : null}
              </View>
            ) : (
              <View key={item.id} style={styles.assistantRow} onLayout={event => { rowY.current.set(item.id, event.nativeEvent.layout.y); revealReply(item.id); }}>
                {renderDesignerAvatar()}
                <View style={styles.assistantMessage}>
                  <View style={styles.assistantLabelRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="自定义 AI 设计师"
                      accessibilityHint={overlayCopy.designer.nameHint}
                      accessibilityActions={[{ name: "activate", label: "自定义 AI 设计师" }]}
                      onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") onEditDesigner(); }}
                      delayLongPress={350}
                      hitSlop={8}
                      onLongPress={onEditDesigner}
                      style={({ pressed }) => [styles.inlineIdentity, pressed && styles.pressed]}
                    >
                      <Text style={styles.messageLabel}>{designerName}<Text style={styles.assistantRole}>{!localPreview && item.id === lastAssistantId ? experience.consumption(generationCredits) : ""}</Text></Text>
                    </Pressable>
                  </View>
                  <Text style={styles.assistantText}>{item.content}</Text>

                  {item.kind === "understanding" ? (
                    <View style={styles.briefCard}>
                      <View style={styles.briefTop}><View style={styles.briefHeading}><AppIcon color={colors.rose} filled name="favorite" size={13} /><Text style={styles.briefTitle}>当前设计理解</Text></View><Text style={styles.briefMeta}>随时可以改</Text></View>
                      <Text style={styles.briefTheme}>“在真实运动场景里，也保留只属于自己的细节”</Text>
                      <View style={styles.briefGrid}>
                        <View style={styles.briefItem}><Text style={styles.briefLabel}>为谁 / 在哪里</Text><Text style={styles.briefValue}>为自己 · 雪场旅行</Text></View>
                        <View style={styles.briefItem}><Text style={styles.briefLabel}>希望的感觉</Text><Text style={styles.briefValue}>克制但有辨识度</Text></View>
                      </View>
                      <View style={styles.designTranslation}><Text style={styles.translationTitle}>✦ 专业设计转译</Text><Text style={styles.translationText}>• 用结构分割建立远距离识别</Text><Text style={styles.translationText}>• 把个人标识放在袖口与胸前</Text></View>
                    </View>
                  ) : null}

                  {item.kind === "concepts" ? (
                    <View style={styles.conceptBlock}>
                      <View style={styles.conceptHeading}><View><Text style={styles.conceptTitle}>选择一个设计方向</Text><Text style={styles.conceptHint}>先定设计语言，再生成图片</Text></View><Text style={styles.conceptCount}>{item.concepts.length} 个概念</Text></View>
                      {item.concepts.map((concept, index) => {
                        const selected = selectedConceptId === concept.id;
                        return (
                          <Pressable key={concept.id} accessibilityRole="button" disabled={generating} accessibilityState={{ disabled: generating, selected }} onPress={() => onSelectConcept(concept)} style={[styles.conceptCard, selected && styles.conceptCardSelected]}>
                            <View style={styles.conceptCardTop}><View style={styles.conceptNameRow}><View style={[styles.conceptIndex, selected && styles.conceptIndexSelected]}><Text style={[styles.conceptIndexText, selected && styles.conceptIndexTextSelected]}>{String.fromCharCode(65 + index)}</Text></View><Text numberOfLines={1} style={[styles.conceptName, selected && styles.conceptTextSelected]}>{concept.title}</Text></View><Text style={[styles.conceptAction, selected && styles.conceptActionSelected]}>{selected ? generating ? "正在生成" : "已选择" : "选择并生成"}</Text></View>
                            <Text style={[styles.conceptSummary, selected && styles.conceptSummarySelected]}>{concept.summary}</Text>
                            <View style={styles.keywordRow}>{concept.keywords.map((keyword) => <Text key={keyword} style={[styles.keyword, selected && styles.keywordSelected]}>{keyword}</Text>)}</View>
                            <Text style={[styles.palette, selected && styles.paletteSelected]}>◉ 配色：{concept.palette}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}

                  {item.kind === "candidate" ? <Image source={item.image} style={styles.candidateImage} /> : null}

                  {item.kind === "candidate" ? (
                    <View style={styles.messageActions}>
                      <Pressable accessibilityRole="button" accessibilityState={{ disabled: appliedItemId === item.id }} disabled={appliedItemId === item.id} onPress={() => onApply(item)} style={[styles.applyButton, appliedItemId === item.id && styles.applyButtonDone]}><Text style={[styles.applyButtonText, appliedItemId === item.id && styles.applyButtonTextDone]}>{appliedItemId === item.id ? "已应用" : "应用到产品"}</Text></Pressable>
                    </View>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}
      {generating && items.length > 0 ? <ThinkingText /> : null}
      </ScrollView>

      <CreatePromptComposer toolsExpanded={toolsExpanded} onToolsExpanded={onToolsExpanded} inputLocked={inputLocked} prompt={prompt} quotedText={quotedItem?.content} referenceName={referenceName} attachments={attachments} generating={generating}
        onLayout={onComposerLayout} onFocus={onPromptFocus} onRequestLogin={onRequestLogin} onChange={onPromptChange}
        onSubmit={() => onSubmit()} onReference={onReference} voiceHold={voiceHold} onIP={onIP}
        onClearQuote={onClearQuote} onClearReference={onClearReference} />
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, minHeight: 0, overflow: "hidden", borderBottomLeftRadius: 0, borderBottomRightRadius: 0, backgroundColor: colors.surface },
  composingShell: { justifyContent: "flex-end", backgroundColor: "transparent", borderRadius: 0 },
  conversationHidden: { display: "none" },
  conversationContent: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  conversationScroll: { flex: 1, minHeight: 0 },
  assistantRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  avatarButton: { borderRadius: 14, overflow: "hidden", marginTop: 1 },
  messageAvatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.softFill },
  assistantBody: { flex: 1, minWidth: 0 },
  assistantLabelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  inlineIdentity: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1, minWidth: 0 },
  inlineIdentityName: { ...typography.small, color: colors.ink, fontWeight: "900", flexShrink: 1 },
  inlineCost: { ...typography.caption, color: colors.muted, flexShrink: 0 },
  assistantHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  assistantName: { ...typography.small, color: colors.ink, fontWeight: "900", flexShrink: 1 },
  assistantRole: { ...typography.utility, color: colors.muted },
  guideStatus: { ...typography.utility, color: colors.muted, marginTop: 3 },
  guideQuestion: { ...typography.small, color: colors.secondaryInk, fontWeight: "700", marginTop: 5 },
  welcomeTitle: { ...typography.body, color: colors.ink, fontWeight: "700", marginTop: 4 },
  quickStartSection: { marginTop: spacing.sm },
  quickStartHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  quickStartBlock: { gap: 6 },
  quickStartTitle: { ...typography.caption, color: colors.muted },
  shuffleButton: { paddingVertical: 2, paddingLeft: spacing.sm },
  shuffleText: { ...typography.caption, color: colors.muted, fontWeight: "700" },
  quickStart: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.raisedSurface, paddingHorizontal: 11, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 7 },
  quickStartText: { ...typography.small, color: colors.secondaryInk, fontWeight: "600", flex: 1 },
  messageList: { gap: 10 },
  userBubble: { maxWidth: "84%", alignSelf: "flex-end", borderRadius: 16, borderBottomRightRadius: 5, backgroundColor: colors.ink, paddingHorizontal: 12, paddingVertical: 9 },
  quoteText: { ...typography.utility, color: colors.inverseQuiet, borderLeftWidth: 2, borderLeftColor: colors.inverseQuiet, paddingLeft: 7, marginBottom: 4 },
  userText: { ...typography.small, color: colors.inverse },
  deliveryText: { ...typography.caption, color: colors.inverseMuted, marginTop: 4 },
  assistantMessage: { flex: 1, minWidth: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingBottom: 10 },
  messageLabel: { ...typography.utility, color: colors.ink, fontWeight: "900" },
  assistantText: { ...typography.small, color: colors.muted, marginTop: 5 },
  briefCard: { marginTop: 10, borderRadius: 15, backgroundColor: colors.infoSoft, padding: 11, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(37,99,235,0.16)" },
  briefTop: { flexDirection: "row", justifyContent: "space-between" },
  briefTitle: { ...typography.utility, color: colors.ink, fontWeight: "900" },
  briefHeading: { flexDirection: "row", alignItems: "center", gap: 5 },
  briefMeta: { ...typography.utility, color: colors.muted },
  briefTheme: { ...typography.small, color: colors.secondaryInk, fontWeight: "800", marginTop: 7 },
  briefGrid: { flexDirection: "row", gap: 6, marginTop: 7 },
  briefItem: { flex: 1, borderRadius: 10, backgroundColor: colors.surface, padding: 7 },
  briefLabel: { ...typography.utility, color: colors.muted },
  briefValue: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900", marginTop: 2 },
  designTranslation: { borderRadius: 11, backgroundColor: colors.ink, padding: 9, marginTop: 7 },
  translationTitle: { ...typography.utility, color: "#A5F3FC", fontWeight: "900" },
  translationText: { ...typography.utility, color: colors.inverseMuted, marginTop: 4 },
  conceptBlock: { marginTop: 11 },
  conceptHeading: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  conceptTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  conceptHint: { ...typography.utility, color: colors.muted, marginTop: 2 },
  conceptCount: { ...typography.utility, color: colors.muted, fontWeight: "800" },
  conceptCard: { borderRadius: 16, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: 11, marginTop: 8 },
  conceptCardSelected: { backgroundColor: colors.ink, borderColor: "#67E8F9", borderWidth: 2 },
  conceptCardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 7 },
  conceptNameRow: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 },
  conceptIndex: { width: 24, height: 24, borderRadius: 9, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  conceptIndexSelected: { backgroundColor: colors.surface },
  conceptIndexText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  conceptIndexTextSelected: { color: colors.ink },
  conceptName: { ...typography.small, color: colors.ink, fontWeight: "900", flex: 1 },
  conceptTextSelected: { color: colors.inverse },
  conceptAction: { ...typography.utility, color: colors.muted, backgroundColor: colors.surface, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 4, fontWeight: "900" },
  conceptActionSelected: { color: colors.ink, backgroundColor: "#67E8F9" },
  conceptSummary: { ...typography.utility, color: colors.muted, marginTop: 7 },
  conceptSummarySelected: { color: colors.inverseMuted },
  keywordRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 7 },
  keyword: { ...typography.utility, color: colors.muted, backgroundColor: colors.surface, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 3 },
  keywordSelected: { color: colors.inverseMuted, backgroundColor: "rgba(255,255,255,0.12)" },
  palette: { ...typography.utility, color: colors.muted, marginTop: 7, fontWeight: "700" },
  paletteSelected: { color: "#CFFAFE" },
  candidateImage: { width: "100%", height: 168, borderRadius: 16, marginTop: 10 },
  messageActions: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  applyButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 11, alignItems: "center", justifyContent: "center", marginLeft: "auto" },
  applyButtonDone: { backgroundColor: "#ECFDF5" },
  applyButtonText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  applyButtonTextDone: { color: colors.success },
  pressed: { opacity: 0.68 },
});
