import type { Readable } from "node:stream";

/** Compose can leave stdin open after an attachment closes. Read one exact 65-byte frame, not EOF. */
export function readCandidatePasswordFrame(input: Readable, timeoutMs = 25000): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []; let size = 0;
    const timer = setTimeout(() => finish(Error("CANDIDATE_SECRET_FRAME_TIMEOUT")), timeoutMs);
    const end = () => finish(Error("CANDIDATE_SECRET_FRAME_INCOMPLETE"));
    const failure = () => finish(Error("CANDIDATE_SECRET_FRAME_STREAM_FAILED"));
    function finish(error?: Error, password?: string) {
      clearTimeout(timer); input.off("data", data); input.off("end", end); input.off("error", failure); input.pause();
      for (const part of parts) part.fill(0);
      if (error) reject(error); else resolve(password!);
    }
    function data(part: Buffer | string) {
      const bytes = Buffer.from(part); size += bytes.length; parts.push(bytes);
      if (size > 65) { finish(Error("CANDIDATE_SECRET_FRAME_INVALID")); return; }
      if (size === 65 || bytes.includes(10)) {
        const frame = Buffer.concat(parts), text = frame.toString("utf8"); frame.fill(0);
        if (!/^[a-f0-9]{64}\n$/u.test(text)) finish(Error("CANDIDATE_SECRET_FRAME_INVALID"));
        else finish(undefined, text.slice(0, 64));
      }
    }
    input.on("data", data); input.once("end", end); input.once("error", failure);
  });
}
