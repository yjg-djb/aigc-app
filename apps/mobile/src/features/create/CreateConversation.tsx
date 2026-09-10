import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { colors, radii, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { zhCN } from "../../shared/messages/zh-CN";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas";

export type CreateConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: readonly string[];
  palette: string;
};

export type CreateConversationItem =
  | { id: string; role: "user"; content: string; quote?: string }
  | { id: string; role: "assistant"; content: string; kind: "understanding" }
  | { id: string; role: "assistant"; content: string; kind: "concepts"; concepts: readonly CreateConcept[] }
  | { id: string; role: "assistant"; content: string; kind: "candidate"; image: number };

type Props = {
  composing?: boolean;
  onComposerLayout?: (height: number) => void;
  onPromptFocus?: () => void;
  localPreview?: boolean;
  designerName: string;
  designerAvatar: number;
  designerRole: string;
  prompt: string;
  items: readonly CreateConversationItem[];
  quickStarts: readonly string[];
  selectedConceptId: string;
  appliedItemId: string;
  quotedItem?: CreateConversationItem;
  referenceName: string;
  generating: boolean;
  stageLabel: string;
  generationCredits?: number;
  onEditDesigner: () => void;
  onBudgetRefresh: () => void;
  onPromptChange: (value: string) => void;
  onRequestLogin?: () => void;
  onSubmit: (value?: string) => void;
  onSelectConcept: (concept: CreateConcept) => void;
  onQuote: (item: CreateConversationItem) => void;
  onClearQuote: () => void;
  onApply: (item: Extract<CreateConversationItem, { kind: "candidate" }>) => void;
  onReference: () => void;
  onClearReference: () => void;
  onVoice: () => void;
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
  composing = false,
  onComposerLayout,
  onPromptFocus,
  localPreview = false,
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
  generating,
  stageLabel,
  generationCredits,
  onEditDesigner,
  onBudgetRefresh,
  onPromptChange,
  onRequestLogin,
  onSubmit,
  onSelectConcept,
  onQuote,
  onClearQuote,
  onApply,
  onReference,
  onClearReference,
  onVoice,
}: Props) {
  return (
    <View style={[styles.shell, composing && styles.composingShell]}>
      <View style={[styles.header, composing && styles.conversationHidden]}>
        <Pressable accessibilityRole="button" accessibilityLabel="自定义 AI 设计师" onPress={onEditDesigner} style={styles.identityButton}>
          <Image source={designerAvatar} style={styles.headerAvatar} />
          <Text numberOfLines={1} style={styles.identityName}>{designerName}</Text>
          <FigmaIcon name="pen" size={14} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={generationCredits === undefined ? "AI 额度尚未接入账号服务" : aiCanvasCopy.price(generationCredits)} onPress={onBudgetRefresh} style={styles.budgetPill}>
          <View style={styles.budgetBadge}><Text style={styles.budgetText}>{generationCredits === undefined ? "AI 额度 —" : aiCanvasCopy.price(generationCredits)}</Text></View>
        </Pressable>
      </View>

      <ScrollView style={[styles.conversationScroll, composing && styles.conversationHidden]} contentContainerStyle={styles.conversationContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {!localPreview && items.length === 0 ? <View style={styles.quickStartBlock}>
          <Text style={styles.quickStartTitle}>不知道怎么说？可以从一句接近你的话开始：</Text>
          {quickStarts.slice(0, 3).map(line => <Pressable key={line} accessibilityRole="button" onPress={() => onRequestLogin ? onRequestLogin() : onPromptChange(line)} style={({ pressed }) => [styles.quickStart, pressed && styles.pressed]}><Text style={styles.quickStartText}>{line}</Text></Pressable>)}
          <Text style={styles.guideStatus}>{zhCN.aiWorkspace.creationTitle}</Text>
        </View> : items.length === 0 ? (
          <View style={styles.assistantRow}>
            <Image source={designerAvatar} style={styles.messageAvatar} />
            <View style={styles.assistantBody}>
              <View style={styles.assistantHeading}>
                <Text style={styles.assistantName}>{designerName}<Text style={styles.assistantRole}> · {designerRole}</Text></Text>
                <Text style={styles.guideStatus}>交互演示 · 未连接真实 Agent</Text>
              </View>
              <Text style={styles.guideQuestion}>我会先理解你的故事和使用场景。告诉我：你为什么想做这件作品，或者希望它让人感受到什么？</Text>
              {!prompt.trim() ? (
                <View style={styles.quickStartBlock}>
                  <Text style={styles.quickStartTitle}>不知道怎么说？可以从一句接近你的话开始：</Text>
                  {quickStarts.slice(0, 3).map((line) => (
                    <Pressable key={line} accessibilityRole="button" accessibilityState={{ disabled: generating }} disabled={generating} onPress={() => onSubmit(line)} style={({ pressed }) => [styles.quickStart, pressed && styles.pressed]}>
                      <Text style={styles.quickStartText}>{line}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.messageList}>
            {items.map((item) => item.role === "user" ? (
              <View key={item.id} style={styles.userBubble}>
                {item.quote ? <Text style={styles.quoteText}>引用：{item.quote}</Text> : null}
                <Text style={styles.userText}>{item.content}</Text>
              </View>
            ) : (
              <View key={item.id} style={styles.assistantRow}>
                <Image source={designerAvatar} style={styles.messageAvatar} />
                <View style={styles.assistantMessage}>
                  <Text style={styles.messageLabel}>{item.kind === "candidate" ? "为你做的视觉草案" : "我对你的理解"}<Text style={styles.assistantRole}> · {designerRole}</Text></Text>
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

                  <View style={styles.messageActions}>
                    <Pressable accessibilityRole="button" onPress={() => onQuote(item)} style={({ pressed }) => [styles.quoteButton, pressed && styles.pressed]}><Text style={styles.quoteButtonText}>{item.kind === "candidate" ? "基于这版继续改" : "告诉 AI 哪里不对"}</Text></Pressable>
                    {item.kind === "candidate" ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: appliedItemId === item.id }} disabled={appliedItemId === item.id} onPress={() => onApply(item)} style={[styles.applyButton, appliedItemId === item.id && styles.applyButtonDone]}><Text style={[styles.applyButtonText, appliedItemId === item.id && styles.applyButtonTextDone]}>{appliedItemId === item.id ? "已应用" : "应用到产品"}</Text></Pressable> : null}
                  </View>
                </View>
              </View>
            ))}
            {generating && localPreview ? <View style={styles.generatingRow}><View style={styles.generatingIcon}><Text style={styles.generatingIconText}>↻</Text></View><Text style={styles.generatingText}>{stageLabel}</Text></View> : null}
          </View>
        )}
      </ScrollView>

      <View testID="create-composer" onLayout={event => onComposerLayout?.(event.nativeEvent.layout.height)} style={styles.composerArea}>
        {quotedItem ? <View style={styles.attachmentRow}><Text numberOfLines={1} style={styles.attachmentText}>正在引用：{quotedItem.content}</Text><Pressable accessibilityLabel="取消引用" accessibilityRole="button" onPress={onClearQuote} style={({ pressed }) => [styles.attachmentCloseButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={15} /></Pressable></View> : null}
        {referenceName ? <View style={styles.attachmentRow}><Text style={styles.attachmentType}>参考图</Text><Text numberOfLines={1} style={styles.attachmentText}>{referenceName}</Text><Pressable accessibilityLabel="移除参考图" accessibilityRole="button" onPress={onClearReference} style={({ pressed }) => [styles.attachmentCloseButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={15} /></Pressable></View> : null}
        <View style={styles.composer}>
          {onRequestLogin ? <Pressable accessibilityLabel={zhCN.createCanvas.signInToDescribe} accessibilityRole="button" onPress={onRequestLogin} style={styles.input}><Text style={styles.lockedInput}>{zhCN.createCanvas.signInToDescribe}</Text></Pressable> : <TextInput accessibilityLabel="创作描述" multiline maxLength={240} value={prompt} onFocus={onPromptFocus} onChangeText={onPromptChange} placeholder={quotedItem ? "直接告诉我哪里不像你、想怎样调整" : "告诉我这件作品背后的故事、为谁而做，或希望它代表什么……"} placeholderTextColor={colors.quiet} style={styles.input} />}
          <View style={styles.toolRow}>
            <View style={styles.tools}>
              <Pressable accessibilityLabel="添加参考图" accessibilityRole="button" onPress={onReference} style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}><Text style={styles.toolText}>参考图</Text></Pressable>
              <Pressable accessibilityLabel="语音输入" accessibilityRole="button" onPress={onVoice} style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}><FigmaIcon name="mic" color={colors.secondaryInk} size={16} /><Text style={styles.toolText}>语音</Text></Pressable>
            </View>
            <View style={styles.submitGroup}><Text style={styles.counter}>{prompt.length}/240</Text><Pressable accessibilityLabel="发送给 AI" accessibilityRole="button" accessibilityState={{ disabled: generating || !prompt.trim(), busy: generating }} disabled={generating || !prompt.trim()} onPress={() => onSubmit()} style={({ pressed }) => [styles.submitButton, (generating || !prompt.trim()) && styles.submitDisabled, pressed && styles.pressed]}>{generating ? <ActivityIndicator testID="composer-generation-spinner" color={colors.ink} size="small" /> : <OutlineIcon name="send" size={22} />}</Pressable></View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, minHeight: 0, overflow: "hidden", borderRadius: 26, backgroundColor: colors.surface },
  composingShell: { justifyContent: "flex-end", backgroundColor: "transparent", borderRadius: 0 },
  conversationHidden: { display: "none" },
  header: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingHorizontal: 12 },
  identityButton: { flex: 1, minWidth: 0, minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 7 },
  headerAvatar: { width: 28, height: 28, borderRadius: 14 },
  identityName: { ...typography.small, color: colors.ink, fontWeight: "900", maxWidth: 130, flexShrink: 1 },
  budgetPill: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  budgetBadge: { borderRadius: radii.sm, backgroundColor: colors.roseSoft, paddingHorizontal: 8, paddingVertical: 4 },
  budgetText: { ...typography.utility, color: colors.muted, fontWeight: "800" },
  conversationContent: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10 },
  conversationScroll: { flex: 1, minHeight: 0 },
  assistantRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  messageAvatar: { width: 30, height: 30, borderRadius: 11 },
  assistantBody: { flex: 1, minWidth: 0 },
  assistantHeading: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  assistantName: { ...typography.small, color: colors.ink, fontWeight: "900", flexShrink: 1 },
  assistantRole: { ...typography.utility, color: colors.muted },
  guideStatus: { ...typography.utility, color: colors.muted },
  guideQuestion: { ...typography.small, color: colors.secondaryInk, fontWeight: "700", marginTop: 5 },
  quickStartBlock: { marginTop: 9, gap: 6 },
  quickStartTitle: { ...typography.utility, color: colors.muted, fontWeight: "700" },
  quickStart: { minHeight: touchTargets.minimum, borderRadius: 12, backgroundColor: colors.raisedSurface, paddingHorizontal: 10, paddingVertical: 8, flexDirection: "row", alignItems: "flex-start", gap: 7 },
  quickStartIcon: { color: colors.teal, fontSize: 11, marginTop: 1 },
  quickStartText: { ...typography.small, color: colors.secondaryInk, fontWeight: "700", flex: 1 },
  messageList: { gap: 10 },
  userBubble: { maxWidth: "84%", alignSelf: "flex-end", borderRadius: 16, borderBottomRightRadius: 5, backgroundColor: colors.ink, paddingHorizontal: 12, paddingVertical: 9 },
  quoteText: { ...typography.utility, color: colors.inverseQuiet, borderLeftWidth: 2, borderLeftColor: colors.inverseQuiet, paddingLeft: 7, marginBottom: 4 },
  userText: { ...typography.small, color: colors.inverse },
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
  quoteButton: { minHeight: touchTargets.minimum, paddingHorizontal: 7, alignItems: "center", justifyContent: "center" },
  quoteButtonText: { ...typography.utility, color: colors.muted, fontWeight: "800" },
  applyButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 11, alignItems: "center", justifyContent: "center", marginLeft: "auto" },
  applyButtonDone: { backgroundColor: "#ECFDF5" },
  applyButtonText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  applyButtonTextDone: { color: colors.success },
  generatingRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  generatingIcon: { width: 28, height: 28, borderRadius: 10, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  generatingIconText: { color: colors.inverse, fontSize: 13 },
  generatingText: { ...typography.utility, color: colors.muted, fontWeight: "800" },
  composerArea: { flexShrink: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingHorizontal: 11, paddingTop: 2, paddingBottom: 2 },
  attachmentRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 3 },
  attachmentCloseButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  attachmentType: { ...typography.utility, color: colors.muted, fontWeight: "800" },
  attachmentText: { ...typography.utility, color: colors.muted, flex: 1 },
  pressed: { opacity: 0.68 },
  composer: { borderRadius: 18, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: 9 },
  input: { minHeight: 52, maxHeight: 108, paddingHorizontal: 0, paddingTop: 6, paddingBottom: 2, textAlignVertical: "top", ...typography.small, color: colors.ink },
  lockedInput: { ...typography.small, color: colors.quiet },
  toolRow: { minHeight: touchTargets.minimum, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" },
  tools: { flexDirection: "row", gap: 2 },
  toolButton: { minHeight: touchTargets.minimum, paddingHorizontal: 6, flexDirection: "row", alignItems: "center", gap: 4 },
  toolIcon: { color: colors.secondaryInk, fontSize: 12 },
  toolText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "700" },
  submitGroup: { flexDirection: "row", alignItems: "center", gap: 7, marginLeft: "auto" },
  counter: { ...typography.caption, color: colors.muted },
  submitButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  submitDisabled: { opacity: 0.35 },
  submitText: { color: colors.ink, fontSize: 14, fontWeight: "900" },
});
