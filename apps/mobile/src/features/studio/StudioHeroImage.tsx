import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Image, StyleSheet, View, type ImageProps } from "react-native";
import { containedImageBounds, type CanvasSize } from "../../shared/layout/containedImageBounds.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { canvasMedia, motion } from "../../shared/theme/tokens";

type Props = Pick<ImageProps, "source" | "accessibilityLabel" | "onLoad" | "onError"> & {
  busy?: boolean;
  /** Softly blend narrow studio model cutout edges into the canvas backdrop; off for generated results, cars, and products. */
  featherEdges?: boolean;
  onReady?: () => void;
};
const AnimatedImage = Animated.createAnimatedComponent(Image);

/** A single photograph in its own aspect-ratio frame; the surrounding space belongs to the page. */
export function StudioHeroImage(props: Props) {
  const { source } = props;
  const identity = typeof source === "number" ? source : Array.isArray(source) ? source.map(item => item.uri).join("\n") : source?.uri;
  return <StudioHeroImageAttempt key={identity} {...props} />;
}

function StudioHeroImageAttempt({ source, accessibilityLabel, onLoad, onError, busy = false, featherEdges = false, onReady }: Props) {
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [frame, setFrame] = useState<CanvasSize>({ width: 0, height: 0 });
  const [image, setImage] = useState<CanvasSize | null>(null);
  const bounds = image ? containedImageBounds(frame, image) : null;
  const reduced = useReducedMotion(), focused = useScreenActivity();
  const [blur] = useState(() => new Animated.Value(busy && !reduced ? canvasMedia.generationBlur : 0));
  const readyCallback = useRef(onReady);
  useLayoutEffect(() => { readyCallback.current = onReady; }, [onReady]);
  const notified = useRef(false);
  const ready = !!bounds;
  useEffect(() => {
    if (ready && !notified.current) { notified.current = true; readyCallback.current?.(); }
  }, [ready]);
  useEffect(() => {
    if (reduced || !focused) { blur.setValue(0); return; }
    if (busy) { blur.setValue(canvasMedia.generationBlur); return; }
    if (!ready) return;
    const animation = Animated.timing(blur, { toValue: 0, duration: motion.canvasReveal, useNativeDriver: false, isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [blur, busy, ready, focused, reduced]);

  const hasSideMargins = !!bounds && bounds.left > 1;
  const leftMargin = bounds ? Math.ceil(bounds.left) : 0;
  const rightMargin = bounds ? Math.ceil(Math.max(0, frame.width - (bounds.left + bounds.width))) : 0;
  const leftStripWidth = leftMargin + 2;
  const rightStripWidth = rightMargin + 2;
  return <View testID="studio-image-stage" pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    setFrame(previous => previous.width === width && previous.height === height ? previous : { width, height });
  }}>
    {featherEdges && hasSideMargins && bounds ? (
      <View testID="studio-image-feather" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { opacity: ready ? 1 : 0 }]}>
        {leftMargin > 0 ? (
          <View style={[styles.edgeStrip, { left: 0, top: bounds.top, width: leftStripWidth, height: bounds.height }]}>
            <Image
              source={source}
              resizeMode="stretch"
              fadeDuration={0}
              blurRadius={10}
              accessible={false}
              style={{ position: "absolute", left: 0, top: 0, height: bounds.height, width: Math.max(bounds.width, leftStripWidth * 14) }}
            />
          </View>
        ) : null}
        {rightMargin > 0 ? (
          <View style={[styles.edgeStrip, { right: 0, top: bounds.top, width: rightStripWidth, height: bounds.height }]}>
            <Image
              source={source}
              resizeMode="stretch"
              fadeDuration={0}
              blurRadius={10}
              accessible={false}
              style={{ position: "absolute", right: 0, top: 0, height: bounds.height, width: Math.max(bounds.width, rightStripWidth * 14) }}
            />
          </View>
        ) : null}
      </View>
    ) : null}
    <View testID="studio-image-frame" style={[styles.frame, bounds ?? StyleSheet.absoluteFill, { opacity: ready ? 1 : 0 }]}>
      <AnimatedImage source={source} accessibilityLabel={accessibilityLabel} resizeMode="contain" fadeDuration={0} blurRadius={blur}
        style={styles.image} onLoad={event => {
          if (!active.current) return;
          const dimensions = event.nativeEvent.source;
          if (!dimensions || !containedImageBounds(dimensions, dimensions)) {
            setImage(null);
            onError?.({ ...event, nativeEvent: { error: "Image dimensions are unavailable" } });
            return;
          }
          setImage({ width: dimensions.width, height: dimensions.height });
          onLoad?.(event);
        }} onError={event => { if (active.current) { setImage(null); onError?.(event); } }} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { position: "absolute", overflow: "hidden" },
  image: { width: "100%", height: "100%" },
  edgeStrip: { position: "absolute", overflow: "hidden", transform: [{ scaleX: -1 }] },
});
