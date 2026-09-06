import { paymentError } from "../context/payment.ts";

interface Node { readonly value: unknown; readonly start: number; readonly end: number; readonly children?: ReadonlyMap<string, Node>; }
const invalid = () => paymentError("支付宝签名JSON格式无效", 400, "ALIPAY_SIGNED_JSON_INVALID");
/** Bounded JSON scanner: preserves signed object bytes and rejects duplicate decoded keys. */
export function alipaySignedJson(raw: Buffer, responseKey: string) {
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length > 65536) throw invalid();
  const text = raw.toString("utf8"); if (!Buffer.from(text, "utf8").equals(raw)) throw invalid();
  let offset = 0, nodes = 0;
  const whitespace = () => { while (offset < text.length && " \t\r\n".includes(text[offset]!)) offset++; };
  function string(): string {
    const start = offset++; if (text[start] !== '"') throw invalid();
    while (offset < text.length) {
      const char = text[offset++]!;
      if (char === "\\") { offset++; continue; }
      if (char === '"') { let value: unknown; try { value = JSON.parse(text.slice(start, offset)); } catch { throw invalid(); }
        if (typeof value !== "string" || Buffer.from(value, "utf8").toString("utf8") !== value) throw invalid(); return value;
      }
    }
    throw invalid();
  }
  function parse(depth: number): Node {
    if (++nodes > 1024 || depth > 16) throw invalid(); whitespace(); const start = offset, char = text[offset];
    if (char === '"') { const value = string(); return { value, start, end: offset }; }
    if (char === "{" || char === "[") {
      const object = char === "{", end = object ? "}" : "]", children = new Map<string, Node>(), values: unknown[] = [], value: Record<string, unknown> = Object.create(null); offset++; whitespace();
      if (text[offset] !== end) while (true) {
        whitespace(); const name = object ? string() : String(values.length); whitespace();
        if (object && text[offset++] !== ":") throw invalid(); if (children.has(name)) throw invalid();
        const child = parse(depth + 1); children.set(name, child); if (object) value[name] = child.value; else values.push(child.value);
        whitespace(); if (text[offset] === end) break; if (text[offset++] !== ",") throw invalid();
      }
      offset++; return { value: object ? value : values, start, end: offset, children };
    }
    const match = /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/u.exec(text.slice(offset));
    if (!match) throw invalid(); offset += match[0].length; const value: unknown = JSON.parse(match[0]); if (typeof value === "number" && !Number.isFinite(value)) throw invalid(); return { value, start, end: offset };
  }
  const root = parse(0); whitespace();
  if (offset !== text.length || !root.children || Array.isArray(root.value) || !root.children.has(responseKey) || [...root.children.keys()].some(key => ![responseKey, "sign", "sign_type"].includes(key))) throw invalid();
  const response = root.children.get(responseKey)!;
  if (!response.children || Array.isArray(response.value)) throw invalid();
  return { body: response.value as Readonly<Record<string, unknown>>, signedBytes: Buffer.from(text.slice(response.start, response.end), "utf8"), sign: root.children.get("sign")?.value, signType: root.children.get("sign_type")?.value };
}
