import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, type View } from "react-native";

import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";

const FLIGHT_DELAY_MS = 70;
const FLIGHT_DURATION_MS = 540;
const TOAST_HOLD_MS = 1550;

export type AddToCartFlightPlan = {
  readonly id: number;
  readonly imageUrl: string | null;
  readonly startX: number;
  readonly startY: number;
  readonly ctrlX: number;
  readonly ctrlY: number;
  readonly endX: number;
  readonly endY: number;
};

export type AddToCartOverlayState = {
  readonly flight: AddToCartFlightPlan | null;
  readonly flightProgress: Animated.Value;
  readonly toastVisible: boolean;
  readonly toastQuantity: number;
  readonly toastProgress: Animated.Value;
};

function normalizeAddedQuantity(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(99, Math.trunc(value)));
}

/** Coordinates Scheme A add-to-cart feedback: parabolic thumbnail flight into the footer cart icon + capsule toast. */
export function useAddToCartFeedback(): {
  readonly setScreenNode: (node: View | null) => void;
  readonly setCartNode: (node: View | null) => void;
  readonly cartPulseKey: number;
  readonly cartPulseQuantity: number;
  readonly trigger: (imageUrl: string | null, quantity?: number) => void;
  readonly overlayState: AddToCartOverlayState;
} {
  const reducedMotion = useReducedMotion();
  const screenNodeRef = useRef<View | null>(null);
  const cartNodeRef = useRef<View | null>(null);
  const [flight, setFlight] = useState<AddToCartFlightPlan | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastQuantity, setToastQuantity] = useState(1);
  const [cartPulseKey, setCartPulseKey] = useState(0);
  const [cartPulseQuantity, setCartPulseQuantity] = useState(1);
  const [flightProgress] = useState(() => new Animated.Value(0));
  const [toastProgress] = useState(() => new Animated.Value(0));

  const mountedRef = useRef(true);
  const nextFlightId = useRef(0);
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flightAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const toastAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const setScreenNode = useCallback((node: View | null) => {
    screenNodeRef.current = node;
  }, []);

  const setCartNode = useCallback((node: View | null) => {
    cartNodeRef.current = node;
  }, []);

  const clearFlightTimers = useCallback(() => {
    if (delayTimerRef.current !== null) {
      clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    flightAnimRef.current?.stop();
    flightAnimRef.current = null;
  }, []);

  const clearToastTimers = useCallback(() => {
    if (toastHideTimerRef.current !== null) {
      clearTimeout(toastHideTimerRef.current);
      toastHideTimerRef.current = null;
    }
    toastAnimRef.current?.stop();
    toastAnimRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearFlightTimers();
      clearToastTimers();
    };
  }, [clearFlightTimers, clearToastTimers]);

  const showToast = useCallback((quantity: number) => {
    if (!mountedRef.current) return;
    clearToastTimers();
    setToastQuantity(quantity);
    setToastVisible(true);
    if (reducedMotion) {
      toastProgress.setValue(1);
    } else {
      toastProgress.setValue(0);
      const enter = Animated.timing(toastProgress, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      toastAnimRef.current = enter;
      enter.start();
    }
    toastHideTimerRef.current = setTimeout(() => {
      toastHideTimerRef.current = null;
      if (!mountedRef.current) return;
      if (reducedMotion) {
        setToastVisible(false);
        return;
      }
      const exit = Animated.timing(toastProgress, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      toastAnimRef.current = exit;
      exit.start(() => {
        if (mountedRef.current) setToastVisible(false);
      });
    }, TOAST_HOLD_MS);
  }, [clearToastTimers, reducedMotion, toastProgress]);

  const launchFlight = useCallback((imageUrl: string | null, quantity: number, endX: number, endY: number, width: number, height: number) => {
    if (!mountedRef.current) return;
    clearFlightTimers();
    const startX = Math.round(width * 0.5);
    const startY = Math.round(Math.min(width * 0.62, height * 0.34));
    const ctrlX = Math.round(Math.max(40, endX - 24));
    const ctrlY = Math.round(Math.max(72, startY - 68));
    const id = ++nextFlightId.current;
    flightProgress.setValue(0);
    setFlight({ id, imageUrl, startX, startY, ctrlX, ctrlY, endX, endY });

    delayTimerRef.current = setTimeout(() => {
      delayTimerRef.current = null;
      if (!mountedRef.current || nextFlightId.current !== id) return;
      const animation = Animated.timing(flightProgress, {
        toValue: 1,
        duration: FLIGHT_DURATION_MS,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      });
      flightAnimRef.current = animation;
      animation.start(({ finished }) => {
        if (!mountedRef.current || nextFlightId.current !== id) return;
        flightAnimRef.current = null;
        setFlight(null);
        if (!finished) return;
        setCartPulseQuantity(quantity);
        setCartPulseKey(value => value + 1);
        showToast(quantity);
      });
    }, FLIGHT_DELAY_MS);
  }, [clearFlightTimers, flightProgress, showToast]);

  const trigger = useCallback((imageUrl: string | null, quantity = 1) => {
    const safeQuantity = normalizeAddedQuantity(quantity);
    clearFlightTimers();
    if (reducedMotion) {
      setFlight(null);
      setCartPulseQuantity(safeQuantity);
      showToast(safeQuantity);
      return;
    }
    const screenNode = screenNodeRef.current;
    const cartNode = cartNodeRef.current;
    if (screenNode?.measureInWindow && cartNode?.measureInWindow) {
      screenNode.measureInWindow((sx, sy, sw, sh) => {
        if (!mountedRef.current) return;
        cartNode.measureInWindow((cx, cy, cw, ch) => {
          if (!mountedRef.current) return;
          const valid = Number.isFinite(sx) && Number.isFinite(sy) && sw > 0 && sh > 0
            && Number.isFinite(cx) && Number.isFinite(cy) && cw > 0 && ch > 0;
          if (valid) {
            launchFlight(imageUrl, safeQuantity, cx - sx + cw / 2, cy - sy + ch / 2, sw, sh);
          } else {
            // Degrade cleanly to toast + cart pulse instead of flying toward hardcoded coordinates.
            setFlight(null);
            setCartPulseQuantity(safeQuantity);
            setCartPulseKey(value => value + 1);
            showToast(safeQuantity);
          }
        });
      });
      return;
    }
    setFlight(null);
    setCartPulseQuantity(safeQuantity);
    setCartPulseKey(value => value + 1);
    showToast(safeQuantity);
  }, [clearFlightTimers, launchFlight, reducedMotion, showToast]);

  const overlayState = useMemo<AddToCartOverlayState>(
    () => ({ flight, flightProgress, toastVisible, toastQuantity, toastProgress }),
    [flight, flightProgress, toastVisible, toastQuantity, toastProgress],
  );

  return { setScreenNode, setCartNode, cartPulseKey, cartPulseQuantity, trigger, overlayState };
}
