import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MerchantManufacturingPanel } from "../../src/app/features/merchant/MerchantManufacturingPanel";

const api = vi.hoisted(() => ({ getManufacturingProfile: vi.fn(), getProductTemplate: vi.fn(), saveManufacturingProfile: vi.fn(), saveProductTemplate: vi.fn() }));
vi.mock("../../src/app/features/merchant/api", () => api);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const product = { id: "c2000000-0000-4000-8000-000000000002", name: "落肩短袖", status: "active" } as unknown as import("../../src/app/features/catalog/types").MarketApiProduct;
const profile = { id: "p", store_id: "s", equipment: [], materials: ["纯棉"], process: ["数码直喷", "电脑刺绣"], limitations: [], quality_checks: ["色牢度"], status: "active", version: 1, created_at: "", updated_at: "" };
const context = (template: unknown = null) => ({ product, template, manufacturingProfile: profile, manufacturingBinding: { status: "blocked", issues: [{ code: "TEMPLATE_NOT_ACTIVE", message: "商品模板未启用" }] } });
const panel = () => render(<MerchantManufacturingPanel products={[product]} hasMoreProducts={false} productsBusy={false} productsError="" onLoadMoreProducts={() => undefined} onRetryProducts={() => undefined} />);

describe("store manufacturing editor", () => {
  it("adds presets and custom items by tap and saves the same list payload as before", async () => {
    api.getManufacturingProfile.mockResolvedValue(profile);
    api.saveManufacturingProfile.mockResolvedValue({ profile, templatesDeactivated: 0 });
    panel();
    const processes = await screen.findByRole("group", { name: "工艺" });
    fireEvent.click(within(processes).getByRole("button", { name: "添加工艺：激光刻字" }));
    fireEvent.click(within(processes).getByRole("button", { name: "移除工艺：电脑刺绣" }));
    // Advanced fields (equipment / limitations / quality checks) are collapsed by default.
    expect(screen.queryByRole("group", { name: "生产限制" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /高级配置（设备 \/ 通用限制 \/ 质检能力）/u }));
    const limits = screen.getByRole("group", { name: "生产限制" });
    fireEvent.change(within(limits).getByRole("textbox", { name: "自定义生产限制" }), { target: { value: "刻字最多 8 个字" } });
    fireEvent.keyDown(within(limits).getByRole("textbox", { name: "自定义生产限制" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "保存制造档案" }));
    await waitFor(() => expect(api.saveManufacturingProfile).toHaveBeenCalledOnce());
    expect(api.saveManufacturingProfile.mock.calls[0]![0]).toMatchObject({ process: ["数码直喷", "激光刻字"], limitations: ["刻字最多 8 个字"], materials: ["纯棉"], status: "active" });
  });

  it("restricts a template's processes to the store profile and edits attributes per row", async () => {
    api.getManufacturingProfile.mockResolvedValue(profile);
    api.getProductTemplate.mockResolvedValue(context({ base_model: "TEE-01", status: "draft", fixed_attributes: [{ label: "版型", value: "宽松落肩" }], editable_attributes: [],
      manufacturing_rules: { allowed_processes: [], required_materials: [], forbidden_changes: [], quality_checks: [] } }));
    api.saveProductTemplate.mockResolvedValue(context());
    panel();
    await screen.findByRole("group", { name: "工艺" });
    fireEvent.change(screen.getAllByRole("combobox")[1]!, { target: { value: product.id } });
    expect(screen.queryByRole("group", { name: "可用工艺" })).toBeNull(); // Not editable until its template has loaded.
    const allowed = await screen.findByRole("group", { name: "可用工艺" });
    // Only the profile's declared processes are offered; there is no free entry here.
    expect(within(allowed).getAllByRole("button").map(item => item.textContent)).toEqual(["+ 数码直喷", "+ 电脑刺绣"]);
    expect(within(allowed).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(allowed).getByRole("button", { name: "添加可用工艺：电脑刺绣" }));
    const editable = screen.getByRole("group", { name: "可编辑属性（用户可以选的部分）" });
    expect(within(editable).queryByRole("button", { name: "+ 颜色" })).toBeNull();
    fireEvent.click(within(editable).getByRole("button", { name: "+ 图案" }));
    fireEvent.change(within(editable).getByRole("textbox", { name: "添加选项 1" }), { target: { value: "左胸" } });
    fireEvent.click(within(editable).getByRole("button", { name: "添加" }));
    fireEvent.change(within(editable).getByRole("textbox", { name: "添加选项 1" }), { target: { value: "后背" } });
    fireEvent.keyDown(within(editable).getByRole("textbox", { name: "添加选项 1" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "保存商品模板" }));
    await waitFor(() => expect(api.saveProductTemplate).toHaveBeenCalledOnce());
    expect(api.saveProductTemplate.mock.calls[0]![1]).toMatchObject({
      base_model: "TEE-01",
      fixed_attributes: [{ key: "fixed_1", label: "版型", value: "宽松落肩" }],
      editable_attributes: [{ key: "editable_1", label: "图案", options: ["左胸", "后背"] }],
      manufacturing_rules: { allowed_processes: ["电脑刺绣"], required_materials: [], forbidden_changes: [], quality_checks: [] },
    });
  });

  it("enforces craft synonym dedup, max 3 product crafts, and blocks physical spec labels in custom scopes", async () => {
    const richProfile = { ...profile, process: ["激光刻字", "表面微雕", "3D打印", "热转印"] };
    api.getManufacturingProfile.mockResolvedValue(richProfile);
    api.getProductTemplate.mockResolvedValue(context({
      base_model: "RING-01",
      status: "draft",
      fixed_attributes: [],
      editable_attributes: [],
      manufacturing_rules: { allowed_processes: [], required_materials: [], forbidden_changes: [], quality_checks: [] },
    }));
    panel();
    const processes = await screen.findByRole("group", { name: "工艺" });
    fireEvent.change(within(processes).getByRole("textbox", { name: "自定义工艺" }), { target: { value: "镭射刻字" } });
    fireEvent.click(within(processes).getByRole("button", { name: "添加" }));
    expect(within(processes).getByRole("alert")).toHaveTextContent("与已有工艺「激光刻字」同义");

    // Distinct real crafts (e.g. 手工雕刻 / 激光雕刻) must NOT be falsely blocked by 激光刻字!
    fireEvent.change(within(processes).getByRole("textbox", { name: "自定义工艺" }), { target: { value: "手工雕刻" } });
    fireEvent.click(within(processes).getByRole("button", { name: "添加" }));
    expect(within(processes).getByRole("button", { name: "移除工艺：手工雕刻" })).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole("combobox")[1]!, { target: { value: product.id } });
    const allowed = await screen.findByRole("group", { name: "可用工艺" });
    fireEvent.click(within(allowed).getByRole("button", { name: "添加可用工艺：激光刻字" }));
    fireEvent.click(within(allowed).getByRole("button", { name: "添加可用工艺：表面微雕" }));
    fireEvent.click(within(allowed).getByRole("button", { name: "添加可用工艺：3D打印" }));
    expect(within(allowed).getByText("已选 3/3")).toBeInTheDocument();
    expect(within(allowed).getByRole("button", { name: "添加可用工艺：热转印" })).toBeDisabled();

    const editable = screen.getByRole("group", { name: "可编辑属性（用户可以选的部分）" });
    fireEvent.change(within(editable).getByRole("textbox", { name: "自定义可定制内容" }), { target: { value: "颜色" } });
    fireEvent.click(within(editable).getByRole("button", { name: "添加内容" }));
    expect(within(editable).getByRole("alert")).toHaveTextContent("属于商品基础规格");
  });
});
