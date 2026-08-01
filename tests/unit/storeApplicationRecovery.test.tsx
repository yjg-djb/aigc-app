import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getStoreApplication: vi.fn(),
  submitStoreApplication: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { StoreApplicationPage } from "../../src/app/components/StoreApplicationPage";
import { submitStoreApplicationWithRecovery } from "../../src/app/orchestration/storeApplicationRecovery";
import { ApiRequestError } from "../../src/app/services/api/errors";

const rejectedApplication = {
  id: "store-rejected",
  name: "星河测试店",
  slug: "store-test",
  store_type: "merchant" as const,
  logo_url: null,
  description: "这是用于验证店铺入驻状态恢复和重复提交保护的完整测试介绍。",
  status: "rejected" as const,
  application: {
    entity_type: "individual" as const,
    entity_name: "测试经营者",
    contact_name: "测试联系人",
    contact_phone: "13800138000",
    product_categories: ["珠宝饰品"],
  },
  rejection_reason: "请补充经营说明",
  submitted_at: "2026-07-27T00:00:00.000Z",
};

const pendingApplication = {
  ...rejectedApplication,
  id: "store-pending",
  status: "pending" as const,
  rejection_reason: null,
  submitted_at: "2026-07-27T01:00:00.000Z",
};

const activeApplication = {
  ...pendingApplication,
  id: "store-active",
  status: "active" as const,
};

const validInput = {
  name: rejectedApplication.name,
  store_type: "merchant" as const,
  logo_url: "",
  description: rejectedApplication.description,
  entity_type: "individual" as const,
  entity_name: "测试经营者",
  contact_name: "测试联系人",
  contact_phone: "13800138000",
  product_categories: ["珠宝饰品"],
  accept_agreement: true,
};

afterEach(cleanup);

describe("store application recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the presentation demo usable without reading or writing the store API", async () => {
    const user = userEvent.setup();

    render(
      <StoreApplicationPage
        presentationDemo
        onBack={vi.fn()}
        onStoreChanged={vi.fn()}
      />,
    );

    expect(await screen.findByText(/演示模式：可完整体验开店申请/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("店铺名称 *"), "演示创意商店");
    await user.type(
      screen.getByPlaceholderText(/介绍经营方向/),
      "这是一个用于验证演示商家申请完整流程的品牌介绍内容。",
    );
    await user.type(screen.getByPlaceholderText("经营者姓名 *"), "演示经营者");
    await user.type(screen.getByPlaceholderText("联系人 *"), "演示联系人");
    await user.type(screen.getByPlaceholderText("联系电话 *"), "13800138000");
    await user.click(screen.getByRole("button", { name: "珠宝饰品" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "提交开店申请" }));

    expect(await screen.findByText("店铺正在审核")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("演示申请已提交");
    expect(apiMocks.getStoreApplication).not.toHaveBeenCalled();
    expect(apiMocks.submitStoreApplication).not.toHaveBeenCalled();
  });

  it("keeps a failed initial read distinct from a new application and allows retry", async () => {
    apiMocks.getStoreApplication
      .mockRejectedValueOnce(new ApiRequestError("店铺申请服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce(null);
    const user = userEvent.setup();

    render(<StoreApplicationPage onBack={vi.fn()} onStoreChanged={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("店铺申请服务暂时不可用");
    expect(screen.queryByPlaceholderText("店铺名称 *")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新读取申请状态" }));

    expect(await screen.findByPlaceholderText("店铺名称 *")).toBeInTheDocument();
    expect(apiMocks.getStoreApplication).toHaveBeenCalledTimes(2);
  });

  it("recovers a submitted application after the POST response is lost without posting twice", async () => {
    apiMocks.getStoreApplication
      .mockResolvedValueOnce(rejectedApplication)
      .mockResolvedValueOnce(pendingApplication);
    apiMocks.submitStoreApplication.mockRejectedValueOnce(
      new ApiRequestError("网络连接中断", 0, { retryable: true }),
    );
    const user = userEvent.setup();

    render(<StoreApplicationPage onBack={vi.fn()} onStoreChanged={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "修改后重新提交" }));

    expect(await screen.findByText("店铺正在审核")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已恢复最新状态，未重复提交");
    expect(apiMocks.submitStoreApplication).toHaveBeenCalledTimes(1);
    expect(apiMocks.getStoreApplication).toHaveBeenCalledTimes(2);
  });

  it("blocks another write when both submission and verification fail", async () => {
    apiMocks.getStoreApplication
      .mockResolvedValueOnce(rejectedApplication)
      .mockRejectedValueOnce(new Error("database password leaked"))
      .mockResolvedValueOnce(null);
    apiMocks.submitStoreApplication.mockRejectedValueOnce(
      new ApiRequestError("网络连接中断", 0, { retryable: true }),
    );
    const user = userEvent.setup();

    render(<StoreApplicationPage onBack={vi.fn()} onStoreChanged={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "修改后重新提交" }));

    expect(await screen.findByRole("status")).toHaveTextContent("请先核验申请状态，不要重复提交");
    expect(screen.queryByText(/database password leaked/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "请先核验申请状态" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "核验申请状态" }));
    expect(await screen.findByPlaceholderText("店铺名称 *")).toBeInTheDocument();
    expect(apiMocks.submitStoreApplication).toHaveBeenCalledTimes(1);
    expect(apiMocks.getStoreApplication).toHaveBeenCalledTimes(3);
  });

  it("keeps rate limiting definitive and does not run submission recovery", async () => {
    apiMocks.getStoreApplication.mockResolvedValueOnce(rejectedApplication);
    apiMocks.submitStoreApplication.mockRejectedValueOnce(
      new ApiRequestError("请求过于频繁", 429, {
        retryable: true,
        retryAfterSeconds: 12,
      }),
    );
    const user = userEvent.setup();

    render(<StoreApplicationPage onBack={vi.fn()} onStoreChanged={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "修改后重新提交" }));

    expect(await screen.findByRole("status")).toHaveTextContent("请在 12 秒后重试");
    expect(apiMocks.getStoreApplication).toHaveBeenCalledTimes(1);
    expect(apiMocks.submitStoreApplication).toHaveBeenCalledTimes(1);
  });

  it("keeps an active store visible when the parent market refresh fails", async () => {
    apiMocks.getStoreApplication.mockResolvedValueOnce(activeApplication);
    const onStoreChanged = vi.fn().mockRejectedValueOnce(new Error("internal refresh secret"));

    render(<StoreApplicationPage onBack={vi.fn()} onStoreChanged={onStoreChanged} />);

    expect(await screen.findByText("店铺已开通")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("店铺已开通，但市场身份暂时无法刷新");
    expect(screen.queryByText(/internal refresh secret/i)).not.toBeInTheDocument();
  });

  it("treats a 409 as a state conflict and restores the authoritative application", async () => {
    const submitApplication = vi.fn().mockRejectedValueOnce(
      new ApiRequestError("店铺申请正在审核中，请勿重复提交", 409),
    );
    const getApplication = vi.fn().mockResolvedValueOnce(pendingApplication);

    await expect(submitStoreApplicationWithRecovery(validInput, {
      submitApplication,
      getApplication,
    })).resolves.toEqual({
      application: pendingApplication,
      recovered: true,
    });
    expect(submitApplication).toHaveBeenCalledTimes(1);
    expect(getApplication).toHaveBeenCalledTimes(1);
  });
});
