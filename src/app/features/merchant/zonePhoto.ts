import type { ZonePhoto } from "./designZones";

export type LoadedZonePhoto = { photo: ZonePhoto; pixels: ImageData | null; objectUrl: string };

const MIME: Readonly<Record<string, ZonePhoto["mime_type"]>> = { "image/png": "image/png", "image/jpeg": "image/jpeg", "image/webp": "image/webp" };
const MAX_BYTES = 15 * 1024 * 1024;
const ANALYSIS_WIDTH = 320;

function sniff(bytes: Uint8Array): ZonePhoto["mime_type"] | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return null;
}

/**
 * Reads the exact bytes of a product photo once: their sha256 pins the zone to this photo (the engine refuses a
 * changed photo before any paid call), the decoded size bounds the zone, and a small copy feeds the suggestion.
 * Only photos the platform serves are readable here; others need to be added to the platform gallery first.
 */
export async function readZonePhoto(url: string, signal?: AbortSignal): Promise<LoadedZonePhoto> {
  const response = await fetch(url, { credentials: "omit", cache: "no-store", signal });
  if (!response.ok) throw new Error("这张照片读取失败，请确认它在平台图库中");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const mime = sniff(bytes) ?? MIME[(response.headers.get("content-type") ?? "").split(";")[0]!.trim()];
  if (!mime || bytes.byteLength > MAX_BYTES) throw new Error("只支持 15MB 以内的 PNG、JPEG 或 WebP 照片");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const blob = new Blob([bytes], { type: mime });
  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width, height = bitmap.height;  // Read before close(), which zeroes them.
  let pixels: ImageData | null = null;
  try {
    const scale = Math.min(1, ANALYSIS_WIDTH / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (context) { context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); pixels = context.getImageData(0, 0, canvas.width, canvas.height); }
  } finally { bitmap.close?.(); }
  return { photo: { url, sha256, mime_type: mime, width, height }, pixels, objectUrl: URL.createObjectURL(blob) };
}
