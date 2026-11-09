import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Image, StyleSheet, View, type ImageProps, type ImageStyle } from "react-native";
import { containedImageBounds, type CanvasSize as Size, type CanvasBounds as Bounds } from "../layout/containedImageBounds.ts";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { canvasMedia, colors, motion } from "../theme/tokens.ts";

type Props = Pick<ImageProps, "source" | "accessibilityLabel" | "onLoad" | "onError"> & { busy?: boolean; onReady?: () => void; backgroundMode?: "edges" | "blurred";
  /** The canvas fades its lower edge into the panel below; a plain picture (product detail) keeps its own edge. */
  fade?: boolean };
const AnimatedImage = Animated.createAnimatedComponent(Image);

/** Preserve the full photograph with edge extensions or a blurred background. */
export function CanvasImage(props: Props) {
  const { source } = props;
  const identity = typeof source === "number" ? source : Array.isArray(source) ? source.map(item => item.uri).join("\n") : source?.uri;
  return <CanvasImageAttempt key={identity} {...props} />;
}

function CanvasImageAttempt({ source, accessibilityLabel, onLoad, onError, busy = false, onReady, backgroundMode = "edges", fade = true }: Props) {
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [frame, setFrame] = useState<Size>({ width: 0, height: 0 });
  const [image, setImage] = useState<Size | null>(null);
  const [edges, setEdges] = useState<Record<string, boolean>>({});
  const reduced = useReducedMotion(), focused = useScreenActivity();
  const [blur] = useState(() => new Animated.Value(busy && !reduced ? canvasMedia.generationBlur : 0));
  const readyCallback = useRef(onReady);
  useLayoutEffect(() => { readyCallback.current = onReady; }, [onReady]);
  const edgeReady = useCallback((edge: string, ok: boolean) => {
    if (active.current) setEdges(previous => previous[edge] === ok ? previous : { ...previous, [edge]: ok });
  }, []);
  // The transition lives below the image, so it cannot wash out a product or a model's feet.
  const transition = fade ? Math.min(canvasMedia.transition, frame.height / 8) : 0;
  const bounds = image ? containedImageBounds({ width: frame.width, height: frame.height - transition }, image) : null;
  const overlap = canvasMedia.edgeOverlap;
  const needed = bounds ? backgroundMode === "blurred" ? ["backdrop"] : ["bottom", ...(bounds.left > 0 ? ["left", "right"] : []), ...(bounds.top > 0 ? ["top"] : [])] : [];
  const [decorationTimedOut, setDecorationTimedOut] = useState(false);
  const decorationFailed = decorationTimedOut || needed.some(edge => edges[edge] === false);
  const composed = !!bounds && (decorationFailed || needed.every(edge => edges[edge] === true));
  const hasBounds = !!bounds;
  // A stalled decorative decode must never hide a successfully decoded product forever.
  useEffect(() => {
    if (!hasBounds || composed || !focused) return;
    const timer = setTimeout(() => {
      console.warn("canvas_background_timeout"); setDecorationTimedOut(true);
    }, motion.canvasEdgeWait);
    return () => clearTimeout(timer);
  }, [hasBounds, composed, focused]);
  const notified = useRef(false);
  useEffect(() => {
    if (composed && !notified.current) { notified.current = true; readyCallback.current?.(); }
  }, [composed]);
  useEffect(() => {
    if (reduced || !focused) { blur.setValue(0); return; }
    if (busy) { blur.setValue(canvasMedia.generationBlur); return; }
    if (!composed) return;
    const animation = Animated.timing(blur, { toValue: 0, duration: motion.canvasReveal, useNativeDriver: false, isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [blur, busy, composed, focused, reduced]);
  const decorationSource = typeof source === "number" ? source : Array.isArray(source)
    ? source.map(item => ({ ...item, cache: "default" as const })) : { ...source, cache: "default" as const };
  return <View style={styles.frame} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    setFrame(previous => previous.width === width && previous.height === height ? previous : { width, height });
  }}>
    <View testID="canvas-image-composition" style={[StyleSheet.absoluteFill, { opacity: composed ? 1 : 0 }]} >
    {bounds && !decorationFailed ? <View testID="canvas-image-background" pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      {backgroundMode === "blurred" ? <Image testID="canvas-image-backdrop" source={decorationSource} accessible={false} resizeMode="cover" resizeMethod="resize" fadeDuration={0} blurRadius={canvasMedia.backgroundBlur}
        onLoad={() => edgeReady("backdrop", true)} onError={() => { edgeReady("backdrop", false); console.warn("canvas_background_unavailable", { edge: "backdrop" }); }} style={StyleSheet.absoluteFill} /> : <>
      {bounds.left > 0 ? <>
        <EdgeExtension onReady={edgeReady} edge="left" source={decorationSource} image={bounds} area={{ left: 0, top: bounds.top, width: bounds.left + overlap, height: bounds.height }} />
        <EdgeExtension onReady={edgeReady} edge="right" source={decorationSource} image={bounds} area={{ left: bounds.left + bounds.width - overlap, top: bounds.top, width: frame.width - bounds.left - bounds.width + overlap, height: bounds.height }} />
      </> : null}
      {bounds.top > 0 ? <EdgeExtension onReady={edgeReady} edge="top" source={decorationSource} image={bounds} area={{ left: 0, top: 0, width: frame.width, height: bounds.top + overlap }} /> : null}
      <EdgeExtension onReady={edgeReady} edge="bottom" source={decorationSource} image={{ width: frame.width, height: bounds.height }} area={{ left: 0, top: bounds.top + bounds.height - overlap, width: frame.width, height: frame.height - bounds.top - bounds.height + overlap }} />
      </>}
    </View> : null}
    <AnimatedImage source={source} accessibilityLabel={accessibilityLabel} fadeDuration={0} blurRadius={blur}
      resizeMode={decorationFailed && backgroundMode === "edges" ? "cover" : "contain"} style={[styles.image, { bottom: decorationFailed && backgroundMode === "edges" ? 0 : transition }]}
      onLoad={event => {
        if (!active.current) return;
        const dimensions = event?.nativeEvent?.source;
        setImage(dimensions ? { width: dimensions.width, height: dimensions.height } : null);
        onLoad?.(event);
      }}
      onError={event => { if (active.current) { setImage(null); onError?.(event); } }} />
    </View>
    <View testID="canvas-image-transition" pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.transition, { height: transition }]} />
  </View>;
}

function EdgeExtension({ source, image, area, edge, onReady }: { source: Props["source"]; image: Size; area: Bounds; edge: "left" | "right" | "top" | "bottom"; onReady: (edge: string, ok: boolean) => void }) {
  const [failed, setFailed] = useState(false);
  if (failed || area.width <= 0 || area.height <= 0) return null;
  const horizontal = edge === "left" || edge === "right";
  const atEnd = edge === "right" || edge === "bottom";
  const sample = { width: Math.max(1, Math.ceil(image.width * canvasMedia.backgroundScale)), height: Math.max(1, Math.ceil(image.height * canvasMedia.backgroundScale)) };
  const alignment: Pick<ImageStyle, "left" | "right" | "top" | "bottom"> = horizontal ? { [atEnd ? "right" : "left"]: 0, top: 0 } : { left: 0, [atEnd ? "bottom" : "top"]: 0 };
  const slice = canvasMedia.edgeSample * canvasMedia.backgroundScale;
  return <View testID={`canvas-image-edge-${edge}`} style={[styles.edge, area]}>
    <View style={[styles.edgeSlice, alignment, { width: horizontal ? slice : sample.width, height: horizontal ? sample.height : slice,
      transformOrigin: horizontal ? [atEnd ? "100%" : "0%", "0%", 0] : ["0%", atEnd ? "100%" : "0%", 0],
      transform: horizontal ? [{ scaleX: Math.max(slice, area.width) / slice }, { scaleY: image.height / sample.height }]
        : [{ scaleX: image.width / sample.width }, { scaleY: Math.max(slice, area.height) / slice }],
    }]}>
      <Image source={source} accessible={false} resizeMode="stretch" resizeMethod="resize" fadeDuration={0} blurRadius={canvasMedia.edgeBlur}
        onLoad={() => onReady(edge, true)}
        onError={() => { setFailed(true); onReady(edge, false); console.warn("canvas_background_unavailable", { edge }); }}
        style={[styles.edgeImage, sample, alignment]} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { ...StyleSheet.absoluteFill, overflow: "hidden", backgroundColor: colors.softFill },
  // Clear bundled-image intrinsic dimensions: the four edges own sizing.
  image: { ...StyleSheet.absoluteFill, width: undefined, height: undefined },
  edge: { position: "absolute", overflow: "hidden" }, edgeImage: { position: "absolute" },
  edgeSlice: { position: "absolute", overflow: "hidden" },
  transition: { position: "absolute", left: 0, right: 0, bottom: 0,
    experimental_backgroundImage: `linear-gradient(180deg, ${canvasMedia.transparent} 0%, ${canvasMedia.surface} 100%)` },
});
