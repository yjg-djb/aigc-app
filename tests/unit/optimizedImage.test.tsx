import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { OptimizedImage } from "../../src/app/components/OptimizedImage";

describe("OptimizedImage", () => {
  it("defers and asynchronously decodes non-critical images by default", () => {
    render(<OptimizedImage src="/catalog.webp" alt="商品列表图" />);

    const image = screen.getByRole("img", { name: "商品列表图" });
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).not.toHaveAttribute("fetchpriority");
  });

  it("prioritizes the current hero image without changing its markup role", () => {
    render(<OptimizedImage priority src="/hero.webp" alt="首页主视觉" />);

    const image = screen.getByRole("img", { name: "首页主视觉" });
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveAttribute("fetchpriority", "high");
    expect(image).toHaveAttribute("loading", "eager");
  });

  it("applies a bounded fallback only once when media fails", () => {
    render(
      <OptimizedImage
        src="/missing.webp"
        fallbackSrc="/fallback.webp"
        alt="可恢复商品图"
      />,
    );

    const image = screen.getByRole("img", { name:"可恢复商品图" });
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "/fallback.webp");
    expect(image).toHaveAttribute("data-fallback-applied", "true");

    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "/fallback.webp");
  });
});
