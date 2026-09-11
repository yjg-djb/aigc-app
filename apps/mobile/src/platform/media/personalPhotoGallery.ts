import { unavailableCapability, type CapabilityUnavailable } from "../runtime/capabilityResult.ts";

/** Opaque device-local selection. It is not a server model ID or an approved photo. */
export type PersonalPhotoSelection = {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly contentType: "image/jpeg" | "image/png" | "image/webp";
  readonly byteLength: number;
};
export type PersonalPhotoGalleryResult = CapabilityUnavailable
  | { status: "cancelled" }
  | { status: "denied"; canAskAgain: boolean }
  | { status: "failed"; code: "unsupported-image" | "image-too-large" | "read-failed" }
  | { status: "selected"; selection: PersonalPhotoSelection };

export type PersonalPhotoGallery = {
  /** Invoke only from the existing Choose Photo action, after consent. Never on mount. */
  choose(options: { consentAccepted: boolean; assertSessionBinding: () => void }): Promise<PersonalPhotoGalleryResult>;
};

/** No approved gallery module is linked in the current binary. No URI or success is invented. */
export const personalPhotoGallery: PersonalPhotoGallery = {
  async choose({ consentAccepted, assertSessionBinding }) {
    assertSessionBinding();
    if (!consentAccepted) return { status: "denied", canAskAgain: true };
    return unavailableCapability("media", "registry-not-approved");
  },
};
