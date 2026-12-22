import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, type ImageSourcePropType, type View } from "react-native";

import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";

const FLIGHT_DURATION_MS = 300;
const BOUNCE_DURATION_MS = 260;

export type StudioFlySource = {
  readonly node: View | null;
  readonly imageSource: ImageSourcePropType | null;
};

export type StudioFlyPlan = {
  readonly id: number;
  readonly imageSource: ImageSourcePropType | null;
  readonly startX: number;
  readonly startY: number;
  readonly ctrlX: number;
  readonly ctrlY: number;
  readonly endX: number;
  readonly endY: number;
};

export type StudioFlyOverlayState = {
  readonly flight: StudioFlyPlan | null;
  readonly flightProgress: Animated.Value;
};

/** Lightweight 300ms parabolic fly-in + target jelly bounce for Studio item selection. */
export function useStudioFlyIn(active = true): {
  readonly cancelFeedback: () => void;
  readonly setScreenNode: (node: View | null) => void;
  readonly setTargetNode: (node: View | null) => void;
  readonly triggerFly: (source?: StudioFlySource | null) => void;
  readonly triggerBounce: () => void;
  readonly overlayState: StudioFlyOverlayState;
  readonly targetBounceStyle: {
    readonly transform: ReadonlyArray<
      | { readonly scale: Animated.AnimatedInterpolation<number> }
      | { readonly rotate: Animated.AnimatedInterpolation<string> }
    >;
  } | undefined;
} {
  const reducedMotion = useReducedMotion();
  const screenNodeRef = useRef<View | null>(null);
  const targetNodeRef = useRef<View | null>(null);
  const mountedRef = useRef(true);
  const nextFlightId = useRef(0);
  const flightAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const bounceAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const [flight, setFlight] = useState<StudioFlyPlan | null>(null);
  const [bouncing, setBouncing] = useState(false);
  const [flightProgress] = useState(() => new Animated.Value(0));
  const [bounceProgress] = useState(() => new Animated.Value(0));

  const setScreenNode = useCallback((node: View | null) => {
    screenNodeRef.current = node;
  }, []);

  const setTargetNode = useCallback((node: View | null) => {
    targetNodeRef.current = node;
  }, []);

  const stopFlight = useCallback(() => {
    flightAnimRef.current?.stop();
    flightAnimRef.current = null;
  }, []);

  const stopBounce = useCallback(() => {
    const prior = bounceAnimRef.current;
    bounceAnimRef.current = null;
    prior?.stop();
  }, []);

  const invalidateFlight = useCallback(() => { ++nextFlightId.current; }, []);
  const cancelFeedback = useCallback(() => {
    invalidateFlight();
    stopFlight();
    stopBounce();
    setFlight(null);
    setBouncing(false);
  }, [invalidateFlight, stopBounce, stopFlight]);

  useLayoutEffect(() => {
    mountedRef.current = active && !reducedMotion;
    if (!mountedRef.current) cancelFeedback();
    return () => {
      mountedRef.current = false;
      invalidateFlight();
      stopFlight();
      stopBounce();
    };
  }, [active, cancelFeedback, invalidateFlight, reducedMotion, stopBounce, stopFlight]);

  const triggerBounce = useCallback(() => {
    if (!mountedRef.current || reducedMotion) return;
    // A stage switch supersedes even a flight still waiting for native layout.
    cancelFeedback();
    bounceProgress.setValue(0);
    setBouncing(true);
    const animation = Animated.timing(bounceProgress, {
      toValue: 1,
      duration: BOUNCE_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    bounceAnimRef.current = animation;
    animation.start(() => {
      if (!mountedRef.current || bounceAnimRef.current !== animation) return;
      bounceAnimRef.current = null;
      setBouncing(false);
    });
  }, [bounceProgress, cancelFeedback, reducedMotion]);

  const launchFlight = useCallback((
    imageSource: ImageSourcePropType | null,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
  ) => {
    if (!mountedRef.current) return;

    const id = ++nextFlightId.current;
    const ctrlX = Math.round(Math.max(28, endX + (startX - endX) * 0.35));
    const lift = Math.min(72, Math.max(36, Math.abs(startY - endY) * 0.25));
    const ctrlY = Math.round(Math.max(36, Math.min(startY, endY) - lift));
    flightProgress.setValue(0);
    setFlight({ id, imageSource, startX, startY, ctrlX, ctrlY, endX, endY });

    const animation = Animated.timing(flightProgress, {
      toValue: 1,
      duration: FLIGHT_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    flightAnimRef.current = animation;
    animation.start(({ finished }) => {
      if (!mountedRef.current || nextFlightId.current !== id) return;
      flightAnimRef.current = null;
      setFlight(null);
      if (finished) triggerBounce();
    });
  }, [flightProgress, triggerBounce]);

  const triggerFly = useCallback((source?: StudioFlySource | null) => {
    if (!mountedRef.current) return;
    cancelFeedback();
    if (reducedMotion) return;
    const screenNode = screenNodeRef.current;
    const targetNode = targetNodeRef.current;
    const originNode = source?.node ?? null;
    const imageSource = source?.imageSource ?? null;

    if (screenNode?.measureInWindow && targetNode?.measureInWindow && originNode?.measureInWindow) {
      const requestId = ++nextFlightId.current;
      screenNode.measureInWindow((sx, sy, sw, sh) => {
        if (!mountedRef.current || nextFlightId.current !== requestId) return;
        targetNode.measureInWindow((tx, ty, tw, th) => {
          if (!mountedRef.current || nextFlightId.current !== requestId) return;
          originNode.measureInWindow((ox, oy, ow, oh) => {
            if (!mountedRef.current || nextFlightId.current !== requestId) return;
            const valid = screenNode === screenNodeRef.current && targetNode === targetNodeRef.current
              && [sw, sh, tw, th, ow, oh].every(Number.isFinite)
              && Number.isFinite(sx) && Number.isFinite(sy) && sw > 0 && sh > 0
              && Number.isFinite(tx) && Number.isFinite(ty) && tw > 0 && th > 0
              && Number.isFinite(ox) && Number.isFinite(oy) && ow > 0 && oh > 0;
            if (valid) {
              launchFlight(
                imageSource,
                ox - sx + ow / 2,
                oy - sy + oh / 2,
                tx - sx + tw / 2,
                ty - sy + th / 2,
              );
            } else {
              setFlight(null);
              triggerBounce();
            }
          });
        });
      });
      return;
    }
    triggerBounce();
  }, [cancelFeedback, launchFlight, reducedMotion, triggerBounce]);

  const overlayState = useMemo<StudioFlyOverlayState>(
    () => ({ flight, flightProgress }),
    [flight, flightProgress],
  );

  const targetBounceStyle = useMemo(() => {
    if (!bouncing || reducedMotion) return undefined;
    return {
      transform: [
        { scale: bounceProgress.interpolate({ inputRange: [0, 0.28, 0.56, 0.8, 1], outputRange: [1, 1.22, 0.93, 1.05, 1] }) },
        { rotate: bounceProgress.interpolate({ inputRange: [0, 0.28, 0.56, 0.8, 1], outputRange: ["0deg", "-5deg", "3deg", "-1deg", "0deg"] }) },
      ],
    };
  }, [bounceProgress, bouncing, reducedMotion]);

  return { cancelFeedback, setScreenNode, setTargetNode, triggerFly, triggerBounce, overlayState, targetBounceStyle };
}
