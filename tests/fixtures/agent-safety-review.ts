import type { TestFetch } from "./fetch.ts";
import { createHash, randomUUID } from "node:crypto";
import { vi } from "vitest";

export const safetyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQ7mUBIgYIBQAUOgLRQ6iALQAAAABJRU5ErkJggg==", "base64");
export function safetyEnvironment() { return {
  AGENT_APP_REVIEW_MODE: "tencent-ims", AGENT_APP_REVIEW_SECRET_ID: "synthetic-secret-id", AGENT_APP_REVIEW_SECRET_KEY: "synthetic-secret-key-for-offline-tests",
  AGENT_APP_REVIEW_REGION: "ap-guangzhou", AGENT_APP_REVIEW_BIZ_TYPE: "synthetic_test", AGENT_APP_REVIEW_POLICY_VERSION: "synthetic-safety-v1",
  AGENT_APP_REVIEW_APPROVAL_REF: "synthetic-approval", AGENT_APP_REVIEW_ACCEPTANCE_ID: "0".repeat(64), AGENT_APP_REVIEW_TIMEOUT_MS: "1000", AGENT_APP_REVIEW_MAX_CALLS: "100",
}; }
export function safetyTransport() {
  const controls = { suggestion: "Pass", loseResponse: false, mutate: (value: Record<string, unknown>) => value };
  const fetcher = vi.fn<TestFetch>(async (address, options) => {
    if (String(address) !== "https://ims.tencentcloudapi.com/" || options?.method !== "POST") throw Error("synthetic safety endpoint required");
    const input = JSON.parse(String(options.body)) as { DataId: string; BizType: string; FileContent: string };
    if (controls.loseResponse) throw Error("synthetic reply lost");
    return Response.json({ Response: controls.mutate({ RequestId: randomUUID(), DataId: input.DataId, BizType: input.BizType, Suggestion: controls.suggestion,
      FileMD5: createHash("md5").update(Buffer.from(input.FileContent, "base64")).digest("hex") }) });
  });
  return { fetcher, controls };
}
