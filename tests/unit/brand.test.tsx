import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IDO_BRAND, IDO_BRAND_SIGNATURE } from "../../src/app/brand";
import { IdoBrandIcon, IdoBrandWordmark } from "../../src/app/components/IdoBrand";

afterEach(cleanup);

describe("IDO brand contract", () => {
  it("keeps the platform name, slogans and reusable asset paths in one source", () => {
    expect(IDO_BRAND.name).toBe("IDO");
    expect(IDO_BRAND_SIGNATURE).toBe("享你所想 · Make Ideas Real");
    expect(IDO_BRAND.labStoreName).toBe("IDO LAB 店铺");
  });

  it("renders the official icon and wordmark with accessible names", () => {
    render(
      <>
        <IdoBrandIcon />
        <IdoBrandWordmark />
      </>,
    );

    expect(screen.getByRole("img", { name: "IDO" })).toHaveAttribute(
      "src",
      "/brand/ido-app-icon.svg",
    );
    expect(screen.getByRole("img", { name: "IDO · 享你所想 · Make Ideas Real" }))
      .toHaveAttribute("src", "/brand/ido-wordmark-on-light.svg");
  });
});
