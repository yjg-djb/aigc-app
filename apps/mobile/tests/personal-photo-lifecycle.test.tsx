import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";
import { usePersonalPhoto } from "../src/features/studio/usePersonalPhoto.ts";
const fake = vi.hoisted(() => ({ binding: "first-account-session-binding", choose: vi.fn(), request: vi.fn() }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ sessionBinding: fake.binding }) }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { requestWithMetadata: (...args: unknown[]) => fake.request(...args) } }));
vi.mock("../src/platform/media/personalPhotoGallery.ts", () => ({ personalPhotoGallery: { choose: (...args: unknown[]) => fake.choose(...args) } }));
vi.mock("../src/features/agents/usePrivatePreview.ts", () => ({ usePrivatePreview: () => ({ preview: undefined, retry: vi.fn(), onImageError: vi.fn() }) }));
const id = "00000000-0000-4000-8000-000000000001";
function response(state = "uploading") { return { status: 200, data: { id, state, contentType: "image/png", byteLength: 20,
  expiresAt: new Date(Date.now()+86400000).toISOString(), uploadExpiresAt: new Date(Date.now()+60000).toISOString(),
  consentVersion: "personal-try-on-v1", purpose: "personal_try_on", deletionPending: false } }; }
function activity(value: string) { act(() => { AppState.currentState = value; nativeEvents.activity.forEach(fn => fn(value)); }); }
beforeEach(() => { fake.binding = "first-account-session-binding"; AppState.currentState = "active";
  fake.choose.mockReset(); fake.request.mockReset(); fake.request.mockImplementation(async (path: string) => response(path.endsWith("/complete") || !path.endsWith("/person-photos") && !path.endsWith("/upload") ? "available" : "uploading")); });
afterEach(() => { cleanup(); AppState.currentState = "active"; });
const selection = () => ({ bytes: new Uint8Array(20).fill(8), sha256: "a".repeat(64), byteLength: 20, contentType: "image/png" });
it("requires consent, then uses binary transfer and selects only an authoritative available photo", async () => {
  const chosen = selection(); fake.choose.mockResolvedValue(chosen); const h = renderHook(usePersonalPhoto);
  await act(() => h.result.current.choose()); expect(fake.choose).not.toHaveBeenCalled();
  act(() => h.result.current.setAccepted(true)); await act(() => h.result.current.choose());
  expect(h.result.current.usable).toBe(true); expect(h.result.current.wantsSelection).toBe(true);
  expect(chosen.bytes.every(b => b===0)).toBe(true);
  const upload = fake.request.mock.calls.find(([path]) => path.endsWith("/upload"));
  expect(upload?.[1].photoUpload).toBeDefined(); expect(upload?.[1].body).toBeUndefined();
  expect(fake.request.mock.calls.every(([, options]) => options.expectedSessionBinding === fake.binding)).toBe(true);
});
it("drops a picker reply after account replacement, erases bytes and clears consent", async () => {
  let resolve!: (value: ReturnType<typeof selection>) => void;
  fake.choose.mockImplementation(() => new Promise(done => { resolve = done; }));
  const h = renderHook(usePersonalPhoto); act(() => h.result.current.setAccepted(true));
  let picking!: Promise<void>; act(() => { picking = h.result.current.choose(); });
  await waitFor(() => expect(fake.choose).toHaveBeenCalled());
  fake.binding = "replacement-account-session"; h.rerender(); const chosen = selection();
  await act(async () => { resolve(chosen); await picking; });
  expect(chosen.bytes.every(b => b===0)).toBe(true); expect(h.result.current.accepted).toBe(false);
  expect(h.result.current.photo).toBeNull(); expect(fake.request).not.toHaveBeenCalled();
});
it("reuses an unconfirmed begin key after a background interruption", async () => {
  fake.choose.mockResolvedValue(selection());
  let resolve!: (value: ReturnType<typeof response>) => void;
  fake.request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const h = renderHook(usePersonalPhoto); act(() => h.result.current.setAccepted(true));
  let uploading!: Promise<void>; act(() => { uploading = h.result.current.choose(); });
  await waitFor(() => expect(fake.request).toHaveBeenCalledTimes(1));
  const first = fake.request.mock.calls[0]![1]; activity("background");
  await act(async () => { resolve(response()); await uploading; });
  expect(first.signal.aborted).toBe(true); expect(h.result.current.usable).toBe(false);
  activity("active"); await act(() => h.result.current.retry());
  expect(fake.request.mock.calls[1]![1].idempotencyKey).toBe(first.idempotencyKey);
  expect(h.result.current.usable).toBe(true);
});
it("offers a real status retry for a restored photo and blocks reuse after an unconfirmed deletion", async () => {
  fake.request.mockRejectedValueOnce(Error("read unavailable"));
  const h = renderHook(usePersonalPhoto); await act(() => h.result.current.inspect(id));
  expect(h.result.current.error).not.toBe(""); await act(() => h.result.current.retry());
  expect(h.result.current.usable).toBe(true);
  fake.request.mockRejectedValueOnce(Error("delete reply lost")); await act(() => h.result.current.remove());
  expect(h.result.current.deleting).toBe(true); expect(h.result.current.usable).toBe(false);
  fake.request.mockResolvedValueOnce(response("revoked")); await act(() => h.result.current.remove());
  expect(h.result.current.photo).toBeNull(); expect(h.result.current.deleting).toBe(false);
});
