/** Bounded provider responses; never log credentials or propagate provider bodies. */
export async function registrationJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw Error("REGISTRATION_PROVIDER_UNAVAILABLE");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 64 * 1024) throw Error("REGISTRATION_PROVIDER_RESPONSE_INVALID");
      chunks.push(item.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel(); reader.releaseLock(); }
}
