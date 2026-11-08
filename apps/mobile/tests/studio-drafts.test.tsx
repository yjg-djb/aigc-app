import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentHistoryPage, AgentTask } from "../src/shared/ai/agentClient";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace";
import { useStudioDrafts } from "../src/features/studio/useStudioDrafts";

function task(id: string, state: AgentTask["state"] = "completed", agent: AgentTask["agent"] = "display"): AgentTask {
  return { id, agent, state, projectId: "project", dispatchExpiresAt: null, canCancel: false, reason: null, submissionState: null,
    taskVersion: 3, updatedAt: "2026-10-07T00:00:00Z", assets: [], design: null,
    billing: { state: "charged", credits: 1, priceVersion: "price", undeliveredPolicy: "hold_for_review_v1" } };
}
const client = () => ({ history: vi.fn<AgentWorkspaceClient["history"]>() });
afterEach(cleanup);

// User decision 2026-11-08 (preview item 6, kept): unfinished display requests stay listed so a paid request can be
// resumed after leaving the page (033467ccb); they are labelled in progress, never shown as completed.
it("reads display records, including unfinished ones, without creative sources or cancelled/failed tasks", async () => {
  const api = client(); api.history.mockResolvedValue({ items: [task("display"), task("expired", "unavailable"), task("design", "completed", "creative"),
    task("pending", "queued"), task("running", "processing"), task("review", "needs_review"), task("stopped", "cancelled"), task("broken", "failed")], nextAfter: null });
  const hook = renderHook(() => useStudioDrafts(api));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.items.map(item => item.id)).toEqual(["display", "expired", "pending", "running", "review"]);
  expect(api.history).toHaveBeenCalledOnce();
});

it("keeps loaded results on pagination failure, retries the same cursor and deduplicates repeated records", async () => {
  const api = client(); api.history.mockResolvedValueOnce({ items: [task("first")], nextAfter: "next" })
    .mockRejectedValueOnce({ kind: "network" }).mockResolvedValueOnce({ items: [task("first"), task("second")], nextAfter: null });
  const hook = renderHook(() => useStudioDrafts(api)); await waitFor(() => expect(hook.result.current.loading).toBe(false));
  act(() => { hook.result.current.more(); hook.result.current.more(); });
  await waitFor(() => expect(hook.result.current.error).toBeTruthy());
  expect(hook.result.current.items.map(item => item.id)).toEqual(["first"]);
  act(() => hook.result.current.retry()); await waitFor(() => expect(hook.result.current.items).toHaveLength(2));
  expect(api.history.mock.calls.map(call => call[0]?.after)).toEqual([undefined, "next", "next"]);
});

it("discards old account responses and clears the old pagination cursor on account change", async () => {
  const first = client(), second = client(); let release!: (page: AgentHistoryPage) => void;
  first.history.mockResolvedValueOnce({ items: [task("private-A")], nextAfter: "account-A-cursor" })
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  second.history.mockResolvedValue({ items: [task("private-B")], nextAfter: null });
  const hook = renderHook(api => useStudioDrafts(api), { initialProps: first });
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1)); act(() => hook.result.current.more());
  await waitFor(() => expect(first.history).toHaveBeenCalledTimes(2));
  const signal = first.history.mock.calls[1]![1]; hook.rerender(second);
  expect(hook.result.current.items).toEqual([]); expect(signal?.aborted).toBe(true);
  await act(async () => release({ items: [task("late-private-A")], nextAfter: null }));
  await waitFor(() => expect(hook.result.current.items.map(item => item.id)).toEqual(["private-B"]));
  expect(second.history.mock.calls[0]![0]).toEqual({});
});
