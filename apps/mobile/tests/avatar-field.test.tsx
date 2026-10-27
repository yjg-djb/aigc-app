import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1, __DEV__: false }); });
const materials = vi.hoisted(() => ({ items: [] as { id: string; contentType: string; byteLength: number; publicUrl: string }[], busy: false, error: "",
  album: vi.fn(async () => undefined), clear: vi.fn() }));
vi.mock("../src/features/materials/useCreativeMaterials.ts", () => ({ useCreativeMaterials: () => materials }));
import { AVATAR_MAX_BYTES, AvatarField } from "../src/features/account/AvatarField.tsx";
afterEach(() => { cleanup(); materials.items = []; materials.album.mockClear(); materials.clear.mockClear(); });

const url = "https://staging.fcztcx.com/mobile-candidate/app-api/api/ai/materials/00000000-0000-4000-8000-000000000001/public";

it("S2 picks from the album and drafts the uploaded image's public address as the avatar", () => {
  const onChange = vi.fn();
  const view = render(<AvatarField value="" disabled={false} onChange={onChange} />);
  fireEvent.click(view.getByRole("button", { name: "从相册选择" }));
  expect(materials.album).toHaveBeenCalledWith(true);
  materials.items = [{ id: "m1", contentType: "image/jpeg", byteLength: 300_000, publicUrl: url }];
  view.rerender(<AvatarField value="" disabled={false} onChange={onChange} />);
  expect(onChange).toHaveBeenCalledOnce(); expect(onChange).toHaveBeenCalledWith(url);
  expect(materials.clear).toHaveBeenCalled();
  view.rerender(<AvatarField value={url} disabled={false} onChange={onChange} />);
  expect(onChange).toHaveBeenCalledOnce();  // The same upload is never applied twice.
  fireEvent.click(view.getByRole("button", { name: "移除头像" }));
  expect(onChange).toHaveBeenLastCalledWith("");
});

it("S2 refuses an avatar over 2 MB instead of resizing it silently", () => {
  const onChange = vi.fn();
  materials.items = [{ id: "m2", contentType: "image/png", byteLength: AVATAR_MAX_BYTES + 1, publicUrl: url }];
  const view = render(<AvatarField value="" disabled={false} onChange={onChange} />);
  expect(onChange).not.toHaveBeenCalled();
  expect(view.getByText("头像图片不能超过 2 MB，请选择较小的图片")).toBeDefined();
});
