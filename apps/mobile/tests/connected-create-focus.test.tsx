import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary";
import { zhCN } from "../src/shared/messages/zh-CN";

const transport = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn() }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: "synthetic-session-account-A",
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
// Replace only the child workspace presentation. ConnectedCreateScreen and its task hook,
// controller, typed repository and activity gate execute unchanged in the DOM harness.
vi.mock("../src/features/create/AiDesignDraftWorkspace", () => ({ AiDesignDraftWorkspace: ({ onBack }: { onBack: () => void }) =>
  <button onClick={onBack}>return-task</button> }));
vi.mock("../src/features/create/AiPrivateResultPanel", () => ({ AiPrivateResultPanel: () => null }));
import { ConnectedCreateScreen } from "../src/features/create/ConnectedCreateScreen";

const id = "80000000-0000-4000-8000-000000000023";
const time = "2026-09-06T00:00:00.000Z";
const job = { generationId: id, status: "queued", mode: "live", model: "synthetic-model", imageUrl: null, errorMessage: null, retryable: true, attemptCount: 0,
  createdAt: time, updatedAt: time, startedAt: null, cancelRequestedAt: null, completedAt: null,
  billing: { estimatedCredits: 4, priceVersion: "synthetic-v1", failurePolicy: "provider_invoked" } };
const flush = async () => { await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); };
beforeEach(() => { vi.useFakeTimers(); AppState.currentState = "active"; transport.request.mockReset(); transport.requestWithMetadata.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

for (const delayed of [false, true]) {
  it(`keeps the old task inactive while its draft is open, including foreground return (${delayed ? "pending read" : "polling"})`, async () => {
    let finish: ((value: unknown) => void) | undefined;
    transport.request.mockResolvedValue(job);
    if (delayed) transport.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} />);
    fireEvent.change(view.getByLabelText(zhCN.aiWorkspace.taskId), { target: { value: id } });
    fireEvent.click(view.getByRole("button", { name: zhCN.aiWorkspace.openTask })); await flush();
    expect(transport.request).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByRole("button", { name: zhCN.aiDraft.open })); await flush();
    expect(view.getByRole("button", { name: "return-task" })).toBeDefined();
    act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); }); await flush();
    act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(listener => listener("active")); }); await flush();
    if (finish) { finish(job); await flush(); }
    await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
    expect(transport.request).toHaveBeenCalledTimes(1);
    expect(view.getByRole("button", { name: "return-task" })).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "return-task" })); await flush();
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.request.mock.calls[1]![0]).toContain(id);
    expect(view.queryByLabelText(zhCN.aiWorkspace.taskId)).toBeNull();
    expect(view.getByRole("button", { name: zhCN.aiWorkspace.anotherTask })).toBeDefined();
    expect(transport.requestWithMetadata).not.toHaveBeenCalled();
  });
}
