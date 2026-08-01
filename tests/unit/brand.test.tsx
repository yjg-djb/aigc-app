import { render,screen } from "@testing-library/react";
import { describe,expect,it } from "vitest";
import { IDO_BRAND,IDO_BRAND_SIGNATURE } from "../../src/app/brand";
import { IdoBrandIcon,IdoBrandWordmark } from "../../src/app/components/IdoBrand";

describe("IDO brand",()=>{
  it("keeps the canonical signature and accessible assets",()=>{
    render(<><IdoBrandIcon/><IdoBrandWordmark/></>);
    expect(IDO_BRAND_SIGNATURE).toBe("享你所想 · Make Ideas Real");
    expect(screen.getByRole("img",{name:"IDO"})).toHaveAttribute("src",IDO_BRAND.icon);
    expect(screen.getByRole("img",{name:/享你所想/u})).toHaveAttribute("src",IDO_BRAND.wordmarkOnLight);
  });
});
