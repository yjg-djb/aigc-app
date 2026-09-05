import assert from "node:assert/strict";
import test from "node:test";
import { creationUsesLocalPreview, normalizedAiTaskReference, presentAiTask, resolveAiTaskSession } from "../src/features/create/aiTaskPresentation.ts";
import { initialAiTaskState } from "../src/shared/ai/aiTaskState.ts";

const session = { status: "authenticated", operation: null, sessionBinding: "synthetic-ai-view-session", accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } };

test("configured or invalid API environments cannot fall back to local creative samples", () => {
  assert.equal(creationUsesLocalPreview({ status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }), false);
  assert.equal(creationUsesLocalPreview({ status: "unavailable", reason: "configuration-invalid", message: "synthetic" }), false);
  assert.equal(creationUsesLocalPreview({ status: "unavailable", reason: "configuration-missing", message: "synthetic" }), true);
});

test("AI task view requires both verified identity and its session binding", () => {
  assert.equal(resolveAiTaskSession(session).binding, session.sessionBinding);
  for (const changed of [{ sessionBinding: null }, { sessionBinding: "short" }, { account: null }, { account: { profile: { accountStatus: "deleted" } } }, { account: { profile: { accountStatus: "deletion_executing" } } }]) {
    const boundary = resolveAiTaskSession({ ...session, ...changed });
    assert.equal(boundary.status, "error"); assert.equal(boundary.binding, null);
  }
});

for (const [label, changed, status, action] of [
  ["signed out", { status: "signed-out" }, "authentication-required", "account"],
  ["unverified", { status: "unverified" }, "authentication-required", "verify"],
  ["offline", { accountRead: { status: "offline" } }, "offline", "verify"],
  ["booting", { status: "booting" }, "loading", null],
  ["account loading", { accountRead: { status: "loading" } }, "loading", null],
  ["signing out", { operation: "sign-out" }, "loading", null],
  ["refreshing", { operation: "refresh" }, "loading", null],
  ["account error", { status: "error" }, "error", "account"],
]) {
  test(`AI view hides old account tasks while ${label}`, () => {
    const boundary = resolveAiTaskSession({ ...session, ...changed });
    assert.equal(boundary.status, status); assert.equal(boundary.action, action); assert.equal(boundary.binding, null);
  });
}

test("task reference accepts only a complete job ID, not URLs or callback parameters", () => {
  const id = "A0000000-0000-4000-8000-000000000001";
  assert.equal(normalizedAiTaskReference(` ${id} `), id.toLowerCase());
  for (const value of ["", "synthetic-task", `https://synthetic.invalid/${id}`, `${id}?paid=true`, `${id}/cancel`, "../another-account"]) assert.equal(normalizedAiTaskReference(value), null);
});

for (const [status, title] of [["queued", "排队中"], ["running", "正在生成"], ["succeeded", "已完成"], ["failed", "未完成"], ["cancelling", "正在停止"], ["cancelled", "已停止"]]) {
  test(`AI task presentation uses the verified ${status} fact without leaking result URLs`, () => {
    const view = presentAiTask({ ...initialAiTaskState, phase: "terminal", job: { status, imageUrl: "https://synthetic.invalid/private-result?signature=secret", errorMessage: "provider-internal-debug" } });
    assert.equal(view.title, title);
    assert.equal(JSON.stringify(view).includes("signature"), false);
    assert.equal(JSON.stringify(view).includes("provider-internal-debug"), false);
  });
}

test("stopping observation cannot present a running job as cancelled", () => {
  const view = presentAiTask({ ...initialAiTaskState, phase: "paused", pauseReason: "client-stopped", job: { status: "running" } });
  assert.equal(view.title, "正在生成");
  assert.equal(view.activity, "进度查看已暂停");
  assert.match(view.pauseBody, /服务端任务可能仍在执行/u);
});

test("unknown task status has no fabricated progress or completion", () => {
  const view = presentAiTask({ ...initialAiTaskState, phase: "reading" });
  assert.equal(view.title, "任务状态尚未确认");
  assert.equal(view.reading, true); assert.equal(view.observing, false);
  assert.doesNotMatch(JSON.stringify(view), /100%|已完成/u);
});
