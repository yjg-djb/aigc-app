import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CanvasImage } from "./CanvasImage.tsx";
import { LogoRevealLoading } from "./LogoRevealLoading.tsx";
import { ActivityIndicator, Animated, Image, PixelRatio, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, motion, radii, spacing, touchTargets, typography } from "../theme/tokens.ts";
import { useReducedMotion } from "../accessibility/useReducedMotion.ts";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { mediaMessages as copy } from "../messages/media.ts";
import { publicImageForDisplay, type PublicImageUsage } from "../api/publicAssetUrl.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";
import { classifyPublicImageFailure, recordPublicImageSample } from "./publicImageDiagnostics.ts";

const publicOrigin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : null;

type Props = {
  uri: string; label: string; style?: StyleProp<ViewStyle>; resizeMode?: "contain" | "cover"; dark?: boolean;
  usage?: PublicImageUsage; canvas?: boolean; busy?: boolean;
  /** "logo" uses the unified brand reveal animation on dark full-bleed media (home feed / hero). */
  loader?: "spinner" | "logo";
  /** With `canvas`: false keeps the picture's lower edge (no fade into the panel below). */
  canvasFade?: boolean;
};
/** Public media only. Private generated images retain their authenticated expiry boundary. */
export function RemoteImage({ uri, label, style, resizeMode = "contain", dark = false, usage = "original", canvas = false, busy = false, loader = "spinner", canvasFade = true }: Props) {
  return <RemoteImageAttempt key={`${uri}:${usage}`} uri={uri} label={label} style={style} resizeMode={resizeMode} dark={dark} usage={usage} canvas={canvas} busy={busy} loader={loader} canvasFade={canvasFade} />;
}

function RemoteImageAttempt({ uri, label, style, resizeMode, dark, usage = "original", canvas = false, busy = false, loader = "spinner", canvasFade = true }: Props) {
  const foregroundActivity = useScreenActivity();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const generation = useRef(0);
  const live = useRef(true);
  const startedAt = useRef(0);
  const resumeRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeRetryBudget = useRef(0);
  const [useOriginal, setUseOriginal] = useState(false);
  const [reloadCache, setReloadCache] = useState(false);
  const [interruptedInBackground, setInterruptedInBackground] = useState(false);
  const [lastForeground, setLastForeground] = useState(foregroundActivity);
  const previousForeground = useRef(foregroundActivity);
  if (lastForeground !== foregroundActivity) {
    setLastForeground(foregroundActivity);
    if (foregroundActivity && (status === "error" || interruptedInBackground)) {
      setInterruptedInBackground(false);
      setStatus("loading");
      setAttempt(value => value + 1);
      setReloadCache(false);
    }
  }
  const imageUri = useOriginal ? uri : publicImageForDisplay(uri, publicOrigin, usage, size.width * PixelRatio.get(), size.height * PixelRatio.get());
  useLayoutEffect(() => {
    generation.current = attempt;
    if (size.width > 0 && size.height > 0) startedAt.current = Date.now();
    if (!previousForeground.current && foregroundActivity) {
      resumeRetryBudget.current = RESUME_RETRY_DELAYS_MS.length;
    }
    previousForeground.current = foregroundActivity;
  }, [attempt, size.width, size.height, foregroundActivity]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (resumeRetryTimer.current) { clearTimeout(resumeRetryTimer.current); resumeRetryTimer.current = null; }
    };
  }, []);
  const foreground = dark ? colors.inverse : colors.muted;
  // Loading plan (user-approved 2026-11-09): no spinner and "加载中" on every picture. The frame stays as it is, the
  // picture fades in when it arrives, and only a load still running after 1.5 s shows a small spinner (no text).
  const reducedMotion = useReducedMotion();
  const [reveal] = useState(() => new Animated.Value(0));
  // A picture already in the image cache arrives within a few frames: it is shown at once, as before the fade, so a
  // revisited screen does not "blink" its pictures (2026-11-09). Only a real download fades in.
  const instant = useRef(false);
  // The attempt that has been loading for 1.5 s (a later attempt or a finished load is not slow).
  const [slowAttempt, setSlowAttempt] = useState<number | null>(null);
  const slow = status === "loading" && slowAttempt === attempt;
  const loaderDelayMs = loader === "logo" ? LOGO_LOADER_DELAY_MS : SLOW_IMAGE_MS;
  useEffect(() => {
    if (!foregroundActivity || status !== "loading") return;
    const timer = setTimeout(() => setSlowAttempt(attempt), loaderDelayMs);
    return () => clearTimeout(timer);
  }, [foregroundActivity, status, attempt, loaderDelayMs]);
  useEffect(() => {
    if (status !== "ready") return;
    if (reducedMotion || instant.current) { reveal.setValue(1); return; }
    const animation = Animated.timing(reveal, { toValue: 1, duration: motion.quickFeedback, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reveal, reducedMotion, status]);
  useEffect(() => {
    if (!foregroundActivity || status !== "loading" || !size.width || !size.height) return;
    const timer = setTimeout(() => {
      if (generation.current !== attempt) return;
      setStatus("error");
      recordPublicImageSample({ result: "timeout", failure: null, width: size.width, height: size.height, elapsedMs: Date.now() - startedAt.current, usage: imageUri === uri ? "original" : "thumbnail" });
      // Do not log URLs, labels, tokens or provider error text.
      console.warn("public_image_timeout", { width: size.width, height: size.height, attempt, usage });
    }, 20_000);
    return () => clearTimeout(timer);
  }, [foregroundActivity, status, attempt, size.width, size.height, usage, imageUri, uri]);
  const MediaImage = canvas ? CanvasImage : Image;
  return <View style={[styles.frame, style]} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    // A retained screen can report zero layout while hidden. Keep the last real
    // image instance and derivative; only another positive measurement can replace it.
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    if (!startedAt.current && width > 0 && height > 0) startedAt.current = Date.now();
    const nextUri = useOriginal ? uri : publicImageForDisplay(uri, publicOrigin, usage, width * PixelRatio.get(), height * PixelRatio.get());
    if (size.width > 0 && size.height > 0 && nextUri !== imageUri) {
      generation.current++; startedAt.current = Date.now(); setAttempt(generation.current); setStatus("loading"); setReloadCache(false);
    }
    setSize(prior => prior.width === width && prior.height === height ? prior : { width, height });
  }}>
    {size.width > 0 && size.height > 0 ? <Animated.View pointerEvents="box-none" style={[styles.image, size, { opacity: reveal }]}><MediaImage key={`${attempt}:${imageUri}`} accessibilityLabel={label} source={{ uri: imageUri, cache: reloadCache ? "reload" : "default" }} resizeMode={resizeMode} {...(canvas ? { busy, fade: canvasFade } : {})} fadeDuration={0}
      onLoad={() => { if (live.current && generation.current === attempt) {
        instant.current = Date.now() - startedAt.current < CACHED_IMAGE_MS;
        resumeRetryBudget.current = 0;
        setInterruptedInBackground(false);
        setStatus("ready");
        recordPublicImageSample({ result: "loaded", failure: null, ...size, elapsedMs: Date.now() - startedAt.current, usage: imageUri === uri ? "original" : "thumbnail" });
      } }}
      onError={event => {
        if (!live.current || generation.current !== attempt) return;
        if (!foregroundActivity) {
          setInterruptedInBackground(true);
          return;
        }
        recordPublicImageSample({ result: "failed", failure: classifyPublicImageFailure(event?.nativeEvent?.error ?? ""), ...size, elapsedMs: Date.now() - startedAt.current, usage: imageUri === uri ? "original" : "thumbnail" });
        console.warn("public_image_load_failed", { width: size.width, height: size.height, attempt, usage });
        if (imageUri !== uri) {
          // A missing thumbnail must never make the original inaccessible.
          generation.current++; startedAt.current = Date.now(); setAttempt(generation.current); setUseOriginal(true); setStatus("loading"); setReloadCache(false);
        } else if (resumeRetryBudget.current > 0) {
          const retryIndex = RESUME_RETRY_DELAYS_MS.length - resumeRetryBudget.current;
          const delayMs = RESUME_RETRY_DELAYS_MS[retryIndex] ?? RESUME_RETRY_DELAYS_MS[RESUME_RETRY_DELAYS_MS.length - 1]!;
          resumeRetryBudget.current -= 1;
          if (resumeRetryTimer.current) clearTimeout(resumeRetryTimer.current);
          resumeRetryTimer.current = setTimeout(() => {
            resumeRetryTimer.current = null;
            if (!live.current) return;
            setAttempt(value => value + 1);
            setStatus("loading");
            setReloadCache(false);
          }, delayMs);
        } else setStatus("error");
      }}
      style={[styles.image, size]} /></Animated.View> : null}
    {status !== "ready" ? <View style={styles.state} accessibilityLiveRegion="polite" accessible={status === "loading"} accessibilityLabel={status === "loading" ? copy.loading : undefined}>
      {status === "loading" ? slow ? (
        loader === "logo" ? <LogoRevealLoading label={copy.loading} width={112} /> : <ActivityIndicator size="small" color={foreground} />
      ) : null
        : <View style={dark ? styles.errorCardDark : styles.errorCard}><Text style={[styles.label, { color: foreground }]}>{copy.failed}</Text><Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry}：${label}`}
          onPress={event => { event.stopPropagation(); generation.current++; startedAt.current = Date.now(); setStatus("loading"); setAttempt(generation.current); setReloadCache(true); }} style={({ pressed }) => [styles.retry, dark && styles.retryPillDark, pressed && styles.pressed]}><Text style={[styles.label, dark && styles.retryPillText, { color: foreground }]}>{copy.retry}</Text></Pressable></View>}
    </View> : null}
  </View>;
}

const SLOW_IMAGE_MS = 1500;
const LOGO_LOADER_DELAY_MS = 220;
const CACHED_IMAGE_MS = 120;
const RESUME_RETRY_DELAYS_MS = [900, 2200] as const;
const styles = StyleSheet.create({
  frame: { overflow: "hidden" }, image: { position: "absolute", top: 0, left: 0 },
  state: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.xs },
  errorCard: { alignItems: "center", justifyContent: "center", gap: spacing.xs },
  errorCardDark: { alignItems: "center", justifyContent: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: radii.lg, backgroundColor: "rgba(16,18,24,0.72)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)" },
  label: { ...typography.small, textAlign: "center" },
  retry: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center" },
  retryPillDark: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: "rgba(255,255,255,0.16)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.24)" },
  retryPillText: { fontWeight: "600" },
  pressed: { opacity: 0.72 },
});
