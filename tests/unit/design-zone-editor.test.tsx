import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zoneGeometryIssue } from "../../server/context/design-zones.ts";
import {
  draftIssue, fromStored, scaleSilhouette, silhouette, suggestZone, toStored, zoneProcesses, type AreaDraft, type StoredZone, type ZonePhoto,
} from "../../src/app/features/merchant/designZones";

const api = vi.hoisted(() => ({ getManufacturingProfile: vi.fn(), getProductTemplate: vi.fn(), saveManufacturingProfile: vi.fn(), saveProductTemplate: vi.fn() }));
const photoApi = vi.hoisted(() => ({ readZonePhoto: vi.fn() }));
vi.mock("../../src/app/features/merchant/api", () => api);
vi.mock("../../src/app/features/merchant/zonePhoto", () => photoApi);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const PHOTO: ZonePhoto = { url: "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01.png", sha256: "a".repeat(64), mime_type: "image/png", width: 1254, height: 1254 };

/** A light studio background with a T-shirt-like shape: shoulders and sleeves on top, a body below. */
function teePixels(width = 200, height = 200) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sleeves = y >= 30 && y < 70 && x >= 20 && x < 180, body = y >= 30 && y < 190 && x >= 50 && x < 150;
    const value = sleeves || body ? 60 : 228, index = (y * width + x) * 4;
    data[index] = data[index + 1] = data[index + 2] = value; data[index + 3] = 255;
  }
  return { data, width, height };
}

describe("console design zones", () => {
  it("finds the garment on a plain background and suggests the wearer's left chest on the viewer's right", () => {
    const pixels = teePixels(), shape = silhouette(pixels.data, pixels.width, pixels.height)!;
    expect([shape.left, shape.top, shape.right, shape.bottom]).toEqual([20, 30, 179, 189]);
    const full = scaleSilhouette(shape, 1254 / 200);
    const chest = suggestZone("左胸", "area", "T恤", full, ["数码直喷"], "front") as AreaDraft;
    const middle = (full.left + full.right) / 2;
    expect(chest.x + chest.w / 2).toBeGreaterThan(middle);
    expect(chest.w / chest.ppc).toBeCloseTo(10);  // 10 cm at the assumed 52 cm chest until the ruler corrects it.
    expect(draftIssue(chest, PHOTO as { width: number; height: number })).toBeNull();
  });

  it("only produces zones the server and engine accept, and reads them back unchanged", () => {
    const pixels = teePixels(), shape = scaleSilhouette(silhouette(pixels.data, pixels.width, pixels.height)!, 1254 / 200);
    const drafts = [
      suggestZone("后背", "area", "T恤", shape, ["数码直喷", "电脑刺绣"], "back"),
      { ...suggestZone("左胸", "area", "T恤", shape, ["电脑刺绣"], "front") as AreaDraft, avoid: [{ left: 700.4, top: 415, right: 855, bottom: 590.6 }], rotate: 5 },
      suggestZone("外侧", "band", "戒指", shape, [], "front"),
      suggestZone("内侧", "band", "戒指", shape, [], "front"),
      suggestZone("吊坠背面", "plate", "项链", shape, [], "front"),
    ];
    for (const draft of drafts) {
      const stored = toStored(draft, PHOTO, ["数码直喷", "电脑刺绣", "激光刻字"]);
      expect(zoneGeometryIssue(stored)).toBeNull();
      const again = toStored(fromStored(stored), PHOTO, ["数码直喷", "电脑刺绣", "激光刻字"]);
      expect(again).toEqual(stored);
    }
    expect(toStored(drafts[3]!, PHOTO, ["激光刻字"])).toMatchObject({ kind: "band", side: "inner", processes: ["激光刻字"] });
    expect(toStored(drafts[4]!, PHOTO, ["激光刻字"])).toMatchObject({ kind: "plate", view: "pendant_back" });
  });

  it("names what would make the engine refuse a zone", () => {
    const base: AreaDraft = { kind: "area", option: "左胸", view: "front", x: 700, y: 300, w: 160, h: 160, ppc: 16, rotate: 0, avoid: [], processes: ["数码直喷"] };
    const size = { width: 1254, height: 1254 };
    expect(draftIssue({ ...base, processes: [] }, size)).toContain("工艺");
    expect(draftIssue({ ...base, x: 1200 }, size)).toContain("超出照片");
    expect(draftIssue({ ...base, ppc: 2 }, size)).toContain("60 厘米");
    expect(draftIssue({ ...base, avoid: [{ left: 750, top: 350, right: 800, bottom: 400 }] }, size)).toContain("避让区");
    expect(zoneProcesses("area", ["数码直喷", "激光刻字", "热转印"])).toEqual(["数码直喷", "热转印"]);
    expect(zoneProcesses("band", ["电镀换色"])).toEqual([]);
  });
});

const { MerchantManufacturingPanel } = await import("../../src/app/features/merchant/MerchantManufacturingPanel");
const product = { id: "c2000000-0000-4000-8000-000000000002", name: "云白重磅T恤", category: "T恤", status: "active", cover_url: PHOTO.url, gallery: [] } as unknown as import("../../src/app/features/catalog/types").MarketApiProduct;
const profile = { id: "p", store_id: "s", equipment: [], materials: ["纯棉"], process: ["数码直喷", "电脑刺绣"], limitations: [], quality_checks: ["色牢度"], status: "active", version: 1, created_at: "", updated_at: "" };
const chest = toStored({ kind: "area", option: "左胸", view: "front", x: 740, y: 330, w: 160, h: 160, ppc: 16.24, rotate: 0, avoid: [], processes: ["数码直喷"] }, PHOTO, ["数码直喷"]) as StoredZone;
const template = (zones: StoredZone[]) => ({ base_model: "原款", status: "active", fixed_attributes: [{ label: "版型", value: "原款" }],
  editable_attributes: [{ label: "图案位置", options: ["左胸", "后背"] }],
  manufacturing_rules: { allowed_processes: ["数码直喷"], required_materials: ["纯棉"], forbidden_changes: ["版型"], quality_checks: ["色牢度"], design_zones: zones } });
const context = (zones: StoredZone[]) => ({ product, template: template(zones), manufacturingProfile: profile, manufacturingBinding: { status: "ready", issues: [] } });

async function open(zones: StoredZone[]) {
  api.getManufacturingProfile.mockResolvedValue(profile);
  api.getProductTemplate.mockResolvedValue(context(zones));
  api.saveProductTemplate.mockImplementation(async (_id: string, body: { manufacturing_rules: { design_zones?: StoredZone[] } }) => context(body.manufacturing_rules.design_zones ?? zones));
  render(<MerchantManufacturingPanel products={[product]} hasMoreProducts={false} productsBusy={false} productsError="" onLoadMoreProducts={() => undefined} onRetryProducts={() => undefined} />);
  await screen.findByRole("group", { name: "工艺" });
  fireEvent.change(screen.getAllByRole("combobox")[1]!, { target: { value: product.id } });
  return screen.findByRole("group", { name: "设计区域（建议设置）" });
}

describe("store template panel with design zones", () => {
  it("shows each position's state and leaves stored zones alone when the store did not edit them", async () => {
    const group = await open([chest]);
    const positions = within(group).getByLabelText("设计区域位置");
    expect(within(positions).getByRole("button", { name: /左胸.*已设置/u })).toBeTruthy();
    expect(within(positions).getByRole("button", { name: /后背.*未设置/u })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存商品模板" }));
    await waitFor(() => expect(api.saveProductTemplate).toHaveBeenCalledOnce());
    expect(api.saveProductTemplate.mock.calls[0]![1].manufacturing_rules).not.toHaveProperty("design_zones");
  });

  it("returns a position to whole-image generation and saves the cleared list", async () => {
    photoApi.readZonePhoto.mockResolvedValue({ photo: PHOTO, pixels: null, objectUrl: "blob:tee" });
    const group = await open([chest]);
    fireEvent.click(within(within(group).getByLabelText("设计区域位置")).getByRole("button", { name: /左胸/u }));
    await waitFor(() => expect(photoApi.readZonePhoto).toHaveBeenCalledWith(PHOTO.url));
    fireEvent.click(await within(group).findByRole("button", { name: /改回整图生成/u }));
    fireEvent.click(screen.getByRole("button", { name: "保存商品模板" }));
    await waitFor(() => expect(api.saveProductTemplate).toHaveBeenCalledOnce());
    expect(api.saveProductTemplate.mock.calls[0]![1].manufacturing_rules.design_zones).toEqual([]);
  });

  it("drops zones whose position the store removed from the template, and says so", async () => {
    await open([chest]);
    const editable = screen.getByRole("group", { name: "可编辑属性（用户可以选的部分）" });
    fireEvent.click(within(editable).getByRole("button", { name: "移除选项：左胸" }));
    fireEvent.click(screen.getByRole("button", { name: "保存商品模板" }));
    await waitFor(() => expect(api.saveProductTemplate).toHaveBeenCalledOnce());
    expect(api.saveProductTemplate.mock.calls[0]![1].manufacturing_rules.design_zones).toEqual([]);
    expect(await screen.findByText(/1 个设计区域的位置或工艺已不在模板里/u)).toBeTruthy();
  });
});
