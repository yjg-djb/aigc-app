import type { Material, MaterialRepository } from "../context/creative-material.ts";
import { materialError } from "../context/creative-material.ts";
import type { DisplayVehicleReference, DisplayVehicleReferenceIssuer, DisplayVehicleReferenceRepository } from "./display-vehicle-reference-service.ts";

type PreviewIssuer = { preview(owner: string, id: string): Promise<{ previewUrl: string; previewExpiresAt: string }> };

/** Reuse account-owned private materials; never grant access to another user's media. */
export function createDisplayVehicleMaterialAdapter(repository: Pick<MaterialRepository, "owned">, previews: PreviewIssuer): {
  repository: DisplayVehicleReferenceRepository;
  issuer: DisplayVehicleReferenceIssuer;
} {
  function reference(material: Material, owner: string): DisplayVehicleReference {
    if (material.ownerId !== owner || material.state !== "ready" || !material.sha256
      || !["image/png", "image/jpeg", "image/webp"].includes(material.contentType)) throw materialError("INPUT_INVALID", 409);
    return Object.freeze({ id: material.id, kind: "personal", ownerId: owner, revision: material.sha256,
      sha256: material.sha256, mimeType: material.contentType as DisplayVehicleReference["mimeType"],
      byteLength: material.byteLength, expiresAt: null });
  }
  return {
    repository: { async resolve(owner, id) { return reference(await repository.owned(owner, id), owner); } },
    issuer: { async issue(owner, expected) {
      const current = reference(await repository.owned(owner, expected.id), owner);
      if (JSON.stringify(current) !== JSON.stringify(expected)) throw materialError("INPUT_INVALID", 409);
      const preview = await previews.preview(owner, expected.id);
      const after = reference(await repository.owned(owner, expected.id), owner);
      if (JSON.stringify(current) !== JSON.stringify(after)) throw materialError("INPUT_INVALID", 409);
      return { url: preview.previewUrl, expiresAt: preview.previewExpiresAt, sha256: current.sha256 };
    } },
  };
}
