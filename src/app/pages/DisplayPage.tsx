import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  Images,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Share2,
  ShoppingCart,
  Sparkles,
  Upload,
  User,
  X,
} from "lucide-react";
import {
  cancelDisplayGenerationSession,
  createDisplayGenerationSession,
  getDisplayGenerationSession,
  getLatestDisplayGenerationSession,
  getGenerationStatus,
  queueDisplayGenerationAngle,
  type DisplayGenerationSession,
  type GenerationJobStatus,
} from "../services/api";
import {
  describeDisplayTaskFailure,
  DisplayTaskError,
  displayRecoveryMessage,
  matchesPendingDisplaySubmission,
  type PendingDisplaySubmission,
} from "../orchestration/displayGenerationRecovery";
import { SwipeRevealAction } from "../components/SwipeRevealAction";
import { OptimizedImage } from "../components/OptimizedImage";
import { IDO_BRAND } from "../brand";
import {
  fallbackImageForType,
  type ProductItem,
} from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import {
  buildDisplayWorkCollections,
  DISPLAY_SUBJECT_OPTIONS,
  resolveDisplayProduct,
  type DisplayWork,
} from "../domain/displayCatalog";
import type { MainTab } from "../navigation/routes";
import {
  areDisplayProductsCompatible,
  buildDisplayGenerationPrompt,
  getDisplayModeLabel,
  getDisplayScenes,
  getDisplaySlot,
  getDisplaySubjectKind,
  getDisplaySubjectLabel,
  type DisplaySubjectKind,
} from "../utils/displayCompatibility";
import {
  DISPLAY_VIEW_ANGLES,
  getDisplayAngleLabel,
  getNextDisplayAngle,
  shouldShowDisplayRefreshScan,
  type DisplayViewAngle,
} from "../utils/displayRotation";
import { ACTION_GRADIENT as AG, SOFT_BORDER } from "../styles/tokens";

type CompletedDisplayGeneration = GenerationJobStatus & {
  status: "completed";
  imageUrl: string;
};
type DisplaySessionRecoveryResult = "none" | "restored";

const DISPLAY_GENERATION_POLL_MS = 1250;
const DISPLAY_GENERATION_MAX_POLLS = 240;

function waitForDisplayPoll() {
  return new Promise(resolve => setTimeout(resolve, DISPLAY_GENERATION_POLL_MS));
}

export function DisplayPage({
  createdProducts,
  cartItems,
  cartIds,
  presentationDemo = false,
  onNavigate,
  onAddToCart,
  onBuy,
}: {
  createdProducts: CreatedProductPayload[];
  cartItems: ProductItem[];
  cartIds: number[];
  presentationDemo?: boolean;
  onNavigate: (tab: MainTab) => void;
  onAddToCart: (item: ProductItem) => void;
  onBuy: (items: ProductItem[]) => void;
}) {
  type DisplayTab = "created"|"saved"|"cart";
  type DisplaySource = "system"|"self";
  const [tab, setTab] = useState<DisplayTab>("created");
  const [workSearch, setWorkSearch] = useState("");
  const [workType, setWorkType] = useState("全部");
  const [visibleWorkLimit, setVisibleWorkLimit] = useState(12);
  const [heroWorkId, setHeroWorkId] = useState<number | null | undefined>(undefined);
  const [previewPickerOpen, setPreviewPickerOpen] = useState(false);
  const [selectedWorkIds, setSelectedWorkIds] = useState<number[]>([]);
  const [displaySource, setDisplaySource] = useState<DisplaySource>("system");
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<Record<DisplaySubjectKind, string>>({
    person:"female-bob",
    vehicle:"vehicle-city",
    device:"device-desk",
    sport:"sport-slope",
    scene:"scene-lifestyle",
  });
  const [uploadedModel, setUploadedModel] = useState("");
  const [uploadedSubjectImages, setUploadedSubjectImages] = useState<Partial<Record<DisplaySubjectKind, string>>>({});
  const [scenePreset, setScenePreset] = useState("生活方式");
  const [sceneOverrides, setSceneOverrides] = useState<Record<number, string>>({});
  const [sceneAngleOverrides, setSceneAngleOverrides] = useState<Record<number, Partial<Record<DisplayViewAngle, string>>>>({});
  const [generatedPreviewModes, setGeneratedPreviewModes] = useState<Record<number, "live">>({});
  const [displayAngle, setDisplayAngle] = useState<DisplayViewAngle>("front");
  const [sceneGeneratingAngles, setSceneGeneratingAngles] = useState<DisplayViewAngle[]>([]);
  const [sceneGenerating, setSceneGenerating] = useState(false);
  const [sceneError, setSceneError] = useState("");
  const [sceneRecoveryWorkIds, setSceneRecoveryWorkIds] = useState<Record<number, true>>({});
  const [sceneRecovering, setSceneRecovering] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const [matchedProductsOpen, setMatchedProductsOpen] = useState(false);
  const modelUploadRef = useRef<HTMLInputElement>(null);
  const sceneUploadRef = useRef<HTMLInputElement>(null);
  const shareStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeDisplaySessionId = useRef("");
  const sceneCancellationRequested = useRef(false);
  const pendingDisplaySubmissions = useRef<Record<number, PendingDisplaySubmission>>({});
  const sceneGenerationLock = useRef<{
    token: number;
    source: "manual" | "recovery";
  } | null>(null);
  const manualSceneGenerationActive = () => (
    sceneGenerationLock.current?.source === "manual"
  );
  const displayFlowToken = useRef(0);
  const recoveredWorkKeys = useRef(new Set<string>());
  const resumeDisplaySession = useRef<(
    workId: number,
  ) => Promise<DisplaySessionRecoveryResult>>(
    async () => "none",
  );
  const selectHero = (index: number) => {
    setHeroWorkId(activeList[index]?.id ?? null);
    setDisplayAngle("front");
  };

  const { createdWorks,savedWorks,cartWorks }=buildDisplayWorkCollections(
    createdProducts,
    cartItems,
  );
  const activeList = tab === "created" ? createdWorks : tab === "saved" ? savedWorks : cartWorks;
  const activeWorkTypes = ["全部", ...new Set(activeList.map(work => work.type))];
  const workQuery = workSearch.trim().toLowerCase();
  const filteredActiveList = activeList.filter(work => (
    (workType === "全部" || work.type === workType)
    && (!workQuery || [work.title, work.type, work.tag, work.desc]
      .some(value => value.toLowerCase().includes(workQuery)))
  ));
  const renderedActiveList = filteredActiveList.slice(0, visibleWorkLimit);
  const remainingWorkCount = Math.max(0, filteredActiveList.length - renderedActiveList.length);
  const heroWork = heroWorkId === null
    ? null
    : heroWorkId === undefined
      ? activeList[0] ?? null
      : activeList.find(work => work.id === heroWorkId) ?? activeList[0] ?? null;
  const selectedWorks = activeList.filter(work => selectedWorkIds.includes(work.id));
  const previewWorks = heroWork
    ? [heroWork, ...selectedWorks.filter(work => work.id !== heroWork.id)].slice(0, 4)
    : selectedWorks.slice(0, 4);
  const primaryWork = heroWork ?? previewWorks[0] ?? null;
  const primaryWorkId = primaryWork?.id ?? null;
  const sceneRecoveryRequired = primaryWorkId !== null
    && Boolean(sceneRecoveryWorkIds[primaryWorkId]);
  const setSceneRecoveryRequiredForWork = (workId: number, required: boolean) => {
    setSceneRecoveryWorkIds(current => {
      if (required) return current[workId] ? current : { ...current, [workId]:true };
      if (!current[workId]) return current;
      const next = { ...current };
      delete next[workId];
      return next;
    });
  };
  const clearPendingDisplaySubmission = (workId: number) => {
    delete pendingDisplaySubmissions.current[workId];
  };
  const subjectKind = primaryWork ? getDisplaySubjectKind(primaryWork.type) : "scene";
  const isVirtualTryOn = subjectKind === "person";
  const hasSkiProduct = previewWorks.some(work => /滑雪服|滑雪裤|滑雪头盔/.test(work.type));
  const availableScenes = getDisplayScenes(subjectKind, hasSkiProduct);
  const effectiveScenePreset = availableScenes.includes(scenePreset) ? scenePreset : availableScenes[0];
  const subjectOptions = DISPLAY_SUBJECT_OPTIONS[subjectKind];
  const selectedSubject = subjectOptions.find(subject => subject.id === selectedSubjectIds[subjectKind]) ?? subjectOptions[0];
  const subjectImage = isVirtualTryOn && displaySource === "self" && uploadedModel
    ? uploadedModel
    : uploadedSubjectImages[subjectKind] || selectedSubject.img;
  const hasGeneratedPreview = Boolean(primaryWork && generatedPreviewModes[primaryWork.id] === "live" && sceneOverrides[primaryWork.id]);
  const activeAngleImage = primaryWork
    ? displayAngle === "front"
      ? sceneOverrides[primaryWork.id]
      : sceneAngleOverrides[primaryWork.id]?.[displayAngle]
    : "";
  const previewImage = primaryWork
    ? hasGeneratedPreview ? activeAngleImage || sceneOverrides[primaryWork.id] : subjectImage
    : "";
  const displayAngleLabel = getDisplayAngleLabel(displayAngle);
  const previewContextLabel = isVirtualTryOn && displaySource === "self" && uploadedModel
    ? "本人照片"
    : uploadedSubjectImages[subjectKind]
      ? `自定义${getDisplaySubjectLabel(subjectKind)}`
      : selectedSubject.name;
  const displayModeLabel = primaryWork ? getDisplayModeLabel(primaryWork.type) : "场景展示";
  const subjectLabel = getDisplaySubjectLabel(subjectKind);
  const linkedProducts = previewWorks.map(work => ({
    work,
    product:resolveDisplayProduct(work),
  }));

  const toggleWorkSelection = (work: DisplayWork) => {
    const currentIds = selectedWorkIds.length > 0
      ? selectedWorkIds
      : primaryWork
        ? [primaryWork.id]
        : [];
    const currentWorks = activeList.filter(item => currentIds.includes(item.id));
    const nextIndex = activeList.findIndex(item => item.id === work.id);

    if (currentIds.includes(work.id)) {
      if (currentIds.length === 1) {
        setSceneError("预览中至少需要保留 1 件作品");
        return;
      }
      const nextIds = currentIds.filter(id => id !== work.id);
      clearGeneratedPreviews(currentIds);
      setSelectedWorkIds(nextIds);
      const nextHeroIndex = activeList.findIndex(item => item.id === nextIds[0]);
      if (nextHeroIndex >= 0) selectHero(nextHeroIndex);
      setSceneError("");
      return;
    }

    const referenceWork = currentWorks[0];
    if (referenceWork && !areDisplayProductsCompatible(referenceWork.type, work.type)) {
      clearGeneratedPreviews([...currentIds, work.id]);
      setSelectedWorkIds([work.id]);
      if (nextIndex >= 0) selectHero(nextIndex);
      setSceneError(`已切换为${getDisplayModeLabel(work.type)}，${getDisplaySubjectLabel(getDisplaySubjectKind(work.type))}只关联适配品类`);
      return;
    }

    const sameSlotWork = currentWorks.find(item => getDisplaySlot(item.type) === getDisplaySlot(work.type));
    if (!sameSlotWork && currentIds.length >= 4) {
      setSceneError("最多组合 4 件作品，请先移除一件再添加");
      return;
    }

    const nextIds = sameSlotWork
      ? currentIds.map(id => id === sameSlotWork.id ? work.id : id)
      : [...currentIds, work.id];
    clearGeneratedPreviews([...currentIds, work.id]);
    setSelectedWorkIds(Array.from(new Set(nextIds)));
    if (nextIndex >= 0) selectHero(nextIndex);
    setSceneError("");
  };

  const validatePreviewImage = (file?: File) => {
    if (!file) return false;
    if (!file.type.startsWith("image/")) {
      setSceneError("请选择 JPG、PNG 或 WebP 图片");
      return false;
    }
    if (file.size > 10 * 1024 * 1024) {
      setSceneError("图片不能超过 10MB，请压缩后重试");
      return false;
    }
    return true;
  };

  const clearPrimarySceneOverride = () => {
    if (!primaryWork) return;
    setDisplayAngle("front");
    setSceneOverrides(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
    setSceneAngleOverrides(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
    setGeneratedPreviewModes(current => {
      if (!(primaryWork.id in current)) return current;
      const next = { ...current };
      delete next[primaryWork.id];
      return next;
    });
  };

  const clearGeneratedPreviews = (workIds: number[]) => {
    if (!workIds.length) return;
    setDisplayAngle("front");
    setSceneOverrides(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
    setSceneAngleOverrides(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
    setGeneratedPreviewModes(current => {
      const next = { ...current };
      workIds.forEach(id => delete next[id]);
      return next;
    });
  };

  const removeWorkFromDisplay = (workId: number) => {
    const currentIds = selectedWorkIds.length > 0
      ? selectedWorkIds
      : previewWorks.map(work => work.id);
    const nextIds = currentIds.filter(id => id !== workId);
    clearGeneratedPreviews(currentIds);
    setSelectedWorkIds(nextIds);
    if (primaryWork?.id === workId) {
      setHeroWorkId(nextIds[0] ?? null);
    }
    if (nextIds.length === 0) setMatchedProductsOpen(false);
    setSceneError("");
  };

  const handleModelUpload = (file?: File) => {
    if (!validatePreviewImage(file) || !file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedModel(String(reader.result || ""));
      setDisplaySource("self");
      clearPrimarySceneOverride();
      setPreviewPickerOpen(false);
      setSceneError("");
    };
    reader.onerror = () => setSceneError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
  };

  const handleSceneUpload = (file?: File) => {
    if (!primaryWork || !validatePreviewImage(file) || !file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedSubjectImages(current => ({...current, [subjectKind]: String(reader.result || "")}));
      clearPrimarySceneOverride();
      setPreviewPickerOpen(false);
      setSceneError("");
    };
    reader.onerror = () => setSceneError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
  };

  const showShareStatus = (message: string) => {
    setShareStatus(message);
    if (shareStatusTimer.current) clearTimeout(shareStatusTimer.current);
    shareStatusTimer.current = setTimeout(() => setShareStatus(""), 2200);
  };

  useEffect(() => () => {
    if (shareStatusTimer.current) clearTimeout(shareStatusTimer.current);
  }, []);

  const handleSharePreview = async () => {
    if (!primaryWork) return;
    const title = `${primaryWork.title} · ${IDO_BRAND.name} 展示预览`;
    const text = `我正在用「${previewContextLabel}」预览${previewWorks.map(work => work.title).join("、")}，当前为${displayAngleLabel}视图。`;
    try {
      if (navigator.share) {
        await navigator.share({title, text, url:window.location.href});
        showShareStatus("分享面板已打开");
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${title}\n${text}\n${window.location.href}`);
        showShareStatus("分享内容已复制");
        return;
      }
      showShareStatus("当前浏览器暂不支持分享");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      showShareStatus("分享失败，请稍后重试");
    }
  };

  const waitForDisplayGeneration = async (
    initialJob: GenerationJobStatus,
  ): Promise<CompletedDisplayGeneration> => {
    let job = initialJob;
    for (let poll = 0; poll < DISPLAY_GENERATION_MAX_POLLS; poll += 1) {
      if (job.status === "completed") {
        if (!job.imageUrl) throw new DisplayTaskError("AI 已完成任务，但没有返回可用图片");
        return job as CompletedDisplayGeneration;
      }
      if (job.status === "failed") {
        throw new DisplayTaskError(job.errorMessage || "AI 场景生成失败，请稍后重试");
      }
      if (job.status === "cancelled") {
        throw new DisplayTaskError("已取消当前生成任务");
      }
      await waitForDisplayPoll();
      job = await getGenerationStatus(job.generationId);
    }
    throw new DisplayTaskError(
      "AI 任务仍在后台处理中，可稍后返回展示页继续查看",
      true,
    );
  };

  const applyCompletedDisplayAngle = (
    workId: number,
    angle: DisplayViewAngle,
    result: CompletedDisplayGeneration,
  ) => {
    if (result.mode !== "live") {
      throw new DisplayTaskError(`${getDisplayAngleLabel(angle)}视图生成服务暂未连接`);
    }
    if (angle === "front") {
      setSceneOverrides(current => ({
        ...current,
        [workId]:result.imageUrl,
      }));
      setGeneratedPreviewModes(current => ({
        ...current,
        [workId]:"live",
      }));
      return;
    }
    setSceneAngleOverrides(current => ({
      ...current,
      [workId]:{
        ...current[workId],
        [angle]:result.imageUrl,
      },
    }));
  };

  const waitForSessionAngle = async (
    initialSession: DisplayGenerationSession,
    angle: DisplayViewAngle,
  ) => {
    let session = initialSession;
    for (let poll = 0; poll < 20; poll += 1) {
      const job = session.angles[angle];
      if (job) return { session, job };
      await waitForDisplayPoll();
      session = await getDisplayGenerationSession(session.sessionId);
    }
    throw new DisplayTaskError(
      `${getDisplayAngleLabel(angle)}视图任务创建超时`,
      true,
    );
  };

  const continueDisplaySession = async (
    initialSession: DisplayGenerationSession,
    workId: number,
    flowToken: number,
  ) => {
    let session = initialSession;
    const failedAngles: string[] = [];
    for (const angle of ["front", "side", "back"] as DisplayViewAngle[]) {
      if (
        sceneCancellationRequested.current
        || flowToken !== displayFlowToken.current
      ) break;
      if (flowToken === displayFlowToken.current) {
        setSceneGeneratingAngles([angle]);
      }
      try {
        let job = session.angles[angle];
        if (!job || job.status === "failed" || job.status === "cancelled") {
          if (angle === "front") {
            throw new DisplayTaskError("正面展示任务不可恢复，请重新生成");
          }
          session = await queueDisplayGenerationAngle(
            session.sessionId,
            angle,
          );
          ({ session, job } = await waitForSessionAngle(session, angle));
        }
        const result = await waitForDisplayGeneration(job);
        if (flowToken !== displayFlowToken.current) break;
        applyCompletedDisplayAngle(workId, angle, result);
        if (angle === "front" && flowToken === displayFlowToken.current) {
          setDisplayAngle("front");
        }
      } catch (error) {
        if (sceneCancellationRequested.current) break;
        const failure = describeDisplayTaskFailure(
          error,
          `${getDisplayAngleLabel(angle)}视图生成失败，请稍后重试`,
          true,
        );
        if (failure.recoveryRequired) {
          throw new DisplayTaskError(failure.message, true);
        }
        if (angle === "front") throw error;
        failedAngles.push(getDisplayAngleLabel(angle));
        break;
      }
    }
    session = await getDisplayGenerationSession(session.sessionId);
    return { session, failedAngles };
  };

  const handleGenerateScene = async () => {
    if (!primaryWork || manualSceneGenerationActive()) return;
    setHeroWorkId(primaryWork.id);
    const flowToken = displayFlowToken.current + 1;
    displayFlowToken.current = flowToken;
    sceneGenerationLock.current = { token:flowToken, source:"manual" };
    sceneCancellationRequested.current = false;
    setSceneGenerating(true);
    setSceneGeneratingAngles(["front"]);
    setSceneError("");
    setSceneRecoveryRequiredForWork(primaryWork.id, false);
    pendingDisplaySubmissions.current[primaryWork.id] = {
      workId: primaryWork.id,
      previousSessionId: activeDisplaySessionId.current,
      subjectKind,
      scenePreset: effectiveScenePreset,
    };
    try {
      const titles = previewWorks.map(work => work.title).join("、");
      const types = previewWorks.map(work => work.type).join("、");
      setSceneAngleOverrides(current => {
        const next = { ...current };
        delete next[primaryWork.id];
        return next;
      });
      const session = await createDisplayGenerationSession({
        workKey:String(primaryWork.id),
        title:titles,
        productType:types,
        subjectKind,
        scenePreset:effectiveScenePreset,
        generationInput:{
          title:titles,
          productType:types,
          sourceImageUrl:primaryWork.img,
          productImageUrls:previewWorks.map(work => work.img),
          referenceImage:subjectImage,
          prompt:buildDisplayGenerationPrompt({
            kind:subjectKind,
            titles,
            subjectName:previewContextLabel,
            scene:effectiveScenePreset,
          }),
        },
      });
      activeDisplaySessionId.current = session.sessionId;
      const outcome = await continueDisplaySession(
        session,
        primaryWork.id,
        flowToken,
      );
      if (sceneCancellationRequested.current) {
        setSceneError("已取消后续视角生成，已完成的视图仍可继续使用");
      } else if (outcome.failedAngles.length) {
        setSceneError(`正面已完成，${outcome.failedAngles.join("、")}生成失败；点击缺失角度可单独重试`);
      }
      setSceneRecoveryRequiredForWork(primaryWork.id, false);
      clearPendingDisplaySubmission(primaryWork.id);
    } catch (error) {
      const failure = describeDisplayTaskFailure(
        error,
        "场景生成失败，请稍后重试",
        true,
      );
      setSceneRecoveryRequiredForWork(primaryWork.id, failure.recoveryRequired);
      if (!failure.recoveryRequired) clearPendingDisplaySubmission(primaryWork.id);
      setSceneError(failure.recoveryRequired
        ? displayRecoveryMessage(failure.message)
        : failure.message);
    } finally {
      if (flowToken === displayFlowToken.current) {
        setSceneGenerating(false);
        setSceneGeneratingAngles([]);
      }
      if (sceneGenerationLock.current?.token === flowToken) {
        sceneGenerationLock.current = null;
      }
      sceneCancellationRequested.current = false;
    }
  };

  const handleCancelSceneGeneration = async () => {
    if (!sceneGenerating) return;
    sceneCancellationRequested.current = true;
    setSceneError("正在取消当前生成任务，已完成的视图会保留");
    try {
      if (activeDisplaySessionId.current) {
        await cancelDisplayGenerationSession(activeDisplaySessionId.current);
      }
    } catch (error) {
      sceneCancellationRequested.current = false;
      const failure = describeDisplayTaskFailure(
        error,
        "取消生成失败，请稍后重试",
        true,
      );
      if (primaryWork) {
        setSceneRecoveryRequiredForWork(primaryWork.id, failure.recoveryRequired);
      }
      setSceneError(failure.recoveryRequired
        ? displayRecoveryMessage(`取消结果暂时无法确认：${failure.message}`)
        : failure.message);
    }
  };

  const handleSelectDisplayAngle = async (angle: DisplayViewAngle) => {
    if (!primaryWork || sceneGenerationLock.current) return;
    if (angle === "front") {
      setDisplayAngle("front");
      setSceneError("");
      return;
    }
    if (!hasGeneratedPreview) {
      setSceneError("请先完成正面试穿，再查看 360° 三视图");
      return;
    }
    const cachedImage = sceneAngleOverrides[primaryWork.id]?.[angle];
    if (cachedImage) {
      setDisplayAngle(angle);
      setSceneError("");
      return;
    }

    const flowToken = displayFlowToken.current + 1;
    displayFlowToken.current = flowToken;
    sceneGenerationLock.current = { token:flowToken, source:"manual" };
    setSceneGenerating(true);
    setSceneGeneratingAngles([angle]);
    setSceneError("");
    try {
      let session = activeDisplaySessionId.current
        ? await getDisplayGenerationSession(activeDisplaySessionId.current)
        : await getLatestDisplayGenerationSession(String(primaryWork.id));
      if (!session) throw new DisplayTaskError("没有可恢复的三视图会话，请重新生成");
      activeDisplaySessionId.current = session.sessionId;
      session = await queueDisplayGenerationAngle(session.sessionId, angle);
      const queued = await waitForSessionAngle(session, angle);
      const result = await waitForDisplayGeneration(queued.job);
      applyCompletedDisplayAngle(primaryWork.id, angle, result);
      await getDisplayGenerationSession(session.sessionId);
      setDisplayAngle(angle);
    } catch (error) {
      const failure = describeDisplayTaskFailure(
        error,
        `${getDisplayAngleLabel(angle)}视图生成失败，请稍后重试`,
        true,
      );
      setSceneRecoveryRequiredForWork(primaryWork.id, failure.recoveryRequired);
      setSceneError(failure.recoveryRequired
        ? displayRecoveryMessage(failure.message)
        : failure.message);
    } finally {
      if (sceneGenerationLock.current?.token === flowToken) {
        sceneGenerationLock.current = null;
      }
      setSceneGenerating(false);
      setSceneGeneratingAngles([]);
    }
  };

  useEffect(() => {
    resumeDisplaySession.current = async workId => {
      if (manualSceneGenerationActive()) return "none";
      const flowToken = displayFlowToken.current + 1;
      displayFlowToken.current = flowToken;
      const session = await getLatestDisplayGenerationSession(String(workId));
      if (!session || flowToken !== displayFlowToken.current) return "none";
      const pendingSubmission = pendingDisplaySubmissions.current[workId];
      if (pendingSubmission?.workId === workId) {
        if (!matchesPendingDisplaySubmission(session, pendingSubmission, workId)) {
          clearPendingDisplaySubmission(workId);
          return "none";
        }
      }
      setSceneRecovering(false);
      activeDisplaySessionId.current = session.sessionId;
      for (const angle of ["front", "side", "back"] as DisplayViewAngle[]) {
        const job = session.angles[angle];
        if (
          job?.status === "completed"
          && job.mode === "live"
          && job.imageUrl
        ) {
          applyCompletedDisplayAngle(
            workId,
            angle,
            job as CompletedDisplayGeneration,
          );
        }
      }
      if (session.status === "completed") {
        setSceneError("");
        setSceneRecoveryRequiredForWork(workId, false);
        clearPendingDisplaySubmission(workId);
        return "restored";
      }
      if (session.status !== "active") {
        setSceneError(
          session.status === "cancelled"
            ? "上次三视图生成已取消，已完成的视图仍可使用"
            : "上次三视图只完成了一部分，点击缺失视角可单独重试",
        );
        setSceneRecoveryRequiredForWork(workId, false);
        clearPendingDisplaySubmission(workId);
        return "restored";
      }
      if (manualSceneGenerationActive()) return "none";
      sceneGenerationLock.current = { token:flowToken, source:"recovery" };
      sceneCancellationRequested.current = false;
      setSceneGenerating(true);
      setSceneError("");
      try {
        const outcome = await continueDisplaySession(
          session,
          workId,
          flowToken,
        );
        if (outcome.failedAngles.length) {
          setSceneError(`已恢复上次任务，${outcome.failedAngles.join("、")}仍需单独重试`);
        }
        setSceneRecoveryRequiredForWork(workId, false);
        clearPendingDisplaySubmission(workId);
      } catch (error) {
        const failure = describeDisplayTaskFailure(
          error,
          "恢复展示任务失败",
          true,
        );
        setSceneRecoveryRequiredForWork(workId, failure.recoveryRequired);
        if (!failure.recoveryRequired) clearPendingDisplaySubmission(workId);
        setSceneError(failure.recoveryRequired
          ? displayRecoveryMessage(failure.message)
          : failure.message);
      } finally {
        if (sceneGenerationLock.current?.token === flowToken) {
          sceneGenerationLock.current = null;
        }
        if (flowToken === displayFlowToken.current) {
          setSceneGenerating(false);
          setSceneGeneratingAngles([]);
        }
      }
      return "restored";
    };
  });

  useEffect(() => {
    if (primaryWorkId === null) return;
    const workKey = String(primaryWorkId);
    if (recoveredWorkKeys.current.has(workKey)) return;
    recoveredWorkKeys.current.add(workKey);
    activeDisplaySessionId.current = "";
    let disposed = false;
    void resumeDisplaySession.current(primaryWorkId)
      .then(result => {
        if (!disposed && result === "restored") {
          setSceneRecoveryRequiredForWork(primaryWorkId, false);
        }
      })
      .catch(error => {
        recoveredWorkKeys.current.delete(workKey);
        if (!disposed && !presentationDemo) {
          const failure = describeDisplayTaskFailure(
            error,
            "读取上次展示任务失败",
            false,
          );
          setSceneRecoveryRequiredForWork(primaryWorkId, true);
          setSceneError(displayRecoveryMessage(failure.message));
        }
      });
    return () => {
      disposed = true;
    };
  }, [presentationDemo, primaryWorkId]);

  const handleRecoverSceneGeneration = async () => {
    if (!primaryWork || sceneGenerating || sceneRecovering) return;
    setSceneRecovering(true);
    setSceneError("");
    try {
      const result = await resumeDisplaySession.current(primaryWork.id);
      if (result === "none") {
        setSceneRecoveryRequiredForWork(primaryWork.id, false);
        clearPendingDisplaySubmission(primaryWork.id);
        setSceneError("未发现仍在运行的展示任务，可以重新生成");
      }
    } catch (error) {
      const failure = describeDisplayTaskFailure(
        error,
        "暂时无法核验展示任务状态",
        false,
      );
      setSceneRecoveryRequiredForWork(primaryWork.id, true);
      setSceneError(displayRecoveryMessage(failure.message));
    } finally {
      setSceneRecovering(false);
    }
  };

  const handleRotateDisplay = () => {
    void handleSelectDisplayAngle(getNextDisplayAngle(displayAngle));
  };

  return (
    <div className="premium-display relative flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <input
        ref={modelUploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={event => {
          handleModelUpload(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={sceneUploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={event => {
          handleSceneUpload(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />

      <div className="px-2 pb-1.5 pt-2">
        {primaryWork ? (
          <section data-testid="display-hero" className="relative h-[455px] overflow-hidden rounded-[24px] bg-white shadow-[0_14px_38px_rgba(15,23,42,0.1)]">
              <OptimizedImage
                priority
                src={previewImage}
                fallbackSrc={fallbackImageForType(primaryWork.type)}
                alt={`${previewWorks.map(work => work.title).join("、")}${displayModeLabel}预览`}
                width={398}
                height={455}
                className={`h-full w-full object-cover ${isVirtualTryOn ? "object-top" : ""}`}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/50 via-transparent to-slate-950/12" />
              {shouldShowDisplayRefreshScan(sceneGeneratingAngles) && (
                <div
                  aria-hidden="true"
                  className="ai-refresh-scan z-10"
                  data-testid="display-refresh-scan"
                />
              )}

              <button
                onClick={() => setPreviewPickerOpen(true)}
                className="compact-icon-action compact-icon-tooltip-down-right absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl"
                aria-label={`切换${subjectLabel}`}
                title={`切换${subjectLabel}`}
                data-tooltip={`切换${subjectLabel}`}
              >
                {isVirtualTryOn ? <User size={15} /> : <Images size={15} />}
              </button>

              <div className="absolute right-3 top-3 flex gap-1.5">
                <button
                  onClick={handleRotateDisplay}
                  disabled={sceneGenerating}
                  className="compact-icon-action compact-icon-tooltip-down-left flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl disabled:cursor-wait disabled:opacity-65"
                  aria-label={`360度旋转查看，当前${displayAngleLabel}`}
                  title={`360° 旋转，当前${displayAngleLabel}`}
                  data-tooltip={`360° 旋转 · ${displayAngleLabel}`}
                >
                  <RotateCw size={15} className={sceneGeneratingAngles.some(angle => angle !== "front") ? "animate-spin" : ""} />
                </button>
                <button
                  onClick={() => void handleSharePreview()}
                  className="compact-icon-action compact-icon-tooltip-down-left flex h-9 w-9 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-xl"
                  aria-label="分享当前预览"
                  title="分享当前预览"
                  data-tooltip="分享当前预览"
                >
                  <Share2 size={15} />
                </button>
              </div>

              <div className="absolute bottom-3 left-3 z-20 flex items-center">
                <button
                  type="button"
                  onClick={() => setMatchedProductsOpen(true)}
                  data-testid="display-generation-status"
                  className="compact-icon-action compact-icon-tooltip-up-right flex h-9 w-9 items-center justify-center rounded-full bg-slate-950/78 text-white shadow-sm backdrop-blur-xl"
                  aria-label={`查看当前搭配商品，${displayModeLabel}，${previewWorks.length} 件作品，已关联 ${previewContextLabel}`}
                  title={`查看当前搭配商品 · ${previewWorks.length} 件`}
                  data-tooltip={`查看搭配商品 · ${previewWorks.length} 件 · ${sceneRecovering ? "正在核验" : sceneRecoveryRequired ? "状态待核验" : sceneError ? "生成异常" : sceneGenerating ? "正在生成" : hasGeneratedPreview ? `已生成${displayAngleLabel}` : "等待生成"}`}
                >
                  <OptimizedImage src={previewWorks[0]?.img} fallbackSrc={fallbackImageForType(previewWorks[0]?.type)} alt="" width={28} height={28} className="h-7 w-7 rounded-full object-cover ring-1 ring-white/55" />
                  <span
                    className={`absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[8px] font-extrabold text-white ring-2 ring-white ${sceneRecovering || sceneGenerating ? "bg-cyan-500" : sceneRecoveryRequired || sceneError ? "bg-rose-500" : hasGeneratedPreview ? "bg-emerald-500" : "bg-slate-950"}`}
                    aria-label={`${previewWorks.length} 件搭配商品`}
                  >
                    {sceneRecovering || sceneGenerating ? <RefreshCw size={9} className="animate-spin" strokeWidth={3} /> : sceneRecoveryRequired || sceneError ? <X size={9} strokeWidth={3} /> : previewWorks.length}
                  </span>
                </button>
              </div>

              <div className="absolute bottom-3 right-3 z-20 flex items-center">
                <button
                  data-testid="display-generate-action"
                  onClick={() => sceneGenerating
                    ? void handleCancelSceneGeneration()
                    : sceneRecoveryRequired
                      ? void handleRecoverSceneGeneration()
                      : void handleGenerateScene()}
                  disabled={sceneRecovering}
                  className="compact-icon-action compact-icon-tooltip-up-left flex h-9 w-9 items-center justify-center rounded-full bg-slate-950 text-white shadow-[0_8px_24px_rgba(15,23,42,0.28)]"
                  aria-label={sceneGenerating ? "取消当前生成" : sceneRecovering ? "正在核验生成状态" : sceneRecoveryRequired ? "核验上次生成状态" : `生成${displayModeLabel}`}
                  title={sceneGenerating ? "取消生成" : sceneRecovering ? "正在核验生成状态" : sceneRecoveryRequired ? "先核验上次任务，避免重复扣除额度" : hasGeneratedPreview ? "重新生成三视图（共使用 3 次额度）" : isVirtualTryOn ? "开始试穿并生成三视图（共使用 3 次额度）" : "生成三视图（共使用 3 次额度）"}
                  data-tooltip={sceneGenerating ? "取消生成" : sceneRecovering ? "正在核验生成状态" : sceneRecoveryRequired ? "核验上次任务 · 不会重复生成" : hasGeneratedPreview ? "重新生成 · 三视图共 3 次额度" : isVirtualTryOn ? "开始试穿 · 三视图共 3 次额度" : "生成效果 · 三视图共 3 次额度"}
                >
                  {sceneGenerating ? <X size={15} /> : sceneRecovering || sceneRecoveryRequired ? <RefreshCw size={15} className={sceneRecovering ? "animate-spin" : ""} /> : <Sparkles size={15} />}
                </button>
              </div>

              {hasGeneratedPreview && (
                <div className="absolute left-4 top-16 flex items-center gap-1 rounded-full bg-slate-950/72 p-1 text-white shadow-sm backdrop-blur-xl">
                  {DISPLAY_VIEW_ANGLES.map(angle => (
                    <button
                      key={angle.id}
                      onClick={() => void handleSelectDisplayAngle(angle.id)}
                      disabled={sceneGenerating}
                      className={`flex h-7 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-[9px] font-extrabold transition-colors ${displayAngle === angle.id ? "bg-white text-slate-950" : "text-white/72"}`}
                      aria-label={`查看${angle.label}视图`}
                      aria-pressed={displayAngle === angle.id}
                    >
                      {sceneGeneratingAngles.includes(angle.id) ? <RefreshCw size={10} className="animate-spin" /> : null}
                      {angle.label}
                    </button>
                  ))}
                </div>
              )}

              {(sceneGenerating || sceneRecovering) && (
                <div className="absolute bottom-16 right-4 flex items-center justify-center gap-2 rounded-full bg-slate-950/76 px-4 py-2.5 text-[11px] font-extrabold text-white backdrop-blur-xl">
                  <RefreshCw size={14} className="animate-spin" />
                  {sceneRecovering
                    ? "正在核验上次生成任务 · 不会重复提交"
                    : sceneGeneratingAngles.length > 1
                    ? "AI 正在生成侧面与背面视图"
                    : sceneGeneratingAngles[0] && sceneGeneratingAngles[0] !== "front"
                      ? `AI 正在生成${getDisplayAngleLabel(sceneGeneratingAngles[0])}视图 · 三视图分别计额度`
                    : isVirtualTryOn ? "AI 正在生成正面试穿 · 完整三视图共使用 3 次额度" : `AI 正在生成${displayModeLabel} · 完整三视图共使用 3 次额度`}
                </div>
              )}
              {sceneError && (
                <button
                  onClick={() => sceneRecoveryRequired && !sceneGenerating
                    ? void handleRecoverSceneGeneration()
                    : setSceneError("")}
                  aria-live="polite"
                  aria-label={sceneRecoveryRequired && !sceneGenerating ? `${sceneError}，点击核验任务状态` : `${sceneError}，点击关闭提示`}
                  className="absolute inset-x-4 bottom-20 rounded-full bg-rose-600/90 px-4 py-2.5 text-[11px] font-extrabold text-white backdrop-blur-xl"
                >
                  {sceneError}
                </button>
              )}
              {shareStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute left-1/2 top-16 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/82 px-4 py-2 text-[10px] font-extrabold text-white shadow-lg backdrop-blur-xl"
                >
                  {shareStatus}
                </div>
              )}
          </section>
        ) : (
          <section className="flex h-[455px] flex-col items-center justify-center rounded-[24px] bg-white px-8 text-center shadow-[0_14px_38px_rgba(15,23,42,0.1)]">
            <div className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-slate-100 text-slate-400 shadow-inner">
              <ShoppingCart size={25} />
            </div>
            <h2 className="mt-4 text-[18px] font-extrabold text-slate-900">
              {activeList.length ? "还没有选择展示商品" : "还没有可预览的作品"}
            </h2>
            <p className="mt-1.5 max-w-[250px] text-[12px] leading-5 text-slate-500">
              {activeList.length
                ? "从下方选择一件作品，继续生成穿搭或场景预览。"
                : "先创建作品或把商品加入购物车，再回来生成穿搭与场景预览。"}
            </p>
            {!activeList.length && (
              <button onClick={() => onNavigate("market")} className="mt-5 h-10 rounded-full px-6 text-[12px] font-extrabold text-white" style={{background:AG}}>
                去市场挑选
              </button>
            )}
          </section>
        )}
      </div>

      <div data-testid="display-content" className="flex min-h-0 flex-1 flex-col px-2 pb-2">
        <div className="grid flex-shrink-0 grid-cols-3 rounded-[16px] bg-white p-1 shadow-sm" style={{border:SOFT_BORDER}}>
          {[
            {id:"created", label:"我的创作", count:createdWorks.length},
            {id:"saved", label:"我的收藏", count:savedWorks.length},
            {id:"cart", label:"购物车", count:cartWorks.length},
          ].map(({id, label, count}) => (
            <button
              key={id}
              onClick={() => {
                setTab(id as DisplayTab);
                setHeroWorkId(undefined);
                setDisplayAngle("front");
                setSelectedWorkIds([]);
                setSceneError("");
                setWorkSearch("");
                setWorkType("全部");
                setVisibleWorkLimit(12);
              }}
              className={`flex h-9 items-center justify-center gap-1 rounded-[12px] text-[11px] font-extrabold transition-all ${tab === id ? "text-white shadow-sm" : "text-slate-500"}`}
              style={tab === id ? {background:AG} : undefined}
            >
              {id === "cart" && <ShoppingCart size={13} />}
              {label}
              <span className={`text-[9px] ${tab === id ? "text-white/70" : "text-slate-400"}`}>{count}</span>
            </button>
          ))}
        </div>

        <div className="mt-1.5 flex h-9 flex-shrink-0 items-center gap-2 rounded-[13px] bg-white px-3 shadow-sm" style={{border:SOFT_BORDER}}>
          <Search size={14} className="flex-shrink-0 text-slate-400" />
          <input
            value={workSearch}
            onChange={event => { setWorkSearch(event.target.value); setVisibleWorkLimit(12); }}
            placeholder="搜索作品名称、类型或标签"
            aria-label="搜索展示作品"
            className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-slate-400"
          />
          {workSearch && <button type="button" onClick={() => setWorkSearch("")} aria-label="清空作品搜索" className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-400"><X size={11} /></button>}
        </div>

        <div className="mt-1.5 flex flex-shrink-0 gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide" aria-label="展示作品类型筛选">
          {activeWorkTypes.map(type => (
            <button
              key={type}
              type="button"
              onClick={() => { setWorkType(type); setVisibleWorkLimit(12); }}
              aria-pressed={workType === type}
              className={`h-7 flex-shrink-0 rounded-full px-2.5 text-[9px] font-extrabold ${workType === type ? "bg-slate-950 text-white" : "bg-white text-slate-500"}`}
              style={workType === type ? undefined : {border:SOFT_BORDER}}
            >
              {type}
            </button>
          ))}
        </div>

        <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto scrollbar-hide">
          <div className="mb-1.5 flex items-center justify-between px-1 text-[9px] font-bold text-slate-400">
            <span>{filteredActiveList.length} 个匹配作品</span>
            {(workQuery || workType !== "全部") && <button type="button" onClick={() => { setWorkSearch(""); setWorkType("全部"); setVisibleWorkLimit(12); }} className="text-slate-600">清除筛选</button>}
          </div>
          <div className="grid grid-cols-2 gap-2 pb-3">
            {renderedActiveList.map(work => {
              const selected = selectedWorkIds.includes(work.id) || (selectedWorkIds.length === 0 && primaryWork?.id === work.id);
              return (
                <button
                  key={work.id}
                  onClick={() => toggleWorkSelection(work)}
                  className={`deferred-render-card overflow-hidden rounded-[18px] bg-white text-left shadow-sm transition-all ${selected ? "ring-2 ring-slate-900 ring-offset-1" : ""}`}
                  style={{border:SOFT_BORDER}}
                  aria-pressed={selected}
                >
                  <div className="relative h-[128px] overflow-hidden bg-slate-100">
                    <OptimizedImage
                      src={work.img}
                      fallbackSrc={fallbackImageForType(work.type)}
                      alt={work.title}
                      width={190}
                      height={128}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute left-2.5 top-2.5 rounded-full bg-white/90 px-2.5 py-1 text-[9px] font-extrabold text-slate-800 backdrop-blur-xl">
                      {work.type}
                    </span>
                    <span className={`absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full shadow-sm backdrop-blur-xl ${selected ? "bg-slate-950 text-white" : "bg-white/90 text-slate-800"}`}>
                      {selected ? <Check size={14} /> : <Plus size={14} />}
                    </span>
                  </div>
                  <div className="p-2.5">
                    <p className="truncate text-[13px] font-extrabold text-slate-900">{work.title}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-slate-500">{work.tag}</span>
                      <span className="flex-shrink-0 text-[10px] font-extrabold text-slate-900">
                        {selected ? (isVirtualTryOn ? "已加入试穿" : "已加入搭配") : (getDisplaySubjectKind(work.type) === "person" ? "加入试穿" : "加入搭配")}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
            {filteredActiveList.length === 0 && (
              <div className="col-span-2 flex h-36 flex-col items-center justify-center rounded-[18px] bg-white text-center" style={{border:SOFT_BORDER}}>
                <Search size={24} className="mb-2 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-800">没有匹配的展示作品</p>
                <p className="mt-1 text-[10px] text-slate-500">换个关键词或类型试试</p>
                <button type="button" onClick={() => { setWorkSearch(""); setWorkType("全部"); }} className="mt-2 h-7 rounded-full bg-slate-950 px-3 text-[9px] font-extrabold text-white">查看全部作品</button>
              </div>
            )}
            {remainingWorkCount > 0 && (
              <button
                type="button"
                onClick={() => setVisibleWorkLimit(limit => limit + 12)}
                className="col-span-2 h-10 rounded-[14px] bg-white text-[10px] font-extrabold text-slate-700"
                style={{border:SOFT_BORDER}}
                aria-label={`加载更多展示作品，剩余 ${remainingWorkCount} 个`}
              >
                加载更多作品 · 还有 {remainingWorkCount} 个
              </button>
            )}
          </div>
        </div>
      </div>

      {matchedProductsOpen && primaryWork && (
        <div
          className="absolute inset-0 z-[70] flex items-end bg-slate-950/35 backdrop-blur-[2px]"
          role="button"
          tabIndex={0}
          aria-label="关闭当前展示商品"
          onClick={event => {
            if (event.target === event.currentTarget) setMatchedProductsOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === "Escape" || (event.target === event.currentTarget && (event.key === "Enter" || event.key === " "))) {
              setMatchedProductsOpen(false);
            }
          }}
        >
          <div
            className="w-full rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-200" />
            <div className="mt-4 flex items-center justify-between">
              <div>
                <h2 className="text-[17px] font-extrabold text-slate-950">当前展示商品</h2>
                <p className="mt-1 text-[10px] text-slate-500">预览中的作品都可继续购买或加入购物车</p>
              </div>
              <button
                onClick={() => setMatchedProductsOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700"
                aria-label="关闭当前展示商品"
              >
                <X size={17} />
              </button>
            </div>

            <div className="mt-4 max-h-[330px] space-y-2.5 overflow-y-auto pr-1 scrollbar-hide">
              {linkedProducts.map(({work, product}) => {
                const inCart = Boolean(product && cartIds.includes(product.id));
                return (
                  <SwipeRevealAction
                    key={work.id}
                    actionLabel="移除展示"
                    disabled={sceneGenerating || sceneRecovering}
                    onAction={() => removeWorkFromDisplay(work.id)}
                    testId={`display-product-row-${work.id}`}
                  >
                    <div className="flex items-center gap-3 rounded-[18px] p-2.5" style={{border:SOFT_BORDER}}>
                      <OptimizedImage
                        src={work.img}
                        fallbackSrc={fallbackImageForType(work.type)}
                        alt={work.title}
                        width={64}
                        height={64}
                        className="h-16 w-16 flex-shrink-0 rounded-[14px] object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] font-extrabold text-slate-950">{work.title}</p>
                        <p className="mt-1 text-[10px] text-slate-500">{work.type}{product ? ` · ${product.material}` : ""}</p>
                        <p className="mt-1 text-[12px] font-extrabold text-slate-950">{product?.price ?? "前往市场查看"}</p>
                      </div>
                      <div className="flex flex-shrink-0 flex-col gap-1.5">
                        {product ? (
                          <>
                            <button
                              onClick={() => onBuy([product])}
                              className="h-8 rounded-full bg-slate-950 px-3 text-[10px] font-extrabold text-white"
                            >
                              购买
                            </button>
                            <button
                              onClick={() => onAddToCart(product)}
                              disabled={inCart}
                              className="h-8 rounded-full bg-white px-3 text-[10px] font-extrabold text-slate-700 disabled:text-slate-400"
                              style={{border:SOFT_BORDER}}
                            >
                              {inCart ? "已加购" : "加购物车"}
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => onNavigate("market")}
                            className="h-8 rounded-full bg-slate-950 px-3 text-[10px] font-extrabold text-white"
                          >
                            去市场
                          </button>
                        )}
                      </div>
                    </div>
                  </SwipeRevealAction>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {previewPickerOpen && primaryWork && (
        <div
          className="absolute inset-0 z-[60] flex items-end bg-slate-950/35 backdrop-blur-[2px]"
          role="button"
          tabIndex={0}
          aria-label={`关闭${subjectLabel}选择`}
          onClick={event => {
            if (event.target === event.currentTarget) setPreviewPickerOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === "Escape" || (event.target === event.currentTarget && (event.key === "Enter" || event.key === " "))) {
              setPreviewPickerOpen(false);
            }
          }}
        >
          <div
            className="max-h-[68%] w-full overflow-y-auto rounded-t-[28px] bg-white px-5 pb-6 pt-3 shadow-[0_-18px_50px_rgba(15,23,42,0.18)]"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-200" />
            <div className="mt-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-slate-950">选择{subjectLabel}</h2>
                <p className="mt-1 text-[11px] leading-4 text-slate-500">
                  {isVirtualTryOn
                    ? "数字人只关联服装、鞋包和饰品；也可上传本人全身照片完成试穿"
                    : `${subjectLabel}只接收适配品类，当前将用于${displayModeLabel}`}
                </p>
              </div>
              <button onClick={() => setPreviewPickerOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700" aria-label="关闭">
                <X size={17} />
              </button>
            </div>

            {isVirtualTryOn && (
              <>
                <div className="mt-4 grid grid-cols-2 rounded-[16px] bg-slate-100 p-1">
                  {[
                    {id:"system", label:"系统模特"},
                    {id:"self", label:"本人照片"},
                  ].map(source => (
                    <button
                      key={source.id}
                      onClick={() => {
                        setDisplaySource(source.id as DisplaySource);
                        clearPrimarySceneOverride();
                      }}
                      className={`h-9 rounded-[13px] text-[11px] font-extrabold ${displaySource === source.id ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`}
                    >
                      {source.label}
                    </button>
                  ))}
                </div>

                {displaySource === "system" ? (
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    {DISPLAY_SUBJECT_OPTIONS.person.map(model => (
                      <button
                        key={model.id}
                        onClick={() => {
                          setSelectedSubjectIds(current => ({...current, person:model.id}));
                          setDisplaySource("system");
                          clearPrimarySceneOverride();
                        }}
                        className={`overflow-hidden rounded-[16px] bg-slate-50 text-left ${selectedSubjectIds.person === model.id ? "ring-2 ring-slate-950" : ""}`}
                      >
                        <OptimizedImage src={model.img} alt={model.name} width={172} height={144} className="h-36 w-full object-cover object-top" />
                        <div className="p-2">
                          <p className="truncate text-[10px] font-extrabold text-slate-900">{model.name}</p>
                          <p className="mt-0.5 truncate text-[8px] text-slate-500">{model.meta}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    onClick={() => modelUploadRef.current?.click()}
                    className="mt-3 flex w-full items-center gap-3 rounded-[18px] border border-dashed border-slate-300 bg-slate-50 p-3 text-left"
                  >
                    {uploadedModel ? (
                      <OptimizedImage src={uploadedModel} alt="本人照片预览" width={56} height={64} className="h-16 w-14 rounded-[12px] object-cover object-top" />
                    ) : (
                      <span className="flex h-14 w-14 items-center justify-center rounded-[14px] bg-white text-slate-700 shadow-sm"><Upload size={19} /></span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] font-extrabold text-slate-900">{uploadedModel ? "更换本人照片" : "上传本人全身照片"}</span>
                      <span className="mt-1 block text-[10px] leading-4 text-slate-500">建议正面站立、光线均匀、完整露出全身</span>
                    </span>
                    <ChevronRight size={17} className="text-slate-400" />
                  </button>
                )}
              </>
            )}

            {!isVirtualTryOn && (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {subjectOptions.map(subject => (
                  <button
                    key={subject.id}
                    onClick={() => {
                      setSelectedSubjectIds(current => ({...current, [subjectKind]:subject.id}));
                      setUploadedSubjectImages(current => {
                        if (!current[subjectKind]) return current;
                        const next = {...current};
                        delete next[subjectKind];
                        return next;
                      });
                      clearPrimarySceneOverride();
                    }}
                    className={`overflow-hidden rounded-[16px] bg-slate-50 text-left ${!uploadedSubjectImages[subjectKind] && selectedSubject.id === subject.id ? "ring-2 ring-slate-950" : ""}`}
                  >
                    <OptimizedImage src={subject.img} alt={subject.name} width={172} height={112} className="h-28 w-full object-cover" />
                    <div className="p-2.5">
                      <p className="truncate text-[10px] font-extrabold text-slate-900">{subject.name}</p>
                      <p className="mt-0.5 truncate text-[8px] text-slate-500">{subject.meta}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4">
              <p className="text-[12px] font-extrabold text-slate-900">展示环境</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {availableScenes.map(scene => (
                  <button
                    key={scene}
                    onClick={() => setScenePreset(scene)}
                    className={`flex h-10 items-center justify-between rounded-[14px] px-3 text-[11px] font-extrabold ${effectiveScenePreset === scene ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-600"}`}
                  >
                    {scene}
                    {effectiveScenePreset === scene && <Check size={14} />}
                  </button>
                ))}
              </div>
            </div>

            {!isVirtualTryOn && (
              <button
                onClick={() => sceneUploadRef.current?.click()}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[15px] border border-dashed border-slate-300 text-[11px] font-extrabold text-slate-700"
              >
                <Upload size={16} />
                上传自定义{subjectLabel}
              </button>
            )}

            <button
              onClick={() => setPreviewPickerOpen(false)}
              className="mt-4 h-11 w-full rounded-full bg-slate-950 text-[12px] font-extrabold text-white"
            >
              应用并返回预览
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
