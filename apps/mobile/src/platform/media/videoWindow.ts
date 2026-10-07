/** Exactly current + one neighbour each side. Off-screen rows never own decoders. */
export function inVideoWindow(index: number, activeIndex: number): boolean {
  return Number.isInteger(index) && Number.isInteger(activeIndex) && index >= 0 && activeIndex >= 0 && Math.abs(index - activeIndex) <= 1;
}
export function visibleVideoIndex(offset: number, height: number, count: number): number {
  if (!Number.isFinite(offset) || !Number.isFinite(height) || height <= 0 || count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(offset / height)));
}
