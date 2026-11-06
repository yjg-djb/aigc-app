import type { AgentAsset, AgentImagePreview, AgentTask, SystemModel, TaskReference } from "./types.ts";
import { invalid, record, timestamp, uuid } from "./validation.ts";
import { decodeSystemModel } from "./decoder.ts";
import { assertNotAborted } from "../../../platform/network/assertNotAborted.ts";

const uuidPart = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const imagePath = new RegExp(`^/api/ai/(?:private-results/${uuidPart}/content|display-results/${uuidPart}/assets/${uuidPart}/content|system-models/${uuidPart}/(?:content|card)|try-on/sources/(?:work|favorite|cart)/${uuidPart}/content|wearable/sources/(?:work|favorite|cart)/${uuidPart}/content|vehicle-product/sources/(?:work|favorite|cart)/${uuidPart}/content|try-on/person-photos/${uuidPart}/content)$`, "u");
/** For the single platform network boundary. Capability URLs and external URLs are excluded. */
export function isAgentPrivateImagePath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 160 && (value.endsWith("/content") || value.endsWith("/card")) && imagePath.test(value);
}

/** The platform has already bounded the stream and validated its headers and signature. */
export function decodeImagePreview(value: unknown): AgentImagePreview {
  const raw = record(value, ["dataUri", "expiresAt"]), expiresAt = timestamp(raw.expiresAt);
  if (typeof raw.dataUri !== "string" || raw.dataUri.length > 4 * Math.ceil(8 * 1024 * 1024 / 3) + 23) return invalid();
  const prefix = /^data:image\/(?:png|jpeg|webp);base64,/u.exec(raw.dataUri)?.[0];
  if (!prefix) return invalid();
  const encoded = raw.dataUri.slice(prefix.length), padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  if (!encoded.length || encoded.length % 4 || encoded.length / 4 * 3 - padding > 8 * 1024 * 1024) return invalid();
  const body = encoded.slice(0, encoded.length - padding);
  // A character scan has no recursive repetition and also rejects trailing newlines.
  if (/[^A-Za-z0-9+/]/u.test(body)) return invalid();
  if (Date.parse(expiresAt) <= Date.now()) return invalid("AI_AGENT_APP_IMAGE_UNAVAILABLE");
  return Object.freeze({ dataUri: raw.dataUri, expiresAt });
}

export function createImageReader(dependencies: {
  readonly get: (reference: TaskReference, signal?: AbortSignal) => Promise<AgentTask>;
  readonly read: (path: string, signal?: AbortSignal) => Promise<AgentImagePreview>;
  readonly assertSessionBinding: () => void;
}) {
  function live(signal?: AbortSignal) { dependencies.assertSessionBinding(); assertNotAborted(signal); }
  function asset(task: AgentTask, id: string): AgentAsset {
    const found = task.assets.find(item => item.id === id);
    if (task.state !== "completed" || !found || Date.parse(found.expiresAt) <= Date.now()) return invalid("AI_AGENT_APP_IMAGE_UNAVAILABLE");
    return found;
  }
  function bound(preview: AgentImagePreview, expiresAt = preview.expiresAt): AgentImagePreview {
    const deadline = Math.min(Date.parse(preview.expiresAt), Date.parse(expiresAt), Date.now() + 60000);
    if (deadline <= Date.now()) return invalid("AI_AGENT_APP_IMAGE_UNAVAILABLE");
    return Object.freeze({ dataUri: preview.dataUri, expiresAt: new Date(deadline).toISOString() });
  }
  return {
    async task(reference: TaskReference, assetId: string, signal?: AbortSignal) {
      live(signal); const id = uuid(assetId);
      try {
        const before = asset(await dependencies.get(reference, signal), id); live(signal);
        const preview = await dependencies.read(before.contentPath, signal); live(signal);
        // Deletion/revocation during the download must not turn stale pixels into a ready view.
        const after = asset(await dependencies.get(reference, signal), id); live(signal);
        if (before.contentPath !== after.contentPath || before.kind !== after.kind) return invalid();
        return bound(preview, new Date(Math.min(Date.parse(before.expiresAt), Date.parse(after.expiresAt))).toISOString());
      } catch (error) { live(signal); throw error; }
    },
    async model(value: SystemModel, signal?: AbortSignal) {
      live(signal); const model = decodeSystemModel(value);
      try {
        const preview = await dependencies.read(model.contentPath, signal); live(signal);
        return bound(preview);
      } catch (error) { live(signal); throw error; }
    },
    /** The same authorized model image as a small JPEG for list cards (the server may return the original). */
    async modelCard(value: SystemModel, signal?: AbortSignal) {
      live(signal); const model = decodeSystemModel(value);
      try {
        const preview = await dependencies.read(model.contentPath.replace(/\/content$/u, "/card"), signal); live(signal);
        return bound(preview);
      } catch (error) { live(signal); throw error; }
    },
  };
}
