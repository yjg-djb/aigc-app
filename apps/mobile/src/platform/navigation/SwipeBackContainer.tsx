import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, PanResponder, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { useBackOverrideInvoker } from "./BackOverrideContext";

const EDGE_CAPTURE_WIDTH = 28;
const MIN_HORIZONTAL_DX = 14;
const BUBBLE_SLOPE_RATIO = 1.4;
const EDGE_CAPTURE_SLOPE_RATIO = 1.5;
const COMMIT_DISTANCE_RATIO = 0.28;
const COMMIT_VELOCITY = 0.45;

type SwipeBackBindings = {
  disabled: boolean;
  width: number;
  reducedMotion: boolean;
  onBack: () => void;
  invokeBackOverride: () => boolean;
  schedulePostCommitReset: () => void;
};

function springBackToRest(value: Animated.Value, reducedMotion: boolean) {
  if (reducedMotion) {
    value.setValue(0);
    return null;
  }
  const anim = typeof Animated.spring === "function"
    ? Animated.spring(value, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 0,
        speed: 22,
      })
    : Animated.timing(value, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
  anim.start();
  return anim;
}

function createSwipeBackController(translateX: Animated.Value) {
  let activeAnim: Animated.CompositeAnimation | null = null;
  let state: SwipeBackBindings = {
    disabled: false,
    width: 390,
    reducedMotion: false,
    onBack: () => undefined,
    invokeBackOverride: () => false,
    schedulePostCommitReset: () => undefined,
  };

  const stop = () => {
    activeAnim?.stop();
    activeAnim = null;
  };

  return {
    bind(next: SwipeBackBindings) {
      state = next;
    },
    stop,
    reset() {
      stop();
      translateX.setValue(0);
    },
    shouldCaptureEdge(x0: number, dx: number, dy: number, touches: number) {
      return !state.disabled
        && touches === 1
        && x0 <= EDGE_CAPTURE_WIDTH
        && dx > MIN_HORIZONTAL_DX
        && dx > Math.abs(dy) * EDGE_CAPTURE_SLOPE_RATIO;
    },
    shouldClaimBubble(dx: number, dy: number, touches: number) {
      return !state.disabled
        && touches === 1
        && dx > MIN_HORIZONTAL_DX
        && dx > Math.abs(dy) * BUBBLE_SLOPE_RATIO;
    },
    move(dx: number) {
      if (state.disabled) return;
      translateX.setValue(Math.max(0, dx));
    },
    release(dx: number, vx: number) {
      stop();
      if (state.disabled) {
        translateX.setValue(0);
        return;
      }
      const safeWidth = Math.max(1, state.width);
      const shouldCommit = dx > safeWidth * COMMIT_DISTANCE_RATIO
        || (dx > 0 && vx > COMMIT_VELOCITY);
      if (!shouldCommit) {
        activeAnim = springBackToRest(translateX, state.reducedMotion);
        return;
      }
      const triggerBack = () => {
        if (!state.invokeBackOverride()) state.onBack();
      };
      if (state.reducedMotion) {
        triggerBack();
        state.schedulePostCommitReset();
        return;
      }
      const remaining = Math.max(0, safeWidth - Math.max(0, dx));
      const duration = Math.max(110, Math.min(220, Math.round((remaining / safeWidth) * 220)));
      const anim = Animated.timing(translateX, {
        toValue: safeWidth,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      activeAnim = anim;
      anim.start(({ finished }) => {
        if (activeAnim === anim) activeAnim = null;
        if (!finished) return;
        // Keep the swiped-away card parked off-screen at `safeWidth` while React commits the route pop;
        // only reset to 0 after commit if this SwipeBackContainer stays mounted for the previous route.
        triggerBack();
        state.schedulePostCommitReset();
      });
    },
    terminate() {
      stop();
      activeAnim = springBackToRest(translateX, state.reducedMotion);
    },
  };
}

export function SwipeBackContainer({
  children,
  onBack,
  disabled = false,
  surfaceColor,
  style,
  testID = "swipe-back-container",
}: {
  children: ReactNode;
  onBack: () => void;
  disabled?: boolean;
  surfaceColor?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const invokeBackOverride = useBackOverrideInvoker();
  const [translateX] = useState(() => new Animated.Value(0));
  const [controller] = useState(() => createSwipeBackController(translateX));
  const [postCommitReset, setPostCommitReset] = useState(0);
  const pendingResetRef = useRef(false);

  useLayoutEffect(() => {
    controller.bind({
      disabled,
      width,
      reducedMotion,
      onBack,
      invokeBackOverride,
      schedulePostCommitReset: () => {
        pendingResetRef.current = true;
        setPostCommitReset(v => v + 1);
      },
    });
  }, [controller, disabled, invokeBackOverride, onBack, reducedMotion, width]);

  useLayoutEffect(() => {
    if (!pendingResetRef.current) return;
    pendingResetRef.current = false;
    controller.reset();
  }, [controller, postCommitReset]);

  useEffect(() => {
    if (disabled) controller.reset();
  }, [controller, disabled]);

  useEffect(() => () => controller.stop(), [controller]);

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: () => false,
    // Left-edge capture fallback: iOS-like edge-back from the extreme 28pt left edge.
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      controller.shouldCaptureEdge(gesture.x0, gesture.dx, gesture.dy, gesture.numberActiveTouches),
    // Full-width bubble phase: claims rightward drags anywhere ONLY after child horizontal carousels decline them.
    onMoveShouldSetPanResponder: (_, gesture) =>
      controller.shouldClaimBubble(gesture.dx, gesture.dy, gesture.numberActiveTouches),
    onPanResponderGrant: () => {
      controller.stop();
    },
    onPanResponderMove: (_, gesture) => {
      controller.move(gesture.dx);
    },
    onPanResponderRelease: (_, gesture) => {
      controller.release(gesture.dx, gesture.vx);
    },
    onPanResponderTerminate: () => {
      controller.terminate();
    },
    onPanResponderTerminationRequest: () => false,
  }), [controller]);

  const safeWidth = Math.max(1, width);
  const scrimOpacity = translateX.interpolate({
    inputRange: [0, 1, safeWidth],
    outputRange: [0, 0.14, 0],
    extrapolate: "clamp",
  });

  return (
    <View collapsable={false} style={[styles.outer, style]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, { opacity: scrimOpacity }]} />
      <Animated.View
        testID={testID}
        collapsable={false}
        {...pan.panHandlers}
        style={[
          styles.card,
          surfaceColor ? { backgroundColor: surfaceColor } : null,
          { transform: [{ translateX }] },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    overflow: "hidden",
  },
  scrim: {
    backgroundColor: "#000000",
  },
  card: {
    flex: 1,
    shadowColor: "#000000",
    shadowOffset: { width: -6, height: 0 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 10,
  },
});
