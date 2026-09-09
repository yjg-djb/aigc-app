import { Readable } from "node:stream";
import { isUint8Array } from "node:util/types";
export const PRIVATE_STORAGE_METADATA_MAX_BYTES = 64 * 1024;
const metadataError = (name: string) => Object.assign(Error(name), { name });
/** Node diagnostic responses only. A fixed buffer also bounds bookkeeping for tiny chunks. */
export async function collectPrivateStorageMetadata(stream: unknown): Promise<Uint8Array> {
  if (!(stream instanceof Readable)) throw metadataError("PRIVATE_STORAGE_METADATA_STREAM_INVALID");
  const buffer = Buffer.alloc(PRIVATE_STORAGE_METADATA_MAX_BYTES); let size = 0;
  try {
    for await (const chunk of stream) {
      if (!isUint8Array(chunk)) throw metadataError("PRIVATE_STORAGE_METADATA_STREAM_INVALID");
      if (chunk.byteLength > buffer.length - size) throw metadataError("PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED");
      buffer.set(chunk, size); size += chunk.byteLength;
    }
    return buffer.subarray(0, size);
  } catch (error) {
    if (error instanceof Error && error.name === "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED") throw metadataError(error.name);
    throw metadataError("PRIVATE_STORAGE_METADATA_STREAM_INVALID");
  } finally { stream.destroy(); }
}
