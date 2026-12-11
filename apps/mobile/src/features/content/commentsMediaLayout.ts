import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy.ts";

/** Where the comment panel leaves room for the media: above `coverTop` (window y) when the screen is roomy.
 * Shared by the panel and the feed page, whose own video/product shrinks cleanly into that space. */
export function commentsMediaLayout(window: Parameters<typeof resolveMobileLayoutPolicy>[0]) {
  const layout = resolveMobileLayoutPolicy(window);
  const roomy = !(layout.isLargeText || layout.isShortScreen);
  const sheetHeight = window.height * (roomy ? 0.56 : 0.9);
  return { layout, roomy, sheetHeight, coverTop: window.height - sheetHeight };
}

export function computeCommentMediaPreview(options: {
  readonly windowWidth: number;
  readonly mediaFrame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly coverTop: number;
  readonly containMedia: boolean;
}) {
  const { windowWidth, mediaFrame, coverTop, containMedia } = options;
  const topInset = Math.max(0, mediaFrame.y);
  const availableHeight = Math.max(140, coverTop - topInset - 8);
  const previewCenterY = topInset + availableHeight / 2;
  const shrink = containMedia
    ? Math.min(0.88, Math.max(0.55, (availableHeight - 12) / Math.min(mediaFrame.height, mediaFrame.width * 1.08)))
    : Math.min(1, Math.max(0.44, availableHeight / mediaFrame.height));
  const shiftX = windowWidth / 2 - (mediaFrame.x + mediaFrame.width / 2);
  const shiftY = previewCenterY - (mediaFrame.y + mediaFrame.height / 2);
  return { shrink, shiftX, shiftY };
}
