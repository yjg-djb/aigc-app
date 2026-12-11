import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RealNameReviewItem } from "../../src/app/features/management/trustApi.ts";

const listRealNameMock = vi.hoisted(() => vi.fn());
const reviewRealNameMock = vi.hoisted(() => vi.fn());
const getAdminUserTrustMock = vi.hoisted(() => vi.fn());
const fetchIdentityImageMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/app/services/httpClient", () => ({
  apiBlobRequest: (...args: unknown[]) => fetchIdentityImageMock(...args),
}));

vi.mock("../../src/app/features/management/trustApi", () => ({
  listRealNameVerifications: (...args: unknown[]) => listRealNameMock(...args),
  reviewRealNameVerification: (...args: unknown[]) => reviewRealNameMock(...args),
  listCreatorCertifications: vi.fn(async () => []),
  reviewCreatorCertification: vi.fn(async () => ({})),
  getAdminUserTrust: (...args: unknown[]) => getAdminUserTrustMock(...args),
  updateAdminUserRiskControls: vi.fn(async () => ({})),
}));

import { RealNameReviewQueue, UserDetailTrustSection } from "../../src/app/features/management/UserTrustWorkspace.tsx";

function buildMockReviewRows(count: number): RealNameReviewItem[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    user_id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    display_name: `合成用户-${idx + 1}`,
    status: "pending",
    masked_real_name: "张*",
    masked_id_number: "4403**********0019",
    front_file_id: idx === 49 ? null : `20000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    back_file_id: idx === 49 ? null : `30000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    provider: "manual_review",
    submitted_at: "2026-12-10T08:00:00.000Z",
    reviewed_at: null,
    reject_reason: null,
    version: 1,
  }));
}

describe("Items 04 & 05: RealNameReviewQueue on-demand audited image view and evidence guard", () => {
  beforeEach(() => {
    listRealNameMock.mockReset();
    reviewRealNameMock.mockReset();
    getAdminUserTrustMock.mockReset();
    fetchIdentityImageMock.mockReset();
    fetchIdentityImageMock.mockResolvedValue(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" }));
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: vi.fn(() => "blob:synthetic-id") });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: vi.fn() });
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("loads 50 pending review records with ZERO image downloads, fetches ONLY selected row on demand, and disables approve when evidence is missing", async () => {
    const rows = buildMockReviewRows(50);
    listRealNameMock.mockResolvedValueOnce(rows);

    render(<RealNameReviewQueue canManage />);

    await waitFor(() => {
      expect(screen.getByText("合成用户-1")).toBeTruthy();
      expect(screen.getByText("合成用户-50")).toBeTruthy();
    });

    // Item 05: loading 50 records triggers 0 private ID image downloads
    expect(fetchIdentityImageMock).toHaveBeenCalledTimes(0);

    // Item 04: row 50 has missing front/back files -> displays missing-evidence banner and disables Approve button
    expect(screen.getByText(/缺少完整的身份证正反面核验原件/)).toBeTruthy();
    const approveButtons = screen.getAllByRole("button", { name: /通过（升级 L2）/ });
    expect(approveButtons).toHaveLength(50);
    expect((approveButtons[0] as HTMLButtonElement).disabled).toBe(false);
    expect((approveButtons[49] as HTMLButtonElement).disabled).toBe(true);

    // Item 05: per-side on-demand reveal downloads ONLY the clicked side (1 request for front, 2nd only when clicking back)
    const frontButtons = screen.getAllByRole("button", { name: /查看人像面/ });
    const backButtons = screen.getAllByRole("button", { name: /查看国徽面/ });
    expect(frontButtons).toHaveLength(49);
    expect(backButtons).toHaveLength(49);
    fireEvent.click(frontButtons[0]!);

    await waitFor(() => {
      expect(fetchIdentityImageMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchIdentityImageMock).toHaveBeenCalledWith(
      `/api/admin/trust/identity-files/${rows[0]!.front_file_id}/content`,
      expect.anything(),
    );

    fireEvent.click(backButtons[0]!);
    await waitFor(() => {
      expect(fetchIdentityImageMock).toHaveBeenCalledTimes(2);
    });
    expect(fetchIdentityImageMock).toHaveBeenCalledWith(
      `/api/admin/trust/identity-files/${rows[0]!.back_file_id}/content`,
      expect.anything(),
    );
  });

  it("loads UserDetailTrustSection with ZERO image downloads and reveals front/back ID photos independently (1 request per side)", async () => {
    const frontId = "21000000-0000-4000-8000-000000000001";
    const backId = "31000000-0000-4000-8000-000000000001";
    getAdminUserTrustMock.mockResolvedValueOnce({
      identity: {
        level: "L2",
        status: "approved",
        masked_real_name: "李*",
        masked_id_number: "3101**********1234",
        front_file_id: frontId,
        back_file_id: backId,
      },
      creator: {
        status: "none",
        display_title: null,
        specialties: [],
      },
      risk_metrics: {
        after_sales_30d: 0,
        paid_orders_30d: 5,
        refund_rate_30d: 0,
        cancels_24h: 0,
        pending_payment_orders: 0,
      },
      risk_controls: {
        restrict_review_direct: false,
        restrict_fast_refund: false,
        restrict_checkout: false,
        risk_note: "",
        version: 1,
      },
    });

    render(<UserDetailTrustSection id="11000000-0000-4000-8000-000000000001" canManage />);

    await waitFor(() => {
      expect(screen.getByText(/3101\*\*\*\*\*\*\*\*\*\*1234/)).toBeTruthy();
    });

    // Initial render performs ZERO ID image downloads
    expect(fetchIdentityImageMock).toHaveBeenCalledTimes(0);

    // Click front side ONLY -> 1 download (front), back stays unread
    fireEvent.click(screen.getByRole("button", { name: /查看人像面/ }));
    await waitFor(() => {
      expect(fetchIdentityImageMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchIdentityImageMock).toHaveBeenLastCalledWith(
      `/api/admin/trust/identity-files/${frontId}/content`,
      expect.anything(),
    );

    // Click back side ONLY when needed -> 2nd download (back)
    fireEvent.click(screen.getByRole("button", { name: /查看国徽面/ }));
    await waitFor(() => {
      expect(fetchIdentityImageMock).toHaveBeenCalledTimes(2);
    });
    expect(fetchIdentityImageMock).toHaveBeenLastCalledWith(
      `/api/admin/trust/identity-files/${backId}/content`,
      expect.anything(),
    );
  });
});
