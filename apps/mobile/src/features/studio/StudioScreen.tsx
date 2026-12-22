import { useStudioEntryRetention } from "./useStudioEntryRetention.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, Image, type ImageSourcePropType, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { zhCN } from "../../shared/messages/zh-CN";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { useManagedTimeouts } from "../../shared/lifecycle/useManagedTimeouts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { LocalPreviewNotice } from "../../shared/ui/LocalPreviewNotice";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { AppIcon } from "../../shared/ui/AppIcon";
import { taskProgressLabel } from "../agents/generationProgress";
import { CanvasProgress } from "../../shared/ui/CanvasProgress";
import { canvasExperienceCopy as experience } from "../../shared/messages/canvasExperience";
import { StudioHeroImage } from "./StudioHeroImage.tsx";
import { CanvasActionButton } from "../../shared/ui/CanvasActionButton";
import { MatchedProductsSheet, type MatchedProduct, StudioPreviewPicker, studioSubjects } from "./StudioPanels";
import { StudioSubjectPrivacySheet } from "./StudioSubjectPrivacySheet";
import { StudioProductMiniCard } from "./StudioProductMiniCard";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { creationUsesLocalPreview, resolveAiTaskSession } from "../create/aiTaskPresentation.ts";
import { useAgentWorkspace, canvasFailureHeld, canvasPending } from "../agents/useAgentWorkspace.ts";
import { useCanvasImage } from "../agents/useCanvasImage.ts";
import { CanvasGenerationStatus } from "../agents/CanvasGenerationStatus.tsx";
import { CanvasDisplayControls, CanvasModelSettings } from "./CanvasDisplayControls.tsx";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { ConfirmedDesign, TaskReference, TryOnSourceItem, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { aiCanvasCopy as aiCopy } from "../../shared/messages/aiCanvas.ts";
import { usePersonalPhoto } from "./usePersonalPhoto.ts";
import { useStudioTryOn } from "./useStudioTryOn.ts";
import { useTryOnSourceImage } from "./useTryOnSourceImage.ts";
import { selectedTryOnItems } from "./tryOnSelection.ts";
import { useStudioSelectionActions } from "./useStudioSelectionActions.ts";
import { useSavedWorkRemoval } from "./useSavedWorkRemoval.ts";
import { SavedWorkActions } from "./SavedWorkActions.tsx";
import { useStudioScene } from "./useStudioScene.ts";
import { useStudioWorkProduct } from "./useStudioWorkProduct.ts";
import { formatMoneyMinor } from "../../shared/commerce/money.ts";
import { studioProductCopy } from "../../shared/messages/studioProducts.ts";
import { StudioGenerateButton } from "./StudioGenerateButton";
import { StudioDraftSheet } from "./StudioDraftSheet";
import { StudioVehicleSettings } from "./StudioVehicleSettings.tsx";
import { useStudioVehicle } from "./useStudioVehicle.ts";
import { studioVehiclesCopy as vehicleCopy } from "../../shared/messages/studioVehicles.ts";
import { studioDraftCopy } from "../../shared/messages/studioDrafts";
import { taskReference } from "../../shared/ai/agentClient";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { useWearableAvailability } from "./useWearableAvailability.ts";
import { useWearableCatalog } from "./useWearableCatalog.ts";
import { useWearableGeneration } from "./useWearableGeneration.ts";
import { useWearableTaskSource } from "./useWearableTaskSource.ts";
import { useStudioWearableRestore } from "./useStudioWearableRestore.ts";
import { useWearableDraftRecovery } from "./useWearableDraftRecovery.ts";
import { useStudioWearableActions } from "./useStudioWearableActions.ts";
import { useStudioWearableViews } from "./useStudioWearableViews.ts";
import { StudioWearableViews } from "./StudioWearableViews.tsx";
import { matchesWearableSelection, wearablePrimaryIntent } from "./wearableDisplayState.ts";
import { wearableViewChoices } from "./wearableSelection.ts";
import { useVehicleProductAvailability } from "./useVehicleProductAvailability.ts";
import { useVehicleProductTaskSource } from "./useVehicleProductTaskSource.ts";
import { useVehicleProductSelection } from "./useVehicleProductSelection.ts";
import { useVehicleProductGeneration } from "./useVehicleProductGeneration.ts";
import { useVehicleProductActions } from "./useVehicleProductActions.ts";
import { useVehicleProductDraftRecovery, useVehicleProductRestore } from "./useVehicleProductRecovery.ts";
import { usePrivatePreview } from "../agents/usePrivatePreview.ts";
import { agentWorkspaceCopy as workspaceCopy } from "../../shared/messages/agentWorkspace.ts";
import { resolveStudioStage, type StudioSelectionSnapshot } from "./studioSelectionUndo.ts";
import { StudioFlyInFeedback } from "./StudioFlyInFeedback.tsx";
import { useStudioFlyIn, type StudioFlySource } from "./useStudioFlyIn.ts";

const copy = zhCN.entries.studio;
const angles = ["front", "side", "back"] as const;
type DisplayAngle = (typeof angles)[number];
type WorkCard = MatchedProduct & { tag: string; action: string };

const workCards: readonly WorkCard[] = [
  { id: "lava", title: copy.works[0], type: "滑雪服", tag: "雪山系列", action: "加入试穿", material: "三层防水", price: "¥1,280", source: require("../../../assets/ski-lava-ridge.webp") },
  { id: "polar", title: copy.works[1], type: "滑雪服", tag: "极地系列", action: "加入试穿", material: "防风复合面料", price: "¥1,080", source: require("../../../assets/ski-polar-glacier.webp") },
  { id: "shell", title: copy.works[2], type: "服装", tag: "城市机能", action: "加入试穿", material: "轻量防泼水", price: "¥880", source: require("../../../assets/technical-shell-black.webp") },
] as const;
const favoriteCards: readonly WorkCard[] = [
  { id: "coat", title: "蓝线建筑廓形长外套", type: "服装", tag: "收藏作品", action: "加入试穿", material: "羊毛混纺", price: "¥1,680", source: require("../../../assets/architectural-coat-ivory.webp") },
  { id: "lilac", title: "雾紫轻量内搭", type: "服装", tag: "收藏作品", action: "加入试穿", material: "亲肤针织", price: "¥520", source: require("../../../assets/longsleeve-lilac.webp") },
  { id: "bag", title: "烟雾新月手袋", type: "配饰", tag: "收藏作品", action: "加入搭配", material: "磨砂皮革", price: "¥760", source: require("../../../assets/crescent-bag-smoke.webp") },
] as const;
const cartCards: readonly WorkCard[] = [
  { id: "lava", title: "熔岩雪脊滑雪服", type: "滑雪服", tag: "购物车", action: "加入试穿", material: "黑红 · M", price: "¥1,280", source: require("../../../assets/ski-lava-ridge.webp") },
  { id: "polar", title: "极昼冰川滑雪服", type: "滑雪服", tag: "购物车", action: "加入试穿", material: "冰川白 · S", price: "¥1,080", source: require("../../../assets/ski-polar-glacier.webp") },
  { id: "frost", title: "银线阔腿机能裤", type: "服装", tag: "购物车", action: "加入试穿", material: "雾灰 · M", price: "¥680", source: require("../../../assets/trousers-frost-grey.webp") },
  { id: "bag", title: "烟雾新月手袋", type: "配饰", tag: "购物车", action: "加入搭配", material: "烟灰 · 标准", price: "¥760", source: require("../../../assets/crescent-bag-smoke.webp") },
] as const;

type StudioProps = { cartIds: readonly string[]; onAddToCart: (id: string) => void; onCheckout: (id: string) => void; onMarket: () => void;
  onOpenAccount: () => void; onOpenRealName?: () => void; onCreate: () => void; onOpenConfirmedProduct?: (generationId: string) => void; onOpenProduct?: (id: string) => void; onOpenCart?: () => void; source?: TaskReference; confirmedDesign?: ConfirmedDesign; onActivityChange?: (busy: boolean) => void };
export function StudioScreen(props: StudioProps) {
  const session = useMobileSession();
  const source = props.confirmedDesign?.source ?? props.source;
  const version = props.confirmedDesign ? `${props.confirmedDesign.confirmationId}:${props.confirmedDesign.design.taskVersion}:${props.confirmedDesign.design.identitySha256}` : "";
  const scope = `${session.sessionBinding ?? "signed-out"}:${source?.id ?? ""}:${version}`;
  const retention = useStudioEntryRetention(scope);
  const [opened, setOpened] = useState<{ scope: string; epoch: number; reference: TaskReference; revision: number } | null>(null);
  const hasOpened = opened?.scope === scope && opened.epoch === retention.epoch;
  const selected = hasOpened ? opened.reference : retention.clearSource ? undefined : source;
  return <StudioCanvas key={`${scope}:${retention.epoch}:${selected?.id ?? ""}:${hasOpened ? opened.revision : 0}`} {...props} source={selected}
    confirmedDesign={hasOpened || retention.clearSource ? undefined : props.confirmedDesign}
    onOpenDisplay={reference => setOpened(previous => ({ scope, epoch: retention.epoch, reference, revision: (previous?.revision ?? 0) + 1 }))} />;
}
function StudioCanvas({ cartIds, onAddToCart, onCheckout, onMarket, onOpenAccount, onOpenRealName, onCreate, onOpenProduct, onOpenConfirmedProduct, source, onOpenDisplay, onActivityChange }: StudioProps & { onOpenDisplay: (reference: TaskReference) => void }) {
  const screenActive = useScreenActivity();
  const localPreview = creationUsesLocalPreview(mobileApiConfiguration);
  const session = useMobileSession();
  const boundary = resolveAiTaskSession(session);
  const live = useAgentWorkspace(session.sessionBinding ?? "", "display", source, { canvas: true, restoreCanvasHistory: false, enabled: !localPreview && boundary.status === "ready" });
  const recoveredAccount = live.client?.accountId, recoveredId = live.task?.id, recoveredProject = live.task?.projectId, recoveredAgent = live.task?.agent;
  const recoveredSource = useMemo(() => recoveredAccount && recoveredId && recoveredProject && recoveredAgent === "display"
    ? { version: 1 as const, accountId: recoveredAccount, id: recoveredId, projectId: recoveredProject, agent: "display" as const } : undefined,
  [recoveredAccount, recoveredId, recoveredProject, recoveredAgent]);
  const activeSource = source ?? recoveredSource;
  const vehicleCapability = useVehicleProductAvailability(live.client, session.sessionBinding ?? "", screenActive && !localPreview);
  const vehicleSource = useVehicleProductTaskSource(live.client, session.sessionBinding ?? "", activeSource, vehicleCapability.status);
  const capability = useWearableAvailability(live.client, session.sessionBinding ?? "", screenActive && !localPreview);
  const wearableSource = useWearableTaskSource(live.client, session.sessionBinding ?? "", activeSource, capability.status);
  const tryOn = useStudioTryOn(live, session.sessionBinding ?? "", activeSource, { autoSelectFirst: false,
    deferDisplayRestore: wearableSource.status === "loading" || wearableSource.status === "wearable" || wearableSource.status === "error"
      || vehicleSource.status === "loading" || vehicleSource.status === "vehicle" || vehicleSource.status === "error" });
  const wearableEnabled = capability.status === "available" && wearableSource.status !== "legacy";
  const wearableCatalog = useWearableCatalog(live.client, session.sessionBinding ?? "", wearableEnabled && screenActive);
  const wearable = useWearableGeneration(live.client, session.sessionBinding ?? "", wearableEnabled && screenActive, live.terms?.display ?? null);
  const wearableBusy = wearable.busy || !!wearable.pending || canvasPending(wearable.result?.task ?? null);
  const wearableRestore = useStudioWearableRestore(live, activeSource, wearableSource, wearableCatalog, wearable, tryOn);
  const wearableRecovery = useWearableDraftRecovery(live.client, session.sessionBinding ?? "", wearableEnabled && screenActive && !activeSource,
    wearableCatalog, wearable, tryOn);
  const vehicleSessionActive = screenActive && !localPreview && (vehicleCapability.status === "available" || vehicleCapability.status === "error");
  const vehicleSelection = useVehicleProductSelection(live.client, session.sessionBinding ?? "", vehicleSessionActive);
  const vehicleGeneration = useVehicleProductGeneration(live.client, session.sessionBinding ?? "", vehicleSessionActive, live.terms?.display ?? null);
  const vehicleRestore = useVehicleProductRestore(live, activeSource, vehicleSource, vehicleSelection, vehicleGeneration, tryOn);
  const vehicleRecovery = useVehicleProductDraftRecovery(live.client, session.sessionBinding ?? "", screenActive && !localPreview && !activeSource
    && vehicleCapability.status === "available" && !wearableRecovery.loading && !wearableRecovery.error && !wearableBusy,
    vehicleSelection, vehicleGeneration, tryOn);
  const vehicleBusy = vehicleGeneration.busy || !!vehicleGeneration.pending || canvasPending(vehicleGeneration.result?.task ?? null);
  const wearableSourcePending = wearableRestore.pending;
  const personal = usePersonalPhoto();
  const [outputId, setOutputId] = useState<string | null>(null);
  const { modelId, scene: liveScene, busy: liveBusy } = tryOn;
  // An unread model list is not a user choice to switch to scene-only mode.
  const sceneOnly = !vehicleSelection.item && !live.loading && modelId === null && !(wearableEnabled && wearableCatalog.selectedItems.length);
  const singleWork = sceneOnly || tryOn.singleWork;
  // A direct creation source is not selected until its authoritative display profile has been checked.
  const sceneSource = activeSource?.agent === "creative" && tryOn.workId !== activeSource.id ? undefined : activeSource;
  const sceneState = useStudioScene(live, liveScene, sceneSource, modelId, tryOn.workId, tryOn.restoredSource, tryOn.sourceUnresolved, { autoSelectFirst: false, vehicle:tryOn.vehicle });
  const vehicle=useStudioVehicle({client:live.client,active:screenActive&&!localPreview,workId:sceneOnly?tryOn.workId:null,
    productKey:vehicleSelection.item?.productKey, selected:vehicleSelection.item?vehicleSelection.vehicle:tryOn.vehicle,
    onSelect:vehicleSelection.item?vehicleSelection.selectVehicle:tryOn.selectVehicle});
  const { cancelTimeout, scheduleTimeout } = useManagedTimeouts();
  const [notice, setNotice] = useState("");
  const [undoSnapshot, setUndoSnapshot] = useState<StudioSelectionSnapshot | null>(null);
  if (!screenActive && undoSnapshot) {
    setUndoSnapshot(null);
    setNotice("");
  }
  const dismissNotice = () => {
    cancelTimeout("notice");
    setNotice("");
    setUndoSnapshot(null);
  };
  const removal = useSavedWorkRemoval(live.client, tryOn.disabled || wearableBusy || vehicleBusy, (id, removed) => {
    dismissNotice();
    tryOn.reconcileWork(id, removed); if (wearableEnabled) wearableCatalog.reconcileWork(id);
    sceneState.reconcileWork(id, removed); live.refresh();
  });
  const selectedItems = wearableEnabled ? wearableCatalog.selectedItems : tryOn.catalog.selectedItems;
  const wearableMatches = wearableEnabled && matchesWearableSelection(wearable.result, wearableCatalog.selectedItems, modelId, liveScene);
  const vehicleMatches = !!vehicleSelection.item && !!vehicleSelection.vehicle && !!vehicleGeneration.result
    && vehicleGeneration.result.intent.item.source === vehicleSelection.item.source && vehicleGeneration.result.intent.item.id === vehicleSelection.item.id
    && JSON.stringify(vehicleGeneration.result.intent.vehicle) === JSON.stringify(vehicleSelection.vehicle) && vehicleGeneration.result.intent.scene === liveScene;
  const shownTask = vehicleMatches ? vehicleGeneration.result!.task : vehicleSelection.item ? null : wearableMatches ? wearable.result!.task : singleWork ? sceneState.shownTask : wearableEnabled ? null : tryOn.shownTask;
  const studioActiveJob = Boolean(liveBusy || wearableBusy || vehicleBusy || canvasPending(shownTask));
  useEffect(() => {
    onActivityChange?.(studioActiveJob);
    return () => { onActivityChange?.(false); };
  }, [onActivityChange, studioActiveJob]);
  const selectedModel = live.models.find(model => model.id === modelId);
  useEffect(() => {
    if (!vehicleSelection.item && personal.wantsSelection && personal.usable && personal.photo && !tryOn.disabled && !wearableBusy && !vehicleBusy && !removal.locked) {
      sceneState.edited(); tryOn.selectModel(personal.photo.id); personal.acknowledgeSelection();
    }
  }, [personal.wantsSelection, personal.usable, personal.photo?.id, tryOn.disabled, wearableBusy, vehicleBusy, vehicleSelection.item, removal.locked]);
  useEffect(() => {
    if (!localPreview && live.client && !live.loading && modelId && !selectedModel && personal.photo?.id !== modelId) void personal.inspect(modelId);
  }, [modelId, live.client, live.loading]);
  const personalSelected = !!modelId && !selectedModel;

  const output = shownTask?.assets.find(asset => asset.id === outputId) ?? shownTask?.assets[0];
  const result = useCanvasImage(live.client, shownTask, output?.id);
  const systemPreview = useCanvasImage(live.client, undefined, undefined, selectedModel);
  const modelPreview = personalSelected ? personal.image : systemPreview;
  const scenePreview = useCanvasImage(singleWork ? live.client : null, sceneState.selected, sceneState.selected?.assets.find(asset => asset.kind === "design")?.id);
  const sceneProduct = useStudioWorkProduct(live.client, singleWork ? sceneState.selected?.id : undefined);
  const sceneAmount = sceneProduct.priceMinor === undefined ? "" : formatMoneyMinor(sceneProduct.priceMinor);
  const scenePrice = sceneAmount && sceneProduct.priceKind === "from" ? studioProductCopy.fromPrice(sceneAmount) : sceneAmount;
  const firstImage = useTryOnSourceImage(live.client, selectedItems[0]);
  const secondImage = useTryOnSourceImage(live.client, selectedItems[1]);
  const thirdImage = useTryOnSourceImage(live.client, selectedItems[2]);
  const fourthImage = useTryOnSourceImage(live.client, selectedItems[3]);
  const fifthImage = useTryOnSourceImage(live.client, selectedItems[4]);
  const sixthImage = useTryOnSourceImage(live.client, selectedItems[5]);
  const selectedImages = [firstImage, secondImage, thirdImage, fourthImage, fifthImage, sixthImage];
  const vehicleItem = vehicleSelection.item;
  const vehicleItemImage = usePrivatePreview(live.client, vehicleItem ? `${vehicleItem.source}:${vehicleItem.id}:${vehicleItem.productKey}` : "",
    signal => live.client!.vehicleProductSourceImage(vehicleItem!, signal), workspaceCopy.previewError);
  const resultPreview=vehicle.selected&&!vehicle.ready?undefined:result.preview;
  const liveImage = resultPreview ?? (vehicleItem ? undefined : sceneOnly ? scenePreview.preview : modelPreview.preview);
  // Keep the message and its recovery action together. Selected thumbnail errors
  // belong to the item, not to the generation status or its retry button.
  const displayIssue = vehicleRestore.error ? { message: vehicleRestore.error, retry: vehicleRestore.retry }
    : vehicleRecovery.error ? { message: vehicleRecovery.error, retry: vehicleRecovery.retry }
    : vehicleItem && vehicleCapability.status === "error" ? { message: vehicleCapability.error!, retry: vehicleCapability.retry }
    : vehicleItem && vehicleGeneration.error ? { message: vehicleGeneration.error, retry: vehicleGeneration.recoveryRequired ? vehicleRecovery.retry : vehicleGeneration.pending ? vehicleGeneration.resume : vehicleGeneration.refresh }
    : wearableRestore.error ? { message: wearableRestore.error, retry: wearableRestore.retry }
    : wearableRecovery.error ? { message: wearableRecovery.error, retry: wearableRecovery.retry }
    : wearableEnabled && wearable.error ? { message: wearable.error, retry: wearable.recoveryRequired ? wearableRecovery.retry : wearable.pending ? wearable.resume : wearable.refresh }
    : capability.status === "error" ? { message: capability.error!, retry: capability.retry }
    : live.error ? { message: live.error, retry: live.refresh }
    : singleWork && sceneState.error ? { message: sceneState.error, retry: sceneState.retry }
      : tryOn.restoreError ? { message: tryOn.restoreError, retry: tryOn.retryRestore }
        : result.error ? { message: result.error, retry: result.retry }
          : vehicle.selected && vehicle.error ? { message: vehicle.error, retry: vehicle.retry }
          // Once the result is visible, hidden input previews cannot report its failure.
          // Their own errors remain available when a new selection shows them again.
          : !result.preview && !vehicle.selected && sceneOnly && scenePreview.error ? { message: scenePreview.error, retry: scenePreview.retry }
            : !result.preview && !vehicleItem && !sceneOnly && modelPreview.error ? { message: modelPreview.error, retry: modelPreview.retry } : null;
  const liveProducts = vehicleItem ? [{ id: `${vehicleItem.source}:${vehicleItem.id}`, title: vehicleItem.title, price: "",
    source: vehicleItemImage.preview ? { uri: vehicleItemImage.preview.dataUri } : undefined, onImageError: vehicleItemImage.onImageError }]
    : singleWork ? sceneState.selected ? [{ id: `scene:${sceneState.selected.id}`, title: sceneProduct.name ?? aiCopy.design, price: scenePrice,
    source: scenePreview.preview ? { uri: scenePreview.preview.dataUri } : undefined, onImageError: scenePreview.onImageError }] : [] : selectedItems.map((item, index) => ({ id: `${item.source}:${item.id}`, title: item.title, price: "",
    source: selectedImages[index]?.preview ? { uri: selectedImages[index]!.preview!.dataUri } : undefined,
    onImageError: selectedImages[index]?.onImageError }));
  const openWorkProduct = (generationId: string) => {
    if (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked) return;
    if (onOpenConfirmedProduct) void live.confirmWork(generationId, design => onOpenConfirmedProduct(design.source.id));
    else setNotice(aiCopy.productEntryUnavailable);
  };
  const openItem = (item: TryOnSourceItem | WearableSourceItem) => {
    if (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked) return;
    dismissNotice();
    if (item.source === "work") { openWorkProduct(item.id); return; }
    if (item.productId && onOpenProduct) onOpenProduct(item.productId);
    else setNotice(aiCopy.productEntryUnavailable);
  };
  const removeDisplayItem = (id: string) => {
    if (localPreview) { setSelectedIds(current => current.filter(value => value !== id)); resetGeneration(); return; }
    if (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked) return;
    if (recommendation.busy()) return;
    dismissNotice(); cancelFeedback();
    if (vehicleItem && id === `${vehicleItem.source}:${vehicleItem.id}`) { vehicleSelection.clear(); sceneState.edited(); return; }
    if (singleWork && sceneState.selected && id === "scene:" + sceneState.selected.id) {
      sceneState.clear(); tryOn.clearWork(); return;
    }
    if (wearableEnabled) {
      const item = wearableCatalog.selectedItems.find(value => value.source + ":" + value.id === id);
      if (item) { sceneState.edited(); wearableCatalog.remove(item.productKey); }
      return;
    }
    const item = tryOn.catalog.selectedItems.find(value => value.source + ":" + value.id === id);
    if (item) { sceneState.edited(); tryOn.select(item); }
  };
  const viewport = useWindowDimensions();
  const layoutPolicy = resolveMobileLayoutPolicy(viewport);
  const { cancelFeedback, setScreenNode, setTargetNode, triggerFly, triggerBounce, overlayState: flyOverlayState, targetBounceStyle } = useStudioFlyIn(screenActive);
  const pendingFlySourceRef = useRef<StudioFlySource | null>(null);
  const localCardNodesRef = useRef<Record<string, View | null>>({});
  const [activeTab, setActiveTab] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);
  const [miniCardOpen, setMiniCardOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [draftsVisible, setDraftsVisible] = useState(false);
  const [subjectId, setSubjectId] = useState(studioSubjects[0]!.id);
  const [scene, setScene] = useState("生活方式");
  const [sourceMode, setSourceMode] = useState<"system" | "self">("system");
  const [uploadError, setUploadError] = useState("");
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [hasSelfPhoto, setHasSelfPhoto] = useState(false);
  const [displayAngle, setDisplayAngle] = useState<DisplayAngle>("front");
  const [generationState, setGenerationState] = useState<"idle" | "generating" | "generated" | "error">("idle");
  const [readyImage, setReadyImage] = useState<string>();
  const generatingCanvas = localPreview ? generationState === "generating" : boundary.status === "ready" && !live.error
    && (live.busy || canvasPending(live.task) || vehicleGeneration.busy || canvasPending(vehicleGeneration.result?.task ?? null)
      || wearableEnabled && (wearable.busy || canvasPending(wearable.result?.task ?? null)));
  const imagePending = !result.error && (result.loading || !!result.preview && readyImage !== result.preview.dataUri);
  const canvasBusy = screenActive && (generatingCanvas || imagePending);
  const heroHeight = layoutPolicy.studioHeroHeight;
  const visibleCards = activeTab === 0 ? workCards : activeTab === 1 ? favoriteCards : cartCards.filter((item) => cartIds.includes(item.id));
  const tabCounts = [workCards.length, favoriteCards.length, cartIds.length] as const;
  const primaryWork = visibleCards.find((item) => selectedIds.includes(item.id)) ?? visibleCards[0];
  const previewWorks = useMemo(() => {
    const selected = visibleCards.filter((item) => selectedIds.includes(item.id));
    return selected.slice(0, 4);
  }, [selectedIds, visibleCards]);
  const selectedSubject = studioSubjects.find((item) => item.id === subjectId) ?? studioSubjects[0]!;
  const heroSource: ImageSourcePropType = selectedSubject.source;

  const clearNoticeTimer = () => {
    cancelTimeout("notice");
  };
  const clearGenerationTimer = () => {
    cancelTimeout("generation");
  };
  const clearNoticeAfter = (delay: number) => {
    scheduleTimeout("notice", () => {
      setNotice("");
      setUndoSnapshot(null);
    }, delay);
  };
  const flash = (message: string) => {
    setUndoSnapshot(null);
    setNotice(message);
    if (message === aiCopy.displayConflict || message === aiCopy.displayLimit || message === aiCopy.profileLoading) clearNoticeTimer();
    else clearNoticeAfter(message === aiCopy.displayUnavailable ? 5000 : 1800);
  };
  const flashUndo = (message: string, snapshot: StudioSelectionSnapshot) => {
    setNotice(message);
    setUndoSnapshot(snapshot);
    clearNoticeAfter(3800);
  };
  const resetGeneration = () => {
    clearGenerationTimer();
    clearNoticeTimer();
    setNotice("");
    setUndoSnapshot(null);
    setGenerationState("idle");
  };
  const captureSnapshot = (): StudioSelectionSnapshot => {
    const vehicleCurrent = vehicleSelection.current();
    return {
      wearableItems: wearableCatalog.getSelectedItems(),
      tryOnItems: tryOn.catalog.getSelectedItems(),
      workId: tryOn.workId,
      workSubject: tryOn.workSubject,
      sceneTask: sceneState.selected,
      vehicleItem: vehicleCurrent.item,
      vehicleChoice: vehicleCurrent.item ? vehicleCurrent.vehicle : tryOn.vehicle,
      modelId,
    };
  };
  const applyUndo = () => {
    const snapshot = undoSnapshot;
    if (!snapshot) return;
    if (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked || recommendation.loading) return;
    dismissNotice();
    cancelFeedback();
    if (snapshot.vehicleItem) {
      if (!vehicleSelection.restoreSnapshot(snapshot.vehicleItem, snapshot.vehicleChoice)) { flash(aiCopy.replaceStale); return; }
      wearableCatalog.clear();
      tryOn.catalog.clear();
      tryOn.restoreWorkState(null, snapshot.modelId, null, null);
      sceneState.clear();
    } else if (snapshot.workId) {
      vehicleSelection.clear();
      wearableCatalog.clear();
      tryOn.catalog.clear();
      // A selection can precede the confirmed-work read. The ID causes a fresh authorized read.
      tryOn.restoreWorkState(snapshot.workId, snapshot.modelId, snapshot.vehicleChoice, snapshot.workSubject);
      if (snapshot.sceneTask?.id === snapshot.workId) sceneState.select(snapshot.sceneTask);
      else sceneState.clear();
    } else {
      const restored = wearableEnabled
        ? wearableCatalog.restoreItems(snapshot.wearableItems)
        : tryOn.catalog.restoreItems(snapshot.tryOnItems);
      if (!restored) { flash(aiCopy.replaceStale); return; }
      vehicleSelection.clear();
      sceneState.clear();
      tryOn.restoreWorkState(null, snapshot.modelId, null, null);
    }
    sceneState.edited();
    flash(aiCopy.undone);
  };
  const clearAllSelections = () => {
    setMiniCardOpen(false);
    if (localPreview) {
      setSelectedIds([]);
      resetGeneration();
      return;
    }
    if (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked || recommendation.loading) return;
    const snapshot = captureSnapshot();
    const hadAny = Boolean(snapshot.vehicleItem || snapshot.workId || snapshot.wearableItems.length || snapshot.tryOnItems.length);
    if (!hadAny) return;
    cancelFeedback();
    vehicleSelection.clear();
    if (wearableEnabled) wearableCatalog.clear();
    tryOn.catalog.clear();
    if (tryOn.workId) tryOn.clearWork();
    sceneState.clear();
    if (modelId === null && live.models[0]) tryOn.selectModel(live.models[0].id);
    sceneState.edited();
    flashUndo(aiCopy.clearedSelection, snapshot);
  };
  const triggerWearableFlyIn = () => {
    if (vehicleSelection.current().item) vehicleSelection.clear();
    const sourceHint = pendingFlySourceRef.current;
    pendingFlySourceRef.current = null;
    triggerFly(sourceHint);
  };
  const triggerStageBounce = () => {
    pendingFlySourceRef.current = null;
    triggerBounce();
  };
  const selectionActions = useStudioSelectionActions({
    client: live.client,
    active: screenActive,
    locked: tryOn.disabled || removal.locked,
    tryOn,
    sceneState,
    sceneOnly,
    modelId,
    models: live.models,
    flash,
    flashUndo,
    captureSnapshot,
    onItemSelected: triggerWearableFlyIn,
    onStageSwitched: triggerStageBounce,
    onWorkApplied: () => {
      if (vehicleSelection.current().item) vehicleSelection.clear();
      if (wearableEnabled && wearableCatalog.getSelectedItems().length) wearableCatalog.clear();
    },
    dismiss: dismissNotice,
    openSelected: () => setMiniCardOpen(true),
    openPicker: () => setPickerOpen(true),
  });
  const { recommendation } = selectionActions;
  const wearableActions = useStudioWearableActions({
    catalog: wearableCatalog,
    tryOn,
    scene: sceneState,
    enabled: wearableEnabled,
    disabled: tryOn.disabled || removal.locked || recommendation.loading || wearableBusy || wearableRecovery.loading || !!wearableRecovery.error,
    modelId,
    models: live.models,
    flash,
    flashUndo,
    captureSnapshot,
    onItemSelected: triggerWearableFlyIn,
    dismiss: dismissNotice,
    openSelected: () => setMiniCardOpen(true),
    openPicker: () => setPickerOpen(true),
    selectWork: (task, switchSnapshot) => { void selectionActions.selectWork(task, switchSnapshot); },
  });
  const vehicleActions = useVehicleProductActions({
    catalog: wearableEnabled ? wearableCatalog : tryOn.catalog,
    selection: vehicleSelection,
    tryOn,
    scene: sceneState,
    disabled: tryOn.disabled || removal.locked || recommendation.loading || wearableBusy || vehicleBusy
      || wearableRecovery.loading || !!wearableRecovery.error || vehicleRecovery.loading || !!vehicleRecovery.error || vehicleRestore.pending,
    flash,
    flashUndo,
    captureSnapshot,
    onStageSwitched: triggerStageBounce,
    dismiss: dismissNotice,
    openSelected: () => setMiniCardOpen(true),
    selectItem: (item, switchSnapshot) => {
      if (wearableEnabled) wearableActions.select(item as WearableSourceItem, switchSnapshot);
      else selectionActions.selectItem(item as TryOnSourceItem, switchSnapshot);
    },
    selectWork: (task, switchSnapshot) => {
      if (wearableEnabled) wearableActions.selectWork(task, switchSnapshot);
      else void selectionActions.selectWork(task, switchSnapshot);
    },
  });
  const captureFlyFeedback = (flySource: StudioFlySource) => {
    pendingFlySourceRef.current = flySource;
  };
  const handleSelectDisplayItem = (item: TryOnSourceItem | WearableSourceItem) => {
    cancelFeedback();
    try {
      vehicleActions.select(item);
    } finally {
      pendingFlySourceRef.current = null;
    }
  };
  const wearableViews = useStudioWearableViews({ catalog: wearableCatalog, generation: wearable, modelId, scene: liveScene,
    credits: live.terms?.display.credits, disabled: wearableBusy || tryOn.disabled || removal.locked, flash });
  const overall = wearable.views.overall;
  const visibleWearableViews = wearableEnabled && overall?.task.state === "completed" && overall.task.billing.state === "charged"
    && overall.task.assets.some(asset => asset.kind === "model_display")
    && matchesWearableSelection(overall, wearableCatalog.selectedItems, modelId, liveScene)
    ? wearableViewChoices(wearableCatalog.selectedItems).details : [];

  const changeTab = (index: number) => {
    setActiveTab(index);
    setSelectedIds([]);
    setDisplayAngle("front");
    resetGeneration();
  };
  const toggleWork = (work: WorkCard) => {
    resetGeneration();
    setDisplayAngle("front");
    if (selectedIds.includes(work.id)) {
      setSelectedIds((current) => current.filter((id) => id !== work.id));
      return;
    }
    if (selectedIds.length >= 4) {
      flash("一次最多搭配 4 件作品");
      return;
    }
    setSelectedIds((current) => (current.includes(work.id) || current.length >= 4 ? current : [...current, work.id]));
    triggerFly({ node: localCardNodesRef.current[work.id] ?? null, imageSource: work.source });
  };
  const generate = () => {
    dismissNotice();
    if (!localPreview) {
      if (session.status !== "authenticated") { onOpenAccount(); return; }
      if (boundary.status !== "ready") { flash(boundary.body); return; }
      if (liveBusy || wearable.busy || vehicleGeneration.busy || vehicleRecovery.loading || vehicleRecovery.error || wearableRecovery.loading || wearableRecovery.error || removal.locked || personal.busy || recommendation.busy()) return;
      if (!vehicleItem && personalSelected && !personal.usable) { setPickerOpen(true); return; }
      if (canvasFailureHeld(live.task)) { flash(aiCopy.failureHeld); live.refresh(); return; }
      if (live.submissionUnconfirmed) { void live.resumeGeneration(singleWork ? sceneState.accept : undefined); return; }
      if (wearableEnabled && wearable.pending) { wearable.resume(); return; }
      if (vehicleGeneration.pending) { vehicleGeneration.resume(); return; }
      if (tryOn.sourceUnresolved || wearableSourcePending || vehicleRestore.pending) return;
      if (tryOn.restoreError) { flash(tryOn.restoreError); return; }
      if (!liveScene.trim()) { flash(aiCopy.scenePlaceholder); return; }
      if (vehicleItem) {
        if (vehicleCapability.status !== "available") { flash(vehicleCopy.unavailable); return; }
        if (!vehicleSelection.vehicle || !vehicle.ready) { flash(vehicleCopy.unavailable); return; }
        vehicleGeneration.start({ mode: "vehicle_product_v1", projectId: createSessionBoundIdempotencyKey(session.sessionBinding, "ai-agent-project"),
          item: { source: vehicleItem.source, id: vehicleItem.id }, vehicle: vehicleSelection.vehicle, scene: liveScene }); return;
      }
      if (singleWork) {
        if (!sceneState.selected) { flash(aiCopy.noSceneWork); return; }
        if (tryOn.vehicle && !vehicle.ready) { flash(vehicleCopy.unavailable); return; }
        void sceneState.generate(); return;
      }
      if (!selectedItems.length) { flash(aiCopy.noDesign); return; }
      if (modelId === null) { setPickerOpen(true); return; }
      try {
        if (wearableEnabled) wearable.start(wearablePrimaryIntent(createSessionBoundIdempotencyKey(session.sessionBinding, "ai-agent-project"),
          modelId, liveScene, wearableCatalog.selectedItems));
        else void live.generateTryOn(selectedTryOnItems(tryOn.catalog.selectedItems), modelId, liveScene);
      }
      catch { flash(aiCopy.unavailable); }
      return;
    }
    if (!primaryWork || generationState === "generating") return;
    if (sourceMode === "self") {
      setGenerationState("error");
      setNotice(privacyAccepted ? "请先上传本人全身照片" : "请先阅读并同意本人照片隐私说明");
      return;
    }
    clearGenerationTimer();
    clearNoticeTimer();
    setGenerationState("generating");
    setNotice("试穿交互演示中，未提交真实 AI 任务");
    scheduleTimeout("generation", () => {
      setGenerationState("generated");
      setNotice("演示视角已展开，未生成真实试穿结果");
      clearNoticeAfter(1900);
    }, 950);
  };
  const rotate = () => {
    if (generationState !== "generated") {
      flash("请先生成试穿效果");
      return;
    }
    setDisplayAngle(angles[(angles.indexOf(displayAngle) + 1) % angles.length] ?? "front");
  };
  const angleLabel = displayAngle === "front" ? "正面" : displayAngle === "side" ? "侧面" : "背面";
  const selectedCount = localPreview ? previewWorks.length : liveProducts.length;
  const selectedThumb = localPreview ? primaryWork?.source : liveProducts[0]?.source;
  const activeStage = localPreview
    ? (selectedCount > 0 ? "wearable" : "idle")
    : resolveStudioStage({
      hasVehicle: Boolean(vehicleItem || vehicle.isVehicle),
      hasSingleWork: Boolean(singleWork && sceneState.selected),
      hasWearable: selectedItems.length > 0,
    });
  const objectStage = !localPreview && !vehicle.isVehicle && tryOn.workSubject === "object" && Boolean(sceneState.selected);
  const pendingResume = !localPreview && (live.submissionUnconfirmed || (wearableEnabled && Boolean(wearable.pending)) || Boolean(vehicleGeneration.pending));
  const buttonBusy = localPreview
    ? generationState === "generating"
    : boundary.status === "ready" && (liveBusy || wearable.busy || vehicleGeneration.busy
      || canvasPending(vehicleGeneration.result?.task ?? null) || canvasPending(wearable.result?.task ?? null)
      || (tryOn.sourceUnresolved && !tryOn.restoreError));
  const showGenerateControl = selectedCount > 0 || buttonBusy || pendingResume;
  const hasGeneratedResult = localPreview ? generationState === "generated" : Boolean(resultPreview);
  const generatePillLabel = pendingResume ? aiCopy.resume : hasGeneratedResult ? aiCopy.regenerate : aiCopy.generate;
  const generateReady = localPreview
    ? selectedIds.length > 0 && generationState !== "generating"
    : session.status === "authenticated"
      && boundary.status === "ready"
      && !canvasFailureHeld(live.task)
      && !liveBusy && !wearable.busy && !vehicleGeneration.busy
      && !vehicleRecovery.loading && !vehicleRecovery.error && !wearableRecovery.loading && !wearableRecovery.error
      && !removal.locked && !personal.busy && !recommendation.busy()
      && !tryOn.sourceUnresolved && !wearableSourcePending && !vehicleRestore.pending && !tryOn.restoreError
      && Boolean(liveScene.trim())
      && (vehicleItem
        ? vehicleCapability.status === "available" && Boolean(vehicleSelection.vehicle) && vehicle.ready
        : singleWork
          ? Boolean(sceneState.selected) && (!tryOn.vehicle || vehicle.ready)
          : selectedItems.length > 0 && modelId !== null && (!personalSelected || personal.usable));

  return (
    <View ref={setScreenNode} collapsable={false} style={styles.screen}>
      {miniCardOpen ? <Pressable accessibilityRole="button" accessibilityLabel={createStudioOverlays.products.close} onPress={() => setMiniCardOpen(false)} style={[StyleSheet.absoluteFill, styles.cardDismiss]} /> : null}
      <View testID="studio-hero" style={[styles.hero, { height: heroHeight }, miniCardOpen && styles.heroAboveDismiss]}>
        {localPreview ? <StudioHeroImage busy={canvasBusy} featherEdges source={heroSource} />
          : vehicle.selected&&!resultPreview ? vehicle.preview ? <StudioHeroImage busy={canvasBusy} onError={vehicle.onImageError} accessibilityLabel={vehicleCopy.preview} source={{uri:vehicle.preview}} /> : null
          : liveImage ? <StudioHeroImage busy={canvasBusy} featherEdges onReady={() => setReadyImage(liveImage.dataUri)} onError={result.preview ? result.onImageError : sceneOnly ? scenePreview.onImageError : modelPreview.onImageError} accessibilityLabel={result.preview ? aiCopy.result : sceneOnly ? aiCopy.scenePreview : aiCopy.model} source={{ uri: liveImage.dataUri }} /> : null}
        {miniCardOpen ? <Pressable accessibilityRole="button" accessibilityLabel={createStudioOverlays.products.close} onPress={() => setMiniCardOpen(false)} style={StyleSheet.absoluteFill} /> : null}
        <CanvasProgress cancel={!localPreview && shownTask?.canCancel ? { label: aiCopy.cancelWaiting,
          disabled: live.busy || wearable.busy || vehicleGeneration.busy, onPress: () => { if (vehicleMatches) void vehicleGeneration.cancel(); else if (wearableMatches) void wearable.cancel(); else void live.cancel(); } } : undefined}
          active={canvasBusy} label={imagePending && !generatingCanvas ? experience.imagePreparing : taskProgressLabel(shownTask) ?? experience.generation} />
        <View style={styles.heroTop}>
          <CanvasActionButton label={vehicle.isVehicle ? vehicleCopy.title : objectStage ? aiCopy.scene : "切换数字人"} onPress={() => {
            if (wearableRecovery.loading || wearableRecovery.error || wearableSourcePending || wearableBusy || vehicleRecovery.loading || vehicleRecovery.error || vehicleRestore.pending || vehicleBusy) return;
            if (!vehicle.profileReady) { flash(vehicleCopy.unavailable); vehicle.retry(); return; }
            dismissNotice();
            setPickerOpen(true);
          }} icon="repeat" />
          <View style={styles.heroTopActions}>
            {generationState === "generated" ? <CanvasActionButton label={`360度旋转，当前${angleLabel}`} onPress={rotate} icon="eye" /> : null}
            <StudioGenerateButton
              ready={generateReady}
              hideWhenIdle={!showGenerateControl}
              pillLabel={generatePillLabel}
              hint={localPreview ? zhCN.boundaries.localStudio : tryOn.sourceUnresolved ? aiCopy.loading : undefined}
              disabled={!localPreview && (tryOn.sourceUnresolved || wearableSourcePending || vehicleRestore.pending || removal.locked || recommendation.loading || (!!vehicle.selected && !vehicle.ready)
                || (!!vehicleItem && (!vehicle.ready || vehicleCapability.status !== "available")) || capability.status === "loading" || capability.status === "error" || wearableRecovery.loading || !!wearableRecovery.error
                || vehicleRecovery.loading || !!vehicleRecovery.error)}
              label={!localPreview ? pendingResume ? aiCopy.resume : aiCopy.generate : generationState === "generated" ? "重新生成本地试穿预览" : "开始本地试穿预览"}
              completedKey={!localPreview && shownTask?.state === "completed" && shownTask.assets.length ? `${shownTask.id}:${shownTask.taskVersion}` : undefined}
              busy={buttonBusy}
              onPress={generate}
            />
          </View>
        </View>
        {generationState === "generated" ? (
          <View accessibilityRole="tablist" style={styles.angleTabs}>
            {angles.map((angle) => (
              <Pressable key={angle} accessibilityRole="tab" accessibilityState={{ selected: angle === displayAngle }} onPress={() => setDisplayAngle(angle)} style={[styles.angleTab, angle === displayAngle && styles.angleTabActive]}>
                <Text style={[styles.angleText, angle === displayAngle && styles.angleTextActive]}>{angle === "front" ? "正面" : angle === "side" ? "侧面" : "背面"}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {visibleWearableViews.length > 0 && wearable.result ? <View style={styles.wearableViews}>
          <StudioWearableViews details={visibleWearableViews} selected={wearable.result.intent.view}
            disabled={wearableBusy || tryOn.disabled || removal.locked} onSelect={wearableViews.select} />
        </View> : null}
        {notice ? (
          <View style={[styles.noticeWrap, layoutPolicy.isLargeText && styles.heroMessageLargeText]}>
            <View style={styles.notice}>
              <Pressable
                accessibilityHint={notice === aiCopy.displayConflict || notice === aiCopy.displayLimit ? aiCopy.viewSelected : "关闭提示"}
                accessibilityLiveRegion="polite"
                accessibilityRole="button"
                onPress={() => { if (notice === aiCopy.displayConflict || notice === aiCopy.displayLimit) setMiniCardOpen(true); dismissNotice(); }}
                style={styles.noticeBody}
              >
                <Text style={styles.noticeText}>{notice}{notice === aiCopy.displayConflict || notice === aiCopy.displayLimit ? ` ${aiCopy.viewSelected}` : ""}</Text>
              </Pressable>
              {undoSnapshot ? (
                <>
                  <View style={styles.noticeDivider} />
                  <Pressable accessibilityRole="button" accessibilityLabel={aiCopy.undo} onPress={applyUndo} style={({ pressed }) => [styles.undoBtn, pressed && styles.pressed]}>
                    <Text style={styles.undoText}>{aiCopy.undo}</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>
        ) : null}
        {generationState === "error" ? <Pressable accessibilityHint="关闭错误提示" accessibilityLiveRegion="assertive" accessibilityRole="button" onPress={resetGeneration} style={[styles.error, layoutPolicy.isLargeText && styles.heroMessageLargeText]}><Text style={styles.errorText}>真实试穿尚未接入，请先使用系统模特演示</Text></Pressable> : null}
        <View style={styles.heroBottom}>
          <View ref={setTargetNode} collapsable={false}>
            <Animated.View style={targetBounceStyle}>
              {selectedCount === 0 ? (
                <CanvasActionButton expanded={miniCardOpen} quiet icon="package" label={`查看当前搭配商品，${selectedCount}件`} onPress={() => setMiniCardOpen(value => !value)} />
              ) : (
                <CanvasActionButton expanded={miniCardOpen} label={`查看当前搭配商品，${selectedCount}件`} onPress={() => setMiniCardOpen(value => !value)} badge={<View style={[styles.matchBadge, hasGeneratedResult && styles.matchBadgeDone]}>
                    <Text style={styles.matchBadgeText}>{selectedCount}</Text>
                  </View>}>{selectedThumb ? <Image onError={!localPreview ? liveProducts[0]?.onImageError : undefined} source={selectedThumb} style={styles.matchImage} /> : <OutlineIcon name="package" size={22} />}</CanvasActionButton>
              )}
            </Animated.View>
          </View>
          <CanvasActionButton label={studioDraftCopy.open} expanded={draftsVisible} onPress={() => { setMiniCardOpen(false); setDraftsVisible(true); }} icon="draft" />
        </View>
      <StudioProductMiniCard
        visible={miniCardOpen}
        products={localPreview ? previewWorks : liveProducts}
        onClose={() => setMiniCardOpen(false)}
        onRemoveProduct={removeDisplayItem}
        onClearAll={clearAllSelections}
        removalDisabled={!localPreview && (tryOn.disabled || wearableBusy || vehicleBusy || removal.locked)}
        onOpenProduct={id => { setMiniCardOpen(false); if (localPreview) setProductsOpen(true);
          else {
            dismissNotice();
            if (vehicleItem && id === `${vehicleItem.source}:${vehicleItem.id}`) { if (vehicleItem.productId && onOpenProduct) onOpenProduct(vehicleItem.productId); else setNotice(aiCopy.productEntryUnavailable); return; }
            if (singleWork && sceneState.selected && id === `scene:${sceneState.selected.id}`) { openWorkProduct(sceneState.selected.id); return; }
            const item = selectedItems.find(item => `${item.source}:${item.id}` === id);
            if (item) openItem(item); else setNotice(aiCopy.productEntryUnavailable);
          } }}
      />
      {!localPreview && boundary.status === "ready" ? <CanvasGenerationStatus loading={live.loading} busy={live.busy || wearable.busy || vehicleGeneration.busy} showProgress={false}
        onCancel={() => { if (vehicleMatches) void vehicleGeneration.cancel(); else if (wearableMatches) void wearable.cancel(); else void live.cancel(); }}
        error={displayIssue?.message ?? null} task={shownTask} uncertain={live.submissionUnconfirmed || !!wearable.pending || !!vehicleGeneration.pending}
        onOpenRealName={onOpenRealName ?? onOpenAccount}
        onTaskReload={vehicleMatches ? vehicleGeneration.refresh : wearableMatches ? wearable.refresh : live.refresh} onReload={displayIssue?.retry ?? (vehicleMatches ? vehicleGeneration.refresh : wearableMatches ? wearable.refresh : live.refresh)} /> : null}
      </View>


      {!localPreview ? <>
        {wearableEnabled ? <CanvasDisplayControls client={live.client} catalog={wearableCatalog} activeStage={activeStage} onOpenItem={openItem} onSelect={handleSelectDisplayItem} onSelectFeedback={captureFlyFeedback}
          onManageWork={removal.open} works={sceneState.works} selectedWorkId={tryOn.workId} selectedProductKey={vehicleItem?.productKey} onSelectWork={vehicleActions.selectWork}
          disabled={recommendation.loading || removal.locked || wearableBusy || vehicleBusy || vehicleRestore.pending || vehicleRecovery.loading || !!vehicleRecovery.error || wearableSourcePending || wearableRecovery.loading || !!wearableRecovery.error || boundary.status === "ready" && tryOn.disabled}
          onCreate={onCreate} onMarket={onMarket} onOpenAccount={onOpenAccount} /> :
        <CanvasDisplayControls client={live.client} catalog={tryOn.catalog} activeStage={activeStage} onOpenItem={openItem} onSelect={handleSelectDisplayItem} onSelectFeedback={captureFlyFeedback} sceneMode={sceneOnly&&!tryOn.workId}
          onManageWork={removal.open} works={sceneState.works} selectedWorkId={tryOn.workId} selectedProductKey={vehicleItem?.productKey} onSelectWork={vehicleActions.selectWork}
          disabled={recommendation.loading || removal.locked || vehicleBusy || vehicleRestore.pending || vehicleRecovery.loading || !!vehicleRecovery.error || boundary.status === "ready" && (tryOn.disabled || capability.status === "loading" || capability.status === "error")}
          onCreate={onCreate} onMarket={onMarket} onOpenAccount={onOpenAccount} />}
      </> : <><View accessibilityRole="tablist" style={styles.tabs}>
        {copy.tabs.map((tab, index) => {
          const selected = index === activeTab;
          return (
            <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => changeTab(index)} style={[styles.tab, layoutPolicy.isLargeText && styles.tabLargeText]}>
              <View style={styles.tabInner}>
                <View style={styles.tabLabelRow}>
                  <Text style={[styles.tabText, selected && styles.tabTextActive]}>{tab}</Text>
                  <Text style={[styles.tabCount, selected && styles.tabCountActive]}>{tabCounts[index]}</Text>
                </View>
                {selected ? <View style={styles.tabUnderline} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      <FlatList<WorkCard>
        key={layoutPolicy.isLargeText ? "large-text-list" : "two-column-list"}
        data={visibleCards}
        numColumns={layoutPolicy.isLargeText ? 1 : 2}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        style={styles.workScroller}
        contentContainerStyle={styles.workList}
        ListFooterComponent={<LocalPreviewNotice message={zhCN.boundaries.localStudio} style={styles.previewBoundary} />}
        columnWrapperStyle={layoutPolicy.isLargeText ? undefined : styles.workRow}
        ListEmptyComponent={<View style={styles.emptyCart}><View style={styles.emptyCartIcon}><AppIcon color={colors.muted} name="cart" size={22} /></View><Text style={styles.emptyCartTitle}>购物车还是空的</Text><Text style={styles.emptyCartBody}>先去市场加入商品，再回来生成场景展示。</Text><Pressable accessibilityRole="button" onPress={onMarket} style={styles.emptyCartButton}><Text style={styles.emptyCartButtonText}>去市场看看</Text></Pressable></View>}
        renderItem={({ item }) => {
          const selected = selectedIds.includes(item.id);
          return (
            <Pressable accessibilityHint={zhCN.boundaries.localInteractionHint} accessibilityLabel={`${selected ? "移出" : "加入"}本地试穿预览：${item.title}`} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => toggleWork(item)} style={[styles.workCard, layoutPolicy.isLargeText && styles.workCardLargeText, selected && styles.workCardActive]}>
              <View style={styles.workImageWrap}>
                <Image source={item.source} resizeMode="cover" style={styles.workImage} />
                <View ref={node => { localCardNodesRef.current[item.id] = node; }} collapsable={false} style={[styles.selectMark, selected && styles.selectMarkActive]}><AppIcon color={selected ? colors.inverse : colors.ink} name={selected ? "check" : "plus"} size={15} /></View>
              </View>
              <View style={styles.workFooter}>
                <Text numberOfLines={layoutPolicy.isLargeText ? undefined : 1} style={styles.workTitle}>{item.title}</Text>
                <View style={styles.workMetaRow}>
                  <Text numberOfLines={1} style={styles.workMeta}>{item.tag}</Text>
                  <Text style={styles.workAction}>{selected ? "本地已选" : item.action}</Text>
                </View>
              </View>
            </Pressable>
          );
        }}
      /></>}

      <SavedWorkActions removal={removal} active={screenActive} />
      <StudioPreviewPicker
        visible={screenActive && pickerOpen}
        {...(vehicle.isVehicle && !localPreview ? { title: vehicleCopy.pickerTitle, closeLabel: vehicleCopy.closePicker } : objectStage ? { title: aiCopy.scene, closeLabel: `关闭${aiCopy.scene}` } : {})}
        liveSettings={!localPreview ? <>{vehicle.isVehicle ? <StudioVehicleSettings vehicle={vehicle} disabled={tryOn.disabled||vehicleBusy||removal.locked}/> : <CanvasModelSettings client={live.client} personal={personal} models={live.models} modelId={modelId} sceneOnlyMode={objectStage} onSelectModel={id => { if (id === null && selectedItems.length) { setPickerOpen(false); flash(aiCopy.displayConflict); return; } selectionActions.markManualModelChoice(); sceneState.edited(); tryOn.selectModel(id); }} scene={liveScene} onScene={value => { sceneState.edited(); tryOn.changeScene(value); }}
          disabled={recommendation.loading || removal.locked || wearableBusy || wearableRecovery.loading || !!wearableRecovery.error || wearableSourcePending
            || boundary.status === "ready" && tryOn.disabled} moreModels={live.modelsAfter ? () => { void live.more("models"); } : undefined} />}
          {shownTask?.state === "completed" && shownTask.assets.length > 1 ? <View style={styles.liveOutputs}>{shownTask.assets.map(asset => <Pressable key={asset.id} accessibilityRole="tab" accessibilityState={{ selected: output?.id === asset.id }} onPress={() => { setOutputId(asset.id); setPickerOpen(false); }} style={styles.liveOutput}><Text style={styles.liveCaption}>{asset.kind === "model_display" ? aiCopy.modelResult : asset.kind === "poster" ? aiCopy.posterResult : aiCopy.sceneResult}</Text></Pressable>)}</View> : null}</> : undefined}
        subjectId={subjectId}
        scene={scene}
        sourceMode={sourceMode}
        onClose={() => setPickerOpen(false)}
        onSelectSubject={(id) => { setSubjectId(id); setSourceMode("system"); resetGeneration(); }}
        onSelectScene={(value) => { setScene(value); resetGeneration(); }}
        onSelectSource={(value) => {
          setUploadError("");
          if (value === "self") { setPickerOpen(false); setPrivacyOpen(true); return; }
          setSourceMode("system"); resetGeneration();
        }}
      />
      <StudioSubjectPrivacySheet
        visible={screenActive && privacyOpen}
        accepted={privacyAccepted}
        hasPhoto={hasSelfPhoto}
        error={uploadError}
        onClose={() => { setPrivacyOpen(false); setPickerOpen(true); }}
        onToggleConsent={() => { setPrivacyAccepted((value) => !value); setUploadError(""); }}
        onChoosePhoto={() => setUploadError(createStudioOverlays.privacy.unavailable)}
        onDeletePhoto={() => { setHasSelfPhoto(false); setSourceMode("system"); resetGeneration(); setUploadError(""); }}
        onUseSystem={() => { setSourceMode("system"); setPrivacyOpen(false); setPickerOpen(false); setUploadError(""); }}
      />
      <MatchedProductsSheet
        visible={screenActive && productsOpen}
        products={previewWorks}
        cartIds={cartIds}
        onClose={() => setProductsOpen(false)}
        onBuy={(product) => { setProductsOpen(false); onCheckout(product.id); }}
        onAddToCart={(product) => onAddToCart(product.id)}
      />
      <StudioDraftSheet loading={!localPreview && boundary.status === "ready" && live.loading} readError={live.error} onRetry={live.refresh} client={live.client} visible={screenActive && draftsVisible} localPreview={localPreview}
        disabled={tryOn.disabled || wearableBusy || wearableRecovery.loading || !!wearableRecovery.error || removal.locked} onClose={() => setDraftsVisible(false)}
        onOpenAccount={() => { setDraftsVisible(false); onOpenAccount(); }}
        onOpen={task => { if (live.client && !tryOn.disabled && !wearableBusy && !wearableRecovery.loading && !wearableRecovery.error && !removal.locked)
          onOpenDisplay(taskReference(live.client.accountId, task)); }} />
      <StudioFlyInFeedback state={flyOverlayState} />
    </View>
  );
}

const styles = StyleSheet.create({
  liveCaption: { ...typography.small, color: colors.ink, flexShrink: 1, backgroundColor: colors.glass, borderRadius: radii.md, padding: spacing.xxs },
  liveOutputs: { flexDirection: "row", flexWrap: "wrap", flex: 1, gap: spacing.xxs },
  liveOutput: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xxs },
  screen: { flex: 1, paddingHorizontal: 8, paddingTop: spacing.xxs, backgroundColor: colors.canvas },
  // Controls retain their stable stage; portrait models feather seamlessly into the rounded studio backdrop.
  hero: { flexShrink: 0, overflow: "hidden", borderRadius: radii.xl, padding: spacing.xs, justifyContent: "space-between", backgroundColor: colors.studioStage },
  previewBoundary: { marginTop: 7 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heroTopActions: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  wearableViews: { position: "absolute", left: 54, right: 54, bottom: 8, alignItems: "center" },
  angleTabs: { position: "absolute", left: 54, top: 11, flexDirection: "row", borderRadius: radii.pill, backgroundColor: colors.darkGlass, padding: 3 },
  angleTab: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  angleTabActive: { backgroundColor: colors.surface },
  angleText: { ...typography.utility, color: colors.inverseMuted, fontWeight: "800" },
  angleTextActive: { color: colors.ink },
  noticeWrap: { position: "absolute", top: 62, left: 24, right: 24, alignItems: "center", zIndex: 4 },
  notice: { flexDirection: "row", alignItems: "center", borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingLeft: 14, paddingRight: 10, minHeight: 34, maxWidth: "100%" },
  noticeBody: { paddingVertical: 7, paddingRight: 4, flexShrink: 1 },
  noticeText: { ...typography.small, color: colors.inverse, fontWeight: "600" },
  noticeDivider: { width: StyleSheet.hairlineWidth, height: 14, backgroundColor: "rgba(255,255,255,0.28)", marginHorizontal: 6 },
  undoBtn: { paddingVertical: 6, paddingHorizontal: 6 },
  undoText: { ...typography.small, color: "#FDE68A", fontWeight: "800" },
  pressed: { opacity: 0.65 },
  error: { position: "absolute", bottom: 68, left: 16, right: 16, borderRadius: radii.pill, backgroundColor: "rgba(225,29,72,0.92)", padding: 10 },
  errorText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  heroMessageLargeText: { left: 12, right: 12, borderRadius: radii.md },
  cardDismiss: { zIndex: 1 },
  heroAboveDismiss: { zIndex: 2 },
  heroBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  matchImage: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.softFill },
  matchBadge: { position: "absolute", right: -3, bottom: -3, minWidth: 16, minHeight: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.ink, borderWidth: 1, borderColor: colors.surface, alignItems: "center", justifyContent: "center" },
  matchBadgeDone: { backgroundColor: colors.success },
  matchBadgeLoading: { backgroundColor: colors.teal },
  matchBadgeText: { ...typography.utility, color: colors.inverse, fontWeight: "900" },
  tabs: { minHeight: touchTargets.minimum, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row" },
  tab: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  tabInner: { position: "relative", minHeight: touchTargets.minimum, paddingHorizontal: 2, alignItems: "center", justifyContent: "center" },
  tabLabelRow: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  tabUnderline: { position: "absolute", left: 4, right: 4, bottom: 0, height: 2.5, borderRadius: 1.5, backgroundColor: colors.ink },
  tabLargeText: { minWidth: 0, paddingHorizontal: spacing.xs },
  tabText: { ...typography.label, color: colors.muted, fontWeight: "600" },
  tabTextActive: { color: colors.ink, fontWeight: "800" },
  tabCount: { ...typography.utility, color: colors.muted, fontWeight: "600" },
  tabCountActive: { color: colors.secondaryInk, fontWeight: "700" },
  workScroller: { flex: 1 },
  workList: { paddingTop: 8, paddingBottom: 10 },
  workRow: { gap: 8, marginBottom: 8 },
  workCard: { width: "48.8%", borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  workCardLargeText: { width: "100%", marginBottom: spacing.sm },
  workCardActive: { borderWidth: 2, borderColor: colors.ink },
  emptyCart: { minHeight: 230, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  emptyCartIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", ...shadows.card },
  emptyCartGlyph: { color: colors.muted, fontSize: 23, lineHeight: 27 },
  emptyCartTitle: { ...typography.heading, color: colors.ink, marginTop: 12 },
  emptyCartBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: 4 },
  emptyCartButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: 17, alignItems: "center", justifyContent: "center", marginTop: 13 },
  emptyCartButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  workImageWrap: { width: "100%", aspectRatio: 1.14, backgroundColor: colors.softFill },
  workImage: { width: "100%", height: "100%" },
  selectMark: { position: "absolute", right: 8, top: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  selectMarkActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  workFooter: { minHeight: 54, padding: 9 },
  workTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  workMetaRow: { marginTop: 4, flexDirection: "row", justifyContent: "space-between", gap: 6 },
  workMeta: { ...typography.utility, color: colors.muted, flex: 1 },
  workAction: { ...typography.utility, color: colors.ink, fontWeight: "900" },
});
