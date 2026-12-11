import { allowedMediaPathPrefix } from "../context/ai-media-path.ts";
import { createHash } from "node:crypto";
import { aiGenerationError } from "../context/ai-generation.ts";
import type { DisplayVehicleReference, DisplayVehicleReferenceIssuer, DisplayVehicleReferenceRepository } from "./display-vehicle-reference-service.ts";

export const DEFAULT_VEHICLE_ID = "4e605c8e-3e96-4d9d-98e1-6e7b9a4e3418";
const SHA256 = "52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d";
const PATH = "/api/ai/display-vehicles/platform-v1/content";
const unavailable = () => aiGenerationError("车辆图片不可用，请重新选择", 409, "AI_DISPLAY_VEHICLE_UNAVAILABLE");

/** Platform image is public and immutable. Personal images remain behind private grants. */
export function createDisplayVehicleCatalog(options: {
  origin: string; pathPrefix?: string; bytes: Uint8Array;
  assertViewer(owner: string): Promise<void>;
  personal: { repository: DisplayVehicleReferenceRepository; issuer: DisplayVehicleReferenceIssuer };
  clock?: () => number;
}) {
  const { origin, personal, assertViewer } = options, prefix = options.pathPrefix ?? "", clock = options.clock ?? Date.now;
  if (new URL(origin).origin !== origin || !origin.startsWith("https://") || !allowedMediaPathPrefix(origin, prefix)
    || options.bytes.byteLength !== 1_989_768 || createHash("sha256").update(options.bytes).digest("hex") !== SHA256) throw unavailable();
  const bytes = Buffer.from(options.bytes);
  const platform: DisplayVehicleReference = Object.freeze({ id: DEFAULT_VEHICLE_ID, kind: "platform", ownerId: null,
    revision: "default-electric-fastback-v1", sha256: SHA256, mimeType: "image/png", byteLength: bytes.length, expiresAt: null });
  const repository: DisplayVehicleReferenceRepository = {
    async resolve(owner, id) {
      if (id !== DEFAULT_VEHICLE_ID) return personal.repository.resolve(owner,id);
      await assertViewer(owner);return platform;
    },
  };
  const issuer: DisplayVehicleReferenceIssuer = {
    async issue(owner, selected) {
      if (selected.id !== DEFAULT_VEHICLE_ID) return personal.issuer.issue(owner,selected);
      await assertViewer(owner);
      if (JSON.stringify(selected) !== JSON.stringify(platform)) throw unavailable();
      return { url: `${origin}${prefix}${PATH}`, sha256: SHA256, expiresAt: new Date(clock()+300_000).toISOString() };
    },
  };
  return {
    repository, issuer,
    async platform(owner: string) { await assertViewer(owner); return { id: platform.id, revision: platform.revision, sha256: platform.sha256, title: "纯电轿跑", contentPath: PATH }; },
    async personal(owner: string, id: string) {
      if (id === DEFAULT_VEHICLE_ID) throw unavailable();
      const result=await personal.repository.resolve(owner,id);if(!result)throw unavailable();
      return { id:result.id, revision:result.revision, sha256:result.sha256 };
    },
    content() { return { bytes:Buffer.from(bytes), contentType:"image/png" as const }; },
  };
}
