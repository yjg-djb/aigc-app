import { beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";

const root = resolve(import.meta.dirname, "../.."), source = join(root, "docs/legal/2026-11-01");
const out = mkdtempSync(join(tmpdir(), "ido-legal-preview-test-"));
beforeAll(() => { execFileSync(process.execPath, [join(root, "ops/legal-policy-20261101/build-preview.mjs"), out], { cwd: root, env: process.env }); });
describe("legal preview publication boundaries and retrieval", () => {
  it("retains the user's unresolved decision, no effective date, and an explicit publication block", () => {
    const manifest = JSON.parse(readFileSync(join(source, "publication.json"), "utf8"));
    expect(manifest.status).toBe("draft"); expect(manifest.publishable).toBe(false); expect(manifest.proposedEffectiveDate).toBeNull();
    expect(manifest.publicationBlockers.find((item) => item.id === "private-material-training").status).toBe("pending-user-decision");
  });
  it.each(["terms", "app-privacy"])("provides searchable full text and an exact download: %s", name => {
    const html = readFileSync(join(out, `${name}.html`), "utf8"), dom = new JSDOM(html, { runScripts: "dangerously" });
    const doc = dom.window.document, sections = Array.from(doc.querySelectorAll("[data-legal-section]"));
    expect(sections).toHaveLength(name === "terms" ? 16 : 10);
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    const input = doc.querySelector("#legal-search");
    input.value = "注销"; input.dispatchEvent(new dom.window.Event("input"));
    expect(sections.some(section => section.hidden)).toBe(true);
    expect(sections.filter(section => !section.hidden).length).toBeGreaterThan(0);
    input.value = "<img src=x onerror=alert(1)>"; input.dispatchEvent(new dom.window.Event("input"));
    expect(sections.every(section => section.hidden)).toBe(true); expect(doc.querySelector("img")).toBeNull();
    input.value = ""; input.dispatchEvent(new dom.window.Event("input")); expect(sections.every(section => !section.hidden)).toBe(true);
    expect(readFileSync(join(out, `${name}.md`), "utf8")).toBe(readFileSync(join(source, `${name}.md`), "utf8"));
    expect(doc.querySelectorAll("form,iframe,link[rel=stylesheet],script[src]")).toHaveLength(0);
    const script = doc.querySelector("script").textContent, hash = createHash("sha256").update(script).digest("base64");
    expect(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toContain(`script-src 'sha256-${hash}'`);
    expect(doc.body.textContent).toContain("尚未发布，不能用于线上注册同意"); dom.window.close();
  });
});
