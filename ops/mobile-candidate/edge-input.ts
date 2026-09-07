import type { Readable } from "node:stream";
import { candidateNames } from "../../scripts/mobile-candidate-package.ts";

export type EdgeInput = { id: string; origin: string; key: string; certificate: string };

// A flat four-string object. Tokenizing keys prevents JSON's last-duplicate-wins behavior.
export function parseEdgeInput(raw: Buffer, origin: (value: string) => URL): EdgeInput {
  try {
    if (!raw.length || raw.length > 32768) throw Error();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    let offset = 0;
    const skip = () => { while (/^[\t\r\n ]$/u.test(text[offset] ?? "")) offset++; };
    const take = (value: string) => { skip(); if (text[offset++] !== value) throw Error(); };
    // JSON.parse below rejects unescaped control characters within a string token.
    const token = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/uy;
    const string = () => { skip(); token.lastIndex = offset; const match = token.exec(text);
      if (!match) throw Error(); offset = token.lastIndex; return JSON.parse(match[0]) as string; };
    const values = new Map<string, string>();
    take("{");
    for (let index = 0; index < 4; index++) {
      if (index) take(",");
      const name = string(); take(":"); const value = string();
      if (!["id", "origin", "key", "certificate"].includes(name) || values.has(name)) throw Error();
      values.set(name, value);
    }
    take("}"); skip(); if (offset !== text.length) throw Error();
    const value = Object.fromEntries(values) as EdgeInput;
    candidateNames(value.id); origin(value.origin);
    if (!value.key.length || value.key.length > 8192 || !value.certificate.length || value.certificate.length > 20000) throw Error();
    return value;
  } catch { throw Error("CANDIDATE_EDGE_INPUT_INVALID"); }
}

export async function readEdgeInput(input: Readable, origin: (value: string) => URL) {
  const chunks: Buffer[] = []; let length = 0; let raw: Buffer | undefined;
  const timer = setTimeout(() => input.destroy(Error("CANDIDATE_EDGE_INPUT_TIMEOUT")), 30000);
  try {
    for await (const part of input) {
      const chunk = Buffer.from(part); length += chunk.length;
      if (length > 32768) { chunk.fill(0); throw Error("CANDIDATE_EDGE_INPUT_LIMIT"); }
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
    return parseEdgeInput(raw, origin);
  } finally { clearTimeout(timer); raw?.fill(0); for (const chunk of chunks) chunk.fill(0); }
}
