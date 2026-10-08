import { File } from "expo-file-system";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { pickAlbumFile } from "./materials/albumPicker.ts";

export type PersonalPhotoSelection = {
  readonly bytes: Uint8Array; readonly sha256: string;
  readonly contentType: "image/jpeg" | "image/png" | "image/webp";
  readonly byteLength: number;
};
export type PersonalPhotoGallery = {
  choose(options: { consentAccepted: boolean; assertSessionBinding: () => void }): Promise<PersonalPhotoSelection | null>;
};
/** Reuses the admitted album adapter. Original library files are never modified. */
export const personalPhotoGallery: PersonalPhotoGallery = {
  async choose({ consentAccepted, assertSessionBinding }) {
    assertSessionBinding();
    if (!consentAccepted) throw Error("PERSONAL_PHOTO_CONSENT_REQUIRED");
    const selected = await pickAlbumFile(true);
    assertSessionBinding();
    if (!selected) return null;
    const contentType = selected.contentType;
    if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) throw Error("PERSONAL_PHOTO_FORMAT_INVALID");
    if (selected.byteLength < 16 || selected.byteLength > 7_000_000) throw Error("PERSONAL_PHOTO_SIZE_INVALID");
    const file = new File(selected.uri);
    if (!file.exists || file.size !== selected.byteLength) throw Error("PERSONAL_PHOTO_FILE_CHANGED");
    const bytes = await file.bytes();
    try {
      assertSessionBinding();
      if (bytes.byteLength !== selected.byteLength) throw Error("PERSONAL_PHOTO_FILE_CHANGED");
      const digest = bytesToHex(sha256(bytes));
      return { bytes, sha256: digest, contentType: contentType as PersonalPhotoSelection["contentType"], byteLength: bytes.byteLength };
    } catch (error) { bytes.fill(0); throw error; }
  },
};
