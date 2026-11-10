import { useCallback, useLayoutEffect, useRef } from "react";
import { FlatList, StyleSheet, type FlatListProps } from "react-native";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { colors, productCards } from "../../shared/theme/tokens.ts";

/** Each visited market pane owns one virtualized list and its own native scroll position. */
export function MarketList<Item>(props: FlatListProps<Item>) {
  const active = useScreenActivity();
  const list = useRef<FlatList<Item>>(null);
  const activity = useRef(active);
  const offset = useRef(0);
  const height = useRef(0);
  const restore = useRef(false);
  const frame = useRef<number | null>(null);
  const scheduleRestore = useCallback(() => {
    if (!activity.current || !restore.current || height.current <= 0 || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (!activity.current || !restore.current || height.current <= 0) return;
      list.current?.scrollToOffset({ offset: offset.current, animated: false });
      // Keep the saved offset until native scrolling acknowledges it. A hidden layout can emit a late zero.
    });
  }, []);
  useLayoutEffect(() => {
    activity.current = active;
    restore.current = active && offset.current > 0;
    scheduleRestore();
    return () => { if (frame.current !== null) cancelAnimationFrame(frame.current); frame.current = null; };
  }, [active, scheduleRestore]);
  return <FlatList<Item> initialNumToRender={3} maxToRenderPerBatch={3} windowSize={5}
    keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
    // Virtualization bounds retained rows; native clipping must not discard them when a pane is hidden.
    removeClippedSubviews={false} scrollEventThrottle={32} {...props} ref={list}
    contentContainerStyle={[styles.content, props.contentContainerStyle]}
    onLayout={event => { height.current = event.nativeEvent.layout.height; props.onLayout?.(event); scheduleRestore(); }}
    onContentSizeChange={(width, contentHeight) => { props.onContentSizeChange?.(width, contentHeight); scheduleRestore(); }}
    onScrollBeginDrag={event => { restore.current = false; props.onScrollBeginDrag?.(event); }}
    onScroll={event => {
      const next = Math.max(0, event.nativeEvent.contentOffset.y);
      if (activity.current && restore.current && Math.abs(next - offset.current) < 1) restore.current = false;
      if (activity.current && !restore.current) offset.current = next;
      props.onScroll?.(event);
    }} />;
}

const styles = StyleSheet.create({ content: { paddingHorizontal: productCards.gutter, paddingTop: 0, paddingBottom: 20, backgroundColor: colors.canvas } });
