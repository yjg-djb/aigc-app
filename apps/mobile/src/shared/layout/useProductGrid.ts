import { useState } from "react";
import { type LayoutChangeEvent, useWindowDimensions } from "react-native";
import { productCards } from "../theme/tokens";

/** List/container width, not percentages plus a second gap. Odd rows keep the same card width. */
export function useProductGrid(columns: 1 | 2, contentInset = 0) {
  const viewport = useWindowDimensions();
  const [measured, setMeasured] = useState<{ viewport: number; width: number }>();
  const width = measured?.viewport === viewport.width ? measured.width : viewport.width - productCards.gutter * 2 + contentInset;
  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (Number.isFinite(next) && next > 0) setMeasured(previous => previous?.width === next && previous.viewport === viewport.width ? previous : { viewport: viewport.width, width: next });
  };
  return { onLayout, cardWidth: Math.max(0, (width - contentInset - productCards.gap * (columns - 1)) / columns) };
}
