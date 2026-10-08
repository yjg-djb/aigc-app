import { useEffect, useRef, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas";

export function useGenerationCostNotice() {
  const active = useScreenActivity();
  const [notice, setNotice] = useState<{ credits: number; attempt: number } | null>(null);
  const sequence = useRef(0);
  // Clear at the focus boundary so returning cannot replay a prior request.
  if (!active && notice) setNotice(null);
  useEffect(() => {
    if (!active || !notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [active, notice]);
  return { label: active && notice ? aiCanvasCopy.price(notice.credits) : undefined,
    show: (credits: number | undefined) => {
      if (active && credits !== undefined && Number.isSafeInteger(credits) && credits >= 0) setNotice({ credits, attempt: ++sequence.current });
    } };
}
