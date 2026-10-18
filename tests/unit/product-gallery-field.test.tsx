import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GALLERY_LIMIT, ProductGalleryField } from "../../src/app/features/merchant/ProductGalleryField";

afterEach(cleanup);
const photos = ["https://p/a.jpg", "https://p/b.jpg", "https://p/c.jpg"];

describe("product gallery in the store console", () => {
  it("reorders, removes and promotes photos without touching the others", () => {
    const onChange = vi.fn(), onSetCover = vi.fn();
    render(<ProductGalleryField gallery={photos} coverUrl="https://p/cover.jpg" uploading={false} onUpload={vi.fn()} onChange={onChange} onSetCover={onSetCover} />);
    fireEvent.click(screen.getByRole("button", { name: "照片 2 前移" }));
    expect(onChange).toHaveBeenLastCalledWith(["https://p/b.jpg", "https://p/a.jpg", "https://p/c.jpg"]);
    fireEvent.click(screen.getByRole("button", { name: "照片 1 前移" }));  // Already first: nothing happens.
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "删除照片 3" }));
    expect(onChange).toHaveBeenLastCalledWith(["https://p/a.jpg", "https://p/b.jpg"]);
    fireEvent.click(screen.getByRole("button", { name: "照片 2 设为主图" }));
    expect(onSetCover).toHaveBeenCalledWith("https://p/b.jpg");
  });

  it("hands the chosen file to the upload and stops at the limit", () => {
    const onUpload = vi.fn();
    const { rerender } = render(<ProductGalleryField gallery={photos} coverUrl="" uploading={false} onUpload={onUpload} onChange={vi.fn()} onSetCover={vi.fn()} />);
    const file = new File(["x"], "back.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("添加商品照片"), { target: { files: [file] } });
    expect(onUpload).toHaveBeenCalledWith(file);
    rerender(<ProductGalleryField gallery={Array.from({ length: GALLERY_LIMIT }, (_, i) => `https://p/${i}.jpg`)} coverUrl="" uploading={false} onUpload={onUpload} onChange={vi.fn()} onSetCover={vi.fn()} />);
    expect((screen.getByLabelText("添加商品照片") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(`更多照片（${GALLERY_LIMIT}/${GALLERY_LIMIT}）`)).toBeTruthy();
  });
});
