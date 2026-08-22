export const SUPPORTED_WIDTHS = [375, 390, 414, 430] as const;

type LayoutInput = {
  width: number;
  height: number;
  fontScale: number;
  keyboardHeight: number;
  insets: { top: number; bottom: number };
};

export function evaluateLayout({ width, height, fontScale, keyboardHeight, insets }: LayoutInput) {
  const horizontalPadding = width < 390 ? 16 : 20;
  const availableWidth = width - horizontalPadding * 2;
  const availableHeight = height - insets.top - insets.bottom - keyboardHeight;
  return {
    supportedWidth: (SUPPORTED_WIDTHS as readonly number[]).includes(width),
    horizontalPadding,
    contentWidth: Math.min(availableWidth, 560),
    availableHeight,
    requiresScrolling: fontScale >= 2 || keyboardHeight > 0,
    touchTarget: 48,
  };
}
