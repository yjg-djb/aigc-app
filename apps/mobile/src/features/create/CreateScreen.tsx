import { useMemo, useState } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { creationUsesLocalPreview } from "./aiTaskPresentation.ts";
import { ConnectedCreateScreen } from "./ConnectedCreateScreen.tsx";
import type { TaskReference } from "../../shared/ai/agentClient/index.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { RoundButton } from "../../shared/ui/Primitives";
import {
  createConcepts,
  CreateConversation,
  type CreateConcept,
  type CreateConversationItem,
} from "./CreateConversation";
import {
  AttributePanel,
  type AttributeState,
  createTemplates,
  DesignerPanel,
  ReferencePanel,
  TemplatePicker,
  type TemplateCategory,
  type CreateTemplate,
  VoicePanel,
} from "./CreatePanels";

const copy = zhCN.entries.create;
const canvasCopy = zhCN.createCanvas;
const candidateImages = [
  require("../../../assets/ski-lava-ridge.webp"),
  require("../../../assets/ski-polar-glacier.webp"),
  require("../../../assets/technical-shell-black.webp"),
] as const;

type UtilityPanel = "attributes" | "reference" | "voice" | "designer" | null;

export function CreateScreen({ onComplete, onOpenAccount, onDisplay }: { onComplete: () => void; onOpenAccount: () => void; onDisplay?: (source: TaskReference) => void }) {
  const session = useMobileSession();
  return <CreationCanvas key={session.sessionBinding ?? "signed-out"} localPreview={creationUsesLocalPreview(mobileApiConfiguration)} onComplete={onComplete} onOpenAccount={onOpenAccount} onDisplay={onDisplay} />;
}

function CreationCanvas({ onComplete, onOpenAccount, localPreview, onDisplay }: { onComplete: () => void; onOpenAccount: () => void; localPreview: boolean; onDisplay?: (source: TaskReference) => void }) {
  const session = useMobileSession();
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const reducedMotion = useReducedMotion();
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [selectedTemplate, setSelectedTemplate] = useState<CreateTemplate>(createTemplates[0]!);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>("recommended");
  const [panel, setPanel] = useState<UtilityPanel>(null);
  const [viewMode, setViewMode] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [items, setItems] = useState<CreateConversationItem[]>([]);
  const [quotedItem, setQuotedItem] = useState<CreateConversationItem>();
  const [selectedConceptId, setSelectedConceptId] = useState("");
  const [appliedItemId, setAppliedItemId] = useState("");
  const [appliedImage, setAppliedImage] = useState<number>();
  const [referenceSelected, setReferenceSelected] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [stageLabel, setStageLabel] = useState("交互演示：正在整理你的创作描述…");
  const [draftNotice, setDraftNotice] = useState("");
  const [referenceName, setReferenceName] = useState("");
  const [referenceError, setReferenceError] = useState(false);
  const [voiceState, setVoiceState] = useState<"permission" | "listening" | "error">("permission");
  const [designerName, setDesignerName] = useState("AI 设计师");
  const [designerAvatar, setDesignerAvatar] = useState<number>(require("../../../assets/ido-auth-original.png"));
  const [attributes, setAttributes] = useState<AttributeState>({ material: "防水尼龙", tone: "黑 / 白", accent: "冷白", size: "M", engraving: "", position: "胸前" });
  const heroHeight = layoutPolicy.createHeroHeight;
  const viewLabels = ["正面", "侧面", "细节", "佩戴"] as const;
  const quickStarts = useMemo(() => copy.quickPrompts, []);

  const showNotice = (message: string) => {
    setDraftNotice(message);
    scheduleTimeout("notice", () => setDraftNotice(""), 1900);
  };

  const selectTemplate = (template: CreateTemplate) => {
    cancelTimeout("generation");
    setSelectedTemplate(template);
    setAppliedImage(undefined);
    setItems([]);
    setPrompt("");
    setQuotedItem(undefined);
    setSelectedConceptId("");
    setAppliedItemId("");
    setGenerating(false);
    setReferenceSelected(true);
    setTemplatePickerOpen(false);
    showNotice(localPreview ? "已切换模板" : canvasCopy.templateSelected);
  };

  const submitPrompt = (override?: string) => {
    const text = (override ?? prompt).trim();
    if (!text || generating) return;
    if (!localPreview) {
      setPrompt(text);
      setWorkspaceOpen(true);
      return;
    }
    const userItem: CreateConversationItem = { id: `user-${Date.now()}`, role: "user", content: text, quote: quotedItem?.content };
    setItems((current) => [...current, userItem]);
    setPrompt("");
    setQuotedItem(undefined);
    setGenerating(true);
    setStageLabel("交互演示：正在整理你提供的文字…");
    scheduleTimeout("generation", () => {
      const stamp = Date.now();
      setItems((current) => [
        ...current,
        { id: `brief-${stamp}`, role: "assistant", kind: "understanding", content: "演示结果：根据你提供的文字，我整理出真实场景、结构、配色和个人标识等设计线索。" },
        { id: `concepts-${stamp}`, role: "assistant", kind: "concepts", content: "基于你提供的描述，我先给出三个视觉概念方向。选一个最接近你的，我们再做视觉草案。", concepts: createConcepts },
      ]);
      setGenerating(false);
    }, 760);
  };

  const selectConcept = (concept: CreateConcept) => {
    if (generating || !localPreview) return;
    const conceptIndex = Math.max(0, createConcepts.findIndex((item) => item.id === concept.id));
    setSelectedConceptId(concept.id);
    setItems((current) => [...current, { id: `choice-${Date.now()}`, role: "user", content: `我选择「${concept.title}」方向，请先做一版视觉草案。` }]);
    setGenerating(true);
    setStageLabel("交互演示：正在展示本地视觉样例…");
    scheduleTimeout("generation", () => {
      setItems((current) => [...current, {
        id: `candidate-${Date.now()}`,
        role: "assistant",
        kind: "candidate",
        content: "这是本地视觉样例，不是 Agent 生成结果，也不会写入真实任务。你仍可以体验引用、选择和应用流程。",
        image: candidateImages[conceptIndex] ?? candidateImages[0],
      }]);
      setGenerating(false);
    }, 900);
  };

  const applyCandidate = (item: Extract<CreateConversationItem, { kind: "candidate" }>) => {
    if (!localPreview) return;
    setAppliedItemId(item.id);
    setAppliedImage(item.image);
    showNotice("视觉草案已应用到产品");
  };

  const completeCreation = () => {
    if (!localPreview) { setWorkspaceOpen(true); return; }
    showNotice("本地交互演示已完成，未保存到服务端");
    scheduleTimeout("complete", onComplete, 160);
  };

  const refreshBudget = () => {
    showNotice(localPreview ? "AI 额度尚未接入账号服务" : canvasCopy.budgetUnavailable);
  };

  if (workspaceOpen) return <ConnectedCreateScreen onOpenAccount={onOpenAccount} onDisplay={onDisplay} onBack={() => setWorkspaceOpen(false)} canvasDraft={{ name: referenceSelected ? selectedTemplate.title : "", productType: referenceSelected ? selectedTemplate.productType : "", prompt }} />;

  return (
    <View style={styles.screen}>
      {draftNotice ? <View accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.notice}><AppIcon color={colors.inverse} name="check" size={13} /><Text style={styles.noticeText}>{draftNotice}</Text></View> : null}
      <View style={styles.content}>
        <View accessibilityLabel={canvasCopy.canvasOnly} style={[styles.hero, !localPreview && styles.liveHero, { height: heroHeight }]}>
          {localPreview || referenceSelected ? <><Image accessibilityLabel={localPreview ? selectedTemplate.title : canvasCopy.localReference} source={appliedImage ?? selectedTemplate.image} resizeMode="cover" style={styles.heroImage} /><View style={styles.heroShade} /></> : null}
          {generating ? <View style={styles.generatingOverlay}><View style={styles.generatingOrb}><Text style={styles.generatingOrbText}>✦</Text></View><Text style={styles.generatingTitle}>{stageLabel}</Text><Text style={styles.generatingBody}>界面演示中，未提交真实 Agent 任务</Text></View> : null}

          <View style={styles.heroTop}>
            <RoundButton label="切换模板" onPress={() => setTemplatePickerOpen(true)}>▦</RoundButton>
            {!localPreview ? <Pressable accessibilityRole="button" onPress={onOpenAccount} style={({ pressed }) => [styles.accountButton, pressed && styles.accountPressed]}><Text style={styles.accountText}>{session.status === "signed-out" ? canvasCopy.signIn : zhCN.aiWorkspace.openAccount}</Text></Pressable> : null}
            <RoundButton label={localPreview ? "完成创作" : canvasCopy.openWorkspace} onPress={completeCreation} dark><AppIcon color={colors.inverse} name="check" size={16} /></RoundButton>
          </View>
          <View style={styles.heroBottom}>
            <View style={styles.heroBottomLeft}>
              <RoundButton label="产品属性" onPress={() => setPanel("attributes")}>☷</RoundButton>
              {appliedImage ? <RoundButton label="回到上一版" onPress={() => { setAppliedImage(undefined); setAppliedItemId(""); showNotice("已回到上一版"); }}>↶</RoundButton> : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`切换产品视角，当前${viewLabels[viewMode]}`} onPress={() => localPreview ? setViewMode((value) => (value + 1) % viewLabels.length) : showNotice(canvasCopy.angleUnavailable)} style={styles.viewButton}><Text style={styles.viewButtonText}>◉</Text><Text style={styles.viewLabel}>{viewLabels[viewMode]}</Text></Pressable>
          </View>
        </View>

        <CreateConversation
          localPreview={localPreview}
          designerName={designerName}
          designerAvatar={designerAvatar}
          designerRole={selectedTemplate.productType.includes("服装") || selectedTemplate.productType.includes("滑雪") ? "服装设计师" : "产品设计师"}
          prompt={prompt}
          items={items}
          quickStarts={quickStarts}
          selectedConceptId={selectedConceptId}
          appliedItemId={appliedItemId}
          quotedItem={quotedItem}
          referenceName={referenceName}
          generating={generating}
          stageLabel={stageLabel}
          onEditDesigner={() => setPanel("designer")}
          onBudgetRefresh={refreshBudget}
          onPromptChange={setPrompt}
          onSubmit={submitPrompt}
          onSelectConcept={selectConcept}
          onQuote={(item) => setQuotedItem(item)}
          onClearQuote={() => setQuotedItem(undefined)}
          onApply={applyCandidate}
          onReference={() => { if (!localPreview) { showNotice(canvasCopy.referenceUnavailable); return; } setReferenceError(false); setPanel("reference"); }}
          onClearReference={() => setReferenceName("")}
          onVoice={() => { if (!localPreview) { showNotice(canvasCopy.voiceUnavailable); return; } setVoiceState("permission"); setPanel("voice"); }}
        />
      </View>

      <Modal animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => setTemplatePickerOpen(false)} visible={templatePickerOpen}>
        <TemplatePicker referenceOnly={!localPreview} activeCategory={templateCategory} selectedId={referenceSelected || localPreview ? selectedTemplate.id : ""} onCategory={setTemplateCategory} onSelect={selectTemplate} onClose={() => setTemplatePickerOpen(false)} />
      </Modal>

      <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={() => setPanel(null)} transparent visible={panel !== null}>
        <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalRoot}>
          <Pressable accessibilityLabel="关闭创作面板" accessibilityRole="button" onPress={() => setPanel(null)} style={styles.scrim} />
          {panel === "attributes" ? <AttributePanel value={attributes} onChange={setAttributes} onClose={() => { setPanel(null); showNotice(localPreview ? "属性已应用" : canvasCopy.attributesSaved); }} /> : null}
          {panel === "reference" ? <ReferencePanel error={referenceError} onError={() => setReferenceError(true)} onRetry={() => setReferenceError(false)} onUse={(name) => { setReferenceName(name); setPanel(null); }} /> : null}
          {panel === "voice" ? <VoicePanel state={voiceState} onAllow={() => setVoiceState("listening")} onStop={() => setVoiceState("error")} onRetry={() => setVoiceState("permission")} /> : null}
          {panel === "designer" ? <DesignerPanel name={designerName} avatar={designerAvatar} onName={setDesignerName} onAvatar={setDesignerAvatar} onClose={() => { setPanel(null); if (!localPreview) showNotice(canvasCopy.localDesigner); }} /> : null}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flex: 1, paddingHorizontal: 10, paddingTop: Platform.OS === "android" ? 6 : 2, paddingBottom: 6, gap: 7 },
  hero: { flexShrink: 0, overflow: "hidden", borderRadius: radii.xxl, backgroundColor: colors.surface, padding: spacing.sm, justifyContent: "space-between", ...shadows.card },
  liveHero: { backgroundColor: colors.canvas, elevation: 0, shadowOpacity: 0 },
  heroImage: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
  heroShade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.13)" },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accountButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center", backgroundColor: colors.surface, borderRadius: radii.pill },
  accountText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  accountPressed: { opacity: 0.68 },
  heroBottom: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  heroBottomLeft: { flexDirection: "row", gap: 7 },
  viewButton: { minHeight: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.glass, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 5 },
  viewButtonText: { color: colors.ink, fontSize: 14 },
  viewLabel: { ...typography.utility, color: colors.secondaryInk, fontWeight: "900" },
  generatingOverlay: { ...StyleSheet.absoluteFill, zIndex: 10, backgroundColor: "rgba(15,23,42,0.58)", alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  generatingOrb: { width: 68, height: 68, borderRadius: 34, borderWidth: 10, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" },
  generatingOrbText: { color: colors.inverse, fontSize: 24 },
  generatingTitle: { ...typography.heading, color: colors.inverse, textAlign: "center", marginTop: 13 },
  generatingBody: { ...typography.utility, color: colors.inverseMuted, textAlign: "center", marginTop: 5 },
  notice: { position: "absolute", top: 6, left: spacing.xl, right: spacing.xl, zIndex: 90, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.darkGlass, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  noticeText: { ...typography.utility, color: colors.inverse, fontWeight: "900", textAlign: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
});
