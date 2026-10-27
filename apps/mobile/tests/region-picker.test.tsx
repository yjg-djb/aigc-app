import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1, __DEV__: false }); });
vi.mock("../src/shared/ui/AppModal", async original => ({ ...await original<object>(), AppModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <section role="dialog">{children}</section> : null }));
import { chinaRegions, citiesOf, districtsOf, isListedRegion } from "../src/shared/address/chinaRegions.ts";
import { RegionPickerSheet } from "../src/features/commerce/RegionPickerSheet.tsx";
afterEach(cleanup);

it("G6 bundles every mainland province, city and district by name", () => {
  expect(chinaRegions).toHaveLength(31);
  expect(chinaRegions.reduce((sum, [, cities]) => sum + cities.length, 0)).toBe(341);
  expect(chinaRegions.reduce((sum, [, cities]) => sum + cities.reduce((n, [, districts]) => n + districts.length, 0), 0)).toBe(3056);
  // Municipalities list their districts directly instead of "市辖区" / "县".
  expect(citiesOf("北京市").map(([name]) => name)).toEqual(["北京市"]);
  expect(citiesOf("重庆市").map(([name]) => name)).toEqual(["重庆市"]);
  expect(districtsOf("北京市", "北京市")).toContain("东城区");
  expect(districtsOf("浙江省", "杭州市")).toContain("西湖区");
  expect(isListedRegion(" 浙江省", "杭州市 ", "西湖区")).toBe(true);
  expect(isListedRegion("香港特别行政区", "香港", "中西区")).toBe(false);
});

it("G6 picks province, then city, then district and reports all three at once", () => {
  const onPick = vi.fn(), onClose = vi.fn();
  const view = render(<RegionPickerSheet visible onPick={onPick} onClose={onClose} />);
  expect(view.getByText("选择省份")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "浙江省" }));
  expect(view.getByText("选择城市")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "返回上一级" }));
  fireEvent.click(view.getByRole("button", { name: "浙江省" }));
  fireEvent.click(view.getByRole("button", { name: "杭州市" }));
  expect(view.getByText("浙江省 › 杭州市")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "西湖区" }));
  expect(onPick).toHaveBeenCalledWith("浙江省", "杭州市", "西湖区");
  expect(onClose).not.toHaveBeenCalled();
});
