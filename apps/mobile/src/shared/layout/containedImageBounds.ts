export type CanvasSize = { width: number; height: number };
export type CanvasBounds = CanvasSize & { left: number; top: number };

/** Match contain without floating-point slivers on the axis that fills the frame. */
export function containedImageBounds(frame: CanvasSize, image: CanvasSize): CanvasBounds | null {
  if (![frame.width, frame.height, image.width, image.height].every(value => Number.isFinite(value) && value > 0)) return null;
  const widthLimited = frame.width / image.width <= frame.height / image.height;
  const width = widthLimited ? frame.width : image.width * (frame.height / image.height);
  const height = widthLimited ? image.height * (frame.width / image.width) : frame.height;
  return { left: (frame.width - width) / 2, top: (frame.height - height) / 2, width, height };
}
