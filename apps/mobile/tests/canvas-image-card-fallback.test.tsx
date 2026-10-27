import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useCanvasImage } from "../src/features/agents/useCanvasImage.ts";

// 2026-10-27: the live edge routes only /system-models/:id/content, so every /card read failed and
// the default model's card showed "模特读取失败". A failed card read must fall back to the full image.
const model = { id: "041ac550-aac7-41de-a7ab-749637d4193a", title: "数字人模特 · 灰衣正面", contentPath: "/api/ai/system-models/041ac550-aac7-41de-a7ab-749637d4193a/content" };
const preview = { dataUri: "data:image/jpeg;base64,AAAA", expiresAt: new Date(Date.now() + 600_000).toISOString() };

it("falls back to the full model image when the small card cannot be read", async () => {
  const client = { modelCard: vi.fn().mockRejectedValue(Object.assign(Error("not found"), { kind: "http", status: 404 })), modelImage: vi.fn().mockResolvedValue(preview) };
  const { result } = renderHook(() => useCanvasImage(client as never, undefined, undefined, model as never, true));
  await waitFor(() => expect(result.current.preview).toEqual(preview));
  expect(client.modelCard).toHaveBeenCalledOnce(); expect(client.modelImage).toHaveBeenCalledOnce();
  expect(result.current.error).toBeUndefined();
});

it("uses the card when it is served and never reads the full image", async () => {
  const client = { modelCard: vi.fn().mockResolvedValue(preview), modelImage: vi.fn() };
  const { result } = renderHook(() => useCanvasImage(client as never, undefined, undefined, model as never, true));
  await waitFor(() => expect(result.current.preview).toEqual(preview));
  expect(client.modelImage).not.toHaveBeenCalled();
});

it("does not fall back after the read was cancelled by unmounting", async () => {
  let reject!: (error: Error) => void;
  const client = { modelCard: vi.fn(() => new Promise((_, fail) => { reject = fail; })), modelImage: vi.fn() };
  const { unmount } = renderHook(() => useCanvasImage(client as never, undefined, undefined, model as never, true));
  await waitFor(() => expect(client.modelCard).toHaveBeenCalledOnce());
  unmount(); reject(Error("aborted"));
  await Promise.resolve(); await Promise.resolve();
  expect(client.modelImage).not.toHaveBeenCalled();
});
