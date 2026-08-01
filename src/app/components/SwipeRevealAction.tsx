import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

const SWIPE_THRESHOLD_PX = 36;
const ACTION_WIDTH_PX = 88;

type TouchPoint = {
  x: number;
  y: number;
};

export function SwipeRevealAction({
  actionLabel,
  children,
  disabled = false,
  onAction,
  testId,
}: {
  actionLabel: string;
  children: ReactNode;
  disabled?: boolean;
  onAction: () => void;
  testId?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const touchStart = useRef<TouchPoint | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return undefined;
    const rememberTouch = (event: TouchEvent) => {
      if (disabled) return;
      const touch = event.touches[0];
      if (!touch) return;
      touchStart.current = { x: touch.clientX, y: touch.clientY };
    };
    const finishTouch = (event: TouchEvent) => {
      if (disabled) {
        touchStart.current = null;
        return;
      }
      const start = touchStart.current;
      const touch = event.changedTouches[0];
      touchStart.current = null;
      if (!start || !touch) return;
      const horizontalDistance = start.x - touch.clientX;
      const verticalDistance = Math.abs(start.y - touch.clientY);
      if (verticalDistance > Math.abs(horizontalDistance)) return;
      if (horizontalDistance >= SWIPE_THRESHOLD_PX) setRevealed(true);
      if (horizontalDistance <= -SWIPE_THRESHOLD_PX) setRevealed(false);
    };
    const cancelTouch = () => { touchStart.current = null; };
    content.addEventListener("touchstart", rememberTouch, { passive: true });
    content.addEventListener("touchend", finishTouch, { passive: true });
    content.addEventListener("touchcancel", cancelTouch, { passive: true });
    return () => {
      content.removeEventListener("touchstart", rememberTouch);
      content.removeEventListener("touchend", finishTouch);
      content.removeEventListener("touchcancel", cancelTouch);
    };
  }, [disabled]);

  return (
    <div
      className={`relative overflow-hidden rounded-[18px] ${disabled ? "bg-slate-300" : "bg-rose-600"}`}
      data-testid={testId}
    >
      <button
        type="button"
        className="absolute inset-y-0 right-0 flex w-[88px] items-center justify-center bg-rose-600 px-3 text-[11px] font-extrabold text-white"
        aria-label={actionLabel}
        disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onFocus={() => {
          if (!disabled) setRevealed(true);
        }}
        onKeyDown={event => {
          if (event.key === "Escape") setRevealed(false);
        }}
        onClick={() => {
          if (disabled) return;
          setRevealed(false);
          onAction();
        }}
      >
        {actionLabel}
      </button>
      <div
        ref={contentRef}
        className="relative bg-slate-50 transition-transform duration-200 ease-out"
        data-swipe-revealed={revealed ? "true" : "false"}
        style={{ transform:`translateX(${revealed ? -ACTION_WIDTH_PX : 0}px)` }}
      >
        {children}
      </div>
    </div>
  );
}
