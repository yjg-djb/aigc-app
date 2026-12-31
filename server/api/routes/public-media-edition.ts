import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

type Metadata = { byteLength: number; contentType: string; etag: string };
type Copy = { size: number; hash: string };
type Entry = {
  original: string; type: string; size: number;
  formats: Partial<Record<"mp4" | "webp" | "jpg", Copy>>;
};
const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const tag = (hash: string) => '"sha256-' + hash + '"';
const mime = { webp: "image/webp", jpg: "image/jpeg", png: "image/png", mp4: "video/mp4" } as const;

export function negotiateMedia(accept: string | undefined, video: boolean) {
  const ranges = (accept?.trim() || "*/*").toLowerCase().split(",").map(item => {
    const [range, ...params] = item.trim().split(";").map(s => s.trim());
    const q = params.find(s => /^q\s*=/u.test(s))?.split("=")[1]?.trim() ?? "1";
    return { range, q: /^(?:0?(?:\.[0-9]{1,3})|0\.?|1(?:\.0{0,3})?)$/u.test(q) ? Number(q) : 0 };
  });
  const candidates = video ? ["mp4"] as const : ["jpg", "webp", "png"] as const;
  let best: keyof typeof mime | undefined;
  let score = 0, specificity = -1;
  for (const key of candidates) {
    const kind = mime[key];
    const types = [kind, kind.split("/")[0]+"/*", "*/*"];
    const rank = types.findIndex(type => ranges.some(r => r.range === type));
    if (rank < 0 || (key === "webp" && rank !== 0)) continue;
    const q = ranges.find(r => r.range === types[rank])!.q;
    if (q <= 0) continue;
    if (q > score || (q === score && (rank < specificity || (rank === specificity && key === "webp")))) {
      best = key;
      score = q;
      specificity = rank;
    }
  }
  return best;
}

// The optional switch is the expected SHA-256 of an immutable, offline-produced manifest.
// No URLs, tenant paths or input filenames are read from requests or the manifest.
export function publicEdition(dir = new URL("../../public-media-20261215/", import.meta.url)) {
  let active: { hash: string; rows: Map<string, Entry> } | undefined;
  async function entry(id: string) {
    let hash: string;
    try {
      hash = (await readFile(new URL("enabled", dir), "utf8")).trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (!active || active.hash !== hash) {
      const file = await readFile(new URL("manifest.json", dir));
      if (digest(file) !== hash) throw Error("invalid public edition");
      active = { hash, rows: new Map(Object.entries(JSON.parse(file.toString()) as Record<string, Entry>)) };
    }
    return active.rows.get(id);
  }
  return async (id: string, accept: string | undefined, head: boolean, signal: AbortSignal,
                metadata: () => Promise<Metadata>, vary: () => void) => {
    const row = await entry(id);
    if (!row) return;
    const live = await metadata();
    if (tag(row.original) !== live.etag || row.type !== live.contentType || row.size !== live.byteLength) return;
    vary();
    const key = negotiateMedia(accept, row.type === "video/mp4");
    if (!key) return "unacceptable" as const;
    if (key === "png") return head ? live : undefined;
    const copy = row.formats[key];
    if (!copy || !/^[a-f0-9]{64}$/u.test(row.original)) throw Error("invalid public copy");
    const selected = { byteLength: copy.size, contentType: mime[key], etag: tag(copy.hash) };
    if (head) return selected;
    const bytes = await readFile(new URL(row.original+"."+key, dir), { signal });
    if (bytes.length !== copy.size || digest(bytes) !== copy.hash) throw Error("public copy mismatch");
    const current = await metadata();
    if (current.etag !== live.etag || current.byteLength !== live.byteLength || current.contentType !== live.contentType)
      throw Object.assign(Error("publication changed"), { statusCode: 404 });
    return { ...selected, bytes };
  };
}
