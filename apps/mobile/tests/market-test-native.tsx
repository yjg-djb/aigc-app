import { createElement, forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import type { FlatListProps, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ViewProps } from "react-native";


export function View({ children, accessibilityElementsHidden, importantForAccessibility, testID, onLayout }: ViewProps) {
  useEffect(() => { onLayout?.({ nativeEvent: { layout: { width: 358, height: 640, x: 0, y: 0 } } } as LayoutChangeEvent); }, [onLayout]);
  return createElement("div", { hidden: accessibilityElementsHidden, "aria-hidden": accessibilityElementsHidden, "data-hidden": accessibilityElementsHidden,
    "data-accessibility": importantForAccessibility, "data-testid": testID }, children);
}
import { marketNativeLists, type MarketNativeList } from "./market-test-native-state.ts";

export const FlatList = forwardRef(function FlatList<Item>(props: FlatListProps<Item>, ref: Ref<{ scrollToOffset: (value: { offset: number }) => void }>) {
  const current = useRef(props);
  useLayoutEffect(() => { current.current = props; });
  const controller = useRef<MarketNativeList | null>(null);
  controller.current ??= { restores: [],
    scroll(offset) { current.current.onScroll?.({ nativeEvent: { contentOffset: { y: offset, x: 0 } } } as NativeSyntheticEvent<NativeScrollEvent>); },
    drag(offset) { current.current.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { y: offset, x: 0 } } } as NativeSyntheticEvent<NativeScrollEvent>); },
    contentSize(height) { current.current.onContentSizeChange?.(390, height); },
    layout(height) { current.current.onLayout?.({ nativeEvent: { layout: { width: 390, height, x: 0, y: 0 } } } as LayoutChangeEvent); },
  };
  useImperativeHandle(ref, () => ({ scrollToOffset: ({ offset }) => controller.current!.restores.push(offset) }), []);
  useEffect(() => {
    const value = controller.current!;
    if (props.testID) marketNativeLists.set(props.testID, value);
    value.layout(640);
    return () => { if (props.testID) marketNativeLists.delete(props.testID); };
  }, [props.testID]);
  const component = (item: ReactNode | React.ComponentType | null | undefined): ReactNode => typeof item === "function" ? createElement(item) : item;
  const data = props.data ?? [];
  return createElement("div", { "data-testid": props.testID, "data-virtualized": true },
    component(props.ListHeaderComponent),
    data.length ? data.map((item, index) => createElement("div", { key: props.keyExtractor?.(item, index) ?? index },
      props.renderItem?.({ item, index, separators: { highlight() {}, unhighlight() {}, updateProps() {} } }),
      index < data.length - 1 ? component(props.ItemSeparatorComponent as React.ComponentType) : null)) : component(props.ListEmptyComponent),
    component(props.ListFooterComponent));
});
