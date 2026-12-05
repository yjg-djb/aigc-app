import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Image, StyleSheet, View, type ImageProps } from "react-native";
import { containedImageBounds, type CanvasSize } from "../../shared/layout/containedImageBounds.ts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { canvasMedia, motion } from "../../shared/theme/tokens";

type Props = Pick<ImageProps, "source" | "accessibilityLabel" | "onLoad" | "onError"> & {
  busy?: boolean;
  onReady?: () => void;
};
const AnimatedImage = Animated.createAnimatedComponent(Image);

/** A single photograph in its own aspect-ratio frame; the surrounding space belongs to the page. */
export function StudioHeroImage(props: Props) {
  const { source } = props;
  const identity = typeof source === "number" ? source : Array.isArray(source) ? source.map(item => item.uri).join("\n") : source?.uri;
  return <StudioHeroImageAttempt key={identity} {...props} />;
}

function StudioHeroImageAttempt({ source, accessibilityLabel, onLoad, onError, busy = false, onReady }: Props) {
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
  return <View testID="studio-image-stage" pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    setFrame(previous => previous.width === width && previous.height === height ? previous : { width, height });
  }}>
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
      {hasSideMargins ? <>
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.featherLeft} />
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.featherRight} />
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.featherTop} />
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.featherBottom} />
      </> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { position: "absolute", overflow: "hidden" },
  image: { width: "100%", height: "100%" },
  featherLeft: { position: "absolute", left: 0, top: 0, bottom: 0, width: "16%",
    experimental_backgroundImage: "linear-gradient(90deg, #EAECED 0%, rgba(234,236,237,0.72) 38%, rgba(234,236,237,0) 100%)" },
  featherRight: { position: "absolute", right: 0, top: 0, bottom: 0, width: "16%",
    experimental_backgroundImage: "linear-gradient(270deg, #EAECED 0%, rgba(234,236,237,0.72) 38%, rgba(234,236,237,0) 100%)" },
  featherTop: { position: "absolute", left: 0, right: 0, top: 0, height: "7%",
    experimental_backgroundImage: "linear-gradient(180deg, #EAECED 0%, rgba(234,236,237,0) 100%)" },
  featherBottom: { position: "absolute", left: 0, right: 0, bottom: 0, height: "9%",
    experimental_backgroundImage: "linear-gradient(0deg, #EAECED 0%, rgba(234,236,237,0) 100%)" },
});
