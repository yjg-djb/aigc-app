import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";

/** Keep the creation canvas completely static at its resting size while composing so the keyboard + composer rise cleanly over it without shrinking or sidebars. */
export function resolveCreatePreviewSize(width: number, height: number, availableHeight: number, composerHeight: number, editing: boolean) {
  void availableHeight;
  void composerHeight;
  void editing;
  return { width, height };
}

const HEIGHT_TRANSITION_MS = 220;

export function CreateCanvasPreview({ children, width, height, initialHeight, availableHeight, composerHeight, editing, style, label, onTouchStart }: {
  children: ReactNode; width: number; height: number; initialHeight?: number; availableHeight: number; composerHeight: number;
  editing: boolean; style: StyleProp<ViewStyle>; label: string; onTouchStart?: () => void;
}) {
  const target = resolveCreatePreviewSize(width, height, availableHeight, composerHeight, editing);
  const reducedMotion = useReducedMotion();
  const startHeight = !reducedMotion && initialHeight !== undefined ? initialHeight : target.height;
  const [animatedHeight] = useState(() => new Animated.Value(startHeight));
  const previousRef = useRef({ width: target.width, height: startHeight });
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    const previous = previousRef.current;
    const widthChanged = previous.width !== target.width;
    const heightChanged = previous.height !== target.height;
    previousRef.current = { width: target.width, height: target.height };

    if (!heightChanged) {
      if ((widthChanged || reducedMotion) && animationRef.current) {
        animationRef.current.stop();
        animationRef.current = null;
        animatedHeight.setValue(target.height);
      }
      return;
    }

    animationRef.current?.stop();
    animationRef.current = null;

    if (reducedMotion || widthChanged || editing) {
      animatedHeight.setValue(target.height);
      return;
    }

    const animation = Animated.timing(animatedHeight, {
      toValue: target.height,
      duration: HEIGHT_TRANSITION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animationRef.current = animation;
    animation.start(({ finished }) => {
      if (finished && animationRef.current === animation) {
        animationRef.current = null;
      }
    });
    return () => {
      animation.stop();
      if (animationRef.current === animation) {
        animationRef.current = null;
      }
    };
  }, [animatedHeight, editing, reducedMotion, target.height, target.width]);

  return <Animated.View testID="create-hero" collapsable={false} accessibilityLabel={label} onTouchStart={onTouchStart}
    style={[style, styles.preview, { height: animatedHeight, width: target.width }]}>
    {children}
  </Animated.View>;
}
const styles = StyleSheet.create({ preview: { alignSelf: "center", flexShrink: 0 } });
