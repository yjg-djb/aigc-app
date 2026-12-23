export type MobileLayoutViewport = {
  width: number;
  height: number;
  fontScale: number;
};

export type MobileLayoutPolicy = {
  isCompactWidth: boolean;
  isShortScreen: boolean;
  isLargeText: boolean;
  createHeroHeight: number;
  studioHeroHeight: number;
  sheetMaxHeight: `${number}%`;
  compactSheetMaxHeight: `${number}%`;
};

export const MOBILE_LAYOUT_ACCEPTANCE_SCENARIOS = [
  { id: "compact-short", width: 375, height: 667, fontScale: 1 },
  { id: "baseline", width: 390, height: 844, fontScale: 1 },
  { id: "wide", width: 430, height: 932, fontScale: 1 },
  { id: "compact-large-text", width: 375, height: 667, fontScale: 2 },
  { id: "baseline-large-text", width: 390, height: 844, fontScale: 2 },
] as const satisfies readonly ({ id: string } & MobileLayoutViewport)[];

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

/**
 * Resolves a small set of responsibility-specific layout limits.
 *
 * This deliberately does not scale the entire UI from a design width. Text,
 * touch targets, Safe Area ownership, and scroll containers keep their own
 * semantics; only media dominance and sheet viewport limits adapt here.
 */
export function resolveMobileLayoutPolicy({ width, height, fontScale }: MobileLayoutViewport): MobileLayoutPolicy {
  const isCompactWidth = width <= 390;
  const isShortScreen = height <= 700;
  const isLargeText = fontScale >= 1.5;
  const needsReadingSpace = isShortScreen || isLargeText;

  const landscapeHeroHeight = height < width ? clamp(Math.round(height * 0.42), 132, 180) : null;
  const createHeroHeight = landscapeHeroHeight ?? (needsReadingSpace
    ? clamp(Math.round(height * (isLargeText ? 0.34 : 0.38)), 232, isLargeText ? 280 : 304)
    : clamp(Math.round((width - 16) * 414 / 374), 304, Math.min(460, Math.round(height * 0.5))));
  const studioHeroHeight = landscapeHeroHeight ?? (needsReadingSpace
    ? clamp(Math.round(height * (isLargeText ? 0.38 : 0.41)), 252, isLargeText ? 320 : 338)
    : clamp(Math.round((width - 16) * 380 / 374), 280, Math.min(420, Math.round(height * 0.46))));

  return {
    isCompactWidth,
    isShortScreen,
    isLargeText,
    createHeroHeight,
    studioHeroHeight,
    sheetMaxHeight: needsReadingSpace ? "94%" : "92%",
    compactSheetMaxHeight: needsReadingSpace ? "90%" : "72%",
  };
}
