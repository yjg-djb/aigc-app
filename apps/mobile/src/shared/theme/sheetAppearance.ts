export type SheetAppearance = "light" | "dark";

/**
 * Shared bottom-sheet theme anchor aligned with the app's bottom main navigation bar.
 * Day mode keeps the bottom bar and shared sheets light; when global dark mode ships,
 * switching this anchor (or wiring it to a dark-mode provider) transitions all sheets together.
 */
export const ACTIVE_NAVIGATION_APPEARANCE: SheetAppearance = "light";
