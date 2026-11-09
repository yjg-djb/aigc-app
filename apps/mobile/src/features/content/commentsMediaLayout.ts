import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy.ts";

/** Where the comment panel leaves room for the media: above `coverTop` (window y) when the screen is roomy.
 * Shared by the panel and the feed page, whose own video shrinks into that space (user, 2026-11-09). */
export function commentsMediaLayout(window: Parameters<typeof resolveMobileLayoutPolicy>[0]) {
  const layout = resolveMobileLayoutPolicy(window);
  const roomy = !(layout.isLargeText || layout.isShortScreen);
  const sheetHeight = window.height * (roomy ? 0.62 : 0.9);
  return { layout, roomy, sheetHeight, coverTop: window.height - sheetHeight };
}
